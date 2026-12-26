const { createCanvas } = require("@napi-rs/canvas");

const { FONT } = require("./fonts");
const { MAT, STRIDE, Mesh, hash, rgb } = require("../web/city3d/mesh");
const { PITCH, COLS, LOTS, layout, shoreline } = require("../web/city3d/plan");
const { buildCity, createTraffic, SEA } = require("../web/city3d/scene");
const { multiply, lookAt, ortho, invert, viewFrom, fitDistance } = require("../web/city3d/camera");
const { car, walker, boat, bird } = require("../web/city3d/props");
const { wheel } = require("../web/city3d/projects");
const { craneJib } = require("../web/city3d/monuments");

/*
==================================================
PHOTO DE LA VILLE : DESSIN (sans carte graphique ni navigateur)
Les volumes sont ceux de la page web (web/city3d). Trois étapes :
1. carte des ombres : la ville vue du soleil
2. pour chaque pixel, le triangle visible et sa profondeur
3. couleur de chaque pixel : soleil, ombre, ciel, eau
L'image est calculée deux fois plus grande puis réduite (bords lisses), par
bandes horizontales pour ne pas prendre trop de mémoire.
Quelques secondes de calcul : à lancer dans un fil séparé (cityPhoto.js).
==================================================
*/

const [WIDTH, HEIGHT] = [1600, 900];
const SMOOTH = 2;
const BANDS = 6;
const SHADOW = 2048;
const NOWHERE = 0xffffffff;
const NO_CUT = 1e3;
const SUN_COLOR = [3.1, 2.75, 2.15];
const SUN = (() => {
    const [x, y, z] = [0.85, -0.22, 0.72];
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
})();

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
    const t = clamp01((v - a) / (b - a));
    return t * t * (3 - 2 * t);
};
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);

function noise(x, y) {
    const [ix, iy] = [Math.floor(x), Math.floor(y)];
    let [fx, fy] = [x - ix, y - iy];
    fx *= fx * (3 - 2 * fx);
    fy *= fy * (3 - 2 * fy);
    return mix(mix(hash(ix, iy), hash(ix + 1, iy), fx), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx), fy);
}

/* ---------- Géométrie ---------- */

const shape = (draw) => {
    const m = new Mesh();
    draw(m);
    return m.finish();
};

// Rassemble tous les volumes dans de grands tableaux ; cut : hauteur construite (chantier)
class Scene {
    constructor() {
        this.parts = [];
    }

    // place : [x, y, z, taille, cap, , , , couleur], comme les objets mobiles de la page
    add({ buffer, index }, { place = [0, 0, 0, 1, 0], cut = NO_CUT } = {}) {
        const [x, y, z, scale, turn] = place;
        const tint = rgb(place[8] ?? "#ffffff");
        const count = buffer.byteLength / STRIDE;
        const [floats, bytes, signed] = [new Float32Array(buffer), new Uint8Array(buffer), new Int8Array(buffer)];
        const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
        const pos = new Float32Array(count * 3);
        const normal = new Float32Array(count * 3);
        const color = new Uint8Array(count * 4);
        const mat = new Uint8Array(count);
        for (let i = 0; i < count; i++) {
            const [f, b, p] = [i * (STRIDE / 4), i * STRIDE, i * 3];
            pos[p] = x + (floats[f] * cos - floats[f + 1] * sin) * scale;
            pos[p + 1] = y + (floats[f] * sin + floats[f + 1] * cos) * scale;
            pos[p + 2] = z + floats[f + 2] * scale;
            const [nx, ny] = [signed[b + 12] / 127, signed[b + 13] / 127];
            normal[p] = nx * cos - ny * sin;
            normal[p + 1] = nx * sin + ny * cos;
            normal[p + 2] = signed[b + 14] / 127;
            mat[i] = bytes[b + 15];
            for (let k = 0; k < 3; k++) color[i * 4 + k] = mat[i] === MAT.TINT ? tint[k] : bytes[b + 16 + k];
            color[i * 4 + 3] = bytes[b + 19];
        }
        this.parts.push({ pos, normal, color, mat, index, cut });
    }
}

