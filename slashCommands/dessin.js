const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    AttachmentBuilder,
    ComponentType
} = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money, duration, pick, lockUser, unlockUser } = require("../utils/helpers");
const {
    SIZE,
    PALETTE,
    TOOLS,
    TOOL_BY_ID,
    COLUMNS,
    pointLabel,
    DRAWING,
    DUEL,
    WORD_LIST,
    createCanvasState,
    serialize,
    isBlank,
    applyAction,
    replacePixels,
    checkGuess,
    wordHint,
    letterIndexes,
    roundPoints
} = require("../utils/drawing");
const { renderEditor, renderArtwork } = require("../utils/drawingRender");
const { openSession, closeSession, webDrawingEnabled } = require("../utils/drawSessions");
const { syncTitles, newTitlesText } = require("../utils/titles");

const NO_PINGS = { parse: [] };
const MEDALS = ["🥇", "🥈", "🥉"];
const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/*
==================================================
ÉDITEUR (commun à l'atelier et au jeu)
==================================================
*/

function editorStatus(state) {
    const c = PALETTE[state.color];
    const tool = TOOL_BY_ID[state.tool];
    let howTo;
    if (state.tool === "cells") {
        howTo = `Coche dans le dernier menu les cases de la **ligne ${state.row + 1}** à mettre en ${c.name.toLowerCase()} (décocher = effacer).`;
    } else if (state.tool === "fill") {
        howTo = `Choisis une ligne, puis la colonne de la zone à remplir.`;
    } else if (state.anchor) {
        howTo = `Point A : **${pointLabel(state.anchor)}**. Choisis maintenant le point B (ligne, puis colonne).`;
    } else {
        howTo = `Choisis le point A : une ligne, puis une colonne.`;
    }
    return (
        `${c.emoji} **${c.name}**${state.color === 0 ? " (gomme)" : ""} · ${tool.emoji} **${tool.name}** · ` +
        `Ligne **${state.row + 1}**\n${howTo}`
    );
}

// 5 rangées : couleur, outil, ligne, cases de la ligne (ou point), boutons
function editorRows(state, prefix, extra = []) {
    const btn = (action, emoji, label) =>
        new ButtonBuilder()
            .setCustomId(`${prefix}:${action}`)
            .setEmoji(emoji)
            .setLabel(label)
            .setStyle(ButtonStyle.Secondary);
    const select = (action, placeholder, options, multi = false) => {
        const menu = new StringSelectMenuBuilder()
            .setCustomId(`${prefix}:${action}`)
            .setPlaceholder(placeholder)
            .addOptions(options);
        if (multi) menu.setMinValues(0).setMaxValues(options.length);
        return new ActionRowBuilder().addComponents(menu);
    };

    const rowPixels = Array.from({ length: SIZE }, (_, x) => state.pixels[state.row * SIZE + x]);
    const columnOptions = rowPixels.map((p, x) => ({
        label: `${COLUMNS[x]}${state.row + 1}`,
        value: String(x),
        emoji: PALETTE[p].emoji,
        default: state.tool === "cells" && p === state.color
    }));
    const pointStep = state.anchor ? "B" : "A";
    const columnMenu =
        state.tool === "cells"
            ? select(
                  "cells",
                  `✏️ Cases de la ligne ${state.row + 1} en ${PALETTE[state.color].name}…`,
                  columnOptions,
                  true
              )
            : select(
                  "point",
                  state.tool === "fill"
                      ? `🪣 Colonne à remplir (ligne ${state.row + 1})…`
                      : `📍 Point ${pointStep} : colonne (ligne ${state.row + 1})…`,
                  columnOptions
              );

    return [
        select(
            "color",
            "🎨 Couleur…",
            PALETTE.map((c, i) => ({
                label: i === 0 ? `${c.name} (gomme)` : c.name,
                value: String(i),
                emoji: c.emoji,
                default: i === state.color
            }))
        ),
        select(
            "tool",
            "🧰 Outil…",
            TOOLS.map((t) => ({
                label: t.name,
                value: t.id,
                emoji: t.emoji,
                description: t.help,
                default: t.id === state.tool
            }))
        ),
        select(
            "row",
            "↕️ Ligne…",
            Array.from({ length: SIZE }, (_, y) => ({
                label: `Ligne ${y + 1}`,
                value: String(y),
                description: Array.from({ length: SIZE }, (_, x) => PALETTE[state.pixels[y * SIZE + x]].emoji).join(""),
                default: y === state.row
            }))
        ),
        columnMenu,
        new ActionRowBuilder().addComponents(btn("undo", "↩️", "Annuler"), btn("clear", "🗑️", "Tout effacer"), ...extra)
    ];
}

