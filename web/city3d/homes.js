const { MAT } = require("./mesh");
const { GROUND, tree, bush, flower } = require("./props");

/* ---------- Maisons et entreprises : parcelle de 1,25 case ---------- */

const WALLS = ["#efe3cc", "#e8c9a4", "#d9e0d2", "#e9c2b2", "#cfdbe3", "#f0d79a"];
const ROOFS = ["#c4614a", "#a8483f", "#64788a", "#8a5a44", "#4f7f78"];
const HOUSE_HEIGHT = [0.95, 1.45, 2, 2.9, 4.4];

function garden(m, fx, kind, x, y) {
    const g = GROUND;
    const corners = [
        [1.2, 0.06],
        [0.06, 1.2],
        [1.19, 1.19]
    ].map(([a, b]) => [x + a, y + b]);
    if (kind === "sapins") for (const [a, b] of corners) tree(m, a, b, g, 0.6, "pine");
    if (kind === "lanternes")
        for (const [a, b] of corners) {
            m.box(a - 0.03, b - 0.03, g, 0.06, 0.06, 0.16, "#5b626d");
            m.box(a - 0.045, b - 0.045, g + 0.16, 0.09, 0.09, 0.1, "#ffb14d", MAT.NEON);
            m.roof(a - 0.07, b - 0.07, g + 0.27, 0.14, 0.14, 0.07, "#4a5160");
            fx.lights.push([a, b, 0.7, "#ff9d3d", 0.9]);
        }
    if (kind === "fontaine") {
        const [a, b] = corners[2];
        m.lathe(
            a,
            b,
            g,
            [
                [0.15, 0],
                [0.18, 0.11],
                [0.15, 0.11],
                [0.14, 0.06]
            ],
            "#e6dcc9"
        );
        m.lathe(
            a,
            b,
            g + 0.09,
            [
                [0.15, 0],
                [0, 0.001]
            ],
            "#4fc0dc",
            MAT.WATER
        );
        fx.emitters.push([a, b, g + 0.1, 4, 26]);
        fx.lights.push([a, b, 0.7, "#6fd6ff", 0.8]);
    }
    if (kind === "fleurs")
        for (let k = 0; k < 9; k++)
            for (const [a, b] of [
                [x + 1.2, y + 0.1 + k * 0.13],
                [x + 0.1 + k * 0.13, y + 1.2]
            ]) {
                bush(m, a, b, g, 0.045, "#5d9a48");
                flower(m, a, b, g + 0.04);
            }
}

// Boîte aux lettres : l'habitant a laissé un mot
function mailbox(m, x, y) {
    m.box(x - 0.012, y - 0.012, GROUND, 0.024, 0.024, 0.17, "#6b4434");
    m.box(x - 0.06, y - 0.04, GROUND + 0.17, 0.12, 0.08, 0.08, "#d0453a");
    m.box(x - 0.035, y + 0.04, GROUND + 0.185, 0.07, 0.006, 0.045, "#fff4d8", MAT.NEON, 0);
    m.box(x + 0.06, y - 0.01, GROUND + 0.21, 0.01, 0.02, 0.09, "#f7c948", MAT.NEON, 0);
}

function flag(m, x, y, z) {
    m.rod([x, y, z - 0.1], [x, y, z + 0.6], 0.012, "#f4efe6", MAT.METAL);
    m.sphere(x, y, z + 0.62, 0.028, "#f7c948", MAT.METAL);
    m.poly(
        [
            [x, y, z + 0.58],
            [x + 0.36, y + 0.1, z + 0.48],
            [x, y, z + 0.34]
        ],
        "#ffc62e",
        MAT.NEON
    );
}

