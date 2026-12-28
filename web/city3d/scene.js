const { Mesh, MAT, hash } = require("./mesh");
const { garlandColors, decorate, decorateShore } = require("./festivals");
const model = { ...require("./props"), ...require("./monuments"), ...require("./homes") };

/*
==================================================
VILLE 3D : ASSEMBLAGE
buildCity : tout ce qui ne bouge pas (île, rues, bâtiments), les zones
cliquables, les lumières et les particules.
createTraffic : voitures, passants, bateaux, nuages, oiseaux.
==================================================
*/

const Z = model.GROUND;
const SEA = -0.5;

function island(m, shoreline, rows) {
    // [agrandissement, hauteur, couleur, matière] du centre vers la mer
    const rings = [
        [-0.5, 0, "#74944a", MAT.GRASS],
        [0, -0.015, "#74944a", MAT.GRASS],
        [0.12, -0.1, "#a98a5a", MAT.SAND],
        [0.2, -0.34, "#c9a877", MAT.SAND],
        [0.36, -0.4, "#f0dcae", MAT.SAND],
        [1.15, -0.56, "#e9cf98", MAT.SAND],
        [2.4, -0.95, "#cdb27c", MAT.SAND],
        [6, -2.6, "#8a9c86", MAT.SAND]
    ];
    const outlines = rings.map(([grow]) => shoreline(rows, grow));
    const center = outlines[0].reduce((s, p) => [s[0] + p[0] / 96, s[1] + p[1] / 96], [0, 0]);
    m.poly(
        outlines[0].map(([x, y]) => [x, y, 0]),
        "#74944a",
        MAT.GRASS,
        { normal: [0, 0, 1] }
    );
    for (let k = 0; k < rings.length - 1; k++) {
        const [, z0, , mat] = rings[k];
        const [grow, z1, color] = rings[k + 1];
        const run = grow - rings[k][0];
        for (let i = 0; i < 96; i++) {
            const j = (i + 1) % 96;
            const normal = (p) => {
                const [dx, dy] = [p[0] - center[0], p[1] - center[1]];
                const l = Math.hypot(dx, dy) / (z0 - z1);
                const s = Math.hypot(1, (z0 - z1) / run) * run;
                return [dx / l / s, dy / l / s, run / s];
            };
            const [a, b, c, d] = [outlines[k][i], outlines[k][j], outlines[k + 1][j], outlines[k + 1][i]];
            const shade = k < 1 ? "#74944a" : color;
            const v = [
                [a, z0],
                [b, z0],
                [c, z1],
                [d, z1]
            ].map(([p, z]) => m.vert(p[0], p[1], z, normal(p), shade, k < 1 ? mat : MAT.SAND));
            m.index.push(v[0], v[1], v[2], v[0], v[2], v[3]);
        }
    }
    return center;
}

function streets(m, { rows, PITCH, COLS, blocks }) {
    const [x0, y0] = [-1, -(rows - 1) * PITCH - 1];
    const [w, d] = [COLS * PITCH + 1, rows * PITCH + 1];
    m.box(x0 - 0.14, y0 - 0.14, -0.05, w + 0.28, d + 0.28, 0.075, "#d6cfbf", MAT.PAVING);
    m.flat(x0, y0, 0.03, w, d, "#4f5560", MAT.ROAD);
    const mark = (x, y, a, b) => m.flat(x, y, 0.034, a, b, "#f1ead8", MAT.ROAD);
    for (let c = 0; c <= COLS; c++)
        for (let y = y0 + 1.2; y < y0 + d - 1; y += 0.45)
            if ((y - y0) % PITCH > 1.15) mark(c * PITCH - 0.515, y, 0.03, 0.22);
    for (let r = 0; r <= rows; r++)
        for (let x = x0 + 1.2; x < x0 + w - 1; x += 0.45)
            if ((x - x0) % PITCH > 1.15) mark(x, 3.485 - r * PITCH, 0.22, 0.03);
    for (const { x, y } of blocks)
        for (let k = 0; k < 6; k++) {
            const o = 3.1 + k * 0.145;
            mark(x + 2.6, y + o, 0.27, 0.075);
            mark(x + o, y + 2.6, 0.075, 0.27);
            mark(x + 0.13, y + o, 0.27, 0.075);
            mark(x + o, y + 0.13, 0.075, 0.27);
        }
}