// web : page de dessin ouverte -> plus de menus, seulement les boutons de `extra` (dont le lien vers la page)
function editorPayload(state, { prefix, title, text = "", color = "Blurple", extra = [], web = false }) {
    const status = web
        ? "🖌️ Dessine sur la page avec **Dessiner à la main** (souris ou doigt) : l'image ici suit tes traits."
        : editorStatus(state);
    return {
        embeds: [
            new EmbedBuilder()
                .setTitle(title)
                .setColor(color)
                .setDescription(`${text ? `${text}\n\n` : ""}${status}`)
                .setImage("attachment://dessin.png")
        ],
        files: [new AttachmentBuilder(renderEditor(state, web ? { showGuides: false } : {}), { name: "dessin.png" })],
        attachments: [],
        components: web ? [new ActionRowBuilder().addComponents(...extra)] : editorRows(state, prefix, extra)
    };
}

// Renvoie true si le clic était une action de dessin (et l'applique)
function handleEditorClick(state, click, prefix) {
    if (!click.customId.startsWith(`${prefix}:`)) return null;
    const action = click.customId.slice(prefix.length + 1);
    if (!["color", "tool", "row", "cells", "point", "undo", "clear"].includes(action)) return null;
    // Le menu des cases est à choix multiple : on transmet toutes les colonnes cochées
    const value = action === "cells" ? click.values : click.values?.[0];
    applyAction(state, action, value);
    return action;
}

/*
==================================================
ATELIER
==================================================
*/

let modalCounter = 0;

async function askName(click, current) {
    const id = `dessin_nom_${Date.now()}_${modalCounter++}`;
    await click.showModal(
        new ModalBuilder()
            .setCustomId(id)
            .setTitle("💾 Enregistrer l'œuvre")
            .addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId("name")
                        .setLabel("Nom de l'œuvre")
                        .setPlaceholder("La Joconde 2.0")
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(DRAWING.NAME_MAX)
                        .setValue(current || "")
                )
            )
    );
    const submit = await click
        .awaitModalSubmit({ time: 3 * 60 * 1000, filter: (m) => m.customId === id && m.user.id === click.user.id })
        .catch(() => null);
    if (!submit) return null;
    const name = submit.fields.getTextInputValue("name").replace(/\s+/g, " ").trim().slice(0, DRAWING.NAME_MAX);
    return { name, submit };
}

// Bouton vers la page de dessin à la souris ou au doigt
const handButton = (session) =>
    new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(session.url).setEmoji("🖌️").setLabel("Dessiner à la main");

// Appelle fn au plus une fois toutes les `ms` ; un appel pendant l'attente n'est pas perdu
function throttle(fn, ms) {
    let timer = null;
    let last = 0;
    return () => {
        if (timer) return;
        timer = setTimeout(
            () => {
                timer = null;
                last = Date.now();
                fn();
            },
            Math.max(0, ms - (Date.now() - last))
        );
    };
}

