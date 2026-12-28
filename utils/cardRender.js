const { createCanvas, loadImage } = require("@napi-rs/canvas");

const { TITLE_FONT } = require("./fonts");
const { W, H, RADIUS, label, roundBox, prepareFace, paintFace, paintMissing } = require("./cardFace");

/*
==================================================
CARTES À COLLECTIONNER : PLANCHES
cardSheet : une planche de cartes (paquet ouvert, page d'album, marché, combat).
cardIndex : toutes les cartes en petit, une ligne par famille.
Carte : celle de cardOf (ou { id, name, rarity, avatar } pour un membre), et :
amount, fresh, missing, tag: { text, color } (étiquette), dim (assombrie)
==================================================
*/

const SCALE = 1.4;
const GAP = 24;
const AVATAR_TIMEOUT = 4000;

// Petite étiquette collée dans un coin
function badge(ctx, value, right, color) {
    ctx.font = TITLE_FONT(14);
    const w = ctx.measureText(value).width + 16;
    ctx.save();
    ctx.translate(right ? W - w / 2 + 8 : w / 2 - 8, 2);
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fillRect(-w / 2 + 1.5, -10, w, 23);
    ctx.fillStyle = color;
    ctx.fillRect(-w / 2, -11.5, w, 23);
    ctx.fillStyle = "#f7f0e0";
    ctx.textAlign = "center";
    ctx.fillText(value, 0, 5);
    ctx.restore();
}

// Photo de profil ; null si elle met trop de temps ou ne se charge pas
async function loadAvatar(url) {
    if (!url) return null;
    let timer;
    const late = new Promise((resolve) => (timer = setTimeout(resolve, AVATAR_TIMEOUT, null)));
    const image = await Promise.race([loadImage(url).catch(() => null), late]);
    clearTimeout(timer);
    return image;
}

// Ombre de la carte sur la table
function shadow(ctx) {
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = 7 * SCALE;
    ctx.shadowOffsetY = 3 * SCALE;
    ctx.fillStyle = "#1c1a18";
    ctx.fill(roundBox(1, 1, W - 2, H - 2, RADIUS));
    ctx.restore();
}

// Table de jeu sous les cartes
function table(ctx, w, h) {
    ctx.fillStyle = "#2f3b38";
    ctx.fill(roundBox(0, 0, w, h, 8));
}

async function cardSheet(cards, columns = 3) {
    const avatars = await Promise.all(cards.map((c) => loadAvatar(c.avatar)));
    const cols = Math.min(columns, Math.max(1, cards.length));
    const rows = Math.max(1, Math.ceil(cards.length / cols));
    const canvas = createCanvas((cols * (W + GAP) + GAP) * SCALE, (rows * (H + GAP) + GAP) * SCALE);
    const ctx = canvas.getContext("2d");
    ctx.scale(SCALE, SCALE);
    table(ctx, canvas.width / SCALE, canvas.height / SCALE);
    for (const [i, card] of cards.entries()) {
        const row = Math.floor(i / cols);
        const inRow = row === rows - 1 ? cards.length - row * cols : cols;
        const shift = ((cols - inRow) * (W + GAP)) / 2; // dernière ligne centrée
        ctx.save();
        ctx.translate(GAP + shift + (i % cols) * (W + GAP), GAP + row * (H + GAP));
        if (!card.missing) shadow(ctx);
        if (card.missing) await paintMissing(ctx, card, SCALE);
        // Chaque carte prend la lumière un peu différemment
        else paintFace(ctx, await prepareFace(card, avatars[i], SCALE), (0.05 + i * 0.13) % 1);
        if (card.dim) {
            ctx.fillStyle = "rgba(28,26,24,0.6)";
            ctx.fill(roundBox(0, 0, W, H, RADIUS));
        }
        if (card.tag) badge(ctx, card.tag.text, false, card.tag.color);
        else if (card.fresh) badge(ctx, "NOUVELLE", false, "#a8322c");
        if (card.amount > 1) badge(ctx, `x${card.amount}`, true, "#2b2526");
        ctx.restore();
        // Laisse le bot répondre aux autres entre deux cartes
        await new Promise((resolve) => setImmediate(resolve));
    }
    return canvas.encode("png");
}

const INDEX = { scale: 0.68, gap: 14, title: 34 };

// rows : [{ title, count, cards }]
async function cardIndex(rows) {
    const { scale, gap, title } = INDEX;
    const cols = Math.max(...rows.map((r) => r.cards.length));
    const [w, h] = [cols * (W + gap) + gap, rows.length * (H + gap + title) + gap];
    const canvas = createCanvas(w * scale, h * scale);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    table(ctx, w, h);
    for (const [r, row] of rows.entries()) {
        const y = gap + r * (H + gap + title);
        const text = { size: 22, max: w / 2, color: "#f1e8d3" };
        label(ctx, row.title, gap + 2, y + 21, { ...text, align: "left" });
        label(ctx, row.count, w - gap - 2, y + 21, { ...text, align: "right" });
        for (const [i, card] of row.cards.entries()) {
            ctx.save();
            ctx.translate(gap + i * (W + gap), y + title);
            if (card.missing) await paintMissing(ctx, card, scale);
            else paintFace(ctx, await prepareFace(card, null, scale), (0.05 + i * 0.13) % 1);
            ctx.restore();
            await new Promise((resolve) => setImmediate(resolve));
        }
    }
    return canvas.encode("png");
}

// Ajoute une vitrine de cartes sous une image déjà prête (profil)
async function withShowcase(png, cards) {
    const [top, sheet] = await Promise.all([loadImage(png), cardSheet(cards).then(loadImage)]);
    const width = Math.min(top.width * 0.8, (sheet.width / SCALE) * 1.1);
    const height = (sheet.height * width) / sheet.width;
    const canvas = createCanvas(top.width, Math.round(top.height + 16 + height));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(top, 0, 0);
    ctx.drawImage(sheet, (top.width - width) / 2, top.height + 16, width, height);
    return canvas.encode("png");
}

module.exports = { cardSheet, cardIndex, loadAvatar, withShowcase };
