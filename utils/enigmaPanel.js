const { ActionRowBuilder, AttachmentBuilder, ButtonStyle, Events } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL } = require("./helpers");
const { btn } = require("./panelUi");
const { loadPack, openLock, tryLock } = require("./enigma");
const { cardSheet } = require("./cardRender");
const { UNIQUE_CARD, cardOf } = require("./collection");
const { syncTitles, newTitlesText } = require("./titles");
const { MAX_TRIES } = require("./db/enigma");
const { canPost, getEventChannel } = require("./randomEvents");
const { getRules } = require("./abyss");

/*
==================================================
/enigme : affichage, réponses, murmures et message d'appel
Tout ce que voit un joueur est privé, sauf la dalle qu'il montre exprès.
==================================================
*/

const DAY = 24 * 60 * 60 * 1000;
const HINT_EVERY = 3 * DAY;
const HERALD_EVERY = 7 * DAY;
const HERALD_CHECK = 10 * 60 * 1000;
const MEMORY = 8; // dernières commandes retenues par joueur
const NO_PINGS = { parse: [] };

const row = (...components) => new ActionRowBuilder().addComponents(components);
const attach = (files = []) => files.map((f) => new AttachmentBuilder(Buffer.from(f.data, "base64"), { name: f.name }));
const dark = (text) => new EmbedBuilder().setTitle("🗝️").setColor("#1b1530").setDescription(text);

// Contenu d'une étape déjà atteinte
function stageOf(economy, stage, pack = loadPack()) {
    if (stage === 1) return pack.first;
    return openLock(pack.locks[stage - 2], economy.enigma.opened(stage).key);
}

function hintsText({ hints = [] }, openedAt, now) {
    const count = Math.min(hints.length, Math.floor((now - openedAt) / HINT_EVERY));
    return hints
        .slice(0, count)
        .map((hint) => `\n\n🕯️ *${hint}*`)
        .join("");
}

function enigmaView(economy, userId, { now = Date.now(), pack = loadPack() } = {}) {
    const player = economy.enigma.join(userId, now);
    const stage = stageOf(economy, player.stage, pack);
    const found = stage.found?.length ? `\n\n-# Mots trouvés : ${stage.found.join(" · ")}` : "";
    // La deuxième énigme, pour ceux qui ont fini celle-ci
    const below = player.finishedAt && getRules() ? "\n\n-# Sous la dernière porte, il y a un trou. /abime" : "";
    const hints = hintsText(stage, economy.enigma.opened(player.stage).openedAt, now);
    const embed = dark(stage.text + hints + found + below);
    if (!player.finishedAt) {
        embed.setFooter({ text: `Porte ${player.stage} sur ${pack.locks.length} · réponds avec /enigme reponse:` });
    }
    const components = stage.shards ? [row(btn("enigme:montrer", "Montrer la dalle", ButtonStyle.Secondary))] : [];
    return { embeds: [embed], files: attach(stage.files), components };
}

/* ---------- Réponse ---------- */

async function answer(interaction, value, pack = loadPack()) {
    const { client, user } = interaction;
    const { economy } = client;
    const player = economy.enigma.join(user.id);
    await interaction.deferReply({ flags: EPHEMERAL });
    if (player.finishedAt) return interaction.editReply("🗝️ Tu as déjà ouvert toutes les portes.");
    if (!economy.enigma.useTry(user.id)) {
        return interaction.editReply(`⏳ Le silence… ${MAX_TRIES} essais par heure, pas un de plus.`);
    }
    const key = await tryLock(pack.locks[player.stage - 1], value);
    if (!key) return interaction.editReply("🚪 Rien ne bouge.");
    const result = economy.enigma.advance(user.id, player.stage, key, { last: player.stage === pack.locks.length });
    if (result.status === "late") return interaction.editReply("🚪 Cette porte est déjà ouverte.");
    // La carte est déjà donnée : l'annonce part même si cette réponse échoue
    await interaction
        .editReply({ content: "🔓 Quelque chose s'ouvre.", ...enigmaView(economy, user.id, { pack }) })
        .catch((err) => console.error("❌ Énigme (réponse) :", err.message));
    if (result.finished) await celebrate(interaction, result.first);
}

async function celebrate(interaction, first) {
    const { client, user } = interaction;
    const titles = newTitlesText(syncTitles(client.economy, user.id));
    const text = first
        ? `🗝️ **La dernière porte s'est ouverte.** ${user} est la première personne à résoudre l'Énigme, et reçoit une carte qui n'existe qu'en un seul exemplaire !`
        : `🗝️ ${user} a résolu l'Énigme !`;
    const files = first ? [new AttachmentBuilder(await cardSheet([cardOf(UNIQUE_CARD)]), { name: "carte.png" })] : [];
    await interaction.followUp({ content: titles ? `${text}\n${titles}` : text, files, allowedMentions: NO_PINGS });
}