// opener : interaction qui ouvre l'atelier (message éphémère)
async function runAtelier(opener, economy, userId, drawing = null) {
    const state = createCanvasState(drawing?.pixels);
    const art = { id: drawing?.id ?? null, name: drawing?.name ?? null, dirty: false, confirmClose: false };
    // Dernière interaction sur le message : sert à le mettre à jour quand le dessin vient de la page web
    let lastInteraction = opener;
    let collector = null;

    const refreshDiscord = throttle(
        () => lastInteraction.editReply(view("🖌️ Dessin reçu de la page web.")).catch(() => {}),
        1500
    );
    const web = webDrawingEnabled()
        ? openSession({
              userId,
              title: `🎨 Atelier — ${art.name || "Sans titre"}`,
              subtitle: "Enregistre ton œuvre depuis Discord avec 💾",
              pixels: () => serialize(state),
              ttl: 10 * 60 * 1000,
              onChange: (pixels) => {
                  if (!replacePixels(state, pixels)) return;
                  art.dirty = true;
                  art.confirmClose = false;
                  collector?.resetTimer();
                  refreshDiscord();
              }
          })
        : null;

    const extra = () => [
        ...(web ? [handButton(web)] : []),
        new ButtonBuilder()
            .setCustomId("atelier:save")
            .setEmoji("💾")
            .setLabel("Enregistrer")
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId("atelier:close")
            .setEmoji("✖️")
            .setLabel(art.confirmClose ? "Sûr ? Non enregistré" : "Fermer")
            .setStyle(ButtonStyle.Danger)
    ];
    const view = (text = "") =>
        editorPayload(state, {
            prefix: "atelier",
            title: `🎨 Atelier — ${art.name || "Sans titre"}${art.dirty ? " •" : ""}`,
            text,
            color: "Blurple",
            extra: extra(),
            web: Boolean(web)
        });

    let intro;
    if (drawing) intro = "Tu modifies ton œuvre. Pense à 💾 enregistrer.";
    else if (web) intro = "Dessine sur la page, puis 💾 enregistre ton œuvre ici.";
    else {
        intro =
            "Choisis une **ligne**, puis coche ses **cases** à colorier. Les **outils** tracent aussi traits, rectangles et cercles.";
    }
    const res = await opener.reply({
        ...view(intro),
        flags: EPHEMERAL,
        withResponse: true
    });
    const message = res.resource.message;

    collector = message.createMessageComponentCollector({ idle: 10 * 60 * 1000 });
    collector.on("end", () => closeSession(web));
    collector.on("collect", async (click) => {
        if (click.user.id !== userId) return;
        const before = serialize(state);
        if (handleEditorClick(state, click, "atelier")) {
            if (serialize(state) !== before) art.dirty = true;
            art.confirmClose = false;
            lastInteraction = click;
            return click.update(view()).catch(() => {});
        }

        if (click.customId === "atelier:save") {
            if (isBlank(state)) {
                lastInteraction = click;
                return click.update(view("❌ Ta toile est vide.")).catch(() => {});
            }
            const asked = await askName(click, art.name);
            if (!asked) return;
            lastInteraction = asked.submit;
            if (!asked.name) return asked.submit.update(view("❌ Nom invalide.")).catch(() => {});
            const res = economy.drawing.saveDrawing(userId, asked.name, serialize(state), art.id);
            if (res.status === "full") {
                return asked.submit
                    .update(
                        view(
                            `❌ Tu as déjà **${DRAWING.MAX_PER_USER} œuvres**. Supprimes-en une dans \`/dessin galerie\`.`
                        )
                    )
                    .catch(() => {});
            }
            if (res.status === "notfound") art.id = null;
            else art.id = res.id;
            art.name = asked.name;
            art.dirty = false;
            art.confirmClose = false;
            const titles = newTitlesText(syncTitles(economy, userId));
            return asked.submit
                .update(
                    view(
                        `💾 **${art.name}** est enregistrée dans ta galerie (\`/dessin galerie\`).` +
                            (titles ? `\n${titles}` : "")
                    )
                )
                .catch(() => {});
        }

        if (click.customId === "atelier:close") {
            lastInteraction = click;
            if (art.dirty && !art.confirmClose) {
                art.confirmClose = true;
                return click
                    .update(view("⚠️ Des changements ne sont pas enregistrés. Clique encore pour fermer quand même."))
                    .catch(() => {});
            }
            collector.stop("closed");
            return click
                .update({
                    content: "🎨 Atelier fermé.",
                    embeds: [],
                    files: [],
                    attachments: [],
                    components: []
                })
                .catch(() => {});
        }
    });
}

/*
==================================================
GALERIE
==================================================
*/

const artCache = new Map();
function artworkPng(d, authorName) {
    const key = `${d.id}:${d.updatedAt}:${authorName}`;
    if (!artCache.has(key)) {
        if (artCache.size > 100) artCache.clear();
        artCache.set(key, renderArtwork(d.pixels, { title: d.name, author: `par ${authorName}` }));
    }
    return artCache.get(key);
}

