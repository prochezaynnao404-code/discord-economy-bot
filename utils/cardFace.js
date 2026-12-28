const path = require("path");
const { createCanvas, loadImage, Path2D } = require("@napi-rs/canvas");

const { TITLE_FONT, TEXT_FONT, plainText } = require("./fonts");
const { CARDS, RARITIES } = require("./collection");
const { drawFoil, drawGlare, rainbow } = require("./cardFoil");

/*
==================================================
CARTES À COLLECTIONNER : UNE CARTE
Chaque carte a deux images dans assets/cards : l'illustration entière
(lune.webp) et son sujet détouré (lune.sujet.webp). Les reflets passent entre
les deux : ils brillent dans le ciel, derrière le sujet.
prepareFace prépare une fois ce qui ne bouge pas ; paintFace assemble la carte
avec les reflets à l'instant t.
==================================================
*/

const [W, H, RADIUS] = [240, 336, 10];
const IMAGES = path.join(__dirname, "../assets/cards");
const FRAME = { x: 8, y: 8, w: W - 16, h: H - 16, r: 5 };
const LEFT = 18; // marge des textes
const PLANET = { x: W / 2, y: 118, r: 76 }; // photo d'un membre
const CREAM = "#f7ecd6";
const SOFT = "#d9cdb6";
const PIPS = { commune: 1, rare: 2, epique: 3, legendaire: 4 };
const TINTS = {
    ...{ commune: "#c9c2b4", rare: "#6fa8dc", epique: "#c583d6", legendaire: "#f0a03c" },
    ...{ membre: "#43c59e", evenement: "#e2574c", unique: "#b9a2ff" }
};
// Force des reflets : une carte ordinaire n'en a pas
const FOIL = {
    ...{ rare: 0.6, epique: 0.6, legendaire: 0.75, brillante: 0.95 },
    ...{ membre: 0.45, evenement: 0.6, unique: 0.75 }
};

function roundBox(x, y, w, h, r) {
    const p = new Path2D();
    p.roundRect(x, y, w, h, r);
    return p;
}

/* ---------- Textes ---------- */

// Écrit en réduisant la taille si le texte est long
function label(ctx, value, x, y, { size, color, max, align = "center", font = TITLE_FONT }) {
    let s = size;
    do ctx.font = font(s);
    while (ctx.measureText(value).width > max && --s > 7);
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
}

// Coupe une phrase trop longue en deux lignes de largeur proche
function twoLines(ctx, value, max) {
    if (ctx.measureText(value).width <= max) return [value];
    const words = value.split(" ");
    const cuts = words
        .map((_, i) => [words.slice(0, i).join(" "), words.slice(i).join(" ")])
        .filter(([, end], i) => i && !/^[?!:]/.test(end));
    const width = (lines) => Math.max(...lines.map((l) => ctx.measureText(l).width));
    // Couper après une virgule ou un point se lit mieux
    const cost = (lines) => width(lines) - (/[.,?!]$/.test(lines[0]) ? 28 : 0);
    return cuts.reduce((best, lines) => (cost(lines) < cost(best) ? lines : best));
}

function numberOf(card) {
    const base = card.number
        ? `${String(card.number).padStart(2, "0")}/${CARDS.length}`
        : card.edition
          ? `Série ${card.edition}`
          : card.family
            ? "Hors série"
            : "Membre";
    return card.shiny ? `${base} brillante` : base;
}

// Numéro à gauche, force au milieu, rareté à droite en petits losanges
function footer(ctx, card) {
    const small = { size: 8, color: SOFT, max: 84 };
    ctx.fillStyle = "rgba(240,226,200,0.4)";
    ctx.fillRect(LEFT, 308, W - LEFT * 2, 0.5);
    label(ctx, numberOf(card), LEFT, 320, { ...small, align: "left" });
    label(ctx, `Force ${card.force ?? RARITIES[card.rarity].force}`, W / 2 + (card.shiny ? 14 : 0), 320, small);
    ctx.fillStyle = TINTS[card.rarity];
    for (let i = 0; i < (PIPS[card.rarity] ?? 0); i++) {
        const x = W - LEFT - 3 - i * 7.5;
        ctx.beginPath();
        for (const [dx, dy] of [
            [0, -3.6],
            [2.7, 0],
            [0, 3.6],
            [-2.7, 0]
        ])
            ctx.lineTo(x + dx, 317 + dy);
        ctx.fill();
    }
}

// Assombrit le bas de l'image, pour que les textes se lisent
function shade(ctx) {
    const low = ctx.createLinearGradient(0, 222, 0, H);
    low.addColorStop(0, "rgba(6,5,8,0)");
    low.addColorStop(0.48, "rgba(6,5,8,0.8)");
    low.addColorStop(1, "rgba(6,5,8,0.96)");
    ctx.fillStyle = low;
    ctx.fillRect(0, 222, W, H - 222);
    const edge = ctx.createRadialGradient(120, 135, 110, 120, 150, 230);
    edge.addColorStop(0, "rgba(0,0,0,0)");
    edge.addColorStop(1, "rgba(0,0,0,0.45)");
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, W, H);
}

