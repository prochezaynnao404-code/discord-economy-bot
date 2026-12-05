const { createCanvas } = require("@napi-rs/canvas");
const { AttachmentBuilder } = require("discord.js");

const { plainText } = require("./fonts");
const { drawAvatar, background, fit } = require("./levelRender");

/*
==================================================
ARRIVÉES ET DÉPARTS
- Un salon, un message et une image (activable) pour chaque type
- Variables dans le message : {membre} {nom} {serveur} {nombre}
- Rôle donné automatiquement aux nouveaux membres
Réglages stockés par serveur dans la table settings.
==================================================
*/

const KINDS = {
    arrivee: {
        label: "Arrivées",
        emoji: "👋",
        title: "BIENVENUE",
        accent: "#43c59e",
        defaultMessage: "👋 Bienvenue {membre} sur **{serveur}** ! Nous sommes maintenant **{nombre}** membres.",
        ping: true
    },
    depart: {
        label: "Départs",
        emoji: "🚪",
        title: "AU REVOIR",
        accent: "#f2545b",
        defaultMessage: "😢 **{nom}** a quitté le serveur. Nous ne sommes plus que **{nombre}** membres.",
        ping: false
    }
};

const MESSAGE_MAX = 1000;

const key = (kind, guildId, field) => `welcome.${kind}.${guildId}.${field}`;
const roleKey = (guildId) => `welcome.role.${guildId}`;

function getConfig(economy, guildId, kind) {
    return {
        channelId: economy.getSetting(key(kind, guildId, "channel")) || null,
        message: economy.getSetting(key(kind, guildId, "message")) || KINDS[kind].defaultMessage,
        customMessage: Boolean(economy.getSetting(key(kind, guildId, "message"))),
        image: economy.getSetting(key(kind, guildId, "image")) !== "0"
    };
}

// message : null = garder, "" = revenir au message par défaut
function setConfig(economy, guildId, kind, { channelId, message, image }) {
    if (channelId !== undefined) economy.setSetting(key(kind, guildId, "channel"), channelId || "");
    if (message !== undefined && message !== null) economy.setSetting(key(kind, guildId, "message"), message);
    if (image !== undefined && image !== null) economy.setSetting(key(kind, guildId, "image"), image ? "1" : "0");
}

const getAutoRole = (economy, guildId) => economy.getSetting(roleKey(guildId)) || null;
const setAutoRole = (economy, guildId, roleId) => economy.setSetting(roleKey(guildId), roleId || "");

const ordinal = (n) => (n === 1 ? "1er" : `${n}e`);

// Remplace les variables ; « \\n » tapé dans la commande devient un retour à la ligne
function formatMessage(template, { mention, name, guildName, count }) {
    return String(template)
        .replace(/\\n/g, "\n")
        .replace(/\{membre\}/gi, mention)
        .replace(/\{nom\}/gi, name)
        .replace(/\{serveur\}/gi, guildName)
        .replace(/\{nombre\}/gi, count.toLocaleString("fr-FR"))
        .replace(/\{rang\}/gi, ordinal(count));
}

async function welcomeCard({ kind, name: rawName, avatarURL, guildName, count }) {
    const info = KINDS[kind];
    const name = plainText(rawName) || "?";
    const W = 900;
    const H = 300;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    background(ctx, W, H, info.accent);

    await drawAvatar(ctx, avatarURL, name, 150, 158, 90, info.accent);
    if (kind === "depart") {
        // Avatar grisé pour un départ
        ctx.save();
        ctx.beginPath();
        ctx.arc(150, 158, 90, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(15, 23, 42, 0.45)";
        ctx.fill();
        ctx.restore();
    }

    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = info.accent;
    ctx.font = "30px DejaVuBold";
    ctx.fillText(info.title, 285, 95);

    ctx.fillStyle = "white";
    ctx.font = "42px DejaVuBold";
    ctx.fillText(fit(ctx, name, W - 285 - 50), 285, 150);

    ctx.fillStyle = "#b8c1cc";
    ctx.font = "24px DejaVu";
    const server = fit(ctx, plainText(guildName) || "le serveur", W - 285 - 50);
    ctx.fillText(kind === "arrivee" ? `vient d'arriver sur ${server}` : `a quitté ${server}`, 285, 195);

    ctx.fillStyle = "#8a94a6";
    ctx.font = "22px DejaVu";
    ctx.fillText(
        kind === "arrivee"
            ? `${ordinal(count)} membre`
            : `Il reste ${count.toLocaleString("fr-FR").replace(/\s/g, " ")} membres`,
        285,
        240
    );

    return new AttachmentBuilder(await canvas.encode("png"), { name: `${kind}.png` });
}

// Construit le message (texte + image) pour un membre
async function buildGreeting(economy, member, kind) {
    const config = getConfig(economy, member.guild.id, kind);
    const user = member.user;
    const name = member.displayName || user.globalName || user.username;
    const count = member.guild.memberCount ?? 0;
    const payload = {
        content: formatMessage(config.message, {
            mention: kind === "arrivee" ? `${user}` : `**${name}**`,
            name,
            guildName: member.guild.name,
            count
        }).slice(0, 2000),
        allowedMentions: KINDS[kind].ping ? { users: [user.id] } : { parse: [] }
    };
    if (config.image) {
        payload.files = [
            await welcomeCard({
                kind,
                name,
                avatarURL: user.displayAvatarURL({ extension: "png", forceStatic: true, size: 256 }),
                guildName: member.guild.name,
                count
            })
        ];
    }
    return payload;
}

// Salon configuré, utilisable par le bot ? Renvoie le salon ou null
function greetingChannel(guild, channelId) {
    const channel = channelId ? guild.channels.cache.get(channelId) : null;
    if (!channel?.isTextBased?.()) return null;
    const me = guild.members.me;
    if (me && !channel.permissionsFor(me)?.has(["ViewChannel", "SendMessages", "AttachFiles"])) return null;
    return channel;
}

async function sendGreeting(economy, member, kind) {
    const { channelId } = getConfig(economy, member.guild.id, kind);
    const channel = greetingChannel(member.guild, channelId);
    if (!channel) return false;
    await channel.send(await buildGreeting(economy, member, kind));
    return true;
}

async function giveAutoRole(economy, member) {
    const roleId = getAutoRole(economy, member.guild.id);
    if (!roleId) return;
    const role = member.guild.roles.cache.get(roleId);
    if (!role || !role.editable) return;
    await member.roles.add(role, "Rôle d'arrivée automatique");
}

function startWelcome(client, economy) {
    client.on("guildMemberAdd", (member) => {
        if (member.user.bot) return;
        sendGreeting(economy, member, "arrivee").catch((err) => console.error("❌ Message d'arrivée :", err.message));
        giveAutoRole(economy, member).catch((err) => console.error("❌ Rôle d'arrivée :", err.message));
    });
    client.on("guildMemberRemove", (member) => {
        if (member.user?.bot) return;
        sendGreeting(economy, member, "depart").catch((err) => console.error("❌ Message de départ :", err.message));
    });
}

module.exports = {
    KINDS,
    MESSAGE_MAX,
    getConfig,
    setConfig,
    getAutoRole,
    setAutoRole,
    formatMessage,
    welcomeCard,
    buildGreeting,
    greetingChannel,
    sendGreeting,
    startWelcome
};