async function gallery(interaction, economy) {
    const target = interaction.options.getUser("joueur") || interaction.user;
    const viewer = interaction.user.id;
    if (target.bot) return interaction.reply({ content: "❌ Les bots ne dessinent pas.", flags: EPHEMERAL });

    let list = economy.drawing.getDrawings(target.id);
    if (!list.length) {
        return interaction.reply({
            content:
                target.id === viewer
                    ? "🖼️ Ta galerie est vide. Crée ta première œuvre avec `/dessin atelier` !"
                    : `🖼️ ${target.username} n'a encore rien exposé.`,
            flags: EPHEMERAL
        });
    }

    const own = target.id === viewer;
    let index = 0;
    let confirmDelete = false;
    const authorName = target.globalName || target.username;

    const view = (notice = "") => {
        const d = list[index];
        const rows = [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId("gal:prev")
                    .setEmoji("◀️")
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(list.length < 2),
                new ButtonBuilder()
                    .setCustomId("gal:next")
                    .setEmoji("▶️")
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(list.length < 2),
                new ButtonBuilder()
                    .setCustomId("gal:like")
                    .setEmoji("❤️")
                    .setLabel(String(d.likes))
                    .setStyle(ButtonStyle.Danger)
            )
        ];
        if (own) {
            rows[0].addComponents(
                new ButtonBuilder()
                    .setCustomId("gal:edit")
                    .setEmoji("✏️")
                    .setLabel("Modifier")
                    .setStyle(ButtonStyle.Primary),
                new ButtonBuilder()
                    .setCustomId("gal:delete")
                    .setEmoji("🗑️")
                    .setLabel(confirmDelete ? "Confirmer" : "Supprimer")
                    .setStyle(confirmDelete ? ButtonStyle.Danger : ButtonStyle.Secondary)
            );
        }
        return {
            content: notice || null,
            embeds: [
                new EmbedBuilder()
                    .setTitle(`🖼️ ${d.name}`)
                    .setColor("DarkGold")
                    .setDescription(
                        `par <@${d.userId}> · ❤️ **${d.likes}** · ${d.updatedAt > d.createdAt ? "retouchée" : "créée"} ${ts(d.updatedAt, "D")}`
                    )
                    .setImage("attachment://oeuvre.png")
                    .setFooter({ text: `Œuvre ${index + 1}/${list.length} · galerie de ${authorName}` })
            ],
            files: [new AttachmentBuilder(artworkPng(d, authorName), { name: "oeuvre.png" })],
            attachments: [],
            components: rows,
            allowedMentions: NO_PINGS
        };
    };

    const res = await interaction.reply({ ...view(), withResponse: true });
    const collector = res.resource.message.createMessageComponentCollector({
        componentType: ComponentType.Button,
        idle: 5 * 60 * 1000
    });

    collector.on("collect", async (b) => {
        const action = b.customId.split(":")[1];
        const d = list[index];

        if (action === "like") {
            const r = economy.drawing.toggleLike(d.id, b.user.id);
            if (!r)
                return b
                    .reply({ content: "❌ Tu ne peux pas aimer ta propre œuvre.", flags: EPHEMERAL })
                    .catch(() => {});
            d.likes = r.likes;
            await b.update(view()).catch(() => {});
            return b
                .followUp({ content: r.liked ? `❤️ Tu aimes **${d.name}**.` : "💔 J'aime retiré.", flags: EPHEMERAL })
                .catch(() => {});
        }

        if (b.user.id !== viewer) {
            return b
                .reply({ content: "❌ Ouvre ta propre `/dessin galerie` pour naviguer.", flags: EPHEMERAL })
                .catch(() => {});
        }

        if (action === "prev" || action === "next") {
            index = (index + (action === "next" ? 1 : -1) + list.length) % list.length;
            confirmDelete = false;
            return b.update(view()).catch(() => {});
        }
        if (!own) return;

        if (action === "edit") {
            confirmDelete = false;
            return runAtelier(b, economy, viewer, economy.drawing.getDrawing(d.id)).catch(() => {});
        }
        if (action === "delete") {
            if (!confirmDelete) {
                confirmDelete = true;
                return b.update(view()).catch(() => {});
            }
            confirmDelete = false;
            economy.drawing.deleteDrawing(viewer, d.id);
            list = economy.drawing.getDrawings(viewer);
            if (!list.length) {
                collector.stop("empty");
                return b
                    .update({
                        content: "🗑️ Œuvre supprimée. Ta galerie est vide.",
                        embeds: [],
                        files: [],
                        attachments: [],
                        components: []
                    })
                    .catch(() => {});
            }
            index = Math.min(index, list.length - 1);
            return b.update(view(`🗑️ **${d.name}** a été supprimée.`)).catch(() => {});
        }
    });
    collector.on("end", (_, reason) => {
        if (reason !== "empty") interaction.editReply({ components: [] }).catch(() => {});
    });
}

