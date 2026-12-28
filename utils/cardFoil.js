const { createCanvas } = require("@napi-rs/canvas");

/*
==================================================
CARTES À COLLECTIONNER : REFLETS
Imite les cartes brillantes : un motif (rayures, bulles, éclats de verre…)
rempli d'un arc-en-ciel et mélangé à l'image. t (0 à 1) fait tourner la
lumière ; t = 0 et t = 1 donnent la même image, l'animation boucle donc.
==================================================
*/

const TAU = Math.PI * 2;
const HUES = 24;

// Suite de nombres entre 0 et 1, toujours la même pour un même texte
function seeded(text) {
    let s = 2166136261;
    for (const c of text) s = Math.imul(s ^ c.codePointAt(0), 16777619);
    return () => {
        s = (s + 0x6d2b79f5) | 0;
        let v = Math.imul(s ^ (s >>> 15), 1 | s);
        v = (v + Math.imul(v ^ (v >>> 7), 61 | v)) ^ v;
        return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
    };
}

// Arc-en-ciel en diagonale, qui glisse avec t
function rainbow(ctx, w, h, t, { turns = 2, light = 62, sat = 100 } = {}) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    for (let i = 0; i <= HUES; i++) {
        const hue = (((i / HUES) * turns + t) * 360) % 360;
        g.addColorStop(i / HUES, `hsl(${hue.toFixed(1)},${sat}%,${light}%)`);
    }
    return g;
}

// Brille quand la lumière passe par l'angle de ce morceau
const flash = (angle, t, power = 3) => Math.max(0, Math.cos(angle - t * TAU)) ** power;

/* ---------- Motifs : blanc plus ou moins transparent ---------- */

function stripes(ctx, w, h, t) {
    for (let x = -h, i = 0; x < w; x += 7, i++) {
        ctx.fillStyle = `rgba(255,255,255,${0.2 + 0.7 * flash(i * 0.42, t, 2)})`;
        ctx.beginPath();
        ctx.moveTo(x, h);
        ctx.lineTo(x + 4.5, h);
        ctx.lineTo(x + 4.5 + h * 0.7, 0);
        ctx.lineTo(x + h * 0.7, 0);
        ctx.fill();
    }
}

function bubbles(ctx, w, h, t, rand) {
    for (let i = 0; i < 170; i++) {
        const [x, y, r, a] = [rand() * w, rand() * h, 1 + rand() ** 3 * 17, rand() * TAU];
        const alpha = 0.18 + 0.82 * flash(a, t);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        if (i % 3) {
            ctx.fillStyle = `rgba(255,255,255,${alpha * (r > 7 ? 0.55 : 1)})`;
            ctx.fill();
        } else {
            ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
            ctx.lineWidth = 1.6;
            ctx.stroke();
        }
    }
}

// Éclats de verre : une grille de triangles aux coins déplacés au hasard
function shards(ctx, w, h, t, rand) {
    const [cols, rows] = [7, 10];
    const corners = Array.from({ length: (cols + 1) * (rows + 1) }, (_, i) => [
        (((i % (cols + 1)) + (rand() - 0.5) * 0.8) / cols) * w * 1.1 - w * 0.05,
        ((Math.floor(i / (cols + 1)) + (rand() - 0.5) * 0.8) / rows) * h * 1.1 - h * 0.05
    ]);
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const a = r * (cols + 1) + c;
            const [b, d, e] = [a + 1, a + cols + 1, a + cols + 2];
            for (const shape of rand() < 0.5
                ? [
                      [a, b, d],
                      [b, e, d]
                  ]
                : [
                      [a, b, e],
                      [a, e, d]
                  ]) {
                ctx.fillStyle = `rgba(255,255,255,${0.08 + 0.85 * flash(rand() * TAU, t)})`;
                ctx.beginPath();
                for (const k of shape) ctx.lineTo(...corners[k]);
                ctx.fill();
            }
        }
    }
}

function lozenges(ctx, w, h, t) {
    const s = 13;
    for (let y = 0, r = 0; y < h + s; y += s, r++) {
        for (let x = (r % 2) * s, c = 0; x < w + s; x += s * 2, c++) {
            ctx.fillStyle = `rgba(255,255,255,${0.12 + 0.75 * flash(r * 0.5 + c * 0.9, t, 2)})`;
            ctx.beginPath();
            ctx.moveTo(x, y - s);
            ctx.lineTo(x + s, y);
            ctx.lineTo(x, y + s);
            ctx.lineTo(x - s, y);
            ctx.fill();
        }
    }
}

// Version brillante : des anneaux qui partent du centre, coupés en facettes
function rings(ctx, w, h, t) {
    const [cx, cy, step] = [w / 2, h * 0.42, 13];
    for (let r = 0; r * step < h * 0.8; r++) {
        const count = 10 + r * 3;
        for (let k = 0; k < count; k++) {
            const [a, b] = [(k / count) * TAU, ((k + 0.86) / count) * TAU];
            ctx.fillStyle = `rgba(255,255,255,${0.1 + 0.9 * flash(a * 2 + r * 0.7, t, 2)})`;
            ctx.beginPath();
            ctx.arc(cx, cy, r * step + step - 1.5, a, b);
            ctx.arc(cx, cy, r * step, b, a, true);
            ctx.fill();
        }
    }
}

const PATTERNS = {
    ...{ rare: stripes, epique: bubbles, legendaire: shards, membre: lozenges },
    ...{ evenement: bubbles, brillante: rings, unique: rings }
};

// Dépose les reflets d'une rareté sur le rectangle w × h placé en 0, 0
function drawFoil(ctx, rarity, id, w, h, t, scale, strength = 1) {
    const pattern = PATTERNS[rarity];
    if (!pattern) return;
    const layer = createCanvas(Math.ceil(w * scale), Math.ceil(h * scale));
    const l = layer.getContext("2d");
    l.scale(scale, scale);
    pattern(l, w, h, t, seeded("reflets" + id));
    l.globalCompositeOperation = "source-in";
    l.fillStyle = rainbow(l, w, h, t);
    l.fillRect(0, 0, w, h);
    ctx.save();
    // Une première couche colore, une seconde ajoute de la lumière
    ctx.globalCompositeOperation = "overlay";
    ctx.globalAlpha = 0.75 * strength;
    ctx.drawImage(layer, 0, 0, w, h);
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.36 * strength;
    ctx.drawImage(layer, 0, 0, w, h);
    ctx.restore();
}

// Bande de lumière qui traverse la carte
function drawGlare(ctx, w, h, t, alpha) {
    const at = ((t + 0.42) % 1) * 2.4 - 0.7;
    const g = ctx.createLinearGradient(w * (at - 0.35), h * 0.1, w * (at + 0.35), h * 0.45);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.42, `rgba(255,255,255,${alpha * 0.35})`);
    g.addColorStop(0.5, `rgba(255,255,255,${alpha})`);
    g.addColorStop(0.58, `rgba(255,255,255,${alpha * 0.35})`);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.26;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
}

module.exports = { drawFoil, drawGlare, rainbow };
