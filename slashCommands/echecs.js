const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");
const { Chess } = require("chess.js");

const { setupMatch, runTurnGame, commonButtons, recordResult, resultText } = require("../utils/games/session");
const { renderChess } = require("../utils/games/render");
const { bestMoveAsync } = require("../utils/games/chessAi");
const {
    QUADRANT_BY_ID,
    PROMOTIONS,
    GLYPHS,
    defaultView,
    boardModel,
    clickSquare,
    choosePromotion,
    resetTurn,
    pieceLabel,
    targetSquares,
    quadrantCorners
} = require("../utils/games/chessButtons");
const { webView, webPlay } = require("../utils/games/chessWeb");
const { openChessSession, expireChessSession, webChessEnabled } = require("../utils/chessSessions");
const { EPHEMERAL } = require("../utils/helpers");
const { ELO, rankLabel, signed } = require("../utils/elo");

const DEPTH = { facile: 1, normal: 2, difficile: 3 };

const STYLE = {
    own: ButtonStyle.Secondary, // pièce jouable
    selected: ButtonStyle.Primary, // pièce choisie
    move: ButtonStyle.Success, // case d'arrivée libre
    capture: ButtonStyle.Danger, // prise
    idle: ButtonStyle.Secondary // rien à faire (désactivée)
};