// Remplit depth (et ids : numéro du triangle dans la ville) pour tous les triangles vus par matrix.
// view : { w, h, top, rows } ; image de w × h points, dont on ne dessine que rows lignes à partir de top
function rasterize(scene, matrix, { w, h, top = 0, rows = h }, depth, ids) {
    let first = 0;
    for (const { pos, index, cut } of scene.parts) {
        const count = pos.length / 3;
        const screen = new Float32Array(count * 4); // x, y, profondeur, 1 / w
        for (let i = 0; i < count; i++) {
            const [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
            const q = 1 / (matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15]);
            screen[i * 4] = ((matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) * q * 0.5 + 0.5) * w;
            screen[i * 4 + 1] =
                (0.5 - (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) * q * 0.5) * h - top;
            screen[i * 4 + 2] = (matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]) * q;
            screen[i * 4 + 3] = q;
        }
        for (let t = 0; t < index.length; t += 3) {
            const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
            const [za, zb, zc] = [pos[a * 3 + 2], pos[b * 3 + 2], pos[c * 3 + 2]];
            if (za > cut && zb > cut && zc > cut) continue;
            const [ax, ay, ad, aq] = [screen[a * 4], screen[a * 4 + 1], screen[a * 4 + 2], screen[a * 4 + 3]];
            const [bx, by, bd, bq] = [screen[b * 4], screen[b * 4 + 1], screen[b * 4 + 2], screen[b * 4 + 3]];
            const [cx, cy, cd, cq] = [screen[c * 4], screen[c * 4 + 1], screen[c * 4 + 2], screen[c * 4 + 3]];
            if (aq <= 0 || bq <= 0 || cq <= 0) continue;
            const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
            if (!area) continue;
            const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
            const x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
            const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
            const y1 = Math.min(rows - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
            const partial = za > cut || zb > cut || zc > cut;
            const [stepB, stepC] = [(cy - ay) / area, -(by - ay) / area];
            for (let y = y0; y <= y1; y++) {
                const [px, py] = [x0 + 0.5 - ax, y + 0.5 - ay];
                let kb = (px * (cy - ay) - py * (cx - ax)) / area;
                let kc = (py * (bx - ax) - px * (by - ay)) / area;
                for (let x = x0; x <= x1; x++, kb += stepB, kc += stepC) {
                    const ka = 1 - kb - kc;
                    if (ka < 0 || kb < 0 || kc < 0) continue;
                    const d = ka * ad + kb * bd + kc * cd;
                    const at = y * w + x;
                    if (d >= depth[at]) continue;
                    if (partial) {
                        const height = (ka * za * aq + kb * zb * bq + kc * zc * cq) / (ka * aq + kb * bq + kc * cq);
                        if (height > cut) continue;
                    }
                    depth[at] = d;
                    if (ids) ids[at] = first + t / 3;
                }
            }
        }
        first += index.length / 3;
    }
}

/* ---------- Lumière ---------- */

function createShadow(scene, center, radius) {
    const far = radius * 2;
    const from = [center[0] + SUN[0] * far, center[1] + SUN[1] * far, SUN[2] * far];
    const m = multiply(ortho(radius * 1.02, 0.5, far * 2), lookAt(from, [...center, 0]));
    const depth = new Float32Array(SHADOW * SHADOW).fill(2);
    rasterize(scene, m, { w: SHADOW, h: SHADOW }, depth, null);
    // Part de soleil reçue par ce point, adoucie sur 3 × 3 points
    return (x, y, z) => {
        const u = ((m[0] * x + m[4] * y + m[8] * z + m[12]) * 0.5 + 0.5) * SHADOW - 0.5;
        const v = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) * 0.5) * SHADOW - 0.5;
        const d = m[2] * x + m[6] * y + m[10] * z + m[14] - 0.0015;
        const [i, j] = [Math.round(u), Math.round(v)];
        if (i < 1 || j < 1 || i > SHADOW - 2 || j > SHADOW - 2) return 1;
        let lit = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (depth[(j + b) * SHADOW + i + a] >= d) lit++;
        return lit / 9;
    };
}

// Distance à la plage, lue dans une petite carte
function createShoreDistance(rows, center, size) {
    const n = 160;
    const outline = shoreline(rows, 0.78);
    const map = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            const [x, y] = [center[0] + (i / (n - 1) - 0.5) * size, center[1] + (j / (n - 1) - 0.5) * size];
            map[j * n + i] = Math.min(...outline.map(([a, b]) => Math.hypot(a - x, b - y)));
        }
    }
    return (x, y) => {
        const u = Math.min(n - 1.001, Math.max(0, ((x - center[0]) / size + 0.5) * (n - 1)));
        const v = Math.min(n - 1.001, Math.max(0, ((y - center[1]) / size + 0.5) * (n - 1)));
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const [fu, fv] = [u - i, v - j];
        const k = j * n + i;
        return mix(mix(map[k], map[k + 1], fu), mix(map[k + n], map[k + n + 1], fu), fv);
    };
}

