const { MAT, hash } = require("./mesh");

/*
==================================================
VILLE 3D : DÉCOR ET OBJETS MOBILES
Chaque fonction ajoute ses volumes à un Mesh. "fx" reçoit les lumières de nuit
posées au sol (lights) et les particules (emitters : fumée, jets d'eau).
==================================================
*/

const GROUND = 0.12; // hauteur du trottoir
const LEAVES = {
    hiver: ["#8b8274", "#978c7b", "#7f786d", "#9c9482"],
    printemps: ["#7fae48", "#92b54e", "#649a4c", "#a3b650"],
    ete: ["#6a9440", "#7d9c42", "#4c8145", "#8f9c41"],
    automne: ["#c8702b", "#d99a34", "#a9482c", "#8f8a3c"]
};
const leafColor = (m, n) => LEAVES[m.season][Math.floor(n * 4)];
const TAU = Math.PI * 2;

function tree(m, x, y, z, s = 1, kind = "") {
    if (kind === "pine") {
        m.tube(x, y, z, 0.035 * s, 0.03 * s, 0.2 * s, "#6b4a33", MAT.WALL, 6);
        [0, 1, 2, 3].forEach((i) =>
            m.lathe(
                x,
                y,
                z + (0.12 + i * 0.16) * s,
                [
                    [(0.24 - i * 0.045) * s, 0],
                    [0.012 * s, 0.27 * s]
                ],
                ["#3a7350", "#417d57", "#48875e", "#529368"][i],
                MAT.LEAF,
                { seg: 9 }
            )
        );
        return;
    }
    const n = hash(x, y);
    const leaf =
        kind === "blossom" && m.season === "printemps" ? ["#f0a9bd", "#f6c3d0"][Math.round(n)] : leafColor(m, n);
    m.rod([x, y, z], [x + 0.02 * s, y, z + 0.32 * s], 0.03 * s, "#74523a");
    const puffs = [
        [0, 0, 0.52, 0.2],
        [0.13, 0.05, 0.42, 0.15],
        [-0.12, 0.08, 0.43, 0.15],
        [0.01, -0.14, 0.44, 0.15]
    ];
    for (const [dx, dy, dz, r] of puffs)
        m.sphere(x + dx * s, y + dy * s, z + dz * s, r * s, leaf, MAT.LEAF, { seg: 9, rings: 6, bumps: 0.13 });
}

const bush = (m, x, y, z, r, color = leafColor(m, hash(x, y))) =>
    m.sphere(x, y, z + r * 0.5, r, color, MAT.LEAF, { squash: 0.8, seg: 8, rings: 5, bumps: 0.12 });

function flower(m, x, y, z) {
    if (m.season === "hiver") return;
    const color = ["#f2708c", "#ffd766", "#b98be0", "#fff4e0"][Math.floor(hash(x, y) * 4)];
    m.sphere(x, y, z + 0.035, 0.026, color, MAT.WALL, { seg: 5, rings: 3 });
}

function lamp(m, fx, x, y) {
    m.tube(x, y, GROUND, 0.035, 0.018, 0.08, "#39424f", MAT.METAL, 8);
    m.rod([x, y, GROUND], [x, y, GROUND + 0.62], 0.012, "#39424f", MAT.METAL);
    m.sphere(x, y, GROUND + 0.66, 0.05, "#ffe2a6", MAT.LAMP, { seg: 8, rings: 6 });
    fx.lights.push([x, y, 1.5, "#ffb765", 0.85]);
}

function bench(m, x, y) {
    m.box(x, y, GROUND + 0.05, 0.26, 0.09, 0.018, "#a9713f", MAT.WALL, 0.004);
    m.box(x, y, GROUND + 0.09, 0.26, 0.014, 0.07, "#a9713f", MAT.WALL, 0.004);
    for (const d of [0.03, 0.21]) m.box(x + d, y + 0.02, GROUND, 0.02, 0.05, 0.05, "#3c434d", MAT.METAL, 0);
}

/* ---------- Objets mobiles, centrés sur l'origine et tournés vers +x ---------- */

function car(m) {
    m.box(-0.23, -0.105, 0.045, 0.46, 0.21, 0.08, "#ffffff", MAT.TINT, 0.025);
    m.box(-0.14, -0.09, 0.12, 0.25, 0.18, 0.08, "#2b3a4d", MAT.GLASS, 0.03);
    m.box(-0.11, -0.08, 0.19, 0.18, 0.16, 0.018, "#ffffff", MAT.TINT, 0.008);
    for (const [a, b] of [
        [-0.14, -0.1],
        [0.14, -0.1],
        [-0.14, 0.1],
        [0.14, 0.1]
    ])
        m.rod([a, b - 0.02, 0.045], [a, b + 0.02, 0.045], 0.045, "#20242b", MAT.WALL, 10);
    for (const s of [-0.07, 0.07]) {
        m.box(0.225, s - 0.02, 0.075, 0.012, 0.04, 0.03, "#fff4d0", MAT.NEON, 0);
        m.box(-0.237, s - 0.02, 0.075, 0.012, 0.04, 0.03, "#ff3b30", MAT.LAMP, 0);
    }
}