function house(m, fx, r, i, x, y) {
    const g = GROUND;
    const style = r.style || {};
    if (r.word) mailbox(m, x + 0.94, y + 1.21);
    const wall = style.wall || WALLS[(i * 5 + 1) % WALLS.length];
    const top = style.roof || ROOFS[(i * 3 + 2) % ROOFS.length];
    const topMat = style.roof === "#efbf35" ? MAT.METAL : MAT.WALL;
    const door = (a, edge, w, h) => {
        m.box(x + a, y + edge - 0.01, g, w, 0.025, h, "#6b4434", MAT.WALL, 0.004);
        m.box(x + a - 0.03, y + edge, g, w + 0.06, 0.09, 0.03, "#d8cdb9");
    };
    const chimney = (z) => {
        m.box(x + 0.75, y + 0.36, g + z, 0.11, 0.11, 0.36, "#b5654c");
        fx.emitters.push([x + 0.805, y + 0.415, g + z + 0.38, 0, 16]);
    };
    const block = (inset, h, z, rows, cols, color = wall) => {
        const s = 1.25 - inset * 2;
        m.box(x + inset, y + inset, g + z, s, s, h, color);
        m.windows(x + inset, y + inset, g + z, s, s, h, rows, cols);
    };
    const ledge = (inset, z) =>
        m.box(x + inset - 0.03, y + inset - 0.03, g + z, 1.31 - inset * 2, 1.31 - inset * 2, 0.05, "#f7efdf");
    const balconies = (edge, zs) => {
        for (const z of zs) {
            m.box(x + 0.4, y + edge, g + z, 0.45, 0.13, 0.025, "#f2eadb");
            m.box(x + 0.4, y + edge + 0.115, g + z, 0.45, 0.012, 0.11, "#4a5160", MAT.METAL, 0);
        }
    };
    const shapes = [
        () => {
            block(0.3, 0.42, 0, 1, 2, style.wall || "#c2925f");
            door(0.55, 0.95, 0.14, 0.28);
            m.roof(x + 0.2, y + 0.2, g + 0.44, 0.85, 0.85, 0.42, top, 0.3);
            chimney(0.42);
        },
        () => {
            block(0.19, 0.68, 0, 2, 3);
            door(0.54, 1.06, 0.16, 0.3);
            m.box(x + 0.46, y + 1.06, g + 0.33, 0.32, 0.12, 0.03, top);
            m.roof(x + 0.08, y + 0.08, g + 0.71, 1.09, 1.09, 0.58, top, 0.35);
            chimney(0.82);
        },
        () => {
            block(0.14, 1.4, 0, 4, 4);
            door(0.52, 1.11, 0.2, 0.3);
            balconies(1.11, [0.7, 1.05]);
            ledge(0.14, 1.4);
            m.roof(x + 0.12, y + 0.12, g + 1.48, 1.01, 1.01, 0.42, top, 0.5);
        },
        () => {
            block(0.14, 2.2, 0, 7, 4);
            door(0.52, 1.11, 0.2, 0.28);
            balconies(1.11, [0.63, 0.94, 1.26, 1.57]);
            ledge(0.14, 2.2);
            m.box(x + 0.4, y + 0.4, g + 2.25, 0.5, 0.45, 0.3, top, topMat);
            for (const [a, b] of [
                [0.27, 0.95],
                [0.96, 0.96],
                [0.96, 0.27]
            ])
                bush(m, x + a, y + b, g + 2.25, 0.09);
        },
        () => {
            block(0.1, 2.3, 0, 7, 5);
            door(0.48, 1.15, 0.28, 0.28);
            ledge(0.1, 2.3);
            block(0.25, 1, 2.35, 3, 4);
            ledge(0.25, 3.35);
            m.roof(x + 0.23, y + 0.23, g + 3.43, 0.79, 0.79, 0.72, style.roof || "#e0a93f");
            m.rod([x + 0.625, y + 0.625, g + 4.1], [x + 0.625, y + 0.625, g + 4.4], 0.01, "#f0d089", MAT.METAL);
        }
    ];
    shapes[r.tier]();
    garden(m, fx, style.garden, x, y);
    if (r.you) flag(m, x + 0.625, y + 0.625, g + [0.85, 1.28, 1.9, 2.55, 4.3][r.tier]);
    fx.lights.push([x + 0.62, y + 1.25, 0.6, "#ffb765", 0.4]);
}

