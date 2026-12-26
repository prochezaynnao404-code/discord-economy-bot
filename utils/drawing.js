/*
==================================================
DESSIN
- Grille de 16 × 16 pixels, palette de 16 couleurs (le blanc sert de gomme)
- Pas de curseur : on choisit une ligne, puis les cases à colorier (plusieurs d'un coup)
- Formes en deux points (A puis B) : trait, rectangle, cercle ; pot de peinture ; annuler
- Une œuvre est stockée en texte : un caractère hexadécimal par pixel
==================================================
*/

const SIZE = 16;
const HISTORY_MAX = 30;
const COLUMNS = "ABCDEFGHIJKLMNOP";

// index 0 = blanc (fond)
const PALETTE = [
    { name: "Blanc", hex: "#ffffff", emoji: "⬜" },
    { name: "Noir", hex: "#1b1b1f", emoji: "⬛" },
    { name: "Gris", hex: "#8a8f98", emoji: "🔘" },
    { name: "Gris clair", hex: "#d4d7dd", emoji: "⚪" },
    { name: "Rouge", hex: "#e53935", emoji: "🟥" },
    { name: "Orange", hex: "#fb8c00", emoji: "🟧" },
    { name: "Jaune", hex: "#fdd835", emoji: "🟨" },
    { name: "Vert", hex: "#2e9e44", emoji: "🟩" },
    { name: "Vert clair", hex: "#9ccc65", emoji: "🍏" },
    { name: "Cyan", hex: "#26c6da", emoji: "💠" },
    { name: "Bleu", hex: "#1e88e5", emoji: "🟦" },
    { name: "Bleu nuit", hex: "#283593", emoji: "🔵" },
    { name: "Violet", hex: "#8e24aa", emoji: "🟪" },
    { name: "Rose", hex: "#f48fb1", emoji: "🌸" },
    { name: "Marron", hex: "#6d4c41", emoji: "🟫" },
    { name: "Beige", hex: "#ffcc80", emoji: "🍪" }
];

// shape : outil en deux points (A puis B)
const TOOLS = [
    { id: "cells", name: "Cases", emoji: "✏️", help: "Coche les cases à colorier sur la ligne choisie" },
    { id: "line", name: "Trait", emoji: "📏", help: "Trait droit du point A au point B", shape: true },
    { id: "rect", name: "Rectangle", emoji: "🔲", help: "Contour, du coin A au coin B", shape: true },
    { id: "rectFill", name: "Rectangle plein", emoji: "◼️", help: "Rempli, du coin A au coin B", shape: true },
    { id: "ellipse", name: "Cercle", emoji: "⭕", help: "Contour, dans le cadre A → B", shape: true },
    { id: "ellipseFill", name: "Disque", emoji: "🔴", help: "Rempli, dans le cadre A → B", shape: true },
    { id: "fill", name: "Remplir", emoji: "🪣", help: "Remplit la zone autour de la case choisie" }
];
const TOOL_BY_ID = Object.fromEntries(TOOLS.map((t) => [t.id, t]));

const DRAWING = {
    SIZE,
    MAX_PER_USER: 12,
    NAME_MAX: 32
};

const blankPixels = () => "0".repeat(SIZE * SIZE);

function isValidPixels(pixels) {
    return typeof pixels === "string" && pixels.length === SIZE * SIZE && /^[0-9a-f]+$/.test(pixels);
}

function createCanvasState(pixels = blankPixels()) {
    return {
        pixels: Array.from(pixels, (c) => parseInt(c, 16)),
        color: 1,
        tool: "cells",
        row: 0, // ligne active (0 = ligne 1)
        anchor: null, // point A d'une forme en cours { x, y }
        history: []
    };
}

const serialize = (state) => state.pixels.map((p) => p.toString(16)).join("");
const isBlank = (state) => state.pixels.every((p) => p === 0);
const inGrid = (v) => Number.isInteger(v) && v >= 0 && v < SIZE;
const pointLabel = ({ x, y }) => `${COLUMNS[x]}${y + 1}`;

function snapshot(state) {
    state.history.push(serialize(state));
    if (state.history.length > HISTORY_MAX) state.history.shift();
}

// Applique une liste de cases ; une seule étape d'annulation, rien si rien ne change
function paintCells(state, cells, color = state.color) {
    const changed = cells.filter(({ x, y }) => inGrid(x) && inGrid(y) && state.pixels[y * SIZE + x] !== color);
    if (!changed.length) return false;
    snapshot(state);
    for (const { x, y } of changed) state.pixels[y * SIZE + x] = color;
    return true;
}