/*
==================================================
DESSINE ET DEVINE (à deux)
==================================================
*/

function publicDrawing(state) {
    return new AttachmentBuilder(renderEditor(state, { showGuides: false }), { name: "dessin.png" });
}

async function invite(interaction, opponent) {
    const res = await interaction.reply({
        content: `${opponent}, ${interaction.user} te propose une partie de **🎨 Dessine et devine** !`,
        embeds: [
            new EmbedBuilder()
                .setTitle("🎨 Dessine et devine")
                .setColor("Blurple")
                .setDescription(
                    `**${DUEL.ROUNDS} manches**, chacun dessine à son tour un mot secret que l'autre doit deviner ` +
                        `en l'écrivant dans le salon.\n\n` +
                        `⏳ ${DUEL.ROUND_TIME / 1000} s par manche · une lettre dévoilée à mi-temps\n` +
                        `🏅 ${DUEL.BASE_POINTS} points + 1 par seconde restante\n` +
                        `💰 ${DUEL.MONEY_PER_POINT} $ par point pour chacun (1 fois par heure)\n\n` +
                        `_Vous jouez **ensemble** : faites le meilleur score possible !_`
                )
        ],
        components: [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId("duel:accept")
                    .setLabel("Jouer")
                    .setEmoji("✅")
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId("duel:decline")
                    .setLabel("Refuser")
                    .setEmoji("✖️")
                    .setStyle(ButtonStyle.Danger)
            )
        ],
        allowedMentions: { users: [opponent.id] },
        withResponse: true
    });
    const message = res.resource.message;
    const click = await message
        .awaitMessageComponent({
            componentType: ComponentType.Button,
            filter: (b) => {
                if (b.user.id === opponent.id) return true;
                if (b.user.id === interaction.user.id && b.customId === "duel:decline") return true;
                b.reply({ content: "❌ Cette invitation ne t'est pas destinée.", flags: EPHEMERAL }).catch(() => {});
                return false;
            },
            time: DUEL.INVITE_TIME
        })
        .catch(() => null);
    return { message, click };
}

