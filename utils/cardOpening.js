const path = require("path");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

const { W, H, RADIUS, roundBox, prepareFace, paintFace } = require("./cardFace");
const { RARITIES } = require("./collection");

/*
==================================================
CARTES À COLLECTIONNER : OUVERTURE D'UN PAQUET
Le paquet tremble, se déchire, les cartes en sortent de dos puis se retournent
une par une, la plus belle en dernier. Les cartes finissent à la même place que
sur l'image du paquet ouvert (cardSheet).
==================================================
*/

const IMAGES = path.join(__dirname, "../assets/boosters");
const TABLE = "#2f3b38";
const GAP = 24; // comme cardSheet
const COLUMNS = 3;
const STAGE = { w: 540, h: 492 };
const SCALE = STAGE.w / (COLUMNS * (W + GAP) + GAP);
const PACK = { w: 238, h: 330, tear: 0.1 }; // tear : hauteur de la bande qu'on arrache

// Moments de l'animation, en ms
const SHAKE = 700;
const TORN = 1150;
const DEALT = 1950;
const FLIP = 360;
const PAUSE = 60;
const SUSPENSE = { epique: 260, evenement: 320, membre: 260, legendaire: 620, brillante: 720 };
const ORDER = ["commune", "rare", "epique", "membre", "evenement", "legendaire", "unique"];

const clamp = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => 1 - (1 - clamp(x)) ** 3;
const kindOf = (card) => (card.shiny ? "brillante" : card.rarity);

/* ---------- Préparation ---------- */

// Quand chaque carte se retourne : les plus communes d'abord
function planFlips(cards) {
    const value = (card) => ORDER.indexOf(card.rarity) + (card.shiny ? ORDER.length : 0);
    const order = cards.map((_, i) => i).sort((a, b) => value(cards[a]) - value(cards[b]) || a - b);
    const flips = [];
    let at = DEALT + 150;
    for (const i of order) {
        const wait = SUSPENSE[kindOf(cards[i])] ?? 0;
        flips[i] = { glow: at, start: at + wait };
        at += wait + FLIP + PAUSE;
    }
    return { flips, end: at + 200 };
}

// Centre de chaque carte sur la table
function placesOf(count) {
    const cols = Math.min(COLUMNS, count);
    const rows = Math.ceil(count / cols);
    return Array.from({ length: count }, (_, i) => {
        const row = Math.floor(i / cols);
        const inRow = row === rows - 1 ? count - row * cols : cols;
        return {
            x: STAGE.w / 2 + ((i % cols) - (inRow - 1) / 2) * (W + GAP) * SCALE,
            y: STAGE.h / 2 + (row - (rows - 1) / 2) * (H + GAP) * SCALE
        };
    });
}

async function faceOf(card, avatar) {
    const canvas = createCanvas(Math.round(W * SCALE), Math.round(H * SCALE));
    const ctx = canvas.getContext("2d");
    ctx.scale(SCALE, SCALE);
    paintFace(ctx, await prepareFace(card, avatar, SCALE), 0.3);
    return canvas;
}

async function prepareOpening(pack, cards, avatars) {
    const [booster, back] = await Promise.all(
        [pack, "dos"].map((name) => loadImage(path.join(IMAGES, `${name}.webp`)))
    );
    const faces = [];
    for (const [i, card] of cards.entries()) faces.push(await faceOf(card, avatars[i]));
    return { booster, back, faces, cards, places: placesOf(cards.length), ...planFlips(cards) };
}

/* ---------- Dessin ---------- */

function drawLight(ctx, x, y, radius, color, alpha) {
    if (alpha <= 0) return;
    const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, color);
    light.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = alpha;
    ctx.fillStyle = light;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
}