function shore(m, fx, { state, shoreline, rows, PITCH, COLS }) {
    const [right, back] = [COLS * PITCH + 0.35, -(rows - 1) * PITCH - 1.35];
    const inTown = (x, y) => x > -1.35 && x < right && y < 3.35 && y > back;
    const festive = (i) => state.party && i % 8 === 4; // places gardées pour les décors de fête
    shoreline(rows, -0.5).forEach(([x, y], i) => {
        if (festive(i) && !inTown(x, y)) decorateShore(state.party, m, fx, { x, y, n: (i - 4) / 8 });
    });
    [-0.35, -0.75].forEach((grow, band) =>
        shoreline(rows, grow).forEach(([x, y], i) => {
            if (inTown(x, y) || festive(i)) return;
            const n = hash(i, band, 5);
            if (n < 0.24) model.tree(m, x, y, 0, 0.9 + n * 1.6, ["pine", "", "blossom"][i % 3]);
            else if (n < 0.45) model.bush(m, x, y, 0, 0.1 + n * 0.16);
            else if (n < 0.62) model.flower(m, x, y, 0);
            else if (n > 0.95)
                m.sphere(x, y, 0.03, 0.13, "#aaa69c", MAT.WALL, { squash: 0.6, seg: 7, rings: 5, bumps: 0.2 });
        })
    );
    // Parasols et serviettes sur le sable
    shoreline(rows, 0.62).forEach(([x, y], i) => {
        const n = hash(i, 8);
        if (n < 0.82) return;
        const color = ["#e8574a", "#f7c948", "#3f8fd0", "#f4f0e6"][i % 4];
        m.rod([x, y, -0.5], [x, y, -0.12], 0.009, "#f4efe6");
        m.lathe(
            x,
            y,
            -0.2,
            [
                [0.18, 0],
                [0.1, 0.07],
                [0, 0.1]
            ],
            color,
            MAT.WALL,
            { seg: 8 }
        );
        m.box(x + 0.12, y - 0.05, -0.47, 0.22, 0.1, 0.012, ["#ffffff", "#7fd0e8", "#f6a8b8"][i % 3], MAT.WALL, 0);
    });
}

function park(m, x, y, n) {
    m.flat(x + 1.4, y + 0.12, Z + 0.004, 0.2, 2.76, "#e6d5ac");
    m.flat(x + 0.12, y + 1.4, Z + 0.004, 2.76, 0.2, "#e6d5ac");
    model.bench(m, x + 1.68, y + 1.22);
    model.bench(m, x + 1.06, y + 1.7);
    for (let k = 0; k < 10; k++) {
        const [a, b] = [0.2 + hash(x, k, n) * 2.6, 0.2 + hash(y, k, n + 3) * 2.6];
        if (Math.abs(a - 1.5) > 0.2 && Math.abs(b - 1.5) > 0.2) model.flower(m, x + a, y + b, Z);
    }
}

function garland(m, x, y, colors) {
    const [a, b] = [
        [x + 2.94, y + 0.06],
        [x + 4.06, y - 1.06]
    ];
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Z + 0.64 - 1.1 * t * (1 - t)];
    for (let k = 0; k < 12; k++) {
        m.rod(at(k / 12), at((k + 1) / 12), 0.004, "#39424f", MAT.WALL, 3);
        if (k) m.sphere(...at(k / 12), 0.034, colors[k % colors.length], MAT.NEON, { seg: 6, rings: 5, squash: 1.25 });
    }
}

// Neige l'hiver, feuilles mortes l'automne, pétales au printemps : [x, y, hauteur, genre, 1, hasard]
const WEATHER = { hiver: [5, 900, 11], automne: [6, 110, 4], printemps: [7, 90, 3.4] };
function weather(season, center, radius) {
    const [kind, count, height] = WEATHER[season] || [0, 0, 0];
    return Array.from({ length: count }, (_, i) => {
        const [a, r] = [hash(i, 1) * Math.PI * 2, Math.sqrt(hash(i, 2)) * radius];
        return [center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r, height, kind, 1, hash(i, 3)];
    });
}

/**
 * city : { state, rows, blocks, shoreline, LOTS, PITCH, COLS, season }
 * Renvoie { solid, site, siteInfo, plots, lights, emitters, crane, center, radius }
 */