// Ligne `row` : les colonnes cochées prennent la couleur ; les cases décochées
// qui avaient cette couleur redeviennent blanches
function setRowCells(state, row, columns) {
    const checked = new Set(columns);
    const before = serialize(state);
    const next = [...state.pixels];
    for (let x = 0; x < SIZE; x++) {
        const i = row * SIZE + x;
        if (checked.has(x)) next[i] = state.color;
        else if (state.pixels[i] === state.color) next[i] = 0;
    }
    if (next.every((p, i) => p === state.pixels[i])) return false;
    state.history.push(before);
    if (state.history.length > HISTORY_MAX) state.history.shift();
    state.pixels = next;
    return true;
}

// ---------- Formes ----------

function lineCells(a, b) {
    const cells = [];
    let { x, y } = a;
    const dx = Math.abs(b.x - x);
    const dy = -Math.abs(b.y - y);
    const sx = x < b.x ? 1 : -1;
    const sy = y < b.y ? 1 : -1;
    let err = dx + dy;
    for (;;) {
        cells.push({ x, y });
        if (x === b.x && y === b.y) return cells;
        const e2 = 2 * err;
        if (e2 >= dy) {
            err += dy;
            x += sx;
        }
        if (e2 <= dx) {
            err += dx;
            y += sy;
        }
    }
}

function box(a, b) {
    return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) };
}

function rectCells(a, b, filled) {
    const { x0, x1, y0, y1 } = box(a, b);
    const cells = [];
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            if (filled || x === x0 || x === x1 || y === y0 || y === y1) cells.push({ x, y });
        }
    }
    return cells;
}

function ellipseCells(a, b, filled) {
    const { x0, x1, y0, y1 } = box(a, b);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = (x1 - x0) / 2 + 0.5;
    const ry = (y1 - y0) / 2 + 0.5;
    const inside = (x, y) =>
        x >= x0 && x <= x1 && y >= y0 && y <= y1 && ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
    const cells = [];
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            if (!inside(x, y)) continue;
            const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
            if (filled || edge) cells.push({ x, y });
        }
    }
    return cells;
}

const SHAPES = {
    line: (a, b) => lineCells(a, b),
    rect: (a, b) => rectCells(a, b, false),
    rectFill: (a, b) => rectCells(a, b, true),
    ellipse: (a, b) => ellipseCells(a, b, false),
    ellipseFill: (a, b) => ellipseCells(a, b, true)
};

// Pot de peinture (remplissage de la zone de même couleur)
function fillAt(state, { x, y }) {
    const target = state.pixels[y * SIZE + x];
    if (target === state.color) return false;
    snapshot(state);
    const stack = [[x, y]];
    while (stack.length) {
        const [cx, cy] = stack.pop();
        if (!inGrid(cx) || !inGrid(cy)) continue;
        const i = cy * SIZE + cx;
        if (state.pixels[i] !== target) continue;
        state.pixels[i] = state.color;
        stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    return true;
}

// Case choisie avec un outil à point : remplir, ou point A / point B d'une forme
function usePoint(state, point) {
    if (state.tool === "fill") return fillAt(state, point);
    if (!SHAPES[state.tool]) return false;
    if (!state.anchor) {
        state.anchor = point;
        return true;
    }
    const cells = SHAPES[state.tool](state.anchor, point);
    state.anchor = null;
    paintCells(state, cells);
    return true;
}

// Dessin complet reçu de la page web : une étape d'annulation, comme un trait
function replacePixels(state, text) {
    if (!isValidPixels(text) || text === serialize(state)) return false;
    snapshot(state);
    state.pixels = Array.from(text, (c) => parseInt(c, 16));
    state.anchor = null;
    return true;
}

function clear(state) {
    state.anchor = null;
    if (isBlank(state)) return false;
    snapshot(state);
    state.pixels.fill(0);
    return true;
}

function undo(state) {
    const last = state.history.pop();
    if (!last) return false;
    state.pixels = Array.from(last, (c) => parseInt(c, 16));
    return true;
}

// Applique une action de l'éditeur ; renvoie false si rien n'a changé.
// value : texte du menu choisi (tableau de colonnes pour "cells")
function applyAction(state, action, value) {
    switch (action) {
        case "color": {
            const c = Number(value);
            if (!Number.isInteger(c) || c < 0 || c >= PALETTE.length) return false;
            state.color = c;
            return true;
        }
        case "tool":
            if (!TOOL_BY_ID[value]) return false;
            state.tool = value;
            state.anchor = null;
            return true;
        case "row": {
            const r = Number(value);
            if (!inGrid(r)) return false;
            state.row = r;
            return true;
        }
        case "cells": {
            const columns = (Array.isArray(value) ? value : []).map(Number).filter(inGrid);
            return setRowCells(state, state.row, columns);
        }
        case "point": {
            const x = Number(value);
            if (!inGrid(x)) return false;
            return usePoint(state, { x, y: state.row });
        }
        case "undo":
            return undo(state);
        case "clear":
            return clear(state);
        default:
            return false;
    }
}

// ---------- Mots du jeu « Dessine et devine » ----------

const WORDS = {
    "🐾 Animaux": [
        "chat",
        "chien",
        "poisson",
        "oiseau",
        "serpent",
        "escargot",
        "papillon",
        "araignée",
        "lapin",
        "tortue",
        "baleine",
        "girafe",
        "souris",
        "cochon",
        "canard",
        "abeille",
        "pieuvre",
        "requin"
    ],
    "🍎 Nourriture": [
        "pomme",
        "banane",
        "pizza",
        "gâteau",
        "glace",
        "carotte",
        "fraise",
        "cerise",
        "burger",
        "oeuf",
        "fromage",
        "pastèque",
        "croissant",
        "bonbon",
        "champignon",
        "café"
    ],
    "🏠 Objets": [
        "maison",
        "voiture",
        "parapluie",
        "lunettes",
        "clé",
        "ampoule",
        "téléphone",
        "horloge",
        "ballon",
        "épée",
        "couronne",
        "bougie",
        "livre",
        "chaise",
        "guitare",
        "cadeau",
        "fusée",
        "bateau",
        "avion",
        "vélo",
        "marteau",
        "ciseaux",
        "chapeau",
        "train"
    ],
    "🌳 Nature": [
        "soleil",
        "lune",
        "étoile",
        "nuage",
        "arbre",
        "fleur",
        "montagne",
        "volcan",
        "arc-en-ciel",
        "éclair",
        "flocon",
        "vague",
        "cactus",
        "feuille",
        "île"
    ],
    "🎉 Divers": [
        "fantôme",
        "robot",
        "coeur",
        "pirate",
        "dragon",
        "château",
        "bonhomme de neige",
        "confetti",
        "citrouille",
        "diamant",
        "drapeau",
        "smiley",
        "alien",
        "momie"
    ]
};

const WORD_LIST = Object.entries(WORDS).flatMap(([category, words]) => words.map((word) => ({ word, category })));

// « Gâteau » == « gateau » ; « bonhomme de neige » == « bonhommedeneige »
function normalize(text) {
    return text
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/œ/g, "oe")
        .replace(/[^a-z0-9]/g, "");
}

