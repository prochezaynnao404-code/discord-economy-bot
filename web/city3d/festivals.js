const { MAT, hash } = require("./mesh");
const { GROUND: Z, TAU } = require("./props");

/*
==================================================
VILLE 3D : DÉCORS DE FÊTE
state.party.id : nouvelan, anniversaire, halloween ou valentin.
decorate est appelé pour chaque îlot ; center : le milieu de l'îlot est libre.
==================================================
*/

const BRIGHT = ["#ffd75e", "#ff6478", "#6fd8ff", "#c08cff", "#7bf09a"];
const GARLANDS = {
    nouvelan: BRIGHT,
    anniversaire: BRIGHT,
    halloween: ["#ff8a1f", "#8a4dff", "#ffb52e", "#6a35c9", "#ff6a00"],
    valentin: ["#ff5c8a", "#fff2f5", "#ff8fb0", "#e0245e", "#ffc4d3"]
};
const garlandColors = (party) => GARLANDS[party.id] ?? BRIGHT;

// Les visages regardent la caméra de départ, au sud-est
const FRONT = Math.PI / 4;

function pumpkin(m, x, y, z, r) {
    for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU;
        const at = [x + Math.cos(a) * r * 0.36, y + Math.sin(a) * r * 0.36, z + r * 0.72];
        m.sphere(...at, r * 0.68, k % 2 ? "#f07d1a" : "#e56c10", MAT.WALL, { seg: 10, rings: 8, squash: 1.1 });
    }
    m.rod([x, y, z + r * 1.35], [x + r * 0.12, y, z + r * 1.78], r * 0.11, "#5d7a35");
    const [dx, dy] = [Math.cos(FRONT), Math.sin(FRONT)];
    const face = (points) =>
        m.poly(
            points.map(([s, h]) => {
                const off = r * (1.1 - Math.abs(s) * 0.32);
                return [x + dx * off - dy * s * r, y + dy * off + dx * s * r, z + h * r];
            }),
            "#ffd24a",
            MAT.NEON,
            { normal: [dx, dy, 0] }
        );
    for (const s of [-1, 1])
        face([
            [0.2 * s, 0.86],
            [0.56 * s, 0.86],
            [0.4 * s, 1.16]
        ]);
    face([
        [-0.5, 0.62],
        [-0.22, 0.4],
        [0.22, 0.4],
        [0.5, 0.62],
        [0.2, 0.56],
        [-0.2, 0.56]
    ]);
}

function ghost(m, x, y, z, s) {
    const profile = [
        [0.13, 0],
        [0.12, 0.12],
        [0.12, 0.24],
        [0.09, 0.33],
        [0, 0.37]
    ].map(([r, h]) => [r * s, h * s]);
    m.lathe(x, y, z, profile, "#f3f1fa", MAT.SOFT, { seg: 14, smooth: true });
    for (const side of [-0.32, 0.32]) {
        const a = FRONT + side;
        m.sphere(x + Math.cos(a) * 0.115 * s, y + Math.sin(a) * 0.115 * s, z + 0.24 * s, 0.022 * s, "#231c33");
    }
}

const HEART = Array.from({ length: 24 }, (_, i) => {
    const t = (i / 24) * TAU;
    const up = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    return [Math.sin(t) ** 3, up / 16];
});

// Cœur bombé, face à la caméra de départ (NEON : la neige ne tient pas dessus)
function heart(m, x, y, z, s, color) {
    const [dx, dy] = [Math.cos(FRONT), Math.sin(FRONT)];
    const at = (w, h, off) => [x - dy * w * s + dx * off * s, y + dx * w * s + dy * off * s, z + h * s];
    for (const side of [1, -1]) {
        for (let i = 0; i < HEART.length; i++) {
            const [a, b] = [HEART[i], HEART[(i + 1) % HEART.length]];
            m.poly([at(0, 0.1, side * 0.42), at(...a, 0), at(...b, 0)], color, MAT.NEON, {
                out: [dx * side, dy * side, 0]
            });
        }
    }
}