function buildCity(city) {
    const { state, rows, blocks, shoreline, LOTS, PITCH, COLS, season } = city;
    const [m, site] = [new Mesh(season), new Mesh(season)];
    const fx = { lights: [], emitters: [], wheels: [] };
    const plots = [];
    let crane = null;
    let siteInfo = null;
    const center = island(m, shoreline, rows);
    streets(m, city);
    shore(m, fx, city);

    for (const { x, y, monument, homes, firms } of blocks) {
        const info = monument === null ? null : state.monuments[monument];
        m.box(x, y, 0, 3, 3, Z, "#ddd6c7", MAT.PAVING, 0.03);
        const paved = firms !== null || (info?.state === "done" && info.kind !== "jardins");
        m.flat(
            x + 0.14,
            y + 0.14,
            Z + 0.002,
            2.72,
            2.72,
            paved ? "#dcd2bd" : "#7c9c4c",
            paved ? MAT.PAVING : MAT.GRASS
        );
        for (const [a, b] of [
            [2.94, 0.06],
            [0.06, 2.94]
        ])
            model.lamp(m, fx, x + a, y + b);
        if (state.party && x + PITCH < COLS * PITCH && y - PITCH > -rows * PITCH)
            garland(m, x, y, garlandColors(state.party));
        // Le milieu est libre dans les quartiers de maisons et les parcs
        decorate(state.party, m, fx, { x, y, n: x / PITCH - y / PITCH, center: homes !== null });

        if (info) {
            const { h, draw } = model.monumentModel(info.kind);
            if (info.state === "done") draw(m, fx, x, y, info.index);
            if (info.state === "current") {
                crane = model.buildingSite(m, x, y, h);
                draw(site, { lights: [], emitters: [] }, x, y, info.index);
                siteInfo = { cut: Z + h * Math.min(1, info.raised / info.goal) };
                fx.lights.push([x + 1.5, y + 1.5, 2, "#ffd9a0", 0.8]);
            }
            if (info.state === "planned") {
                m.flat(x + 0.3, y + 0.3, Z + 0.006, 2.4, 2.4, "#c9a472", MAT.SAND);
                for (let k = 0; k < 9; k++) {
                    const [a, b] = [0.5 + (k % 3), 0.5 + Math.floor(k / 3)];
                    if (k !== 4) m.box(x + a - 0.02, y + b - 0.02, Z, 0.04, 0.04, 0.2, k % 2 ? "#e2694f" : "#f4efe6");
                }
                m.rod([x + 1.4, y + 2.5, Z], [x + 1.4, y + 2.5, Z + 0.4], 0.014, "#8a6242");
                m.box(x + 1.15, y + 2.49, Z + 0.34, 0.5, 0.02, 0.26, "#f4efe6");
                model.bush(m, x + 0.4, y + 0.5, Z, 0.12);
            }
            plots.push({
                id: "m" + info.index,
                x: x + 0.12,
                y: y + 0.12,
                s: 2.76,
                h: info.state === "planned" ? 0.6 : h,
                open: info.state === "planned" // terrain vide : on peut y marcher
            });
            continue;
        }
        if (monument !== null) {
            park(m, x, y, 1);
            for (const [a, b, s] of [
                [0.7, 0.7, 1.2],
                [2.2, 0.8, 1],
                [0.8, 2.2, 1],
                [2.25, 2.3, 1.15]
            ])
                model.tree(m, x + a, y + b, Z, s);
            continue;
        }
        if (firms === null) park(m, x, y, homes);
        LOTS.forEach(([a, b], k) => {
            const [hx, hy] = [x + 0.17 + a * 1.4, y + 0.17 + b * 1.4];
            const n = (firms ?? homes) + k;
            const item = firms === null ? state.residents[n] : state.firms[n];
            if (!item) {
                model.tree(m, hx + 0.4, hy + 0.4, Z, 1, ["", "pine", "blossom", ""][n % 4]);
                model.bush(m, hx + 0.95, hy + 0.9, Z, 0.14);
                if (n % 2) model.tree(m, hx + 0.9, hy + 0.4, Z, 0.75);
                return;
            }
            if (firms === null) model.house(m, fx, item, n, hx, hy);
            else model.firm(m, fx, item, n, hx, hy);
            const h = (firms === null ? model.HOUSE_HEIGHT : model.FIRM_HEIGHT)[item.tier];
            plots.push({ id: (firms === null ? "h" : "b") + n, x: hx, y: hy, s: 1.25, h });
        });
    }
    const radius = Math.max(...shoreline(rows, 2).map(([x, y]) => Math.hypot(x - center[0], y - center[1])));
    fx.emitters.push(...weather(season, center, radius));
    if (state.party?.id === "valentin") fx.emitters.push(...weather("printemps", center, radius)); // pétales
    return { solid: m.finish(), site: site.finish(), siteInfo, plots, ...fx, crane, center, radius };
}

/* ---------- Ce qui bouge ---------- */

const CAR_COLORS = ["#e2574c", "#f3b53f", "#3f86c9", "#f4f1ea", "#4fa583", "#7d62bd", "#2f3b4d", "#ef7f5a"];
const CLOTHES = ["#e2574c", "#3f86c9", "#f3b53f", "#4fa583", "#f4f1ea", "#7d62bd", "#30394a"];

