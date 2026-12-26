const { MAT, hash } = require("./mesh");
const { GROUND, TAU, tree, bush, flower } = require("./props");
const { lighthouse, bigWheel, castle, pyramid } = require("./projects");

/* ---------- Monuments : îlot de 3 × 3 cases ---------- */

function statue(m, fx, x, y) {
    const g = GROUND;
    const [cx, cy] = [x + 1.5, y + 1.5];
    [1.7, 1.42, 1.14].forEach((s, i) => m.box(cx - s / 2, cy - s / 2, g + i * 0.13, s, s, 0.13, "#ded3bd"));
    m.box(cx - 0.38, cy - 0.38, g + 0.39, 0.76, 0.76, 0.85, "#cdbfa5");
    m.box(cx - 0.45, cy - 0.45, g + 1.24, 0.9, 0.9, 0.09, "#e9dfca");
    m.box(cx - 0.2, cy + 0.375, g + 0.7, 0.4, 0.015, 0.24, "#c99a34", MAT.METAL, 0.004);
    const gold = "#e0952a";
    const base = g + 1.33;
    const robe = [
        [0.3, 0],
        [0.26, 0.12],
        [0.2, 0.5],
        [0.17, 0.85],
        [0.23, 1.15],
        [0.21, 1.3],
        [0.08, 1.4],
        [0.07, 1.46]
    ];
    m.lathe(cx, cy, base, robe, gold, MAT.METAL, { smooth: true, seg: 22 });
    m.sphere(cx, cy, base + 1.58, 0.14, gold, MAT.METAL, { seg: 14, rings: 10 });
    m.rod([cx + 0.17, cy, base + 1.25], [cx + 0.34, cy + 0.05, base + 1.6], 0.055, gold, MAT.METAL, 10);
    m.rod([cx + 0.34, cy + 0.05, base + 1.6], [cx + 0.36, cy + 0.05, base + 2.05], 0.045, gold, MAT.METAL, 10);
    m.lathe(
        cx + 0.36,
        cy + 0.05,
        base + 2.03,
        [
            [0.03, 0],
            [0.11, 0.12],
            [0.12, 0.15],
            [0, 0.13]
        ],
        gold,
        MAT.METAL
    );
    m.sphere(cx + 0.36, cy + 0.05, base + 2.25, 0.085, "#ffb13d", MAT.NEON, { squash: 1.5 });
    m.rod([cx - 0.17, cy, base + 1.22], [cx - 0.28, cy + 0.16, base + 0.8], 0.055, gold, MAT.METAL, 10);
    m.box(cx - 0.38, cy + 0.1, base + 0.62, 0.2, 0.07, 0.3, "#c68f24", MAT.METAL);
    for (const [a, b] of [
        [0.4, 0.4],
        [2.6, 0.4],
        [0.4, 2.6],
        [2.6, 2.6]
    ]) {
        tree(m, x + a, y + b, g, 1.05, "pine");
        fx.lights.push([cx + (a - 1.5) * 0.6, cy + (b - 1.5) * 0.6, 1, "#ffc77a", 0.5]);
    }
}