async function playRound(ctx, r) {
    const { interaction, players, used } = ctx;
    const drawer = players[r % 2];
    const guesser = players[(r + 1) % 2];
    const entry = pick(WORD_LIST.filter((w) => !used.has(w.word)));
    used.add(entry.word);

    const state = createCanvasState();
    const letters = letterIndexes(entry.word);
    const revealed = new Set();
    const startedAt = Date.now();
    const endsAt = startedAt + DUEL.ROUND_TIME;
    let finished = false;
    let editorOpener = null;
    let web = null; // page de dessin à la main du dessinateur

    // Pinceau privé : le mot n'est visible que par le dessinateur
    const editorView = () =>
        editorPayload(state, {
            prefix: "pinceau",
            title: `🤫 Ton mot : ${entry.word.toUpperCase()}`,
            text: `${entry.category} · fais-le deviner à ${guesser.username} ! (pas de lettres ni de chiffres 😉)`,
            color: "Green",
            extra: web ? [handButton(web)] : [],
            web: Boolean(web)
        });
    const refreshEditor = throttle(() => {
        if (!finished) editorOpener?.editReply(editorView()).catch(() => {});
    }, 1500);

    const header = `🎨 Dessine et devine — Manche ${r + 1}/${DUEL.ROUNDS}`;
    const publicView = () => ({
        content: null,
        embeds: [
            new EmbedBuilder()
                .setTitle(header)
                .setColor("Blurple")
                .setDescription(
                    `✏️ **Dessine :** ${drawer}\n🔎 **Devine :** ${guesser} — écris tes propositions dans le salon\n\n` +
                        `**Mot :** \`${wordHint(entry.word, revealed)}\` · ${entry.category}\n` +
                        `⏳ Fin ${ts(endsAt)} · 🏅 Score de l'équipe : **${ctx.score}**`
                )
                .setImage("attachment://dessin.png")
        ],
        files: [publicDrawing(state)],
        attachments: [],
        components: [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId("duel:open")
                    .setLabel("Ouvrir mon pinceau")
                    .setEmoji("🎨")
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId("duel:skip")
                    .setLabel("Passer le mot")
                    .setEmoji("⏭️")
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId("duel:stop")
                    .setLabel("Arrêter")
                    .setEmoji("🛑")
                    .setStyle(ButtonStyle.Danger)
            )
        ],
        allowedMentions: NO_PINGS
    });

    // Mise à jour de l'image publique, au plus toutes les 1,5 s
    let lastRefresh = 0;
    let refreshTimer = null;
    const refresh = () => {
        if (finished || refreshTimer) return;
        refreshTimer = setTimeout(
            () => {
                refreshTimer = null;
                if (finished) return;
                lastRefresh = Date.now();
                interaction.editReply(publicView()).catch(() => {});
            },
            Math.max(0, 1500 - (Date.now() - lastRefresh))
        );
    };

    await interaction.editReply(publicView()).catch(() => {});
    lastRefresh = Date.now();

    const outcome = await new Promise((resolve) => {
        const end = (result) => {
            if (finished) return;
            finished = true;
            clearTimeout(refreshTimer);
            clearTimeout(hintTimer);
            clearTimeout(timer);
            buttons.stop();
            guesses.stop();
            for (const c of editors) c.stop();
            resolve(result);
        };
        const editors = [];

        const timer = setTimeout(() => end({ type: "time" }), DUEL.ROUND_TIME);
        const hintTimer = setTimeout(() => {
            const hidden = letters.filter((i) => !revealed.has(i));
            if (hidden.length > 1) revealed.add(pick(hidden));
            refresh();
        }, DUEL.ROUND_TIME * DUEL.HINT_AT);

        const buttons = ctx.message.createMessageComponentCollector({ componentType: ComponentType.Button });
        buttons.on("collect", async (b) => {
            const isPlayer = players.some((p) => p.id === b.user.id);
            if (!isPlayer)
                return b
                    .reply({ content: "❌ Tu ne participes pas à cette partie.", flags: EPHEMERAL })
                    .catch(() => {});

            if (b.customId === "duel:stop") {
                await b.deferUpdate().catch(() => {});
                return end({ type: "stop", by: b.user });
            }
            if (b.user.id !== drawer.id) {
                return b
                    .reply({ content: "❌ C'est à ton partenaire de dessiner, toi tu devines !", flags: EPHEMERAL })
                    .catch(() => {});
            }
            if (b.customId === "duel:skip") {
                await b.deferUpdate().catch(() => {});
                return end({ type: "skip" });
            }
            if (b.customId !== "duel:open") return;

            // Page de dessin à la main, une seule par manche ; l'image publique suit les traits
            if (!web && webDrawingEnabled()) {
                web = openSession({
                    userId: drawer.id,
                    title: `🤫 Ton mot : ${entry.word.toUpperCase()}`,
                    subtitle: `${entry.category} · fais-le deviner à ${guesser.username} ! (pas de lettres ni de chiffres)`,
                    pixels: () => serialize(state),
                    ttl: Math.max(1000, endsAt - Date.now()),
                    onChange: (pixels) => {
                        if (finished || !replacePixels(state, pixels)) return;
                        refresh();
                        refreshEditor();
                    }
                });
            }
            const res = await b.reply({ ...editorView(), flags: EPHEMERAL, withResponse: true }).catch(() => null);
            if (!res) return;
            editorOpener = b;
            const editor = res.resource.message.createMessageComponentCollector({
                time: Math.max(1000, endsAt - Date.now())
            });
            editors.push(editor);
            if (finished) editor.stop();
            editor.on("collect", (click) => {
                if (finished || !handleEditorClick(state, click, "pinceau")) return click.deferUpdate().catch(() => {});
                click.update(editorView()).catch(() => {});
                refresh();
            });
        });

        const guesses = interaction.channel.createMessageCollector({
            filter: (m) => m.author.id === guesser.id || m.author.id === drawer.id,
            time: DUEL.ROUND_TIME
        });
        guesses.on("collect", (m) => {
            if (finished) return;
            const verdict = checkGuess(m.content, entry.word);
            if (m.author.id === drawer.id) {
                // Le dessinateur ne doit pas écrire le mot
                if (verdict !== "wrong") end({ type: "cheat" });
                return;
            }
            if (verdict === "exact") return end({ type: "found", at: Date.now(), message: m });
            m.react(verdict === "close" ? "🔥" : "❌").catch(() => {});
        });
    });

    closeSession(web);
    if (editorOpener) {
        editorOpener
            .editReply({ content: "⏹️ Manche terminée.", embeds: [], files: [], attachments: [], components: [] })
            .catch(() => {});
    }
    if (outcome.message) outcome.message.react("✅").catch(() => {});

    const seconds = outcome.type === "found" ? Math.round((outcome.at - startedAt) / 1000) : null;
    const points = outcome.type === "found" ? roundPoints(endsAt - outcome.at) : 0;
    ctx.score += points;
    if (outcome.type === "found") ctx.guesses.set(guesser.id, (ctx.guesses.get(guesser.id) || 0) + 1);

    const word = `**${entry.word}**`;
    const text = {
        found: `✅ ${guesser} a trouvé ${word} en **${seconds} s** ! **+${points} points**`,
        time: `⌛ Temps écoulé ! C'était ${word}.`,
        skip: `⏭️ ${drawer} a passé le mot ${word}.`,
        cheat: `🚫 ${drawer} a écrit le mot dans le salon : manche annulée (c'était ${word}).`,
        stop: `🛑 Partie arrêtée par ${outcome.by}. C'était ${word}.`
    }[outcome.type];

    ctx.history.push({
        drawer,
        guesser,
        word: entry.word,
        found: outcome.type === "found",
        seconds,
        points,
        pixels: serialize(state)
    });

    if (outcome.type !== "stop") {
        await interaction
            .editReply({
                content: null,
                embeds: [
                    new EmbedBuilder()
                        .setTitle(header)
                        .setColor(outcome.type === "found" ? "Green" : "Orange")
                        .setDescription(`${text}\n\n🏅 Score de l'équipe : **${ctx.score}**`)
                        .setImage("attachment://dessin.png")
                ],
                files: [
                    new AttachmentBuilder(
                        renderArtwork(serialize(state), { title: entry.word, author: `par ${drawer.username}` }),
                        { name: "dessin.png" }
                    )
                ],
                attachments: [],
                components: [],
                allowedMentions: NO_PINGS
            })
            .catch(() => {});
        if (r < DUEL.ROUNDS - 1) await sleep(5000);
    }
    return outcome.type !== "stop";
}