function walker(m) {
    m.lathe(
        0,
        0,
        0,
        [
            [0.012, 0],
            [0.024, 0.05],
            [0.028, 0.1],
            [0.012, 0.125]
        ],
        "#ffffff",
        MAT.TINT,
        { seg: 7, smooth: true }
    );
    m.sphere(0, 0, 0.15, 0.022, "#e6b894", MAT.WALL, { seg: 7, rings: 5 });
}

function boat(m) {
    const hull = [
        [-0.5, 0.16],
        [0.15, 0.18],
        [0.62, 0]
    ];
    for (const s of [1, -1]) {
        for (let i = 0; i < 2; i++) {
            const [[a, w], [b, v]] = [hull[i], hull[i + 1]];
            m.poly(
                [
                    [a, w * s, 0.16],
                    [b, v * s, 0.16],
                    [b, v * s * 0.5, -0.06],
                    [a, w * s * 0.6, -0.06]
                ],
                "#ffffff",
                MAT.TINT,
                { out: [0.3, s, 0] }
            );
        }
        m.poly(
            [
                [-0.5, 0, 0.162],
                [-0.5, 0.16 * s, 0.162],
                [0.15, 0.18 * s, 0.162],
                [0.62, 0, 0.162]
            ],
            "#c89a63",
            MAT.WALL,
            { normal: [0, 0, 1] }
        );
    }
    m.poly(
        [
            [-0.5, -0.16, 0.16],
            [-0.5, 0.16, 0.16],
            [-0.5, 0.1, -0.06],
            [-0.5, -0.1, -0.06]
        ],
        "#ffffff",
        MAT.TINT,
        { out: [-1, 0, 0] }
    );
    m.rod([0.08, 0, 0.1], [0.08, 0, 1.35], 0.014, "#8a6242");
    m.rod([0.08, 0, 0.3], [-0.45, 0.05, 0.3], 0.01, "#8a6242");
    m.poly(
        [
            [0.06, 0, 1.3],
            [0.05, 0.02, 0.33],
            [-0.44, 0.06, 0.33]
        ],
        "#fffaf0",
        MAT.WALL,
        { normal: [0.1, 0.9, 0.42] }
    );
    m.poly(
        [
            [0.1, 0, 1.15],
            [0.1, 0.02, 0.3],
            [0.58, 0, 0.2]
        ],
        "#f6e3c8",
        MAT.WALL,
        { normal: [0.1, 0.9, 0.42] }
    );
}

function cloud(m) {
    const puffs = [
        [0, 0, 0, 0.8],
        [0.8, 0.1, -0.1, 0.6],
        [-0.8, 0, -0.08, 0.62],
        [0.35, 0.45, -0.1, 0.55],
        [-0.35, -0.4, -0.05, 0.6],
        [1.35, 0, -0.22, 0.38],
        [-1.35, 0.1, -0.2, 0.4],
        [0.2, -0.1, 0.35, 0.55]
    ];
    for (const [a, b, z, r] of puffs) m.sphere(a, b, z, r, "#ffffff", MAT.SOFT, { squash: 0.75, seg: 18, rings: 12 });
}

function bird(m) {
    for (const s of [1, -1])
        m.poly(
            [
                [0.05, 0, 0],
                [-0.05, 0, 0],
                [-0.04, 0.2 * s, 0],
                [0.01, 0.2 * s, 0]
            ],
            "#ffffff",
            MAT.WALL,
            { normal: [0, 0, 1] }
        );
    m.sphere(0, 0, 0, 0.03, "#f2f2f2", MAT.WALL, { seg: 6, rings: 4 });
}

// Cadre lumineux au sol, autour de ce qui est sélectionné (1 × 1)
function frame(m) {
    const t = 0.012;
    for (const [a, b, w, d] of [
        [0, 0, 1, t],
        [0, 1 - t, 1, t],
        [0, t, t, 1 - 2 * t],
        [1 - t, t, t, 1 - 2 * t]
    ])
        m.box(a, b, 0, w, d, 0.02, "#ffab1f", MAT.NEON, 0);
}

module.exports = { TAU, GROUND, tree, bush, flower, lamp, bench, car, walker, boat, cloud, bird, frame };
