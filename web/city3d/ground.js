/*
==================================================
VILLE 3D : MARCHER EN VILLE
Où peut-on poser le pied, à quelle hauteur, et par où passer pour aller d'un
point à un autre en contournant les bâtiments. Sans dessin ni navigateur.
==================================================
*/

const SIDEWALK = 0.12;
const ROAD = 0.03;
const BLOCK = 3;
const CELL = 0.125;
// Distance gardée avec les murs : le passage entre deux maisons est trop étroit pour s'y coincer
const BODY = 0.08;
const EASE = 0.02; // marge en plus pour couper tout droit sans frôler un coin

function inside(outline, x, y) {
    let found = false;
    outline.forEach(([ax, ay], k) => {
        const [bx, by] = outline[(k + 1) % outline.length];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) found = !found;
    });
    return found;
}

// Case libre la plus proche de (i, j), en cherchant en carrés de plus en plus grands ; null si aucune
function nearestCell(open, cols, rows, i, j) {
    for (let r = 0; r < Math.max(cols, rows); r++) {
        let best = null;
        for (let a = -r; a <= r; a++) {
            for (let b = -r; b <= r; b++) {
                if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
                const [c, d] = [i + a, j + b];
                if (c < 0 || d < 0 || c >= cols || d >= rows || !open[d * cols + c]) continue;
                const far = a * a + b * b;
                if (!best || far < best.far) best = { far, cell: d * cols + c };
            }
        }
        if (best) return best.cell;
    }
    return null;
}

const STEPS = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1]
];

// Cases à suivre de from à to (parcours en largeur) ; null si c'est impossible
function route(open, cols, from, to) {
    const before = new Int32Array(open.length).fill(-1);
    before[from] = from;
    const queue = [from];
    for (let k = 0; k < queue.length && before[to] < 0; k++) {
        const cell = queue[k];
        for (const [a, b] of STEPS) {
            const next = cell + a + b * cols;
            if (!open[next] || before[next] >= 0) continue;
            if (a && b && !(open[cell + a] && open[cell + b * cols])) continue; // pas de coin coupé
            before[next] = cell;
            queue.push(next);
        }
    }
    if (before[to] < 0) return null;
    const cells = [to];
    while (cells[0] !== from) cells.unshift(before[cells[0]]);
    return cells;
}

// plan : { rows, blocks, shoreline } ; plots : bâtiments { x, y, s, open? }
function createGround({ rows: count, blocks, shoreline }, plots) {
    const shore = shoreline(count, -0.2);
    const [xs, ys] = [shore.map((p) => p[0]), shore.map((p) => p[1])];
    // Une case vide tout autour : le parcours ne sort jamais du tableau
    const [x0, y0] = [Math.min(...xs) - CELL * 2, Math.min(...ys) - CELL * 2];
    const cols = Math.ceil((Math.max(...xs) - x0) / CELL) + 2;
    const rows = Math.ceil((Math.max(...ys) - y0) / CELL) + 2;
    const walls = plots.filter((p) => !p.open);

    const free = (x, y, gap = BODY) =>
        inside(shore, x, y) &&
        !walls.some((p) => x > p.x - gap && x < p.x + p.s + gap && y > p.y - gap && y < p.y + p.s + gap);
    const place = (cell) => [x0 + (cell % cols) * CELL, y0 + Math.floor(cell / cols) * CELL];
    const open = new Uint8Array(cols * rows);
    for (let c = 0; c < open.length; c++) open[c] = free(...place(c)) ? 1 : 0;
    const cellAt = (x, y) =>
        nearestCell(
            ...[open, cols, rows],
            Math.min(cols - 1, Math.max(0, Math.round((x - x0) / CELL))),
            Math.min(rows - 1, Math.max(0, Math.round((y - y0) / CELL)))
        );

    function clear([ax, ay], [bx, by]) {
        const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.04);
        for (let k = 0; k <= n; k++)
            if (!free(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, BODY + EASE)) return false;
        return true;
    }

    return {
        free,
        nearest(x, y) {
            return free(x, y) ? [x, y] : place(cellAt(x, y));
        },
        height(x, y) {
            if (blocks.some((b) => x >= b.x && x <= b.x + BLOCK && y >= b.y && y <= b.y + BLOCK)) return SIDEWALK;
            const street = x > -1 && x < 16 && y > 3 - count * 4 && y < 4;
            return street ? ROAD : 0;
        },
        // Avance de (dx, dy), en glissant le long des murs
        step([x, y], dx, dy) {
            if (free(x + dx, y + dy)) return [x + dx, y + dy];
            if (free(x + dx, y)) return [x + dx, y];
            if (free(x, y + dy)) return [x, y + dy];
            return [x, y];
        },
        // Points à rejoindre l'un après l'autre ; [] si on ne peut pas y aller
        path(from, target) {
            const to = this.nearest(...target);
            if (clear(from, to)) return [to];
            const cells = route(open, cols, cellAt(...from), cellAt(...to));
            if (!cells) return [];
            const points = [...cells.map(place), to];
            // Ne garde que les coins utiles : on va tout droit dès que c'est possible
            const kept = [];
            let at = from;
            for (let i = 0; i < points.length;) {
                let k = points.length - 1;
                while (k > i && !clear(at, points[k])) k--;
                kept.push((at = points[k]));
                i = k + 1;
            }
            return kept;
        }
    };
}

module.exports = { createGround };