async function duel(interaction, economy) {
    const me = interaction.user;
    const opponent = interaction.options.getUser("partenaire");

    if (!interaction.channel) return interaction.reply({ content: "❌ Commande indisponible ici.", flags: EPHEMERAL });
    if (opponent.bot || opponent.id === me.id) {
        return interaction.reply({ content: "❌ Choisis un autre joueur (pas un bot, pas toi).", flags: EPHEMERAL });
    }
    if (!lockUser(me.id)) return interaction.reply({ content: "❌ Tu es déjà dans un mini-jeu.", flags: EPHEMERAL });

    let opponentLocked = false;
    try {
        const { message, click } = await invite(interaction, opponent);
        const closed = (text) =>
            interaction
                .editReply({ content: text, embeds: [], components: [], allowedMentions: NO_PINGS })
                .catch(() => {});
        if (!click) return closed(`⌛ ${opponent} n'a pas répondu à temps.`);
        if (click.customId === "duel:decline") {
            await click.deferUpdate().catch(() => {});
            return closed(click.user.id === me.id ? "✖️ Invitation annulée." : `✖️ ${opponent} a refusé la partie.`);
        }
        if (!lockUser(opponent.id)) {
            return click.reply({ content: "❌ Tu es déjà dans un mini-jeu.", flags: EPHEMERAL }).catch(() => {});
        }
        opponentLocked = true;
        await click.deferUpdate().catch(() => {});

        const ctx = {
            interaction,
            message,
            players: [me, opponent],
            used: new Set(),
            score: 0,
            history: [],
            guesses: new Map()
        };
        for (let r = 0; r < DUEL.ROUNDS; r++) {
            if (!(await playRound(ctx, r))) break;
        }
        await finishDuel(interaction, economy, ctx);
    } finally {
        unlockUser(me.id);
        if (opponentLocked) unlockUser(opponent.id);
    }
}