const HORIZON = [0.78, 0.92, 0.98];
const ZENITH = [0.16, 0.42, 0.82];
function sky(up, out) {
    const t = clamp01(up) ** 0.55;
    for (let k = 0; k < 3; k++) out[k] = mix(HORIZON[k], ZENITH[k], t);
}

// Neige tenue par chaque matière quand elle regarde le ciel ; les toits gardent leur couleur
const SNOW_HOLD = {
    [MAT.WALL]: 0.85,
    [MAT.LEAF]: 0.85,
    [MAT.GRASS]: 0.95,
    [MAT.SAND]: 0.25,
    [MAT.ROAD]: 0.12,
    [MAT.METAL]: 0.3,
    [MAT.ROOF]: 0.35,
    [MAT.PAVING]: 0.5
};
const GLOSS = { [MAT.GLASS]: 1, [MAT.METAL]: 0.75, [MAT.WATER]: 1, [MAT.TINT]: 0.35 };
const GLOW = { [MAT.LAMP]: 0.35, [MAT.BEACON]: 1, [MAT.NEON]: 0.5 };

// Teinte propre à la matière, multipliée à la couleur du volume
function grain(mat, x, y, z) {
    if (mat === MAT.GRASS) return 0.8 + 0.3 * noise(x * 1.6, y * 1.6) + 0.14 * noise(x * 30, y * 30);
    if (mat === MAT.ROAD) return 0.85 + 0.2 * noise(x * 3, y * 3);
    if (mat === MAT.SAND) return 0.9 + 0.13 * noise(x * 12, y * 12);
    if (mat === MAT.ROOF) return 0.8 + 0.22 * smooth(0, 0.5, z * 17 - Math.floor(z * 17));
    if (mat === MAT.GLASS) return 0.4;
    return 1;
}

function shadeSolid(p, n, color, mat, view, snowy, sunlight, out) {
    const [x, y, z] = p;
    const g = grain(mat, x, y, z);
    const metal = mat === MAT.METAL ? 0.65 : 0;
    const soft = mat === MAT.LEAF ? 0.6 : mat === MAT.SOFT ? 1 : 0;
    const snow = snowy ? (SNOW_HOLD[mat] ?? 0) * smooth(0.3, 0.72, n[2]) * smooth(0.2, 0.5, noise(x * 2, y * 2)) : 0;
    const ndl = clamp01((n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2] + soft * 0.45) / (1 + soft * 0.45));
    const sun = ndl > 0 ? ndl * sunlight(x + n[0] * 0.03, y + n[1] * 0.03, z + n[2] * 0.03) : 0;
    const up = n[2] * 0.5 + 0.5;
    const gloss = (GLOSS[mat] ?? 0) * (1 - snow);
    const glow = GLOW[mat] ?? 0;
    // Pied des murs plus sombre : les volumes tiennent au sol
    const foot = n[2] < 0.5 && mat !== MAT.SAND ? 0.78 + 0.22 * smooth(0.05, 0.5, z) : 1;
    const facing = Math.max(0, -(n[0] * view[0] + n[1] * view[1] + n[2] * view[2]));
    const fresnel = gloss ? mix(0.07, 1, (1 - facing) ** 4) : 0;
    const mirror = [0, 0, 0];
    if (gloss) sky(Math.abs(view[2] + 2 * facing * n[2]), mirror);
    const AMBIENT = [
        [0.4, 0.5],
        [0.36, 0.6],
        [0.25, 0.78]
    ];
    const SNOW = [0.74, 0.8, 0.9];
    for (let k = 0; k < 3; k++) {
        const base = mix(LINEAR[color[k]] * g, SNOW[k], snow);
        const light = SUN_COLOR[k] * sun + mix(AMBIENT[k][0], AMBIENT[k][1], up);
        out[k] =
            base * (1 - metal * 0.6) * light * foot + mirror[k] * gloss * mix(fresnel, base * 1.5, metal) + base * glow;
    }
}