const BRANDS = ["#d9694f", "#3f8fb5", "#e0a63a", "#5a9e76", "#8a6cb8"];
const FIRM_HEIGHT = [0.8, 1.9, 2.1, 3.1, 5];
const FIRM_ROOF = [0.54, 0.9, 1.55, 2.71, 4];
// Écran du logo : taille, hauteur du bas, avancée de la façade
const LOGO_SPOT = [
    [0.42, 0.56, 0.98],
    [0.5, 0.66, 1.17],
    [0.6, 0.82, 1.125],
    [0.66, 1.78, 1.105],
    [0.7, 1.72, 1.135]
];

// Écran dessiné point par point ; les points voisins de même couleur sont réunis.
// side : 0 = façade sud (+y), 1 = façade est (+x) ; pixels : lignes de couleurs, de haut en bas
function screen(m, pixels, x, y, z, size, side) {
    const n = pixels.length;
    const normal = side ? [1, 0, 0] : [0, 1, 0];
    // Vu de face, la gauche de l'image est à l'est sur la façade sud, au nord sur la façade est
    const at = (u, v) => (side ? [x, y + size * (u - 0.5), z + v] : [x + size * (0.5 - u), y, z + v]);
    pixels.forEach((line, r) => {
        const [top, low] = [size * (1 - r / n), size * (1 - (r + 1) / n)];
        for (let from = 0, to = 1; from < n; from = to++) {
            while (to < n && line[to] === line[from]) to++;
            const [a, b] = [from / n, to / n];
            m.poly([at(a, low), at(b, low), at(b, top), at(a, top)], line[from], MAT.NEON, { normal });
        }
    });
}

function logo(m, f, x, y) {
    if (!f.pixels) return;
    const [size, z, edge] = LOGO_SPOT[f.tier];
    const [half, frame, back] = [size / 2, 0.025, 0.04];
    const bottom = GROUND + z;
    const wide = size + frame * 2;
    m.box(x + 0.625 - half - frame, y + edge, bottom - frame, wide, back, wide, "#2b303b", MAT.METAL, 0.006);
    screen(m, f.pixels, x + 0.625, y + edge + back + 0.004, bottom, size, 0);
    if (f.tier < 2) return;
    m.box(x + edge, y + 0.625 - half - frame, bottom - frame, back, wide, wide, "#2b303b", MAT.METAL, 0.006);
    screen(m, f.pixels, x + edge + back + 0.004, y + 0.625, bottom, size, 1);
}

// Coupe de l'entreprise de la semaine, sur le toit
function cup(m, fx, x, y, z) {
    m.box(x - 0.09, y - 0.09, z, 0.18, 0.18, 0.08, "#3a2f2a");
    const outline = [
        [0.06, 0.08],
        [0.02, 0.12],
        [0.02, 0.2],
        [0.09, 0.27],
        [0.12, 0.42]
    ];
    m.lathe(x, y, z, outline, "#f7c948", MAT.METAL);
    fx.lights.push([x, y, z + 0.3, "#ffd76a", 0.7]);
}