const button = (id, label, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

// 5 rangées : quarts (ou promotion) + 4 rangées de cases ; Abandonner / Nulle en bout de rangée
function boardRows(s, extras) {
    const ui = s.ui;
    const model = boardModel(s.chess, ui);

    const first = ui.promotion
        ? PROMOTIONS.map((p) =>
              button(`t_promo_${p.piece}`, `${GLYPHS[s.chess.turn()][p.piece]} ${p.name}`, ButtonStyle.Primary)
          )
        : model.quadrants.map((q) =>
              button(
                  `t_q_${q.id}`,
                  `${q.arrow} ${q.range}${q.count ? ` · ${q.count}` : ""}`,
                  q.active ? ButtonStyle.Primary : ButtonStyle.Secondary
              )
          );
    first.push(button("t_cancel", "✖").setDisabled(!ui.selected && !ui.promotion));

    return [
        new ActionRowBuilder().addComponents(first),
        ...model.rows.map((line, i) =>
            new ActionRowBuilder().addComponents(
                ...line.map((c) => button(`t_sq_${c.square}`, c.label, STYLE[c.kind]).setDisabled(c.disabled)),
                ...(extras[i] ? [extras[i]] : [])
            )
        )
    ];
}

function checkEnd(state) {
    const { chess } = state;
    const moverIndex = chess.turn() === "w" ? 1 - state.whiteIndex : state.whiteIndex;
    if (chess.isCheckmate()) state.result = { winner: moverIndex, reason: "échec et mat" };
    else if (chess.isStalemate()) state.result = { winner: null, reason: "pat" };
    else if (chess.isThreefoldRepetition()) state.result = { winner: null, reason: "répétition" };
    else if (chess.isInsufficientMaterial()) state.result = { winner: null, reason: "matériel insuffisant" };
    else if (chess.isDraw()) state.result = { winner: null, reason: "règle des 50 coups" };
    state.turn = chess.turn() === "w" ? state.whiteIndex : 1 - state.whiteIndex;
}

// Met à jour l'Elo à la fin d'une partie ; renvoie le texte des variations (ou null si non classée)
function recordElo(economy, state, players, { vsBot, level }) {
    if (!state.result || state.result.abandoned) return null;
    if (state.chess.history().length < ELO.MIN_PLIES) return "_Partie trop courte : non classée._";
    const scoreOf = (i) => (state.result.winner === null ? 0.5 : state.result.winner === i ? 1 : 0);
    let changes;
    if (vsBot) {
        const i = players.findIndex((p) => !p.isBot);
        changes = [economy.chess.recordBotGame(players[i].id, level, scoreOf(i))];
    } else {
        changes = economy.chess.recordDuel(players[0].id, players[1].id, scoreOf(0));
    }
    return changes
        .map((c) => {
            const name = players.find((p) => p.id === c.userId).name;
            const promoted = rankLabel(c.after) !== rankLabel(c.before) ? ` → ${rankLabel(c.after)}` : "";
            return `📈 **${name}** : ${c.before} → **${c.after}** (${signed(c.delta)})${promoted}`;
        })
        .join("\n");
}

module.exports = {
    boardRows, // exporté pour les tests
    recordElo,
    data: new SlashCommandBuilder()
        .setName("echecs")
        .setDescription("Jouer aux échecs contre un joueur ou contre le bot")
        .addUserOption((o) => o.setName("adversaire").setDescription("Joueur à défier (vide = contre le bot)"))
        .addStringOption((o) =>
            o
                .setName("difficulte")
                .setDescription("Niveau du bot")
                .addChoices(
                    { name: "Facile", value: "facile" },
                    { name: "Normal", value: "normal" },
                    { name: "Difficile", value: "difficile" }
                )
        )
        .addStringOption((o) =>
            o
                .setName("couleur")
                .setDescription("Ta couleur contre le bot")
                .addChoices(
                    { name: "Blancs", value: "blancs" },
                    { name: "Noirs", value: "noirs" },
                    { name: "Aléatoire", value: "aleatoire" }
                )
        ),

    async execute(interaction) {
        const match = await setupMatch(interaction, { game: "Échecs" });
        if (!match) return;
        const { players, vsBot } = match;

        const level = interaction.options.getString("difficulte") || "normal";
        let whiteIndex = 0;
        if (vsBot) {
            const color = interaction.options.getString("couleur") || "blancs";
            const humanWhite = color === "blancs" || (color === "aleatoire" && Math.random() < 0.5);
            whiteIndex = humanWhite ? 0 : 1;
        }

        // Elo au début de la partie (affiché à côté des noms)
        const economy = interaction.client.economy;
        const ratings = new Map(
            players.filter((p) => !p.isBot).map((p) => [p.id, economy.chess.getRating(p.id).rating])
        );

        // Vue de l'échiquier : celle du joueur humain contre le bot, sinon celle des blancs
        const flip = vsBot && whiteIndex === 1;
        const chess = new Chess();
        const state = {
            chess,
            whiteIndex,
            turn: whiteIndex,
            lastMove: null,
            result: null,
            notice: null,
            // Boutons : quart affiché, pièce choisie, promotion en attente
            ui: { view: defaultView(chess), selected: null, promotion: null, flip }
        };

        // Avec une adresse publique, on joue (ou regarde) sur la page web : un seul bouton sur Discord.
        // Sans adresse, les boutons de cases restent le seul moyen de jouer.
        const web = webChessEnabled();

        const render = (s) => {
            const white = players[s.whiteIndex];
            const black = players[1 - s.whiteIndex];
            const history = s.chess.history();
            const lastMoves = history
                .slice(-6)
                .map((m, i, arr) => {
                    const n = history.length - arr.length + i;
                    return n % 2 === 0 ? `${n / 2 + 1}. ${m}` : m;
                })
                .join(" ");
            const botTurn = vsBot && players[s.turn].isBot;

            const elo = (p) => (p.isBot ? ELO.BOTS[level] : ratings.get(p.id));
            let description = `⬜ **${white.name}** (${elo(white)}) vs ⬛ **${black.name}** (${elo(black)})`;
            if (vsBot) description += ` · bot ${level}`;
            if (lastMoves) description += `\n\n📜 ${lastMoves}`;
            if (s.result) {
                description += `\n\n${resultText(s, players)}`;
                if (s.eloText) description += `\n${s.eloText}`;
            } else {
                description += `\n\n👉 Au tour de ${players[s.turn].mention} (${s.chess.turn() === "w" ? "blancs" : "noirs"})`;
                if (s.chess.inCheck()) description += " — **échec !**";
                if (s.notice) description += `\n${s.notice}`;
                if (web) {
                    description +=
                        "\n\n🌐 Clique sur **Échiquier web** : les joueurs y jouent, tout le monde peut regarder.";
                } else if (!botTurn) {
                    if (s.ui.promotion) description += "\n\n👑 **Promotion** : choisis la nouvelle pièce.";
                    else if (s.ui.selected) {
                        description +=
                            `\n\nPièce choisie : **${pieceLabel(s.chess, s.ui.selected)}**. ` +
                            "Clique sur une case 🟩 (🟥 = prise). Les chiffres des ↖ ↗ ↙ ↘ = coups dans ce quart.";
                    } else {
                        description +=
                            "\n\n_Clique sur ta pièce, puis sur sa case d'arrivée. " +
                            "Les boutons montrent le quart encadré : change avec ↖ ↗ ↙ ↘._";
                    }
                }
            }

            let components = [];
            if (!s.result && web) {
                components = [
                    new ActionRowBuilder().addComponents(button("w_web", "🌐 Échiquier web", ButtonStyle.Primary))
                ];
            } else if (!s.result) {
                const common = commonButtons(s, { vsBot, allowDraw: true });
                components = botTurn ? [new ActionRowBuilder().addComponents(...common)] : boardRows(s, common);
            }
            const showZone = !web && !s.result && !botTurn;
            const targets = showZone && s.ui.selected ? targetSquares(s.chess, s.ui.selected) : [];

            return {
                embeds: [
                    new EmbedBuilder()
                        .setTitle("♟️ Échecs")
                        .setColor(s.result ? "Gold" : "Blue")
                        .setDescription(description)
                        .setImage("attachment://echiquier.png")
                ],
                files: [
                    renderChess(s.chess, {
                        flip,
                        lastMove: s.lastMove,
                        selected: showZone ? s.ui.selected : null,
                        targets,
                        zone: showZone ? quadrantCorners(s.ui.view) : null
                    })
                ],
                components
            };
        };

        // Coup joué (par un clic) : fin de tour
        const played = (move, click) => {
            state.lastMove = move;
            state.notice = null;
            checkEnd(state);
            resetTurn(state.chess, state.ui, move);
            return { played: true, ack: click };
        };
        const redraw = async (click) => {
            await click.update({ attachments: [], ...render(state) });
            return { handled: true };
        };

        // Échiquier web : un lien secret par joueur humain, un lien commun aux spectateurs (index null)
        let game = null; // { externalMove, resign, offerDraw } renvoyé par runTurnGame
        const webSessions = new Map(); // index du joueur (ou null) -> session
        const webSession = (index) => {
            if (!webSessions.has(index)) {
                const spectator = index === null;
                webSessions.set(
                    index,
                    openChessSession({
                        userId: spectator ? null : players[index].id,
                        view: () =>
                            webView(state, index, players, {
                                vsBot,
                                level: vsBot ? level : null,
                                resultText: [resultText(state, players), state.eloText]
                                    .filter(Boolean)
                                    .join(" · ")
                                    .replace(/\*\*/g, "")
                            }),
                        play: (body) => {
                            if (!game) return { error: "La partie démarre…" };
                            const r = webPlay(state, index, body);
                            if (r.error) return r;
                            state.lastMove = r.move;
                            state.notice = null;
                            checkEnd(state);
                            resetTurn(state.chess, state.ui, r.move);
                            // La page reçoit sa réponse d'abord, le bot réfléchit ensuite
                            setImmediate(() => game.externalMove());
                            return { ok: true };
                        },
                        act: spectator
                            ? null
                            : async (action) => {
                                  if (!game) return { error: "La partie démarre…" };
                                  if (action === "draw" && vsBot) return { error: "Pas de nulle contre le bot." };
                                  const r =
                                      action === "resign" ? await game.resign(index) : await game.offerDraw(index);
                                  return r ? { ok: true } : { error: "La partie est terminée." };
                              }
                    })
                );
            }
            return webSessions.get(index);
        };

        // Lien de la page, dans un message visible seulement par celui qui clique
        const sendWebLink = (click, index) => {
            const link = new ButtonBuilder()
                .setStyle(ButtonStyle.Link)
                .setURL(webSession(index).url)
                .setLabel(index === null ? "Regarder la partie" : "Ouvrir l'échiquier")
                .setEmoji(index === null ? "👀" : "♟️");
            return click.reply({
                content:
                    index === null
                        ? "👀 Suis la partie en direct sur l'échiquier web."
                        : "🌐 Ton échiquier personnel : clique sur une pièce puis sur sa case (ou fais-la glisser). " +
                          "Abandon et nulle sont aussi sur la page. **Ne partage pas ce lien.**",
                components: [new ActionRowBuilder().addComponents(link)],
                flags: EPHEMERAL
            });
        };

        const message = await match.respond(render(state));

        game = await runTurnGame({
            message,
            players,
            vsBot,
            state,
            idle: 10 * 60 * 1000,
            render,
            async handle(click, index) {
                const id = click.customId;
                const ui = state.ui;
                if (id === "w_web") {
                    await sendWebLink(click, index);
                    return { handled: true };
                }
                if (id.startsWith("t_q_")) {
                    if (QUADRANT_BY_ID[id.slice(4)]) ui.view = id.slice(4);
                    return redraw(click);
                }
                if (id === "t_cancel") {
                    ui.selected = null;
                    ui.promotion = null;
                    return redraw(click);
                }
                if (id.startsWith("t_sq_")) {
                    const r = clickSquare(state.chess, ui, id.slice(5));
                    return r.type === "move" ? played(r.move, click) : redraw(click);
                }
                if (id.startsWith("t_promo_")) {
                    const r = choosePromotion(state.chess, ui, id.slice(8));
                    return r.type === "move" ? played(r.move, click) : redraw(click);
                }
                return { handled: true };
            },
            // Les non-joueurs peuvent regarder la partie
            onOutsider: (click) =>
                (click.customId === "w_web" && web
                    ? sendWebLink(click, null)
                    : click.reply({ content: "❌ Tu ne participes pas à cette partie.", flags: EPHEMERAL })
                ).catch(() => {}),
            async botPlay(s) {
                const move = await bestMoveAsync(s.chess, DEPTH[level]);
                const played = s.chess.move(move);
                s.lastMove = played;
                checkEnd(s);
                resetTurn(s.chess, s.ui, played);
            },
            onEnd: async (s) => {
                recordResult(economy, "echecs", { players, vsBot, state: s });
                s.eloText = recordElo(economy, s, players, { vsBot, level });
                // Le message final a déjà été affiché : on le complète avec les variations d'Elo
                if (s.eloText) await message.edit({ attachments: [], ...render(s) }).catch(() => {});
                for (const session of webSessions.values()) expireChessSession(session);
            }
        });
    }
};