function levenshtein(a, b) {
    const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let prev = dp[0];
        dp[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const tmp = dp[j];
            dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = tmp;
        }
    }
    return dp[b.length];
}

// Morceaux du message à comparer : le message entier, et chaque groupe de mots
// de la longueur du mot cherché (« c'est une fleur » contient « fleur »)
function guessCandidates(guess, wordCount) {
    const tokens = guess.split(/[\s'’,.!?;:()"«»-]+/).filter(Boolean);
    const out = new Set([normalize(guess)]);
    for (let i = 0; i + wordCount <= tokens.length; i++) out.add(normalize(tokens.slice(i, i + wordCount).join("")));
    out.delete("");
    return [...out];
}

// "exact" | "close" | "wrong"
function checkGuess(guess, word) {
    const w = normalize(word);
    const candidates = guessCandidates(guess, word.split(/[\s-]+/).length);
    if (candidates.some((g) => g === w || g === `${w}s` || g === `${w}x`)) return "exact";
    if (w.length >= 4 && candidates.some((g) => levenshtein(g, w) <= 1)) return "close";
    return "wrong";
}

// « _ _ _ _ _ » ; revealed : indices des lettres dévoilées
function wordHint(word, revealed = new Set()) {
    return Array.from(word)
        .map((ch, i) => {
            if (ch === " ") return "   ";
            if (ch === "-") return "-";
            return revealed.has(i) ? ch.toUpperCase() : "_";
        })
        .join(" ");
}

function letterIndexes(word) {
    return Array.from(word)
        .map((ch, i) => (/[\p{L}]/u.test(ch) ? i : -1))
        .filter((i) => i >= 0);
}

// ---------- Jeu à deux ----------

const DUEL = {
    ROUNDS: 4, // chacun dessine 2 fois
    ROUND_TIME: 90 * 1000,
    HINT_AT: 0.5, // dévoile une lettre à mi-temps
    BASE_POINTS: 50,
    POINTS_PER_SECOND: 1, // bonus : secondes restantes
    MONEY_PER_POINT: 40,
    REWARD_COOLDOWN: 60 * 60 * 1000, // récompense en argent : 1 fois par heure
    INVITE_TIME: 60 * 1000
};

function roundPoints(remainingMs) {
    return DUEL.BASE_POINTS + Math.floor((Math.max(0, remainingMs) / 1000) * DUEL.POINTS_PER_SECOND);
}

module.exports = {
    SIZE,
    PALETTE,
    DRAWING,
    DUEL,
    WORDS,
    WORD_LIST,
    TOOLS,
    TOOL_BY_ID,
    COLUMNS,
    pointLabel,
    blankPixels,
    isValidPixels,
    createCanvasState,
    serialize,
    isBlank,
    applyAction,
    replacePixels,
    normalize,
    checkGuess,
    wordHint,
    letterIndexes,
    roundPoints
};
