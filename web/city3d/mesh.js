/*
==================================================
VILLE 3D : CONSTRUCTION DES VOLUMES
Une case = 1 unité, z vers le haut. Chaque sommet porte une position, une
normale, une matière (MAT) et une couleur ; l'alpha de la couleur est un
nombre au hasard utilisé par les matières (fenêtres allumées, teintes).
==================================================
*/

const MAT = {
    WALL: 0,
    GLASS: 1, // fenêtre : reflète le ciel, éclairée la nuit
    LEAF: 2,
    GRASS: 3,
    SAND: 4,
    ROAD: 5,
    METAL: 6,
    LAMP: 7, // lumineux la nuit seulement
    WATER: 8,
    ROOF: 9,
    PAVING: 10,
    BEACON: 11, // clignote, jour et nuit
    TINT: 12, // prend la couleur de l'objet (voitures, passants)
    NEON: 13, // toujours lumineux
    SOFT: 14 // nuages
};

const STRIDE = 20;

// Hasard reproductible : la ville garde le même aspect à chaque visite
const hash = (...v) => {
    const s = Math.sin(v.reduce((sum, n, i) => sum + n * [12.9898, 78.233, 37.719, 4.581][i % 4], 1.7)) * 43758.5453;
    return s - Math.floor(s);
};

const rgbCache = new Map();
function rgb(hex) {
    let c = rgbCache.get(hex);
    if (!c) rgbCache.set(hex, (c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))));
    return c;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => {
    const l = Math.hypot(...v) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
};

class Mesh {
    // season : "hiver", "printemps", "ete" ou "automne" ; elle change la couleur des arbres
    constructor(season = "ete") {
        this.season = season;
        this.data = [];
        this.index = [];
        this.count = 0;
    }

    vert(x, y, z, n, color, mat, rnd = 0.5) {
        const c = rgb(color);
        this.data.push(x, y, z, n[0], n[1], n[2], mat, c[0], c[1], c[2], rnd);
        return this.count++;
    }

    // Points dans l'ordre du contour ; la normale est orientée vers "out" si elle est donnée
    poly(points, color, mat = MAT.WALL, { normal, out, rnd } = {}) {
        let n = normal || unit(cross(sub(points[1], points[0]), sub(points[2], points[0])));
        if (out && n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) n = n.map((v) => -v);
        const first = points.map((p) => this.vert(p[0], p[1], p[2], n, color, mat, rnd))[0];
        for (let i = 2; i < points.length; i++) this.index.push(first, first + i - 1, first + i);
    }

    flat(x, y, z, w, d, color, mat = MAT.PAVING) {
        const points = [
            [x, y, z],
            [x + w, y, z],
            [x + w, y + d, z],
            [x, y + d, z]
        ];
        this.poly(points, color, mat, { normal: [0, 0, 1] });
    }

    // Boîte aux arêtes du haut adoucies : elles accrochent la lumière
    box(x, y, z, w, d, h, color, mat = MAT.WALL, bevel = 0.018) {
        const b = Math.min(bevel, w / 3, d / 3, h / 2);
        const corner = [
            [x, y],
            [x + w, y],
            [x + w, y + d],
            [x, y + d]
        ];
        const inner = [
            [x + b, y + b],
            [x + w - b, y + b],
            [x + w - b, y + d - b],
            [x + b, y + d - b]
        ];
        const normals = [
            [0, -1, 0],
            [1, 0, 0],
            [0, 1, 0],
            [-1, 0, 0]
        ];
        const [mid, top] = [z + h - b, z + h];
        const rnd = hash(x, y, z);
        for (let i = 0; i < 4; i++) {
            const [a, c] = [corner[i], corner[(i + 1) % 4]];
            const [ia, ic] = [inner[i], inner[(i + 1) % 4]];
            const n = normals[i];
            this.poly(
                [
                    [...a, z],
                    [...c, z],
                    [...c, mid],
                    [...a, mid]
                ],
                color,
                mat,
                { normal: n, rnd }
            );
            if (b > 0) {
                const slope = [n[0] * 0.707, n[1] * 0.707, 0.707];
                this.poly(
                    [
                        [...a, mid],
                        [...c, mid],
                        [...ic, top],
                        [...ia, top]
                    ],
                    color,
                    mat,
                    { normal: slope, rnd }
                );
            }
        }
        this.poly(
            inner.map((p) => [...p, top]),
            color,
            mat,
            { normal: [0, 0, 1], rnd }
        );
    }

