const { AttachmentBuilder, Events } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL } = require("./helpers");
const { getRules } = require("./abyss");
const { cardGif } = require("./cardAnimation");
const { UNIQUE_CARDS_BY_RIDDLE, cardOf } = require("./collection");
const { syncTitles, newTitlesText } = require("./titles");
const { MAX_TRIES } = require("./db/abyss");

/*
==================================================
/abime : la partie publique de la deuxième énigme
Les portes elles-mêmes sont dans le paquet chiffré (voir abyss.js). Règles :
- doors : nombre de portes ; ending : texte de fin
- view(ctx) -> { text, files?, components? } ; hints(ctx) -> [indices]
- check(ctx, réponse) -> "open" | { trap: texte } | null
- before(interaction, economy) puis after(ctx) -> [messages privés]
- button(interaction, contextOf)
==================================================
*/

const DAY = 24 * 60 * 60 * 1000;
const HINT_EVERY = 7 * DAY;
const NO_PINGS = { parse: [] };

const dark = (text) => new EmbedBuilder().setTitle("🕳️").setColor("#050409").setDescription(text);
const attach = (files = []) => files.map((f) => new AttachmentBuilder(f.data, { name: f.name }));

// Ce que les règles savent d'un joueur ; null s'il n'est pas dans l'Abîme
function contextOf(economy, userId, now = Date.now()) {
    const player = economy.abyss.get(userId);
    if (!player) return null;
    const setVars = (vars) => economy.abyss.setVars(userId, player.stage, vars);
    return { ...{ economy, userId, now, setVars }, stage: player.stage, vars: player.vars, player };
}

function closedText(economy, userId, rules) {
    if (!rules) return "Il n'y a rien ici. Pas encore.";
    if (!economy.enigma.get(userId)?.finishedAt) return "Il te manque une clef.\n-# /enigme";
    return null;
}

async function abyssView(economy, userId, { now = Date.now(), rules = getRules() } = {}) {
    const closed = closedText(economy, userId, rules);
    if (closed) return { embeds: [dark(closed)] };
    economy.abyss.join(userId, now);
    const ctx = contextOf(economy, userId, now);
    if (ctx.player.finishedAt) return { embeds: [dark(rules.ending)] };
    const view = await rules.view(ctx);
    const known = Math.floor((now - ctx.player.stageAt) / HINT_EVERY);
    const hints = rules
        .hints(ctx)
        .slice(0, known)
        .map((hint) => `\n\n🕯️ *${hint}*`)
        .join("");
    const embed = dark(view.text + hints).setFooter({
        text: `${ctx.stage} / ${rules.doors} · /abime reponse:`
    });
    return { embeds: [embed], files: attach(view.files), components: view.components ?? [] };
}

/* ---------- Réponse ---------- */

async function answer(interaction, value, { rules = getRules(), now = Date.now() } = {}) {
    const { client, user } = interaction;
    const { economy } = client;
    await interaction.deferReply({ flags: EPHEMERAL });
    if (closedText(economy, user.id, rules)) {
        return interaction.editReply(await abyssView(economy, user.id, { rules, now }));
    }
    economy.abyss.join(user.id, now);
    const ctx = contextOf(economy, user.id, now);
    if (ctx.player.finishedAt) return interaction.editReply("🕳️ Tu en es déjà sorti.");
    if (!economy.abyss.useTry(user.id, now)) {
        return interaction.editReply(`⏳ ${MAX_TRIES} essais par heure. Réfléchis.`);
    }
    const verdict = rules.check(ctx, value);
    if (verdict !== "open") return interaction.editReply(verdict?.trap ?? "🕳️ Le noir ne répond pas.");
    const result = economy.abyss.advance(user.id, ctx.stage, { last: ctx.stage === rules.doors, now });
    if (result.status === "late") return interaction.editReply("🕳️ Tu es déjà passé par là.");
    // La carte est déjà donnée : l'annonce part même si cette réponse échoue
    await abyssView(economy, user.id, { rules, now })
        .then((view) => interaction.editReply({ content: "🕯️ Tu descends. Garde ce que tu as trouvé.", ...view }))
        .catch((err) => console.error("❌ Abîme (réponse) :", err.message));
    if (result.finished) await celebrate(interaction, result.first);
}

async function celebrate(interaction, first) {
    const { client, user } = interaction;
    const titles = newTitlesText(syncTitles(client.economy, user.id));
    const text = first
        ? `🕳️ **Quelqu'un est remonté de l'Abîme.** ${user} est la première personne à en sortir, et reçoit une carte qui n'existe qu'en un seul exemplaire !`
        : `🕳️ ${user} est sorti de l'Abîme !`;
    const gif = first && (await cardGif(cardOf(UNIQUE_CARDS_BY_RIDDLE.abime)).catch(() => null));
    const files = gif ? [new AttachmentBuilder(gif, { name: "carte.gif" })] : [];
    await interaction.followUp({ content: titles ? `${text}\n${titles}` : text, files, allowedMentions: NO_PINGS });
}

/* ---------- Ce qui se passe dans les autres commandes ---------- */

// Appelé avant chaque commande : note ce que les règles voudront comparer après
function before(interaction, rules = getRules()) {
    return rules?.before(interaction, interaction.client.economy) ?? null;
}

// Appelé après chaque commande réussie
async function after(interaction, noted, { rules = getRules(), now = Date.now() } = {}) {
    if (!rules) return;
    const { economy } = interaction.client;
    const messages = rules.after(interaction, noted, (userId) => contextOf(economy, userId, now));
    for (const { text, files } of messages) {
        const message = { embeds: [dark(text)], files: attach(files), flags: EPHEMERAL };
        if (interaction.replied || interaction.deferred) await interaction.followUp(message);
        else await interaction.reply(message);
    }
}

function startAbyss(client, economy) {
    if (getRules()) console.log("🕳️ Abîme ouvert");
    client.on(Events.InteractionCreate, (interaction) => {
        if (!interaction.isButton() || !interaction.customId.startsWith("abime:")) return;
        const rules = getRules();
        if (!rules) return;
        rules
            .button(interaction, (userId) => contextOf(economy, userId))
            .catch((err) => console.error("❌ Abîme (bouton) :", err));
    });
}

module.exports = { abyssView, answer, before, after, contextOf, startAbyss };