function firm(m, fx, f, i, x, y) {
    const g = GROUND;
    const brand = f.color || BRANDS[i % BRANDS.length];
    const slab = (inset, z) => m.box(x + inset, y + inset, g + z, 1.25 - inset * 2, 1.25 - inset * 2, 0.1, brand);
    const office = (inset, h, z, rows, color) => {
        const s = 1.25 - inset * 2;
        m.box(x + inset, y + inset, g + z, s, s, h, color, MAT.METAL);
        m.windows(x + inset, y + inset, g + z, s, s, h, rows, 5, { frame: null, glass: "#8fc0d8", fill: 0.8 });
    };
    const units = (z) => {
        m.box(x + 0.3, y + 0.35, g + z, 0.22, 0.18, 0.13, "#dfe5e8");
        m.box(x + 0.65, y + 0.6, g + z, 0.18, 0.26, 0.1, "#cfd6da");
    };
    const shapes = [
        () => {
            m.box(x + 0.15, y + 0.25, g, 0.95, 0.75, 0.46, "#ddd4c5");
            m.windows(x + 0.15, y + 0.25, g, 0.95, 0.75, 0.46, 1, 4);
            m.box(x + 0.11, y + 0.21, g + 0.46, 1.03, 0.83, 0.08, brand);
            m.box(x + 0.2, y + 1, g + 0.32, 0.85, 0.16, 0.03, brand);
        },
        () => {
            m.box(x + 0.1, y + 0.1, g, 1.05, 1.05, 0.62, "#cdbfae");
            m.windows(x + 0.1, y + 0.1, g, 1.05, 1.05, 0.62, 1, 5);
            // Toit en dents de scie
            for (let k = 0; k < 3; k++) {
                const [a, b, z] = [x + 0.1 + k * 0.35, x + 0.45 + k * 0.35, g + 0.62];
                const [y0, y1] = [y + 0.1, y + 1.15];
                m.poly(
                    [
                        [a, y0, z],
                        [a, y1, z],
                        [b, y1, z + 0.24],
                        [b, y0, z + 0.24]
                    ],
                    brand,
                    MAT.ROOF,
                    { out: [0, 0, 1] }
                );
                m.poly(
                    [
                        [b, y0, z],
                        [b, y1, z],
                        [b, y1, z + 0.24],
                        [b, y0, z + 0.24]
                    ],
                    "#8fc0d8",
                    MAT.GLASS,
                    { normal: [1, 0, 0], rnd: 0.2 }
                );
                for (const [yy, n] of [
                    [y0, -1],
                    [y1, 1]
                ])
                    m.poly(
                        [
                            [a, yy, z],
                            [b, yy, z],
                            [b, yy, z + 0.24]
                        ],
                        "#cdbfae",
                        MAT.WALL,
                        { normal: [0, n, 0] }
                    );
            }
            for (const [a, h] of [
                [0.3, 1.1],
                [0.62, 0.9]
            ]) {
                m.tube(x + a, y + 0.3, g + 0.6, 0.09, 0.065, h, "#b5654c", MAT.WALL, 14);
                m.tube(x + a, y + 0.3, g + 0.5 + h, 0.08, 0.08, 0.06, "#f4efe6", MAT.WALL, 14);
                fx.emitters.push([x + a, y + 0.3, g + 0.65 + h, 0, 34]);
            }
        },
        () => {
            office(0.14, 1.45, 0, 5, "#8ea6b8");
            slab(0.11, 1.45);
            units(1.55);
        },
        () => {
            slab(0.09, 0);
            m.box(x + 0.09, y + 0.09, g + 0.1, 1.07, 1.07, 0.26, brand);
            office(0.16, 2.25, 0.36, 9, "#7f9db5");
            slab(0.13, 2.61);
            units(2.71);
        },
        () => {
            m.box(x + 0.06, y + 0.06, g, 1.13, 1.13, 0.4, brand);
            m.windows(x + 0.06, y + 0.06, g, 1.13, 1.13, 0.4, 1, 6, { frame: null, fill: 0.75 });
            office(0.13, 2.15, 0.4, 9, "#6f93b3");
            slab(0.1, 2.55);
            office(0.27, 1.25, 2.65, 5, "#7ea3c0");
            slab(0.24, 3.9);
            m.lathe(
                x + 0.625,
                y + 0.625,
                g + 4,
                [
                    [0.05, 0],
                    [0.008, 0.85]
                ],
                "#e6ecef",
                MAT.METAL
            );
            m.sphere(x + 0.625, y + 0.625, g + 4.87, 0.03, "#ff4a4f", MAT.BEACON);
        }
    ];
    shapes[f.tier]();
    logo(m, f, x, y);
    if (f.champion) cup(m, fx, x + 0.95, y + 0.32, g + FIRM_ROOF[f.tier]);
    // Enseigne lumineuse
    const h = [0.4, 0.5, 1.3, 2.45, 3.75][f.tier];
    const edge = [1.0, 1.15, 1.11, 1.09, 0.98][f.tier];
    m.box(x + 0.4, y + edge, g + h, 0.45, 0.03, 0.1, brand, MAT.NEON, 0.004);
    if (f.you) flag(m, x + 0.4, y + 0.85, g + FIRM_HEIGHT[f.tier] - [0.25, 1, 0.55, 0.4, 1][f.tier]);
    fx.lights.push([x + 0.62, y + 1.25, 0.8, brand, 0.6]);
}

module.exports = { HOUSE_HEIGHT, flag, house, FIRM_HEIGHT, firm };