const SHALLOW = [0.14, 0.62, 0.6];
const MIDDLE = [0.02, 0.3, 0.42];
const DEEP = [0.008, 0.13, 0.27];
// Mer en ce point ; renvoie son opacité
function shadeSea(x, y, view, toShore, sunlight, center, out) {
    const d = toShore(x, y);
    const sun = sunlight(x, y, SEA);
    const ripple = noise(x * 2.2, y * 2.2) + 0.5 * noise(x * 5, y * 5) - 0.75;
    const fresnel = 0.03 + 0.97 * clamp01(1 + view[2] * (1 + ripple * 0.12)) ** 5;
    const mirror = [0, 0, 0];
    sky(-view[2] + ripple * 0.1, mirror);
    const [near, far] = [smooth(0.1, 4, d), smooth(2.5, 12, d)];
    const foam = smooth(0.22 + ripple * 0.12, 0.02, d) * 0.85;
    const haze = smooth(45, 210, Math.hypot(x - center[0], y - center[1]));
    for (let k = 0; k < 3; k++) {
        const body = mix(mix(SHALLOW[k], MIDDLE[k], near), DEEP[k], far) * (0.55 + 0.45 * sun) * (1 + ripple * 0.14);
        const wet = mix(mix(body, mirror[k], fresnel), SUN_COLOR[k] * 0.42 * sun + 0.5, foam);
        out[k] = mix(wet, HORIZON[k], haze);
    }
    return clamp01(smooth(-0.05, 0.85, d) * 0.55 + 0.42 + foam);
}

// Lumière réelle -> octet affichable, avec la même courbe que la page
const TONE = Uint8ClampedArray.from({ length: 4096 }, (_, i) => {
    const x = (i / 4095) * 8 * 0.62;
    const c = clamp01((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
    return mix(c, c * c * (3 - 2 * c), 0.22) ** (1 / 2.2) * 255;
});
const tone = (v) => TONE[Math.min(4095, Math.max(0, Math.round((v / 8) * 4095)))];

/* ---------- Assemblage ---------- */

function buildScene(state, season) {
    const plan = { state, season, shoreline, LOTS, PITCH, COLS, ...layout(state) };
    const built = buildCity(plan);
    const scene = new Scene();
    scene.add(built.solid);
    if (built.siteInfo) scene.add(built.site, { cut: built.siteInfo.cut });
    const items = createTraffic(plan, built.center, built.radius)(20);
    for (const [name, draw] of Object.entries({ car, walker, boat, bird })) {
        const model = shape(draw);
        for (const place of items[name]) scene.add(model, { place });
    }
    if (built.crane) scene.add(shape(craneJib), { place: [built.crane.x, built.crane.y, built.crane.z, 1, 0.9] });
    for (const at of built.wheels) scene.add(shape(wheel), { place: [...at, 1, 0] });
    return { ...built, scene, rows: plan.rows };
}

function frameCamera({ center, plots, rows }) {
    const cam = { x: center[0], y: center[1], z: 0.6, yaw: Math.PI / 4, pitch: 0.56, dist: 50 };
    const edge = shoreline(rows, 0.9).map(([x, y]) => [x, y, SEA]);
    const tops = plots.map((p) => [p.x + p.s / 2, p.y + p.s / 2, p.h + 0.4]);
    const aspect = WIDTH / HEIGHT;
    return viewFrom({ ...cam, dist: fitDistance(cam, aspect, [...edge, ...tops]) }, aspect);
}

// Retrouve le volume et le triangle d'un numéro de rasterize
function createLookup(parts) {
    const starts = [];
    let first = 0;
    for (const part of parts) {
        starts.push(first);
        first += part.index.length / 3;
    }
    const normal = [0, 0, 0];
    return (id, p) => {
        let k = starts.length - 1;
        while (starts[k] > id) k--;
        const { pos, normal: normals, index, color, mat } = parts[k];
        const t = (id - starts[k]) * 3;
        const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
        // Position dans le triangle : rapport des aires, pour mélanger les normales
        const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
        const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
        const q = [p[0] - pos[a], p[1] - pos[a + 1], p[2] - pos[a + 2]];
        const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        const [d11, d12, d22, dq1, dq2] = [dot(e1, e1), dot(e1, e2), dot(e2, e2), dot(q, e1), dot(q, e2)];
        const den = d11 * d22 - d12 * d12 || 1;
        const kb = clamp01((d22 * dq1 - d12 * dq2) / den);
        const kc = clamp01((d11 * dq2 - d12 * dq1) / den);
        let l = 0;
        for (let i = 0; i < 3; i++) {
            normal[i] = normals[a + i] * (1 - kb - kc) + normals[b + i] * kb + normals[c + i] * kc;
            l += normal[i] ** 2;
        }
        l = Math.sqrt(l) || 1;
        for (let i = 0; i < 3; i++) normal[i] /= l;
        const v = a / 3;
        return { normal, color: color.subarray(v * 4, v * 4 + 4), mat: mat[v] };
    };
}

// Couleur d'un point de l'image : out reçoit la lumière, rouge, vert, bleu
function createPainter(city, season) {
    const { scene, center, radius, rows } = city;
    const { eye, matrix } = frameCamera(city);
    const inverse = invert(matrix);
    const sunlight = createShadow(scene, center, radius);
    const toShore = createShoreDistance(rows, center, radius * 4 + 12);
    const lookup = createLookup(scene.parts);
    const [p, view, sea] = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0]
    ];
    const paint = (nx, ny, depth, id, out) => {
        const q = 1 / (inverse[3] * nx + inverse[7] * ny + inverse[11] * depth + inverse[15]);
        for (let i = 0; i < 3; i++)
            p[i] = (inverse[i] * nx + inverse[4 + i] * ny + inverse[8 + i] * depth + inverse[12 + i]) * q;
        const l = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
        for (let i = 0; i < 3; i++) view[i] = (p[i] - eye[i]) / l;
        if (id === NOWHERE) sky(view[2], out);
        else {
            const { normal, color, mat } = lookup(id, p);
            shadeSolid(p, normal, color, mat, view, season === "hiver", sunlight, out);
        }
        if (p[2] >= SEA || view[2] >= 0) return;
        const t = (SEA - eye[2]) / view[2];
        const alpha = shadeSea(eye[0] + view[0] * t, eye[1] + view[1] * t, view, toShore, sunlight, center, sea);
        const cover = id === NOWHERE ? 1 : alpha;
        for (let k = 0; k < 3; k++) out[k] = mix(out[k], sea[k], cover);
    };
    return { matrix, paint };
}