function fountain(m, fx, x, y) {
    const [cx, cy, g] = [x + 1.5, y + 1.5, GROUND];
    const stone = "#e4dac6";
    const bowl = (z, r, h) => {
        m.lathe(
            cx,
            cy,
            z,
            [
                [r * 0.86, 0],
                [r, h * 0.45],
                [r, h],
                [r - 0.08, h],
                [r - 0.1, h * 0.55]
            ],
            stone,
            MAT.WALL,
            { seg: 40 }
        );
        m.lathe(
            cx,
            cy,
            z + h * 0.8,
            [
                [r - 0.08, 0],
                [0, 0.001]
            ],
            "#4fc0dc",
            MAT.WATER,
            { seg: 40 }
        );
    };
    m.tube(cx, cy, g, 1.34, 1.34, 0.05, "#cfc3aa", MAT.PAVING, 40);
    bowl(g + 0.05, 1.18, 0.3);
    m.lathe(
        cx,
        cy,
        g + 0.1,
        [
            [0.26, 0],
            [0.16, 0.2],
            [0.13, 0.55],
            [0.24, 0.72]
        ],
        stone,
        MAT.WALL,
        { smooth: true }
    );
    bowl(g + 0.75, 0.66, 0.16);
    m.tube(cx, cy, g + 0.85, 0.1, 0.08, 0.5, stone);
    bowl(g + 1.28, 0.34, 0.12);
    m.sphere(cx, cy, g + 1.44, 0.07, "#e0952a", MAT.METAL);
    fx.emitters.push([cx, cy, g + 1.48, 1, 90]);
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        fx.emitters.push([cx + Math.cos(a) * 0.95, cy + Math.sin(a) * 0.95, g + 0.32, 2, 22, a + Math.PI]);
        if (i % 2) bush(m, cx + Math.cos(a) * 1.62, cy + Math.sin(a) * 1.62, g, 0.13);
    }
    fx.lights.push([cx, cy, 2.1, "#6fd6ff", 0.9]);
}

function gardens(m, fx, x, y) {
    const g = GROUND;
    for (let i = 0; i < 4; i++) {
        const [inset, z] = [0.25 + i * 0.32, g + i * 0.62];
        const s = 3 - inset * 2;
        m.box(x + inset, y + inset, z, s, s, 0.56, "#d9b483");
        m.box(x + inset - 0.04, y + inset - 0.04, z + 0.54, s + 0.08, s + 0.08, 0.08, "#ecd3a8");
        m.flat(x + inset + 0.03, y + inset + 0.03, z + 0.622, s - 0.06, s - 0.06, "#86b04c", MAT.GRASS);
        const n = 6 - i;
        for (let k = 0; k < n; k++) {
            const u = inset + ((k + 0.5) * s) / n;
            const [lo, hi] = [inset, 3 - inset];
            const sides = [
                [x + hi, y + u, [1, 0, 0]],
                [x + lo, y + u, [-1, 0, 0]],
                [x + u, y + hi, [0, 1, 0]],
                [x + u, y + lo, [0, -1, 0]]
            ];
            for (const [px, py, normal] of sides) {
                const arch = [];
                for (let a = 0; a <= 8; a++) {
                    const t = (a / 8) * Math.PI;
                    arch.push([Math.cos(t) * 0.1, 0.26 + Math.sin(t) * 0.1]);
                }
                const points = [[0.1, 0.02], ...arch, [-0.1, 0.02]].map(([d, h]) => [
                    px + normal[0] * 0.006 + normal[1] * d,
                    py + normal[1] * 0.006 + normal[0] * d,
                    z + h
                ]);
                m.poly(points, "#6f4a32", MAT.GLASS, { normal, rnd: 0.2 + hash(px, py) * 0.5 });
                const back = [px - normal[0] * 0.06, py - normal[1] * 0.06];
                bush(m, back[0], back[1], z + 0.6, 0.12);
                m.sphere(px + normal[0] * 0.03, py + normal[1] * 0.03, z + 0.5, 0.075, "#5f9440", MAT.LEAF, {
                    squash: 1.7,
                    seg: 7,
                    rings: 5
                });
                if (k % 2) flower(m, back[0], back[1], z + 0.72);
            }
        }
    }
    const top = g + 2.48;
    tree(m, x + 1.38, y + 1.38, top, 1, "blossom");
    tree(m, x + 1.66, y + 1.6, top, 0.8);
    for (let i = 0; i < 4; i++) {
        const [a, b] = [1.72 + i * 0.32, g + (3 - i) * 0.62];
        const points = [
            [x + 1.42, y + a + 0.012, b + 0.64],
            [x + 1.6, y + a + 0.012, b + 0.64],
            [x + 1.6, y + a + 0.06, b],
            [x + 1.42, y + a + 0.06, b]
        ];
        m.poly(points, "#8edbee", MAT.WATER, { out: [0, 1, 0.2] });
        fx.emitters.push([x + 1.51, y + a + 0.08, b + 0.04, 3, 14]);
    }
    fx.lights.push([x + 1.5, y + 2.9, 1.6, "#ffb765", 0.8], [x + 2.9, y + 1.5, 1.6, "#ffb765", 0.8]);
}

