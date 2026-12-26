const { MAT, hash } = require("./mesh");
const { GROUND, TAU, tree, bush } = require("./props");

/* ---------- Monuments proposés au vote : îlot de 3 × 3 cases ---------- */

const CORNERS = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
];

function lighthouse(m, fx, x, y) {
    const [cx, cy, g] = [x + 1.5, y + 1.5, GROUND];
    for (let i = 0; i < 11; i++) {
        const [a, r] = [(i / 11) * TAU, 0.8 + hash(i, 3) * 0.3];
        const size = 0.2 + hash(i, 7) * 0.16;
        m.sphere(cx + Math.cos(a) * r, cy + Math.sin(a) * r, g + 0.06, size, "#8d8a84", MAT.WALL, {
            ...{ squash: 0.7, seg: 7, rings: 5, bumps: 0.18 }
        });
    }
    m.tube(cx, cy, g, 0.95, 0.85, 0.26, "#a29d93", MAT.WALL, 22);
    const radius = (t) => 0.52 - t * 0.2;
    for (let i = 0; i < 6; i++) {
        const [a, b] = [i / 6, (i + 1) / 6];
        const band = [
            [radius(a), 0],
            [radius(b), 0.52]
        ];
        m.lathe(cx, cy, g + 0.26 + i * 0.52, band, i % 2 ? "#f6f0e4" : "#c93f36", MAT.WALL, { seg: 28 });
    }
    for (let i = 0; i < 3; i++)
        m.box(cx - 0.06, cy + 0.4 - i * 0.065, g + 0.9 + i * 0.85, 0.12, 0.1, 0.2, "#5f86a3", MAT.GLASS);
    m.box(cx - 0.12, cy + 0.42, g + 0.26, 0.24, 0.12, 0.42, "#6b4434");
    const top = g + 3.38;
    m.tube(cx, cy, top, 0.4, 0.46, 0.07, "#39424f", MAT.METAL, 26);
    for (let i = 0; i < 14; i++) {
        const [a, b] = [(i / 14) * TAU, ((i + 1) / 14) * TAU];
        const at = (t, z) => [cx + Math.cos(t) * 0.43, cy + Math.sin(t) * 0.43, z];
        m.rod(at(a, top + 0.07), at(a, top + 0.25), 0.008, "#39424f", MAT.METAL, 4);
        m.rod(at(a, top + 0.25), at(b, top + 0.25), 0.008, "#39424f", MAT.METAL, 4);
    }
    m.tube(cx, cy, top + 0.07, 0.17, 0.17, 0.42, "#ffe2a0", MAT.LAMP, 16);
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        const [px, py] = [cx + Math.cos(a) * 0.25, cy + Math.sin(a) * 0.25];
        m.rod([px, py, top + 0.07], [px, py, top + 0.5], 0.012, "#39424f", MAT.METAL, 4);
    }
    const roof = [
        [0.34, 0],
        [0.2, 0.2],
        [0.03, 0.32],
        [0.012, 0.6]
    ];
    m.lathe(cx, cy, top + 0.49, roof, "#c93f36", MAT.WALL, { smooth: true, seg: 24 });
    m.box(x + 0.25, y + 2, g, 0.75, 0.6, 0.42, "#f2eadb");
    m.windows(x + 0.25, y + 2, g, 0.75, 0.6, 0.42, 1, 2);
    m.roof(x + 0.17, y + 1.93, g + 0.44, 0.91, 0.74, 0.34, "#c4614a", 0.3);
    tree(m, x + 2.6, y + 0.4, g, 0.9, "pine");
    bush(m, x + 2.5, y + 2.6, g, 0.15);
    fx.lights.push([cx, cy, 2.9, "#ffe2a0", 1], [x + 0.6, y + 2.7, 0.9, "#ffc77a", 0.6]);
}

const CABINS = ["#e2574c", "#f3b53f", "#3f86c9", "#4fa583", "#7d62bd", "#ef7f5a"];
const [WHEEL_R, WHEEL_Z] = [1.25, 1.75];

