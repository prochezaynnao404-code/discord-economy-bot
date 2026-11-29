/*
==================================================
ÉCHECS AU CLIC (boutons Discord)
Un message Discord n'a que 5 rangées de 5 boutons : l'échiquier (64 cases) est
découpé en 4 quarts de 4 × 4. Rangée 1 : les quarts ; rangées 2 à 5 : les cases
du quart affiché. On clique sur sa pièce, puis sur sa case d'arrivée.
Ce module est sans Discord : il décrit les boutons et applique les clics.
==================================================
*/

const FILES = "abcdefgh";

// Quarts : colonnes et rangées couvertes (rangées de haut en bas côté blancs)
const QUADRANTS = [
    { id: "nw", arrow: "↖", files: "abcd", ranks: [8, 7, 6, 5] },
    { id: "ne", arrow: "↗", files: "efgh", ranks: [8, 7, 6, 5] },
    { id: "sw", arrow: "↙", files: "abcd", ranks: [4, 3, 2, 1] },
    { id: "se", arrow: "↘", files: "efgh", ranks: [4, 3, 2, 1] }
];
const QUADRANT_BY_ID = Object.fromEntries(QUADRANTS.map((q) => [q.id, q]));

const GLYPHS = {
    w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
    b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" }
};
const PROMOTIONS = [
    { piece: "q", name: "Dame" },
    { piece: "r", name: "Tour" },
    { piece: "b", name: "Fou" },
    { piece: "n", name: "Cavalier" }
];

function quadrantOf(square) {
    const left = FILES.indexOf(square[0]) < 4;
    const top = Number(square[1]) >= 5;
    return top ? (left ? "nw" : "ne") : left ? "sw" : "se";
}

// Libellé d'un quart, dans le sens de l'image (« a5–d8 »)
const quadrantRange = (q) => `${q.files[0]}${q.ranks[3]}–${q.files[3]}${q.ranks[0]}`;

// Cases du quart, rangée par rangée, dans le sens de l'image (retournée côté noirs)
function quadrantGrid(id, flip = false) {
    const q = QUADRANT_BY_ID[id];
    const ranks = flip ? [...q.ranks].reverse() : q.ranks;
    const files = flip ? [...q.files].reverse() : [...q.files];
    return ranks.map((r) => files.map((f) => `${f}${r}`));
}

// Quarts dans le sens de l'image : en haut à gauche d'abord
function quadrantOrder(flip = false) {
    return flip ? ["se", "sw", "ne", "nw"] : ["nw", "ne", "sw", "se"];
}

// Quart affiché au début d'un tour : là où l'adversaire vient de jouer, sinon autour de son roi
function defaultView(chess, lastMove = null) {
    if (lastMove?.to) return quadrantOf(lastMove.to);
    const king = chess
        .board()
        .flat()
        .find((p) => p && p.type === "k" && p.color === chess.turn());
    return king ? quadrantOf(king.square) : "sw";
}

const legalFrom = (chess, square) => chess.moves({ square, verbose: true });

/**
 * Description des boutons (sans Discord).
 * ui : { view, selected, promotion: { from, to } | null, flip }
 * Renvoie { quadrants: [...], rows: [[{ square, label, kind, disabled }]] }
 * kind : "own" (pièce jouable) | "selected" | "move" | "capture" | "idle"
 */
function boardModel(chess, ui) {
    const moves = ui.selected ? legalFrom(chess, ui.selected) : [];
    const destinations = new Map();
    for (const m of moves) destinations.set(m.to, m.captured ? "capture" : "move");
    const movable = new Set(chess.moves({ verbose: true }).map((m) => m.from));

    const quadrants = quadrantOrder(ui.flip).map((id) => {
        const q = QUADRANT_BY_ID[id];
        const count = [...destinations.keys()].filter((sq) => quadrantOf(sq) === id).length;
        return { id, arrow: q.arrow, range: quadrantRange(q), count, active: id === ui.view };
    });

    const rows = quadrantGrid(ui.view, ui.flip).map((line) =>
        line.map((square) => {
            const piece = chess.get(square);
            const glyph = piece ? `${GLYPHS[piece.color][piece.type]} ` : "";
            let kind = "idle";
            if (square === ui.selected) kind = "selected";
            else if (destinations.has(square)) kind = destinations.get(square);
            else if (movable.has(square)) kind = "own";
            return { square, label: `${glyph}${square}`, kind, disabled: kind === "idle" };
        })
    );
    return { quadrants, rows };
}

/**
 * Clic sur une case. Modifie ui (sélection, promotion) ; joue le coup si possible.
 * Renvoie { type: "select" | "deselect" | "promote" | "move" | "none", move? }
 */
function clickSquare(chess, ui, square) {
    ui.promotion = null; // un clic sur une case annule une promotion en attente
    if (ui.selected === square) {
        ui.selected = null;
        return { type: "deselect" };
    }
    if (ui.selected) {
        const moves = legalFrom(chess, ui.selected).filter((m) => m.to === square);
        if (moves.length) {
            if (moves.some((m) => m.promotion)) {
                ui.promotion = { from: ui.selected, to: square };
                return { type: "promote" };
            }
            const move = chess.move({ from: ui.selected, to: square });
            ui.selected = null;
            return { type: "move", move };
        }
    }
    if (legalFrom(chess, square).length) {
        ui.selected = square;
        ui.promotion = null;
        // Si aucune case d'arrivée n'est dans le quart affiché, on va là où il y en a le plus
        const targets = legalFrom(chess, square).map((m) => quadrantOf(m.to));
        if (!targets.includes(ui.view)) {
            const counts = {};
            for (const t of targets) counts[t] = (counts[t] || 0) + 1;
            ui.view = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
        }
        return { type: "select" };
    }
    return { type: "none" };
}

// Choix de la pièce de promotion
function choosePromotion(chess, ui, piece) {
    if (!ui.promotion || !PROMOTIONS.some((p) => p.piece === piece)) return { type: "none" };
    const { from, to } = ui.promotion;
    ui.promotion = null;
    ui.selected = null;
    try {
        return { type: "move", move: chess.move({ from, to, promotion: piece }) };
    } catch {
        return { type: "none" };
    }
}

const NAMES = { k: "Roi", q: "Dame", r: "Tour", b: "Fou", n: "Cavalier", p: "Pion" };

function pieceLabel(chess, square) {
    const piece = chess.get(square);
    return `${GLYPHS[piece.color][piece.type]} ${NAMES[piece.type]} ${square}`;
}

// Cases à signaler sur l'image pour la pièce choisie
function targetSquares(chess, from) {
    const seen = new Map();
    for (const m of legalFrom(chess, from)) seen.set(m.to, { square: m.to, capture: Boolean(m.captured) });
    return [...seen.values()];
}

// Coins opposés d'un quart (pour l'encadrer sur l'image)
const quadrantCorners = (id) => {
    const q = QUADRANT_BY_ID[id];
    return [`${q.files[0]}${q.ranks[3]}`, `${q.files[3]}${q.ranks[0]}`];
};

// Remise à zéro au début d'un tour
function resetTurn(chess, ui, lastMove) {
    ui.selected = null;
    ui.promotion = null;
    ui.view = defaultView(chess, lastMove);
}

module.exports = {
    QUADRANTS,
    QUADRANT_BY_ID,
    PROMOTIONS,
    GLYPHS,
    quadrantOf,
    quadrantGrid,
    quadrantOrder,
    defaultView,
    boardModel,
    clickSquare,
    choosePromotion,
    resetTurn,
    pieceLabel,
    targetSquares,
    quadrantCorners
};