function stadium(m, fx, x, y) {
    const [cx, cy, g] = [x + 1.5, y + 1.5, GROUND];
    const ring = (profile, color, mat = MAT.WALL) => m.lathe(cx, cy, g, profile, color, mat, { seg: 56 });
    ring(
        [
            [1.36, 0],
            [1.42, 1]
        ],
        "#c96f50"
    );
    ring(
        [
            [1.42, 1],
            [1.47, 1.02],
            [1.47, 1.1],
            [1.3, 1.1]
        ],
        "#f4eadb"
    );
    const stands = ["#466aa8", "#e6d9bf", "#466aa8", "#e6d9bf", "#d95f4b"];
    stands.forEach((color, i) => {
        const [r, z] = [1.3 - i * 0.1, 1.04 - i * 0.18];
        ring(
            [
                [r - 0.1, z - 0.18],
                [r - 0.02, z - 0.06],
                [r, z]
            ],
            color
        );
        // Spectateurs
        for (let k = 0; k < 44 - i * 4; k++) {
            const a = (k / (44 - i * 4)) * TAU + i;
            if (hash(k, i, 3) < 0.3) continue;
            const color2 = ["#ffffff", "#f7c948", "#e2574c", "#8fd0ff", "#3a4660"][Math.floor(hash(k, i) * 5)];
            m.sphere(cx + Math.cos(a) * (r - 0.05), cy + Math.sin(a) * (r - 0.05), g + z - 0.03, 0.026, color2, 0, {
                seg: 5,
                rings: 3
            });
        }
    });
    m.lathe(
        cx,
        cy,
        g + 0.14,
        [
            [0.82, 0],
            [0, 0.001]
        ],
        "#c4714a",
        MAT.PAVING,
        { seg: 48 }
    );
    for (let i = 0; i < 8; i++)
        m.flat(cx - 0.6 + i * 0.15, cy - 0.36, g + 0.15, 0.15, 0.72, i % 2 ? "#5fae4c" : "#74c05c", MAT.PAVING);
    const mark = (a, b, w, d) => m.flat(cx + a, cy + b, g + 0.156, w, d, "#ffffff", MAT.PAVING);
    mark(-0.005, -0.34, 0.01, 0.68);
    for (const s of [-0.34, 0.33]) mark(-0.58, s, 1.16, 0.01);
    for (const s of [-0.58, 0.57]) mark(s, -0.34, 0.01, 0.68);
    for (const s of [-0.45, 0.44]) mark(s, -0.16, 0.01, 0.32);
    for (let i = 0; i < 26; i++) {
        const a = (i / 26) * TAU;
        const [c, s] = [Math.cos(a), Math.sin(a)];
        const at = (d, r, z) => [cx + c * r - s * d, cy + s * r + c * d, g + z];
        m.poly(
            [at(-0.09, 1.385, 0.08), at(0.09, 1.385, 0.08), at(0.09, 1.415, 0.62), at(-0.09, 1.415, 0.62)],
            "#5a3a32",
            MAT.GLASS,
            {
                out: [c, s, 0],
                rnd: 0.15
            }
        );
        m.rod(
            [cx + c * 1.38, cy + s * 1.38, g + 1.1],
            [cx + c * 1.38, cy + s * 1.38, g + 1.24],
            0.008,
            "#e6ebef",
            MAT.METAL,
            4
        );
    }
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.785;
        const [px, py] = [cx + Math.cos(a) * 1.62, cy + Math.sin(a) * 1.62];
        m.rod([px, py, g], [px, py, g + 1.75], 0.03, "#8d949e", MAT.METAL);
        m.box(px - 0.15, py - 0.15, g + 1.72, 0.3, 0.3, 0.13, "#fff2cf", MAT.LAMP);
    }
    fx.lights.push([cx, cy, 1.5, "#f3f6ff", 1.1]);
}