// La roue seule, dans le plan y-z autour de son axe ; elle tourne une fois construite
function wheel(m) {
    const at = (a, r, side) => [side, Math.cos(a) * r, Math.sin(a) * r];
    for (let i = 0; i < 36; i++) {
        const [a, b] = [(i / 36) * TAU, ((i + 1) / 36) * TAU];
        for (const side of [-0.11, 0.11]) {
            m.rod(at(a, WHEEL_R, side), at(b, WHEEL_R, side), 0.022, "#f4efe6", MAT.WALL, 5);
            m.rod(at(a, WHEEL_R * 0.62, side), at(b, WHEEL_R * 0.62, side), 0.01, "#f4efe6", MAT.WALL, 4);
        }
        if (i % 3 === 0) m.sphere(...at(a, WHEEL_R + 0.035, 0.11), 0.026, "#ffd27a", MAT.LAMP, { seg: 6, rings: 4 });
    }
    for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        for (const side of [-0.11, 0.11]) m.rod([side, 0, 0], at(a, WHEEL_R, side), 0.009, "#dfe4e8", MAT.METAL, 4);
        m.rod(at(a, WHEEL_R, -0.11), at(a, WHEEL_R, 0.11), 0.012, "#dfe4e8", MAT.METAL, 4);
        m.sphere(...at(a, WHEEL_R, 0), 0.125, CABINS[i % 6], MAT.WALL, { seg: 12, rings: 8 });
        m.sphere(...at(a, WHEEL_R, 0), 0.1, "#ffe2a6", MAT.LAMP, { seg: 8, rings: 6 });
    }
    m.rod([-0.24, 0, 0], [0.24, 0, 0], 0.09, "#e2574c", MAT.METAL, 14);
}

function bigWheel(m, fx, x, y) {
    const [cx, cy, g] = [x + 1.5, y + 1.5, GROUND];
    m.box(cx - 0.75, cy - 1.15, g, 1.5, 2.3, 0.14, "#e3dac8");
    for (const side of [-0.27, 0.27]) {
        for (const d of [-0.75, 0.75])
            m.rod([cx + side * 1.5, cy + d, g + 0.14], [cx + side, cy, g + WHEEL_Z], 0.045, "#3f6fb0", MAT.METAL, 8);
        m.sphere(cx + side, cy, g + WHEEL_Z, 0.08, "#f7c948", MAT.METAL);
    }
    if (fx.wheels) fx.wheels.push([cx, cy, g + WHEEL_Z]);
    else {
        // Chantier : la roue est dessinée sur place, à l'arrêt
        const still = new m.constructor();
        wheel(still);
        const start = m.count;
        for (let i = 0; i < still.count; i++) {
            const v = still.data.slice(i * 11, i * 11 + 11);
            m.data.push(v[0] + cx, v[1] + cy, v[2] + g + WHEEL_Z, ...v.slice(3));
        }
        m.count += still.count;
        still.index.forEach((i) => m.index.push(i + start));
    }
    m.box(x + 2.25, y + 2.2, g, 0.46, 0.46, 0.4, "#f4efe6");
    m.roof(x + 2.18, y + 2.13, g + 0.42, 0.6, 0.6, 0.26, "#e2574c");
    tree(m, x + 0.4, y + 0.4, g, 0.95);
    tree(m, x + 2.6, y + 0.45, g, 0.8, "blossom");
    bush(m, x + 0.4, y + 2.6, g, 0.14);
    fx.lights.push([cx, cy, 2.4, "#ffcf8a", 1]);
}