// Point d'un rectangle parcouru à vitesse constante : [x, y, cap]
function lap(x0, y0, w, d, distance) {
    const total = 2 * (w + d);
    let t = ((distance % total) + total) % total;
    if (t < w) return [x0 + t, y0, 0];
    if ((t -= w) < d) return [x0 + w, y0 + t, Math.PI / 2];
    if ((t -= d) < w) return [x0 + w - t, y0 + d, Math.PI];
    return [x0, y0 + d - (t - w), -Math.PI / 2];
}

function createTraffic({ rows, blocks, PITCH, COLS }, center, radius) {
    const cars = CAR_COLORS.map((color, i) => {
        const [c, r] = [i % (COLS - 1), (i * 2) % Math.max(1, rows - 1)];
        const [c1, r1] = [Math.min(COLS, c + 2 + (i % 2)), Math.min(rows, r + 1 + (i % 3))];
        const way = i % 2 ? 1 : -1;
        const lane = way * -0.2;
        const [x0, y0] = [c * PITCH - 0.5 + lane, 3.5 - r1 * PITCH + lane];
        const [w, d] = [(c1 - c) * PITCH - lane * 2, (r1 - r) * PITCH - lane * 2];
        return { color, way, x0, y0, w, d, speed: 0.8 + hash(i, 4) * 0.5, start: i * 7.7 };
    });
    const people = blocks.flatMap(({ x, y }, b) =>
        [0, 1, 2, 3].map((k) => ({
            x,
            y,
            way: k % 2 ? 1 : -1,
            inset: 0.07 + hash(b, k) * 0.05,
            speed: 0.13 + hash(k, b) * 0.09,
            start: hash(b, k, 7) * 12,
            tint: CLOTHES[(b * 3 + k * 5) % CLOTHES.length]
        }))
    );
    const boats = ["#d8574a", "#3f7fae", "#f1ede4", "#3e9c86"];

    return (time) => {
        const out = { car: [], walker: [], boat: [], cloud: [], bird: [], beams: [] };
        for (const c of cars) {
            const [x, y, turn] = lap(c.x0, c.y0, c.w, c.d, c.start + time * c.speed * c.way);
            const heading = c.way > 0 ? turn : turn + Math.PI;
            out.car.push([x, y, 0.03, 1, heading, 0, 0, 1, c.color]);
            const [dx, dy] = [Math.cos(heading), Math.sin(heading)];
            out.beams.push([x + dx * 0.2, y + dy * 0.2, dx, dy]);
        }
        for (const p of people) {
            const side = 3 - p.inset * 2;
            const [x, y, turn] = lap(p.x + p.inset, p.y + p.inset, side, side, p.start + time * p.speed * p.way);
            out.walker.push([x, y, Z + Math.abs(Math.sin(time * 7 + p.start)) * 0.012, 1, turn, 0, 0, 1, p.tint]);
        }
        boats.forEach((color, i) => {
            const a = (i / boats.length) * Math.PI * 2 + time * 0.012 * (i % 2 ? 1 : -1);
            const r = radius * (1.13 + (i % 3) * 0.13);
            const heading = a + (i % 2 ? Math.PI / 2 : -Math.PI / 2);
            const bob = Math.sin(time * 0.9 + i * 2);
            const [x, y] = [center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r];
            out.boat.push([x, y, SEA + bob * 0.02, 1.15, heading, 0.05 * bob + 0.06, 0, 1, color]);
        });
        for (let i = 0; i < 7; i++) {
            const a = (i / 7) * Math.PI * 2 + time * 0.004;
            const r = radius * (1.55 + hash(i, 2) * 0.6);
            const [x, y] = [center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r];
            out.cloud.push([x, y, 4.4 + hash(i, 1) * 2.2, 0.75 + hash(i, 3) * 0.7, i * 1.7, 0, 0, 1, "#ffffff"]);
        }
        for (let i = 0; i < 10; i++) {
            const flock = i < 6 ? 0 : 1;
            const a = time * (flock ? -0.13 : 0.1) + flock * 2 - Math.abs((i % 6) - 2.5) * 0.035;
            const r = radius * (flock ? 0.55 : 0.8) + ((i % 6) - 2.5) * 0.4;
            const flap = Math.sin(time * 7 + i * 1.9) * 0.75;
            const heading = a + (flock ? -Math.PI / 2 : Math.PI / 2);
            out.bird.push([
                center[0] + Math.cos(a) * r,
                center[1] + Math.sin(a) * r,
                6.4 + flock * 1.6 + Math.sin(time * 0.4 + i) * 0.2,
                1,
                heading,
                flock ? 0.25 : -0.25,
                flap,
                1,
                "#ffffff"
            ]);
        }
        return out;
    };
}

module.exports = { SEA, buildCity, createTraffic };