function glassTower(m, fx, x, y) {
    const g = GROUND;
    m.box(x + 0.35, y + 0.35, g, 2.3, 2.3, 0.42, "#c3ccd4");
    m.windows(x + 0.35, y + 0.35, g, 2.3, 2.3, 0.42, 1, 9, { frame: null, fill: 0.8 });
    let z = g + 0.42;
    const sections = [
        [0.62, 1.75, 10],
        [0.78, 1.6, 9],
        [0.94, 1.4, 8],
        [1.1, 1.1, 6]
    ];
    for (const [inset, h, rows] of sections) {
        const s = 3 - inset * 2;
        m.box(x + inset, y + inset, z, s, s, h, "#6f9db8", MAT.METAL);
        m.windows(x + inset, y + inset, z, s, s, h, rows, 7, { frame: null, glass: "#78b4cf", fill: 0.84 });
        m.box(x + inset - 0.03, y + inset - 0.03, z + h, s + 0.06, s + 0.06, 0.07, "#eef4f6");
        for (const [a, b] of [
            [inset, inset],
            [3 - inset, inset],
            [inset, 3 - inset],
            [3 - inset, 3 - inset]
        ])
            m.box(x + a - 0.03, y + b - 0.03, z, 0.06, 0.06, h, "#dfe9ee", MAT.METAL, 0);
        z += h + 0.07;
    }
    m.box(x + 1.25, y + 1.25, z, 0.5, 0.5, 0.2, "#dfe9ee", MAT.METAL);
    m.lathe(
        x + 1.5,
        y + 1.5,
        z + 0.2,
        [
            [0.13, 0],
            [0.06, 0.4],
            [0.012, 1.15]
        ],
        "#e8eef1",
        MAT.METAL
    );
    m.sphere(x + 1.5, y + 1.5, z + 1.37, 0.045, "#ff4a4f", MAT.BEACON);
    for (const [a, b] of [
        [0.25, 2.75],
        [2.75, 0.25],
        [2.75, 2.75],
        [0.25, 0.25]
    ])
        tree(m, x + a, y + b, g, 0.8);
    fx.lights.push([x + 1.5, y + 1.5, 2.6, "#9fd4ff", 0.8]);
}