function castle(m, fx, x, y) {
    const [cx, cy, g] = [x + 1.5, y + 1.5, GROUND];
    const [stone, dark, slate] = ["#d9cdb6", "#c4b69b", "#4f6f9a"];
    const cone = (px, py, z, r, h) => {
        const profile = [
            [r, 0],
            [r * 0.45, h * 0.5],
            [0.004, h]
        ];
        m.lathe(px, py, z, profile, slate, MAT.WALL, { seg: 18 });
        m.rod([px, py, z + h - 0.05], [px, py, z + h + 0.22], 0.009, "#f4efe6", MAT.METAL, 4);
        const pennant = [
            [px, py, z + h + 0.22],
            [px + 0.2, py + 0.05, z + h + 0.16],
            [px, py, z + h + 0.08]
        ];
        m.poly(pennant, "#e2574c", MAT.NEON);
    };
    const crenels = (px, py, z, w, d) => {
        for (const [length, along] of [
            [w, 0],
            [d, 1]
        ])
            for (let t = 0; t < length - 0.05; t += 0.17)
                for (const s of [0, 1]) {
                    const [a, b] = along ? [s * (w - 0.07), t] : [t, s * (d - 0.07)];
                    m.box(px + a, py + b, z, 0.09, 0.07, 0.09, stone, MAT.WALL, 0.004);
                }
    };
    m.box(cx - 1.3, cy - 1.3, g, 2.6, 2.6, 0.1, dark);
    m.box(cx - 1, cy - 1, g + 0.1, 2, 2, 0.85, stone);
    crenels(cx - 1, cy - 1, g + 0.95, 2, 2);
    m.windows(cx - 1, cy - 1, g + 0.3, 2, 2, 0.6, 1, 5, { fill: 0.22 });
    for (const [a, b] of CORNERS) {
        const [px, py] = [cx + a, cy + b];
        m.tube(px, py, g + 0.1, 0.27, 0.25, 1.5, stone, MAT.WALL, 18);
        m.tube(px, py, g + 1.55, 0.31, 0.31, 0.12, dark, MAT.WALL, 18);
        cone(px, py, g + 1.67, 0.34, 0.72);
        fx.lights.push([px, py, 0.9, "#ffbf70", 0.6]);
    }
    m.box(cx - 0.5, cy - 0.55, g + 0.95, 1, 0.9, 1.05, "#e4d9c4");
    m.windows(cx - 0.5, cy - 0.55, g + 1, 1, 0.9, 0.95, 2, 3, { fill: 0.4 });
    m.roof(cx - 0.56, cy - 0.61, g + 2.02, 1.12, 1.02, 0.55, slate, 0.4);
    m.tube(cx + 0.42, cy + 0.32, g + 0.95, 0.2, 0.19, 1.6, "#e4d9c4", MAT.WALL, 16);
    cone(cx + 0.42, cy + 0.32, g + 2.55, 0.26, 0.75);
    m.box(cx - 0.34, cy + 0.94, g + 0.1, 0.68, 0.2, 1.05, dark);
    m.box(cx - 0.19, cy + 1.12, g + 0.1, 0.38, 0.03, 0.62, "#5b3b2a");
    m.box(cx - 0.2, cy + 1.14, g + 0.08, 0.4, 0.3, 0.03, "#8a5a3c");
    fx.lights.push([cx, cy + 1.2, 1.4, "#ffbf70", 1]);
}

// Pyramide de verre en panneaux, avec ses arêtes de métal
function glassPyramid(m, cx, cy, z, half, height, rows) {
    const at = (corner, t) => [cx + corner[0] * half * (1 - t), cy + corner[1] * half * (1 - t), z + height * t];
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
    CORNERS.forEach((a, side) => {
        const b = CORNERS[(side + 1) % 4];
        const out = [a[0] + b[0], a[1] + b[1], 1];
        for (let r = 0; r < rows; r++) {
            const [t0, t1] = [r / rows, (r + 0.93) / rows];
            const cells = rows - r;
            for (let c = 0; c < cells; c++) {
                const [k0, k1] = [(c + 0.04) / cells, (c + 0.96) / cells];
                const [low, high] = [
                    [at(a, t0), at(b, t0)],
                    [at(a, t1), at(b, t1)]
                ];
                const panel = [mix(...low, k0), mix(...low, k1), mix(...high, k1), mix(...high, k0)];
                m.poly(panel, "#8fc6dd", MAT.GLASS, { out, rnd: 0.12 + hash(c, r, side) * 0.8 });
            }
        }
        m.rod(at(a, 0), at(a, 1), 0.022, "#e8edf0", MAT.METAL, 6);
        m.rod(at(a, 0), at(b, 0), 0.022, "#e8edf0", MAT.METAL, 6);
    });
    m.sphere(cx, cy, z + height, 0.05, "#bff0ff", MAT.NEON);
}

function pyramid(m, fx, x, y) {
    const [cx, cy, g] = [x + 1.5, y + 1.5, GROUND];
    m.box(cx - 1.3, cy - 1.3, g, 2.6, 2.6, 0.1, "#e6decd");
    m.box(cx - 1.12, cy - 1.12, g + 0.1, 2.24, 2.24, 0.08, "#d5cab3");
    glassPyramid(m, cx, cy, g + 0.18, 1.02, 2.05, 9);
    for (const [a, b] of CORNERS) {
        glassPyramid(m, cx + a * 1.1, cy + b * 1.1, g + 0.1, 0.15, 0.3, 2);
        fx.lights.push([cx + a, cy + b, 1, "#9fe4ff", 0.6]);
    }
    fx.lights.push([cx, cy, 2.4, "#ffd9a0", 0.9]);
}

module.exports = { lighthouse, wheel, bigWheel, castle, pyramid };