    // Fenêtres encadrées sur les quatre faces d'une boîte
    windows(x, y, z, w, d, h, rows, cols, { frame = "#f3ece0", glass = "#5f86a3", fill = 0.56 } = {}) {
        const faces = [
            { o: [x, y], u: [1, 0], n: [0, -1, 0], l: w },
            { o: [x + w, y], u: [0, 1], n: [1, 0, 0], l: d },
            { o: [x + w, y + d], u: [-1, 0], n: [0, 1, 0], l: w },
            { o: [x, y + d], u: [0, -1], n: [-1, 0, 0], l: d }
        ];
        faces.forEach(({ o, u, n, l }, side) => {
            const [cw, ch] = [l / cols, h / rows];
            const at = (s, t, off) => [o[0] + u[0] * s + n[0] * off, o[1] + u[1] * s + n[1] * off, t];
            const pane = (s0, s1, t0, t1, off, color, mat, rnd) =>
                this.poly([at(s0, t0, off), at(s1, t0, off), at(s1, t1, off), at(s0, t1, off)], color, mat, {
                    normal: n,
                    rnd
                });
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const [s0, s1] = [(c + 0.5 - fill / 2) * cw, (c + 0.5 + fill / 2) * cw];
                    const [t0, t1] = [z + (r + 0.24) * ch, z + (r + 0.8) * ch];
                    const e = Math.min(0.014, cw * 0.1);
                    if (frame) pane(s0 - e, s1 + e, t0 - e, t1 + e, 0.005, frame, MAT.WALL, 0.5);
                    pane(s0, s1, t0, t1, 0.011, glass, MAT.GLASS, hash(x + c, y + side * 3.1, r + z));
                }
            }
        });
    }

    // Toit à quatre pentes, avec débord ; ridge : longueur du faîtage (0 = pointe)
    roof(x, y, z, w, d, h, color, ridge = 0) {
        this.box(x, y, z - 0.03, w, d, 0.035, color, MAT.WALL, 0.008);
        const [cx, cy] = [x + w / 2, y + d / 2];
        const [a, b] = [
            [cx - ridge / 2, cy, z + h],
            [cx + ridge / 2, cy, z + h]
        ];
        const c = [
            [x, y, z],
            [x + w, y, z],
            [x + w, y + d, z],
            [x, y + d, z]
        ];
        const up = { out: [0, 0, 1], rnd: hash(x, y) };
        this.poly([c[0], c[1], b, a], color, MAT.ROOF, up);
        this.poly([c[2], c[3], a, b], color, MAT.ROOF, up);
        this.poly([c[1], c[2], b], color, MAT.ROOF, up);
        this.poly([c[3], c[0], a], color, MAT.ROOF, up);
    }

    // Solide de révolution. profile : [[rayon, z], …] de bas en haut ; smooth : profil arrondi
    lathe(cx, cy, z, profile, color, mat = MAT.WALL, { seg = 18, smooth = false } = {}) {
        const slope = profile.slice(1).map(([r, h], i) => unit([h - profile[i][1], 0, profile[i][0] - r]));
        for (let i = 0; i < profile.length - 1; i++) {
            const blend = (a, b) => (smooth && a && b ? unit([a[0] + b[0], 0, a[2] + b[2]]) : b || a);
            const ends = [
                smooth ? blend(slope[i - 1], slope[i]) : slope[i],
                smooth ? blend(slope[i + 1], slope[i]) : slope[i]
            ];
            const start = this.count;
            for (let s = 0; s <= seg; s++) {
                const a = (s / seg) * Math.PI * 2;
                const [ca, sa] = [Math.cos(a), Math.sin(a)];
                [0, 1].forEach((k) => {
                    const [r, h] = profile[i + k];
                    const n = ends[k];
                    this.vert(cx + ca * r, cy + sa * r, z + h, [ca * n[0], sa * n[0], n[2]], color, mat);
                });
            }
            for (let s = 0; s < seg; s++) {
                const k = start + s * 2;
                this.index.push(k, k + 2, k + 3, k, k + 3, k + 1);
            }
        }
    }

    tube(cx, cy, z, r0, r1, h, color, mat = MAT.WALL, seg = 16) {
        this.lathe(
            cx,
            cy,
            z,
            [
                [r0, 0],
                [r1, h],
                [0, h]
            ],
            color,
            mat,
            { seg }
        );
    }

    // bumps : feuillage irrégulier
    sphere(cx, cy, cz, r, color, mat = MAT.WALL, { squash = 1, seg = 10, rings = 6, bumps = 0 } = {}) {
        const start = this.count;
        const rnd = hash(cx, cy, cz);
        for (let i = 0; i <= rings; i++) {
            const v = (i / rings) * Math.PI;
            for (let s = 0; s <= seg; s++) {
                const a = (s / seg) * Math.PI * 2;
                const n = [Math.sin(v) * Math.cos(a), Math.sin(v) * Math.sin(a), Math.cos(v)];
                const k = r * (1 + bumps * Math.sin(a * 3 + rnd * 9) * Math.sin(v * 4 + rnd * 20));
                this.vert(cx + n[0] * k, cy + n[1] * k, cz + n[2] * k * squash, n, color, mat, rnd);
            }
        }
        for (let i = 0; i < rings; i++) {
            for (let s = 0; s < seg; s++) {
                const k = start + i * (seg + 1) + s;
                this.index.push(k, k + seg + 1, k + seg + 2, k, k + seg + 2, k + 1);
            }
        }
    }

    // Tige entre deux points
    rod(a, b, r, color, mat = MAT.WALL, seg = 6) {
        const dir = unit(sub(b, a));
        const u = unit(cross(dir, Math.abs(dir[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]));
        const v = cross(dir, u);
        const start = this.count;
        for (let s = 0; s <= seg; s++) {
            const t = (s / seg) * Math.PI * 2;
            const n = [0, 1, 2].map((i) => u[i] * Math.cos(t) + v[i] * Math.sin(t));
            for (const p of [a, b]) this.vert(p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r, n, color, mat);
        }
        for (let s = 0; s < seg; s++) {
            const k = start + s * 2;
            this.index.push(k, k + 2, k + 3, k, k + 3, k + 1);
        }
    }

    finish() {
        const buffer = new ArrayBuffer(this.count * STRIDE);
        const view = new DataView(buffer);
        for (let i = 0; i < this.count; i++) {
            const [s, o] = [i * 11, i * STRIDE];
            for (let k = 0; k < 3; k++) {
                view.setFloat32(o + k * 4, this.data[s + k], true);
                view.setInt8(o + 12 + k, Math.round(this.data[s + 3 + k] * 127));
            }
            view.setUint8(o + 15, this.data[s + 6]);
            for (let k = 0; k < 3; k++) view.setUint8(o + 16 + k, this.data[s + 7 + k]);
            view.setUint8(o + 19, Math.round(this.data[s + 10] * 255));
        }
        return { buffer, index: new Uint32Array(this.index) };
    }
}

module.exports = { MAT, STRIDE, hash, rgb, Mesh };