function spaceport(m, fx, x, y) {
    const g = GROUND;
    const [cx, cy] = [x + 1.75, y + 1.35];
    m.box(x + 0.15, y + 0.15, g, 2.7, 2.7, 0.08, "#989ea6", MAT.PAVING);
    m.lathe(
        cx,
        cy,
        g + 0.08,
        [
            [0.92, 0],
            [0.8, 0.2],
            [0.45, 0.2],
            [0.4, 0.06],
            [0, 0.06]
        ],
        "#6a717b",
        MAT.PAVING,
        { seg: 32 }
    );
    const base = g + 0.62;
    const white = "#f5f3ee";
    const body = [
        [0.3, 0],
        [0.36, 0.25],
        [0.38, 1.2],
        [0.37, 2.3],
        [0.32, 2.9]
    ];
    const nose = [
        [0.32, 2.9],
        [0.24, 3.35],
        [0.12, 3.75],
        [0, 4]
    ];
    m.lathe(cx, cy, base, body, white, MAT.WALL, { smooth: true, seg: 30 });
    m.lathe(cx, cy, base, nose, "#d8503d", MAT.WALL, { smooth: true, seg: 30 });
    for (const [z, h, c] of [
        [0.7, 0.16, "#d8503d"],
        [2.62, 0.08, "#2f3b52"]
    ])
        m.lathe(
            cx,
            cy,
            base + z,
            [
                [0.388, 0],
                [0.388, h]
            ],
            c,
            MAT.WALL,
            { seg: 30 }
        );
    for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + 0.6;
        const [px, py] = [cx + Math.cos(a) * 0.17, cy + Math.sin(a) * 0.17];
        m.lathe(
            px,
            py,
            base - 0.26,
            [
                [0.13, 0],
                [0.06, 0.28]
            ],
            "#4b525d",
            MAT.METAL,
            { seg: 12 }
        );
    }
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.785;
        const [c, s] = [Math.cos(a), Math.sin(a)];
        const at = (r, z, d) => [cx + c * r - s * d, cy + s * r + c * d, base + z];
        for (const d of [-0.02, 0.02])
            m.poly([at(0.33, 0.95, d), at(0.72, 0.1, d), at(0.72, -0.22, d), at(0.33, 0.1, d)], "#d8503d", MAT.WALL, {
                out: [-s * d, c * d, 0]
            });
        m.poly(
            [at(0.33, 0.95, -0.02), at(0.33, 0.95, 0.02), at(0.72, 0.1, 0.02), at(0.72, 0.1, -0.02)],
            "#ef7b66",
            MAT.WALL,
            {
                out: [c, s, 0.4]
            }
        );
    }
    for (const a of [0.785, 2.4])
        m.lathe(
            cx + Math.cos(a) * 0.36,
            cy + Math.sin(a) * 0.36,
            base + 2.05,
            [
                [0.09, -0.09],
                [0.1, 0],
                [0.09, 0.09]
            ],
            "#c9c4ba",
            MAT.METAL
        );
    m.sphere(cx + 0.27, cy + 0.27, base + 2.05, 0.09, "#4c86ad", MAT.GLASS, { seg: 12 });
    // Tour de lancement en treillis
    const [tx, ty] = [x + 0.72, y + 0.95];
    const H = 4;
    const legs = [
        [0, 0],
        [0.36, 0],
        [0.36, 0.36],
        [0, 0.36]
    ].map(([a, b]) => [tx + a, ty + b]);
    legs.forEach((p, i) => {
        const q = legs[(i + 1) % 4];
        m.rod([...p, g], [...p, g + H], 0.024, "#c4503f", MAT.WALL, 5);
        for (let k = 0; k < 10; k++) {
            const [z0, z1] = [g + k * 0.4, g + (k + 1) * 0.4];
            m.rod(
                [...(k % 2 ? p : q), z0],
                [...(k % 2 ? q : p), z1],
                0.012,
                k % 2 ? "#eee6da" : "#c4503f",
                MAT.WALL,
                4
            );
            m.rod([...p, z1], [...q, z1], 0.012, "#eee6da", MAT.WALL, 4);
        }
    });
    for (const z of [1.7, 3.1]) m.box(tx + 0.36, ty + 0.12, g + z, 0.4, 0.12, 0.07, "#8d949e", MAT.METAL);
    m.sphere(tx + 0.18, ty + 0.18, g + H + 0.08, 0.05, "#ff4a4f", MAT.BEACON);
    m.box(x + 0.35, y + 2.1, g + 0.08, 1.1, 0.6, 0.5, "#dcd6ca");
    m.windows(x + 0.35, y + 2.1, g + 0.08, 1.1, 0.6, 0.5, 1, 5, {});
    m.lathe(
        x + 0.7,
        y + 2.4,
        g + 0.58,
        [
            [0.03, 0],
            [0.03, 0.1],
            [0.2, 0.25]
        ],
        "#eef1f3",
        MAT.WALL
    );
    m.sphere(x + 2.45, y + 2.42, g + 0.34, 0.27, "#e3e8ec", MAT.METAL, { seg: 16, rings: 10 });
    fx.emitters.push([cx + 0.3, cy + 0.1, g + 0.4, 0, 26], [cx - 0.25, cy + 0.25, g + 0.35, 0, 26]);
    fx.lights.push([cx, cy, 2, "#ffd9a0", 1]);
}