/* ---------- Murmures : des indices dans les autres commandes ---------- */

const recent = new Map(); // joueur -> ses dernières commandes

// Appelé avant chaque commande : certaines durent, l'ordre serait faux après
function remember({ user, commandName }) {
    if (commandName === "enigme") return [];
    const last = [...(recent.get(user.id) ?? []), commandName].slice(-MEMORY);
    recent.set(user.id, last);
    return last;
}

// Appelé après chaque commande réussie ; last : ce que remember a renvoyé
async function whisper(interaction, last, pack = loadPack()) {
    const { economy } = interaction.client;
    const player = last.length ? economy.enigma.get(interaction.user.id) : null;
    if (!player || player.finishedAt) return;
    const { whispers = [] } = stageOf(economy, player.stage, pack);
    const heard = whispers.find((w) => w.path.every((name, i) => last[last.length - w.path.length + i] === name));
    if (!heard) return;
    const message = { embeds: [dark(heard.text)], files: attach(heard.files), flags: EPHEMERAL };
    if (interaction.replied || interaction.deferred) await interaction.followUp(message);
    else await interaction.reply(message);
}

/* ---------- La dalle : chaque personne y voit un autre morceau ---------- */

const SLAB_WAIT = 60 * 1000;
const lastSlab = new Map(); // joueur -> dernière dalle montrée
const viewers = new Map(); // message -> joueurs, dans l'ordre d'arrivée

async function onButton(interaction, pack = loadPack()) {
    const { economy } = interaction.client;
    const [, action, number] = interaction.customId.split(":");
    if (action === "montrer") {
        const player = economy.enigma.get(interaction.user.id);
        const { shards } = player ? stageOf(economy, player.stage, pack) : {};
        if (!shards) return interaction.reply({ content: "🚪 Cette dalle n'est plus là.", flags: EPHEMERAL });
        if (Date.now() - (lastSlab.get(interaction.user.id) ?? 0) < SLAB_WAIT) {
            return interaction.reply({ content: "⏳ Tu viens de la montrer. Attends une minute.", flags: EPHEMERAL });
        }
        lastSlab.set(interaction.user.id, Date.now());
        return interaction.reply({
            embeds: [
                dark(
                    `${interaction.user} dépose une dalle brisée.\nChacun y voit autre chose. Il faut ${shards.length} regards.`
                )
            ],
            components: [
                row(btn(`enigme:regarder:${player.stage}`, "Regarder", ButtonStyle.Secondary, { emoji: "👁️" }))
            ],
            allowedMentions: NO_PINGS
        });
    }
    const { shards } = stageOf(economy, Number(number), pack);
    const seen = viewers.get(interaction.message.id) ?? [];
    const list = seen.includes(interaction.user.id) ? seen : [...seen, interaction.user.id];
    viewers.set(interaction.message.id, list);
    const shard = shards[list.indexOf(interaction.user.id) % shards.length];
    return interaction.reply({ embeds: [dark(shard)], flags: EPHEMERAL });
}

/* ---------- Message d'appel ---------- */

// Dans le salon des événements, une fois par semaine tant que personne n'a terminé
async function herald(client, economy, now = Date.now(), pack = loadPack()) {
    if (economy.enigma.winner()) return;
    for (const guild of client.guilds.cache.values()) {
        const channel = guild.channels.cache.get(getEventChannel(economy, guild.id) ?? "");
        const setting = `enigma.herald.${guild.id}`;
        if (!canPost(channel) || now - Number(economy.getSetting(setting) || 0) < HERALD_EVERY) continue;
        economy.setSetting(setting, String(now));
        await channel
            .send({ embeds: [dark(pack.first.herald)], allowedMentions: NO_PINGS })
            .catch((err) => console.error("❌ Énigme (appel) :", err.message));
    }
}

function startEnigma(client, economy) {
    const check = () => herald(client, economy).catch((err) => console.error("❌ Énigme (appel) :", err));
    setInterval(check, HERALD_CHECK).unref();
    client.on(Events.InteractionCreate, (interaction) => {
        if (!interaction.isButton() || !interaction.customId.startsWith("enigme:")) return;
        onButton(interaction).catch((err) => console.error("❌ Énigme (bouton) :", err));
    });
}

module.exports = { enigmaView, answer, remember, whisper, onButton, herald, startEnigma };