function drawPack(ctx, booster, ms) {
    const torn = clamp((ms - SHAKE) / (TORN - SHAKE));
    const gone = clamp((ms - TORN) / 450);
    if (gone >= 1) return;
    const cut = booster.height * PACK.tear;
    const top = -PACK.h / 2;
    const shake = torn ? 0 : Math.sin(ms / 32) * 0.045 * clamp(ms / SHAKE);
    ctx.save();
    ctx.translate(STAGE.w / 2, STAGE.h / 2 + gone ** 2 * STAGE.h * 0.9);
    ctx.rotate(shake);
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 10;
    const strip = PACK.h * PACK.tear;
    ctx.drawImage(
        ...[booster, 0, cut, booster.width, booster.height - cut],
        ...[-PACK.w / 2, top + strip, PACK.w, PACK.h - strip]
    );
    ctx.restore();
    // La bande du haut part sur le côté
    ctx.globalAlpha = 1 - gone;
    ctx.translate(ease(torn) * 150, -ease(torn) * 46);
    ctx.rotate(ease(torn) * 0.5);
    ctx.drawImage(booster, 0, 0, booster.width, cut, -PACK.w / 2, top, PACK.w, strip + 0.5);
    ctx.restore();
    const mouth = STAGE.h / 2 + top + strip;
    drawLight(ctx, STAGE.w / 2, mouth, 90 + torn * 230, "#fff1c8", torn * (1 - gone));
}

// Halo de la couleur de la rareté, avant puis pendant qu'une belle carte se retourne
function drawHalo(ctx, scene, i, ms) {
    const { glow, start } = scene.flips[i];
    const card = scene.cards[i];
    if (!SUSPENSE[kindOf(card)] || ms < glow) return;
    const rise = clamp((ms - glow) / (start - glow));
    const flash = Math.max(0, 1 - Math.abs(ms - start - FLIP / 2) / FLIP);
    const color = card.shiny ? "#fff6d8" : RARITIES[card.rarity].color;
    const rest = ms > start + FLIP ? 0.45 : 0.75;
    drawLight(ctx, scene.places[i].x, scene.places[i].y, 170 + flash * 60, color, rise * rest + flash * 0.25);
}

function drawCard(ctx, scene, i, ms) {
    const dealt = ease((ms - TORN - i * 60) / (DEALT - TORN - 240));
    if (dealt <= 0) return;
    const place = scene.places[i];
    const turn = clamp((ms - scene.flips[i].start) / FLIP);
    const wide = Math.abs(Math.cos(turn * Math.PI));
    const size = (0.55 + 0.45 * dealt) * (1 + 0.1 * Math.sin(turn * Math.PI));
    ctx.save();
    ctx.translate(
        STAGE.w / 2 + (place.x - STAGE.w / 2) * dealt,
        STAGE.h / 2 - 60 + (place.y - STAGE.h / 2 + 60) * dealt
    );
    ctx.rotate((1 - dealt) * (i - (scene.cards.length - 1) / 2) * 0.35);
    ctx.scale(SCALE * size * Math.max(0.02, wide), SCALE * size);
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fill(roundBox(-W / 2 + 2, -H / 2 + 6, W, H, RADIUS));
    ctx.save();
    ctx.clip(roundBox(-W / 2, -H / 2, W, H, RADIUS));
    ctx.drawImage(turn < 0.5 ? scene.back : scene.faces[i], -W / 2, -H / 2, W, H);
    ctx.restore();
    ctx.restore();
}

// Dessine l'animation au moment ms
function drawOpening(ctx, scene, ms) {
    ctx.fillStyle = TABLE;
    ctx.fillRect(0, 0, STAGE.w, STAGE.h);
    for (const i of scene.cards.keys()) drawHalo(ctx, scene, i, ms);
    // La carte qui se retourne passe au-dessus des autres
    const turning = (i) => ms > scene.flips[i].start && ms < scene.flips[i].start + FLIP;
    const order = [...scene.cards.keys()].sort((a, b) => turning(a) - turning(b));
    if (ms < TORN) return drawPack(ctx, scene.booster, ms);
    for (const i of order) drawCard(ctx, scene, i, ms);
    drawPack(ctx, scene.booster, ms);
}

module.exports = { STAGE, SHAKE, TORN, DEALT, FLIP, planFlips, prepareOpening, drawOpening };