const DOMES = ["#3fa598", "#dba032", "#8c6bb1", "#c8574f", "#4f7fc0"];
function wonder(m, fx, x, y, index) {
    const g = GROUND;
    const [cx, cy] = [x + 1.5, y + 1.5];
    [1.36, 1.24, 1.12].forEach((s, i) => m.box(cx - s, cy - s, g + i * 0.1, s * 2, s * 2, 0.1, "#e3dac8"));
    m.box(cx - 0.72, cy - 0.72, g + 0.3, 1.44, 1.44, 1.2, "#cbbd9f");
    m.windows(cx - 0.72, cy - 0.72, g + 0.3, 1.44, 1.44, 1.2, 1, 3, { glass: "#6b4b34", fill: 0.4 });
    for (let i = 0; i < 6; i++) {
        const u = -0.95 + i * 0.38;
        const around = [
            [0.95, u],
            [-0.95, u],
            [u, 0.95],
            [u, -0.95]
        ];
        for (const [a, b] of around) {
            m.lathe(
                cx + a,
                cy + b,
                g + 0.3,
                [
                    [0.1, 0],
                    [0.1, 0.05],
                    [0.075, 0.07],
                    [0.065, 1.1],
                    [0.1, 1.16],
                    [0.1, 1.2]
                ],
                "#f8f2e6",
                MAT.WALL,
                { seg: 12 }
            );
        }
    }
    m.box(cx - 1.1, cy - 1.1, g + 1.5, 2.2, 2.2, 0.16, "#efe7d6");
    m.box(cx - 1.02, cy - 1.02, g + 1.66, 2.04, 2.04, 0.1, "#e0d5bf");
    m.lathe(
        cx,
        cy,
        g + 1.76,
        [
            [0.82, 0],
            [0.82, 0.42],
            [0.88, 0.45],
            [0.88, 0.52],
            [0.78, 0.52]
        ],
        "#efe7d6",
        MAT.WALL,
        { seg: 32 }
    );
    const dome = Array.from({ length: 13 }, (_, i) => {
        const a = (i / 12) * (Math.PI / 2);
        return [Math.cos(a) * 0.8 + 0.001, Math.sin(a) * 0.95];
    });
    const color = DOMES[index % DOMES.length];
    m.lathe(cx, cy, g + 2.28, dome, color, MAT.METAL, { smooth: true, seg: 32 });
    for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        const at = (k) => [
            cx + Math.cos(a) * dome[k][0] * 1.01,
            cy + Math.sin(a) * dome[k][0] * 1.01,
            g + 2.28 + dome[k][1] * 1.01
        ];
        for (let k = 0; k < 11; k += 2) m.rod(at(k), at(k + 2), 0.013, "#f0d089", MAT.METAL, 4);
        const [wx, wy] = [cx + Math.cos(a) * 0.825, cy + Math.sin(a) * 0.825];
        m.sphere(wx, wy, g + 1.98, 0.06, "#ffd27a", MAT.LAMP, { seg: 6, rings: 4, squash: 1.7 });
    }
    m.lathe(
        cx,
        cy,
        g + 3.2,
        [
            [0.14, 0],
            [0.12, 0.2],
            [0.05, 0.3],
            [0.01, 0.75]
        ],
        "#e3b24a",
        MAT.METAL,
        { smooth: true }
    );
    fx.lights.push([cx, cy, 2.7, "#ffc27a", 1]);
}

// Volume de chaque monument (kind de utils/monument.js) ; h : hauteur pour le chantier et le clic
const MONUMENTS = {
    statue: { h: 3.8, draw: statue },
    fontaine: { h: 1.7, draw: fountain },
    jardins: { h: 3.4, draw: gardens },
    stade: { h: 1.9, draw: stadium },
    tour: { h: 7.9, draw: glassTower },
    spatioport: { h: 4.8, draw: spaceport },
    phare: { h: 4.7, draw: lighthouse },
    roue: { h: 3.5, draw: bigWheel },
    chateau: { h: 3.6, draw: castle },
    pyramide: { h: 2.5, draw: pyramid }
};
const monumentModel = (kind) => MONUMENTS[kind] || { h: 4.1, draw: wonder };

