const crypto = require("crypto");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

const { FONT, plainText } = require("./fonts");
const { ICON_SIZE, SECTORS, businessColor } = require("./businessProfile");
const { compact } = require("./factory");
const { getIcons, nf, rgba, lighten, roundRect, text, drawBadges, drawTile } = require("./profileRender");

/*
==================================================
IMAGES DES ENTREPRISES
- Logo automatique : initiales + motif, toujours les mêmes pour une entreprise
- Carte de profil : logo, nom, slogan, badges et statistiques
==================================================
*/

// Les polices du bot couvrent ces alphabets ; le reste (emojis, idéogrammes…) donnerait des carrés
const DRAWABLE = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]/u;

// "Les Frites de Bob" -> "LF", "Tesla" -> "T", "🍕" -> "E"
function initials(name) {
    const letters = plainText(name)
        .split(/[\s\-_.'’&]+/)
        .map((word) => Array.from(word).find((ch) => DRAWABLE.test(ch)))
        .filter(Boolean);
    return letters.slice(0, 2).join("").toUpperCase() || "E";
}

function isLight(hex) {
    const n = parseInt(hex.slice(1), 16);
    return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 165;
}

const PATTERNS = [
    // Immeubles
    (ctx, S) => {
        [0.5, 0.75, 0.6, 0.9, 0.45, 0.7].forEach((h, i) => {
            ctx.fillRect((i * S) / 6 + 3, S * (1 - h * 0.7), S / 6 - 6, S);
        });
    },
    // Cercles concentriques
    (ctx, S) => {
        ctx.lineWidth = S / 16;
        for (let r = S / 6; r < S * 1.3; r += S / 6) {
            ctx.beginPath();
            ctx.arc(S, 0, r, 0, Math.PI * 2);
            ctx.stroke();
        }
    },
    // Rayures diagonales
    (ctx, S) => {
        ctx.lineWidth = S / 12;
        for (let x = -S; x < S * 2; x += S / 5) {
            ctx.beginPath();
            ctx.moveTo(x, S);
            ctx.lineTo(x + S, 0);
            ctx.stroke();
        }
    },
    // Points
    (ctx, S) => {
        for (let y = 0; y < 6; y++) {
            for (let x = 0; x < 6; x++) {
                ctx.beginPath();
                ctx.arc(((x + 0.5) * S) / 6, ((y + 0.5) * S) / 6, S / 34 + ((x + y) * S) / 500, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
];

async function renderAutoIcon(biz) {
    const S = ICON_SIZE;
    const color = businessColor(biz);
    const canvas = createCanvas(S, S);
    const ctx = canvas.getContext("2d");

    const background = ctx.createLinearGradient(0, 0, S, S);
    background.addColorStop(0, lighten(color, 0.25));
    background.addColorStop(1, color);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, S, S);

    ctx.fillStyle = ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
    PATTERNS[biz.id % PATTERNS.length](ctx, S);

    const label = initials(biz.name);
    ctx.font = FONT(S * (label.length > 1 ? 0.42 : 0.54));
    ctx.textAlign = "center";
    ctx.fillStyle = isLight(color) ? "#1b2033" : "#ffffff";
    // Centré sur la hauteur réelle des lettres, pas sur la ligne de base
    const m = ctx.measureText(label);
    ctx.fillText(label, S / 2, S / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    return canvas.encode("png");
}

// Logo importé par le fondateur, sinon logo automatique
async function businessIcon(economy, biz) {
    return economy.business.getIcon(biz.id)?.png ?? renderAutoIcon(biz);
}

// Change dès que le logo change : les pages web savent quand le recharger
const iconVersion = (economy, biz) =>
    crypto
        .createHash("sha1")
        .update(`${economy.business.getIconVersion(biz.id)}|${businessColor(biz)}|${biz.name}`)
        .digest("hex")
        .slice(0, 10);

const W = 1200;
const H = 548;
const PAD = 48;

function drawBackground(ctx, icon, accent) {
    ctx.fillStyle = "#0b1020";
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalAlpha = 0.4;
    ctx.filter = "blur(48px)";
    ctx.drawImage(icon, -W * 0.1, (H - W * 1.2) / 2, W * 1.2, W * 1.2);
    ctx.restore();
    ctx.filter = "none";

    const shade = ctx.createLinearGradient(0, 0, W, H);
    shade.addColorStop(0, rgba(accent, 0.3));
    shade.addColorStop(0.5, "rgba(8, 11, 22, 0.6)");
    shade.addColorStop(1, "rgba(8, 11, 22, 0.85)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
    roundRect(ctx, 24, 24, W - 48, H - 48, 30, "rgba(16, 21, 38, 0.74)", "rgba(255, 255, 255, 0.07)");
}

/**
 * Carte de profil (PNG)
 * data : { biz, icon (PNG), founder, rank, stats, employees, factory }
 */
async function renderBusinessCard({ biz, icon, founder, rank, stats, employees, factory }) {
    const [icons, logo] = await Promise.all([getIcons(), loadImage(icon)]);
    const accent = businessColor(biz);
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    drawBackground(ctx, logo, accent);

    // ---------- Logo ----------
    const size = 176;
    const ly = 60;
    ctx.save();
    ctx.shadowColor = rgba(accent, 0.7);
    ctx.shadowBlur = 30;
    roundRect(ctx, PAD + 8, ly, size, size, 38, accent);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(PAD + 12, ly + 4, size - 8, size - 8, 34);
    ctx.clip();
    // Fond sombre sous les logos transparents
    ctx.fillStyle = "#101526";
    ctx.fillRect(PAD + 12, ly + 4, size - 8, size - 8);
    ctx.drawImage(logo, PAD + 12, ly + 4, size - 8, size - 8);
    ctx.restore();

    // ---------- Nom, slogan, badges ----------
    const nx = PAD + size + 40;
    const name = plainText(biz.name) || "Entreprise";
    const slogan = biz.slogan ? plainText(biz.slogan) : "";
    text(ctx, name, nx, slogan ? 110 : 124, { size: 46, max: 580 });
    if (slogan) {
        text(ctx, `« ${slogan} »`, nx, 148, { size: 22, color: lighten(accent, 0.35), max: 580 });
    }
    text(ctx, `Fondée par ${plainText(founder) || "?"}`, nx, slogan ? 180 : 162, {
        size: 18,
        color: "#8b95a8",
        max: 580
    });

    const badges = [];
    if (rank <= 3 && biz.totalEarned > 0) {
        badges.push({ label: rank === 1 ? "N°1 des entreprises" : "Top 3", color: "#f7c948" });
    }
    const sector = SECTORS[biz.sector];
    if (sector) badges.push({ label: sector.name, color: accent });
    if (employees.length >= stats.maxEmployees) badges.push({ label: "Équipe au complet", color: "#43c59e" });
    if (factory.complexLevel) {
        badges.push({ label: `Complexe niv. ${factory.complexLevel}`, color: "#2ec4b6" });
    }
    if (factory.stars) {
        badges.push({ label: `Usine délocalisée ×${factory.stars}`, color: "#f7c948" });
    }
    drawBadges(ctx, badges, nx, 198, 620);

    // ---------- Rang et niveau de l'usine ----------
    const rx = W - PAD - 10;
    text(ctx, "RANG", rx - 150, 92, { size: 14, color: "#7f8aa0", align: "right" });
    text(ctx, `#${rank}`, rx - 150, 148, { size: 50, color: lighten(accent, 0.25), align: "right" });
    text(ctx, "USINE NIV.", rx, 92, { size: 14, color: "#7f8aa0", align: "right" });
    text(ctx, String(factory.level), rx, 148, { size: 50, align: "right" });

    // ---------- Tuiles ----------
    const tiles = [
        {
            icon: icons.money,
            label: "Revenu passif",
            value: `${nf(stats.hourly)} $ / h`,
            sub: `Bonus : ×${stats.multiplier.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}`
        },
        { icon: icons.bank, label: "Total encaissé", value: `${nf(biz.totalEarned)} $`, sub: "Depuis la création" },
        {
            icon: icons.calendar,
            label: "Création",
            value: new Date(biz.createdAt).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }),
            sub: "Date de fondation"
        },
        {
            icon: icons.message,
            label: "Employés",
            value: `${employees.length} / ${stats.maxEmployees}`,
            sub: "Recrutés par le fondateur"
        },
        {
            icon: icons.feu,
            label: "Robots",
            value: `${stats.botCount} / ${stats.maxBots}`,
            sub: `+${nf(stats.botIncome)} $ / h avant bonus`
        },
        {
            icon: icons.trophy,
            label: "Caisses fabriquées",
            value: compact(Math.floor(factory.produced)).replace(/\s/g, " "),
            sub: `${compact(factory.perSecond).replace(/\s/g, " ")} par seconde`
        }
    ];
    const gap = 20;
    const tw = (W - PAD * 2 - gap * 2) / 3;
    const th = 104;
    tiles.forEach((t, i) => {
        drawTile(ctx, t, PAD + (i % 3) * (tw + gap), 270 + Math.floor(i / 3) * (th + gap), tw, th, accent);
    });

    return canvas.encode("png");
}

module.exports = { initials, renderAutoIcon, businessIcon, iconVersion, renderBusinessCard };
