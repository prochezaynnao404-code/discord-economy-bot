const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");
const { Chess } = require("chess.js");

const { setupMatch, runTurnGame, commonButtons, recordResult, resultText } = require("../utils/games/session");
const { renderChess } = require("../utils/games/render");
const { bestMove } = require("../utils/games/chessAi");
const { pieceOptions, targetOptions, targetSquares, playOption, pieceLabel } = require("../utils/games/chessMenu");

const DEPTH = { facile: 1, normal: 2, difficile: 3 };

// Menus du joueur : 1. la pièce, 2. sa case d'arrivée (jusqu'à 2 menus, une dame peut avoir 27 coups)
function moveMenus(s) {
    const rows = [
        new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId("t_from")
                .setPlaceholder("1. Choisis une pièce")
                .addOptions(pieceOptions(s.chess, s.selected))
        )
    ];
    if (s.selected) {
        const menus = targetOptions(s.chess, s.selected);
        menus.forEach((options, i) => {
            const part = menus.length > 1 ? ` (${i + 1}/${menus.length})` : "";
            rows.push(
                new ActionRowBuilder().addComponents(
                    new StringSelectMenuBuilder()
                        .setCustomId(`t_to_${i}`)
                        .setPlaceholder(`2. Où va ${pieceLabel(s.chess, s.selected)} ?${part}`)
                        .addOptions(options)
                )
            );
        });
    }
    return rows;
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

module.exports = {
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

        const state = {
            chess: new Chess(),
            whiteIndex,
            turn: whiteIndex,
            lastMove: null,
            selected: null, // case de la pièce choisie dans le premier menu
            result: null,
            notice: null
        };
        // Vue de l'échiquier : celle du joueur humain contre le bot, sinon celle des blancs
        const flip = vsBot && whiteIndex === 1;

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

            let description = `⬜ **${white.name}** vs ⬛ **${black.name}**`;
            if (vsBot) description += ` (bot ${level})`;
            if (lastMoves) description += `\n\n📜 ${lastMoves}`;
            if (s.result) {
                description += `\n\n${resultText(s, players)}`;
            } else {
                description += `\n\n👉 Au tour de ${players[s.turn].mention} (${s.chess.turn() === "w" ? "blancs" : "noirs"})`;
                if (s.chess.inCheck()) description += " — **échec !**";
                if (s.notice) description += `\n${s.notice}`;
                description += s.selected
                    ? `\n\nPièce choisie : **${pieceLabel(s.chess, s.selected)}**. Choisis sa case d'arrivée.`
                    : "\n\n_Choisis une pièce dans le menu, puis sa case d'arrivée._";
            }

            // Pendant que le bot réfléchit, pas de menu (il proposerait ses pièces)
            const botTurn = vsBot && players[s.turn].isBot;
            const components = s.result
                ? []
                : [
                      ...(botTurn ? [] : moveMenus(s)),
                      new ActionRowBuilder().addComponents(...commonButtons(s, { vsBot, allowDraw: true }))
                  ];
            const targets = s.selected && !s.result ? targetSquares(s.chess, s.selected) : [];

            return {
                embeds: [
                    new EmbedBuilder()
                        .setTitle("♟️ Échecs")
                        .setColor(s.result ? "Gold" : "Blue")
                        .setDescription(description)
                        .setImage("attachment://echiquier.png")
                ],
                files: [renderChess(s.chess, { flip, lastMove: s.lastMove, selected: s.selected, targets })],
                components
            };
        };

        const message = await match.respond(render(state));

        await runTurnGame({
            message,
            players,
            vsBot,
            state,
            idle: 10 * 60 * 1000,
            render,
            async handle(click) {
                // 1. Pièce choisie : on affiche ses cases d'arrivée (sur l'échiquier et dans le 2e menu)
                if (click.customId === "t_from") {
                    const square = click.values[0];
                    state.selected = state.chess.moves({ square, verbose: true }).length ? square : null;
                    await click.update({ attachments: [], ...render(state) });
                    return { handled: true };
                }
                // 2. Case d'arrivée choisie : on joue le coup
                if (click.customId.startsWith("t_to_")) {
                    const move = playOption(state.chess, click.values[0]);
                    state.selected = null;
                    if (!move) return { error: "Ce coup n'est plus possible, choisis à nouveau.", ack: click };
                    state.lastMove = move;
                    state.notice = null;
                    checkEnd(state);
                    return { played: true, ack: click };
                }
                return { handled: true };
            },
            async botPlay(s) {
                const move = bestMove(s.chess, DEPTH[level]);
                s.chess.move(move);
                s.lastMove = move;
                checkEnd(s);
            },
            onEnd: (s) => recordResult(interaction.client.economy, "echecs", { players, vsBot, state: s })
        });
    }
};