// Échafaudage et mât de la grue ; la flèche, qui tourne, est un objet à part
function buildingSite(m, x, y, h) {
    const g = GROUND;
    m.flat(x + 0.12, y + 0.12, g + 0.004, 2.76, 2.76, "#c49a68", MAT.SAND);
    for (let i = 0; i < 12; i++) {
        const t = 0.14 + (i % 6) * 0.54;
        for (const [a, b] of i < 6
            ? [
                  [t, 0.1],
                  [t, 2.9]
              ]
            : [
                  [0.1, t],
                  [2.9, t]
              ])
            m.box(x + a - 0.09, y + b - 0.02, g, 0.18, 0.04, 0.13, i % 2 ? "#f4efe6" : "#e2694f");
    }
    const top = Math.min(h, 3) * 0.6;
    for (const a of [0.24, 0.92, 1.6]) {
        m.rod([x + a, y + 2.74, g], [x + a, y + 2.74, g + top], 0.014, "#b9892f", MAT.METAL, 5);
        for (let z = 0.45; z < top; z += 0.45)
            m.rod([x + 0.24, y + 2.74, g + z], [x + 1.6, y + 2.74, g + z], 0.012, "#b9892f", MAT.METAL, 5);
    }
    [0, 1, 2].forEach((i) => m.box(x + 2.3, y + 2.35 + i * 0.03, g + i * 0.07, 0.42, 0.24, 0.07, "#a8683f"));
    const mast = h + 1.1;
    const legs = [
        [-0.07, -0.07],
        [0.07, -0.07],
        [0.07, 0.07],
        [-0.07, 0.07]
    ].map(([a, b]) => [x + 0.35 + a, y + 0.35 + b]);
    legs.forEach((p, i) => {
        const q = legs[(i + 1) % 4];
        m.rod([...p, g], [...p, g + mast], 0.014, "#f0b429", MAT.WALL, 4);
        for (let z = 0; z < mast - 0.2; z += 0.24)
            m.rod([...p, g + z], [...q, g + z + 0.24], 0.008, "#f0b429", MAT.WALL, 4);
    });
    return { x: x + 0.35, y: y + 0.35, z: g + mast };
}

function craneJib(m) {
    const c = "#f0b429";
    m.box(-0.12, -0.12, 0, 0.24, 0.24, 0.2, "#f4efe6");
    m.rod([0, 0, 0.2], [0, 0, 0.7], 0.02, c);
    for (const s of [-0.05, 0.05]) m.rod([-0.9, s, 0.2], [2.5, s, 0.2], 0.014, c, MAT.WALL, 4);
    m.rod([0, 0, 0.36], [2.4, 0, 0.32], 0.012, c, MAT.WALL, 4);
    for (let i = 0; i < 12; i++)
        m.rod([i * 0.2, i % 2 ? 0.05 : -0.05, 0.2], [i * 0.2 + 0.1, 0, 0.35], 0.007, c, MAT.WALL, 4);
    m.rod([0, 0, 0.7], [1.8, 0, 0.34], 0.006, "#3c434d", MAT.WALL, 4);
    m.rod([0, 0, 0.7], [-0.85, 0, 0.22], 0.006, "#3c434d", MAT.WALL, 4);
    m.box(-0.95, -0.1, 0, 0.26, 0.2, 0.22, "#7b828c");
    m.rod([1.7, 0, 0.2], [1.7, 0, -0.75], 0.005, "#3c434d", MAT.WALL, 4);
    m.box(1.58, -0.1, -0.95, 0.24, 0.2, 0.2, "#d2694d");
    m.sphere(0, 0, 0.74, 0.035, "#ff4a4f", MAT.BEACON);
}

module.exports = { monumentModel, buildingSite, craneJib };