function drawFront(ctx, card) {
    shade(ctx);
    ctx.strokeStyle = card.shiny ? rainbow(ctx, W, H, 0, { light: 70, sat: 85 }) : "rgba(240,226,200,0.5)";
    ctx.lineWidth = card.shiny ? 2.2 : 0.7;
    ctx.stroke(roundBox(FRAME.x, FRAME.y, FRAME.w, FRAME.h, FRAME.r));
    ctx.font = TEXT_FONT(11);
    const lines = twoLines(ctx, card.text ?? "Un visage bien connu du serveur.", W - LEFT * 2 + 2);
    const y = lines.length > 1 ? 270 : 282;
    label(ctx, card.name, LEFT, y, { size: 24, color: CREAM, max: W - LEFT * 2, align: "left" });
    lines.forEach((line, i) =>
        label(ctx, line, LEFT, y + (lines.length > 1 ? 15.5 : 18) + i * 13.5, {
            ...{ size: 11, color: SOFT, max: W - LEFT * 2 + 2, align: "left", font: TEXT_FONT }
        })
    );
    footer(ctx, card);
}

/* ---------- Photo d'un membre : une planète ---------- */

// Ombre en bas à droite et bord bleuté, comme une boule éclairée
function lightPlanet(ctx, { x, y, r }) {
    const dark = ctx.createRadialGradient(x - r * 0.45, y - r * 0.5, r * 0.5, x - r * 0.3, y - r * 0.35, r * 1.5);
    dark.addColorStop(0, "rgba(4,6,16,0)");
    dark.addColorStop(0.55, "rgba(4,6,16,0.25)");
    dark.addColorStop(1, "rgba(4,6,16,0.94)");
    const rim = ctx.createRadialGradient(x, y, r * 0.84, x, y, r);
    rim.addColorStop(0, "rgba(120,185,255,0)");
    rim.addColorStop(1, "rgba(150,205,255,0.6)");
    for (const color of [rim, dark]) {
        ctx.fillStyle = color;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
}

function drawPlanet(ctx, name, avatar) {
    const { x, y, r } = PLANET;
    ctx.save();
    ctx.shadowColor = "rgba(110,175,255,0.9)";
    ctx.shadowBlur = 26;
    ctx.fillStyle = "#24564a";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.clip();
    if (avatar) ctx.drawImage(avatar, x - r, y - r, r * 2, r * 2);
    else label(ctx, [...name][0]?.toUpperCase() ?? "?", x, y + 27, { size: 78, color: CREAM, max: r * 2 });
    lightPlanet(ctx, PLANET);
    ctx.restore();
}

/* ---------- Assemblage ---------- */

function sheetOf(scale, paint) {
    const canvas = createCanvas(Math.round(W * scale), Math.round(H * scale));
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    paint(ctx);
    return canvas;
}

const pictureOf = (card, part) =>
    loadImage(path.join(IMAGES, `${card.family ? (card.art ?? card.id) : "membre"}${part}.webp`));

async function prepareFace(source, avatar, scale) {
    const card = { ...source, name: plainText(source.name) || "Membre" };
    const [picture, subject] = await Promise.all([pictureOf(card, ""), card.family ? pictureOf(card, ".sujet") : null]);
    const back = sheetOf(scale, (ctx) => ctx.drawImage(picture, 0, 0, W, H));
    // Le sujet et les textes ne bougent pas : un seul calque
    const front = sheetOf(scale, (ctx) => {
        if (subject) ctx.drawImage(subject, 0, 0, W, H);
        else drawPlanet(ctx, card.name, avatar);
        drawFront(ctx, card);
    });
    return { card, scale, back, front };
}

// t : moment de l'animation (0 à 1, en boucle)
function paintFace(ctx, { card, scale, back, front }, t) {
    const rarity = card.shiny ? "brillante" : card.rarity;
    ctx.save();
    ctx.clip(roundBox(0, 0, W, H, RADIUS));
    ctx.drawImage(back, 0, 0, W, H);
    if (FOIL[rarity]) drawFoil(ctx, rarity, card.id, W, H, t, scale, FOIL[rarity]);
    ctx.drawImage(front, 0, 0, W, H);
    if (FOIL[rarity]) drawGlare(ctx, W, H, t, 0.6);
    ctx.restore();
}

// Silhouette sombre du sujet
function silhouette(subject, scale) {
    return sheetOf(scale, (ctx) => {
        ctx.drawImage(subject, 0, 0, W, H);
        ctx.globalCompositeOperation = "source-in";
        ctx.fillStyle = "rgba(0,0,0,0.5)";
        ctx.fillRect(0, 0, W, H);
    });
}

// Carte qui manque : un emplacement vide, comme dans un album de vignettes
async function paintMissing(ctx, card, scale) {
    const chalk = "rgba(241,232,211,0.5)";
    ctx.save();
    ctx.clip(roundBox(0, 0, W, H, RADIUS));
    ctx.fillStyle = "rgba(0,0,0,0.16)";
    ctx.fillRect(0, 0, W, H);
    if (card.family) ctx.drawImage(silhouette(await pictureOf(card, ".sujet"), scale), 0, 0, W, H);
    ctx.setLineDash([7, 6]);
    ctx.strokeStyle = chalk;
    ctx.lineWidth = 1.5;
    ctx.stroke(roundBox(3, 3, W - 6, H - 6, RADIUS));
    ctx.restore();
    const name = { size: 20, color: "rgba(241,232,211,0.85)", max: W - LEFT * 2, align: "left" };
    label(ctx, plainText(card.name), LEFT, 284, name);
    label(ctx, RARITIES[card.rarity].name.toLowerCase(), LEFT, 301, {
        ...name,
        size: 12,
        color: chalk,
        font: TEXT_FONT
    });
    if (card.number) label(ctx, numberOf(card), LEFT, 320, { ...name, size: 9, color: chalk });
}

module.exports = { W, H, RADIUS, label, roundBox, prepareFace, paintFace, paintMissing };
