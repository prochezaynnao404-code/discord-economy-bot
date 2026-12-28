const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { AttachmentBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { plainText, FONT } = require("./fonts");
const { fit } = require("./levelRender");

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

// ---------- Carte illustrée ----------

const CARD = {
    arrivee: { from: "#43c59e", to: "#7c83fd", glow: "rgba(67, 197, 158, 0.35)", glow2: "rgba(124, 131, 253, 0.30)" },
    depart: { from: "#f2545b", to: "#a77bf3", glow: "rgba(242, 84, 91, 0.30)", glow2: "rgba(167, 123, 243, 0.22)" }
};

// Petit générateur pseudo-aléatoire : mêmes confettis pour un même pseudo
function seeded(text) {
    let h = 2166136261;
    for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return () => {
        h = Math.imul(h ^ (h >>> 15), 2246822507);
        h = Math.imul(h ^ (h >>> 13), 3266489909);
        return ((h ^= h >>> 16) >>> 0) / 4294967296;
    };
}

function glow(ctx, x, y, r, color) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function cardBackground(ctx, W, H, kind, palette, rand) {
    ctx.fillStyle = "#0b1020";
    ctx.fillRect(0, 0, W, H);
    glow(ctx, 190, 190, 420, palette.glow);
    glow(ctx, W - 120, H + 40, 460, palette.glow2);

    // Trame de points discrète
    ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
    for (let x = 24; x < W; x += 28) for (let y = 24; y < H; y += 28) ctx.fillRect(x, y, 2, 2);

    // Confettis pour une arrivée
    if (kind === "arrivee") {
        const colors = [palette.from, palette.to, "#f7c948", "#5b8def", "#ffffff"];
        for (let i = 0; i < 34; i++) {
            const x = 380 + rand() * (W - 400);
            const y = 10 + rand() * (H - 20);
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(rand() * Math.PI);
            ctx.globalAlpha = 0.12 + rand() * 0.25;
            ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
            if (rand() < 0.5) ctx.fillRect(-5, -2, 10, 4);
            else {
                ctx.beginPath();
                ctx.arc(0, 0, 2 + rand() * 2.5, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }
    }

    // Panneau « verre »
    ctx.beginPath();
    ctx.roundRect(18, 18, W - 36, H - 36, 28);
    ctx.fillStyle = "rgba(255, 255, 255, 0.035)";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
    ctx.stroke();

    // Liseré en dégradé en bas
    const line = ctx.createLinearGradient(18, 0, W - 18, 0);
    line.addColorStop(0, palette.from);
    line.addColorStop(1, palette.to);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(18, 18, W - 36, H - 36, 28);
    ctx.clip();
    ctx.fillStyle = line;
    ctx.fillRect(18, H - 24, W - 36, 6);
    ctx.restore();
}

async function cardAvatar(ctx, url, name, x, y, r, kind, palette) {
    // Halo + anneau en dégradé
    ctx.save();
    ctx.shadowColor = palette.from;
    ctx.shadowBlur = 45;
    const ring = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
    ring.addColorStop(0, palette.from);
    ring.addColorStop(1, palette.to);
    ctx.beginPath();
    ctx.arc(x, y, r + 10, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(x, y, r + 4, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1020";
    ctx.fill();

    let image = null;
    if (url) image = await loadImage(url).catch(() => null);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    if (kind === "depart") ctx.filter = "grayscale(1)";
    if (image) {
        ctx.drawImage(image, x - r, y - r, r * 2, r * 2);
    } else {
        const g = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
        g.addColorStop(0, "#1e293b");
        g.addColorStop(1, "#334155");
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
        ctx.fillStyle = "white";
        ctx.font = FONT(Math.round(r));
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText((name || "?").charAt(0).toUpperCase(), x, y + 4);
    }
    ctx.filter = "none";
    if (kind === "depart") {
        ctx.fillStyle = "rgba(11, 16, 32, 0.35)";
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.restore();

    // Pastille : ✓ pour une arrivée, ✕ pour un départ
    const bx = x + r * 0.72;
    const by = y + r * 0.72;
    ctx.beginPath();
    ctx.arc(bx, by, 24, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1020";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(bx, by, 18, 0, Math.PI * 2);
    ctx.fillStyle = palette.from;
    ctx.fill();
    ctx.strokeStyle = "white";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (kind === "arrivee") {
        ctx.moveTo(bx - 8, by);
        ctx.lineTo(bx - 2, by + 6);
        ctx.lineTo(bx + 9, by - 6);
    } else {
        ctx.moveTo(bx - 6, by - 6);
        ctx.lineTo(bx + 6, by + 6);
        ctx.moveTo(bx + 6, by - 6);
        ctx.lineTo(bx - 6, by + 6);
    }
    ctx.stroke();
}

function pill(ctx, x, y, text, palette, size = 20) {
    ctx.font = FONT(size);
    const w = ctx.measureText(text).width + 32;
    const h = size + 20;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, palette.from);
    g.addColorStop(1, palette.to);
    ctx.fillStyle = g;
    ctx.globalAlpha = 0.18;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = palette.from;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "white";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + 16, y + h / 2 + 1);
    ctx.textBaseline = "alphabetic";
    return w;
}

async function welcomeCard({ kind, name: rawName, avatarURL, guildName, guildIconURL = null, count }) {
    const info = KINDS[kind];
    const palette = CARD[kind];
    const name = plainText(rawName) || "?";
    const W = 1000;
    const H = 360;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");

    cardBackground(ctx, W, H, kind, palette, seeded(name));
    await cardAvatar(ctx, avatarURL, name, 190, 178, 108, kind, palette);

    const X = 350;
    const MAX = W - X - 60;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";

    // Sur-titre espacé
    ctx.font = FONT(24);
    ctx.fillStyle = palette.from;
    let tx = X;
    for (const ch of info.title) {
        ctx.fillText(ch, tx, 92);
        tx += ctx.measureText(ch).width + 6;
    }

    // Pseudo en dégradé
    ctx.font = FONT(58);
    const shown = fit(ctx, name, MAX);
    const nameGrad = ctx.createLinearGradient(X, 0, X + Math.min(ctx.measureText(shown).width, MAX), 0);
    nameGrad.addColorStop(0, "#ffffff");
    nameGrad.addColorStop(1, kind === "arrivee" ? "#c7f5e6" : "#e2e8f0");
    ctx.fillStyle = nameGrad;
    ctx.fillText(shown, X, 160);

    // Serveur (avec son icône)
    let sx = X;
    if (guildIconURL) {
        const icon = await loadImage(guildIconURL).catch(() => null);
        if (icon) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(X + 16, 199, 16, 0, Math.PI * 2);
            ctx.clip();
            ctx.drawImage(icon, X, 183, 32, 32);
            ctx.restore();
            sx += 44;
        }
    }
    ctx.font = "26px DejaVu";
    ctx.fillStyle = "#cbd5e1";
    const server = plainText(guildName) || "le serveur";
    const lead = kind === "arrivee" ? "vient d'arriver sur " : "a quitté ";
    ctx.fillText(lead, sx, 208);
    const leadW = ctx.measureText(lead).width;
    ctx.font = FONT(26);
    ctx.fillStyle = "white";
    ctx.fillText(fit(ctx, server, MAX - (sx - X) - leadW), sx + leadW, 208);

    // Badges
    const nb = count.toLocaleString("fr-FR").replace(/\s/g, " ");
    if (kind === "arrivee") {
        const w = pill(ctx, X, 246, "Nouveau membre", palette, 22);
        pill(ctx, X + w + 12, 246, count === 1 ? "1er membre" : `${nb}e membre`, palette, 22);
    } else {
        pill(ctx, X, 246, `Il reste ${nb} membres`, palette, 22);
    }

    return new AttachmentBuilder(await canvas.encode("png"), { name: `${kind}.png` });
}

// Construit le message (embed + image) pour un membre
async function buildGreeting(economy, member, kind) {
    const config = getConfig(economy, member.guild.id, kind);
    const info = KINDS[kind];
    const user = member.user;
    const name = member.displayName || user.globalName || user.username;
    const count = member.guild.memberCount ?? 0;
    const text = formatMessage(config.message, {
        mention: kind === "arrivee" ? `${user}` : `**${name}**`,
        name,
        guildName: member.guild.name,
        count
    }).slice(0, 4000);

    const embed = new EmbedBuilder()
        .setColor(info.accent)
        .setAuthor({
            name: `${info.emoji} ${info.label} · ${member.guild.name}`.slice(0, 256),
            iconURL: member.guild.iconURL?.({ extension: "png", size: 64 }) || undefined
        })
        .setDescription(text);

    const payload = {
        // Une mention dans un embed ne notifie pas : on la met aussi en texte pour une arrivée
        ...(info.ping ? { content: `${user}` } : {}),
        embeds: [embed],
        allowedMentions: info.ping ? { users: [user.id] } : { parse: [] }
    };
    if (config.image) {
        embed.setImage(`attachment://${kind}.png`);
        payload.files = [
            await welcomeCard({
                kind,
                name,
                avatarURL: user.displayAvatarURL({ extension: "png", forceStatic: true, size: 256 }),
                guildName: member.guild.name,
                guildIconURL: member.guild.iconURL?.({ extension: "png", forceStatic: true, size: 64 }) || null,
                count
            })
        ];
    } else {
        embed.setThumbnail(user.displayAvatarURL({ extension: "png", size: 128 }));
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
        economy.collection.removeMember(member.id, member.guild.id); // sa carte ne sort plus des paquets d'ici
        sendGreeting(economy, member, "depart").catch((err) => console.error("❌ Message de départ :", err.message));
    });
    client.on("guildDelete", (guild) => economy.collection.removeGuild(guild.id));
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