function balloons(m, x, y, z, colors, n, { shape = "round", s = 1 } = {}) {
    for (let k = 0; k < 3; k++) {
        const a = k * 2.1 + n;
        const top = [x + Math.cos(a) * 0.13 * s, y + Math.sin(a) * 0.13 * s, z + (0.5 + hash(n, k) * 0.22) * s];
        m.rod([x, y, z], [top[0], top[1], top[2] - 0.08 * s], 0.003 * s, "#f4efe6", MAT.WALL, 3);
        const color = colors[(k + n) % colors.length];
        if (shape === "heart") heart(m, ...top, 0.11 * s, color);
        else m.sphere(...top, 0.095 * s, color, MAT.WALL, { seg: 12, rings: 9, squash: 1.2 });
    }
}

function cake(m, x, y, z, s = 1) {
    const tiers = [
        [0.27, 0.15, "#f7a8b8"],
        [0.19, 0.13, "#fff3e2"],
        [0.11, 0.11, "#8fd3f0"]
    ].map(([r, h, color]) => [r * s, h * s, color]);
    let top = z;
    for (const [r, h, color] of tiers) {
        m.tube(x, y, top, r, r, h, color, MAT.WALL, 22);
        for (let k = 0; k < 14; k++) {
            const a = (k / 14) * TAU;
            m.sphere(x + Math.cos(a) * r, y + Math.sin(a) * r, top + h, 0.026 * s, "#fffaf2", MAT.WALL, {
                seg: 6,
                rings: 4
            });
        }
        top += h;
    }
    for (let k = 0; k < 5; k++) {
        const [cx, cy] = [x + Math.cos((k / 5) * TAU) * 0.06 * s, y + Math.sin((k / 5) * TAU) * 0.06 * s];
        m.rod([cx, cy, top], [cx, cy, top + 0.11 * s], 0.009 * s, BRIGHT[k]);
        m.sphere(cx, cy, top + 0.13 * s, 0.016 * s, "#ffcf5a", MAT.NEON, { seg: 6, rings: 4, squash: 1.6 });
    }
}

const DECORS = {
    halloween(m, fx, { x, y, n, center }) {
        pumpkin(m, x + 2.76, y + 0.2, Z, 0.14);
        pumpkin(m, x + 0.2, y + 2.76, Z, 0.16);
        pumpkin(m, x + 2.82, y + 2.8, Z, 0.13);
        if (!center) return;
        if (n % 2) return ghost(m, x + 1.5, y + 1.5, Z + 0.08, 1.35);
        pumpkin(m, x + 1.5, y + 1.5, Z, 0.24);
        fx.lights.push([x + 1.5, y + 1.5, 1, "#ff8a1f", 0.7]);
    },
    valentin(m, fx, { x, y, n, center }) {
        balloons(m, x + 2.94, y + 0.06, Z + 0.5, GARLANDS.valentin, n, { shape: "heart" });
        if (!center) return;
        m.rod([x + 1.5, y + 1.5, Z], [x + 1.5, y + 1.5, Z + 0.3], 0.02, "#f4efe6");
        heart(m, x + 1.5, y + 1.5, Z + 0.52, 0.27, "#ee2f63");
    },
    anniversaire(m, fx, { x, y, n, center }) {
        balloons(m, x + 2.94, y + 0.06, Z + 0.5, BRIGHT, n);
        balloons(m, x + 0.06, y + 2.94, Z + 0.5, BRIGHT, n + 2);
        if (center) cake(m, x + 1.5, y + 1.5, Z);
    }
};

// Grands décors sur la pelouse, tout autour de l'île
const SHORE_DECORS = {
    halloween(m, fx, { x, y, n }) {
        if (n % 3 === 1) return ghost(m, x, y, 0.1, 2.3);
        pumpkin(m, x, y, 0, 0.38);
        fx.lights.push([x, y, 1.4, "#ff8a1f", 0.8]);
    },
    valentin(m, fx, { x, y, n }) {
        if (n % 2) return balloons(m, x, y, 0, GARLANDS.valentin, n, { shape: "heart", s: 2.2 });
        m.rod([x, y, 0], [x, y, 0.4], 0.03, "#f4efe6");
        heart(m, x, y, 0.75, 0.42, "#ee2f63");
    },
    anniversaire(m, fx, { x, y, n }) {
        if (n % 3 === 2) return cake(m, x, y, 0, 1.7);
        balloons(m, x, y, 0, BRIGHT, n, { s: 2.2 });
    }
};

const decorateShore = (party, m, fx, spot) => SHORE_DECORS[party?.id]?.(m, fx, spot);
const decorate = (party, m, fx, spot) => DECORS[party?.id]?.(m, fx, spot);

module.exports = { garlandColors, decorate, decorateShore };