async function finishDuel(interaction, economy, ctx) {
    const { players, score, history } = ctx;
    const records = players.map((p) => economy.getUser(p.id).drawBest);
    economy.drawing.recordDrawGame(
        players.map((p) => ({ userId: p.id, guesses: ctx.guesses.get(p.id) || 0 })),
        score
    );

    const rewards = players.map((p) => {
        if (score <= 0) return `${p} : pas de points, pas de récompense`;
        const wait = economy.tryCooldown(p.id, "lastDrawReward", DUEL.REWARD_COOLDOWN);
        if (wait > 0) return `${p} : déjà récompensé, prochaine récompense dans ${duration(wait)}`;
        const gain = score * DUEL.MONEY_PER_POINT;
        economy.addMoney(p.id, gain);
        return `${p} : **+${money(gain)}**`;
    });

    const lines = history.map(
        (h, i) =>
            `**${i + 1}.** ✏️ ${h.drawer.username} → 🔎 ${h.guesser.username} : **${h.word}** ` +
            (h.found ? `✅ ${h.seconds} s (+${h.points})` : "❌")
    );
    const record = players.filter((p, i) => score > records[i]);
    const notices = players
        .map((p) => {
            const t = newTitlesText(syncTitles(economy, p.id));
            return t && `${p} ${t}`;
        })
        .filter(Boolean);

    const found = history.filter((h) => h.found).length;
    await interaction
        .editReply({
            content: notices.join("\n") || null,
            embeds: [
                new EmbedBuilder()
                    .setTitle("🎨 Dessine et devine — Résultat")
                    .setColor(found === history.length && found > 0 ? "Gold" : found ? "Green" : "Red")
                    .setDescription(
                        `${players[0]} & ${players[1]}\n\n` +
                            `🏅 **Score de l'équipe : ${score}** · ${found}/${history.length} mots trouvés` +
                            (record.length && score > 0 ? `\n🏆 Nouveau record pour ${record.join(" et ")} !` : "")
                    )
                    .addFields(
                        { name: "📝 Manches", value: lines.join("\n") || "_Aucune manche jouée._" },
                        { name: "💰 Récompenses", value: rewards.join("\n") }
                    )
                    .setFooter({ text: "Rejouez avec /dessin duo · vos dessins ne sont pas enregistrés" })
            ],
            files: [],
            attachments: [],
            components: [],
            allowedMentions: NO_PINGS
        })
        .catch(() => {});
}

/*
==================================================
CLASSEMENT
==================================================
*/

async function ranking(interaction, economy) {
    const artists = economy.drawing.topArtists(10);
    const duos = economy.drawing.topDrawScores(10);
    const medal = (i) => MEDALS[i] || `**${i + 1}.**`;
    return interaction.reply({
        embeds: [
            new EmbedBuilder()
                .setTitle("🎨 Classement du dessin")
                .setColor("DarkGold")
                .addFields(
                    {
                        name: "❤️ Artistes les plus aimés",
                        value: artists.length
                            ? artists
                                  .map((a, i) => `${medal(i)} <@${a.userId}> — **${a.likes}** ❤️ · ${a.works} œuvre(s)`)
                                  .join("\n")
                            : "_Personne n'a encore exposé._"
                    },
                    {
                        name: "🏅 Meilleurs scores à « Dessine et devine »",
                        value: duos.length
                            ? duos
                                  .map(
                                      (d, i) =>
                                          `${medal(i)} <@${d.userId}> — **${d.drawBest}** pts · ${d.drawGuesses} mots devinés`
                                  )
                                  .join("\n")
                            : "_Aucune partie jouée._"
                    }
                )
        ],
        allowedMentions: NO_PINGS
    });
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("dessin")
        .setDescription("Dessine tes œuvres ou joue à « Dessine et devine »")
        .addSubcommand((s) => s.setName("atelier").setDescription("Dessine une nouvelle œuvre avec des boutons"))
        .addSubcommand((s) =>
            s
                .setName("galerie")
                .setDescription("Les œuvres d'un joueur (modifier, supprimer, aimer)")
                .addUserOption((o) => o.setName("joueur").setDescription("Le joueur (toi par défaut)"))
        )
        .addSubcommand((s) =>
            s
                .setName("duo")
                .setDescription("Dessine et devine à deux : l'un dessine un mot, l'autre devine")
                .addUserOption((o) => o.setName("partenaire").setDescription("Ton partenaire").setRequired(true))
        )
        .addSubcommand((s) =>
            s.setName("classement").setDescription("Les artistes les plus aimés et les meilleurs duos")
        ),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const sub = interaction.options.getSubcommand();
        if (sub === "galerie") return gallery(interaction, economy);
        if (sub === "duo") return duel(interaction, economy);
        if (sub === "classement") return ranking(interaction, economy);
        return runAtelier(interaction, economy, interaction.user.id);
    }
};