// Dessine la ville dans pixels (WIDTH × HEIGHT, rouge vert bleu alpha)
function paintCity(city, season, pixels) {
    const { matrix, paint } = createPainter(city, season);
    const [w, h] = [WIDTH * SMOOTH, HEIGHT * SMOOTH];
    const rows = h / BANDS;
    const depth = new Float32Array(w * rows);
    const ids = new Uint32Array(w * rows);
    const out = [0, 0, 0];
    const sum = new Float32Array(WIDTH * 3);
    for (let top = 0; top < h; top += rows) {
        depth.fill(1);
        ids.fill(NOWHERE);
        rasterize(city.scene, matrix, { w, h, top, rows }, depth, ids);
        for (let y = 0; y < rows; y++) {
            if (y % SMOOTH === 0) sum.fill(0);
            for (let x = 0; x < w; x++) {
                const at = y * w + x;
                paint(((x + 0.5) / w) * 2 - 1, 1 - ((top + y + 0.5) / h) * 2, depth[at], ids[at], out);
                const to = Math.floor(x / SMOOTH) * 3;
                for (let k = 0; k < 3; k++) sum[to + k] += tone(out[k]);
            }
            if (y % SMOOTH < SMOOTH - 1) continue;
            const line = Math.floor((top + y) / SMOOTH) * WIDTH * 4;
            for (let x = 0; x < WIDTH; x++) {
                for (let k = 0; k < 3; k++) pixels[line + x * 4 + k] = sum[x * 3 + k] / SMOOTH ** 2;
                pixels[line + x * 4 + 3] = 255;
            }
        }
    }
}

// Bandeau : nom du chantier et avancement
function drawCaption(ctx, { name, ratio }) {
    const [x, y, w, h] = [40, HEIGHT - 148, 620, 108];
    ctx.fillStyle = "rgba(18, 26, 40, 0.82)";
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 22);
    ctx.fill();
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ffffff";
    ctx.font = FONT(30);
    ctx.fillText(name, x + 28, y + 46, w - 170);
    ctx.textAlign = "right";
    ctx.fillStyle = "#ffd75e";
    ctx.fillText(`${Math.floor(ratio * 100)} %`, x + w - 28, y + 46);
    ctx.textAlign = "left";
    for (const [part, color] of [
        [1, "rgba(255, 255, 255, 0.2)"],
        [Math.min(1, ratio), "#ffd75e"]
    ]) {
        if (!part) continue;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(x + 28, y + 68, Math.max(14, (w - 56) * part), 14, 7);
        ctx.fill();
    }
}

/**
 * state : { monuments, residents, firms, party } ; season : comme la page ; caption : { name, ratio }
 * Renvoie l'image JPEG (Buffer)
 */
async function renderPhoto({ state, season, caption }) {
    const canvas = createCanvas(WIDTH, HEIGHT);
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(WIDTH, HEIGHT);
    paintCity(buildScene(state, season), season, image.data);
    ctx.putImageData(image, 0, 0);
    drawCaption(ctx, caption);
    return canvas.encode("jpeg", 90);
}

module.exports = { renderPhoto };
