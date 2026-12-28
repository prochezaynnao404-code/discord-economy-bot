const { parentPort, workerData } = require("node:worker_threads");
const { createCanvas } = require("@napi-rs/canvas");

const { W, H, RADIUS, roundBox, prepareFace, paintFace } = require("./cardFace");
const { loadAvatar } = require("./cardRender");
const { makeGif } = require("./gif");

/*
==================================================
CARTES À COLLECTIONNER : CARTE ANIMÉE
Un GIF en boucle où la carte se penche de gauche à droite pendant que ses
reflets tournent. Lancé dans un fil à part par cardAnimation.js, car le calcul
dure une à plusieurs secondes : le bot continue de répondre pendant ce temps.
==================================================
*/

const SCALE = 1.35;
const [STAGE_W, STAGE_H] = [390, 520];
const FRAMES = 24;
const DELAY = 80;
const TILT = 0.42; // angle le plus grand, en radians
const EYE = 900; // distance de l'œil : plus petit, plus de perspective

const TAU = Math.PI * 2;

function paintStage() {
    const canvas = createCanvas(STAGE_W, STAGE_H);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#2f3b38";
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    return canvas;
}

// Dessine la carte tournée autour de son axe vertical, colonne par colonne
function drawTilted(ctx, face, angle) {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [half, cy] = [face.width / 2, STAGE_H / 2];
    const edge = (u) => (u * cos * EYE) / (EYE + u * sin);
    for (let x = Math.ceil(edge(-half)); x < edge(half); x++) {
        const u = (x * EYE) / (EYE * cos - x * sin);
        const size = EYE / (EYE + u * sin);
        const from = Math.min(face.width - 1, Math.max(0, u + half));
        ctx.drawImage(
            face,
            from,
            0,
            1,
            face.height,
            STAGE_W / 2 + x,
            cy - (face.height / 2) * size,
            1,
            face.height * size
        );
    }
}

async function renderGif(card) {
    const face = await prepareFace(card, await loadAvatar(card.avatar), SCALE);
    const stage = paintStage();
    const canvas = createCanvas(STAGE_W, STAGE_H);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const flat = createCanvas(Math.round(W * SCALE), Math.round(H * SCALE));
    const f = flat.getContext("2d");
    f.scale(SCALE, SCALE);
    const draw = (i) => {
        const t = i / FRAMES;
        f.clearRect(0, 0, W, H);
        paintFace(f, face, t);
        ctx.drawImage(stage, 0, 0);
        const angle = Math.sin(t * TAU) * TILT;
        ctx.save();
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.translate(STAGE_W / 2 - Math.sin(angle) * 26, STAGE_H / 2 + 12);
        ctx.scale(SCALE * Math.cos(angle), SCALE);
        ctx.fill(roundBox(-W / 2, -H / 2, W, H, RADIUS));
        ctx.restore();
        drawTilted(ctx, flat, angle);
        return new Uint8Array(ctx.getImageData(0, 0, STAGE_W, STAGE_H).data);
    };
    const samples = [0, 0.25, 0.5, 0.75].map((k) => Math.floor(k * FRAMES));
    const delays = Array(FRAMES).fill(DELAY);
    return makeGif({ width: STAGE_W, height: STAGE_H, delays, samples, loop: true, draw });
}

renderGif(workerData).then((gif) => parentPort.postMessage(gif));
