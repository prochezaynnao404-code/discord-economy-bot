/*
==================================================
ÉCHECS SANS CLAVIER
Construit les choix des menus déroulants à partir de la position :
1. les pièces du joueur qui ont au moins un coup légal
2. les cases d'arrivée de la pièce choisie (une option par promotion)
Valeurs : "g1" pour une pièce, "g1f3" / "e7e8q" pour un coup.
==================================================
*/

const MAX_OPTIONS = 25; // limite Discord par menu déroulant

const ORDER = "kqrbnp";
const NAMES = { k: "Roi", q: "Dame", r: "Tour", b: "Fou", n: "Cavalier", p: "Pion" };
const WITH_ARTICLE = { q: "la dame", r: "la tour", b: "le fou", n: "le cavalier", p: "le pion" };
const SYMBOLS = {
    w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
    b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" }
};

const byFileThenRank = (a, b) => a.localeCompare(b);

function pieceLabel(chess, square) {
    const piece = chess.get(square);
    return `${SYMBOLS[piece.color][piece.type]} ${NAMES[piece.type]} ${square}`;
}

// Pièces jouables, de la plus forte à la plus faible
function pieceOptions(chess, selected = null) {
    const counts = new Map();
    for (const m of chess.moves({ verbose: true })) counts.set(m.from, (counts.get(m.from) || 0) + 1);
    return [...counts.keys()]
        .sort((a, b) => ORDER.indexOf(chess.get(a).type) - ORDER.indexOf(chess.get(b).type) || byFileThenRank(a, b))
        .map((square) => {
            const n = counts.get(square);
            return {
                label: pieceLabel(chess, square),
                value: square,
                description: `${n} coup${n > 1 ? "s" : ""} possible${n > 1 ? "s" : ""}`,
                default: square === selected
            };
        });
}

function describeMove(m) {
    const parts = [];
    if (m.flags.includes("k")) parts.push("petit roque");
    else if (m.flags.includes("q")) parts.push("grand roque");
    if (m.flags.includes("e")) parts.push("prend le pion en passant");
    else if (m.captured) parts.push(`prend ${WITH_ARTICLE[m.captured]}`);
    if (m.promotion) parts.push(`promotion en ${NAMES[m.promotion].toLowerCase()}`);
    if (m.san.endsWith("#")) parts.push("échec et mat !");
    else if (m.san.endsWith("+")) parts.push("échec");
    if (!parts.length) parts.push("case libre");
    const text = parts.join(" · ");
    return text[0].toUpperCase() + text.slice(1);
}

// Cases d'arrivée de la pièce en `from`, découpées en menus de 25 options au plus
function targetOptions(chess, from) {
    const options = chess
        .moves({ square: from, verbose: true })
        .sort((a, b) => byFileThenRank(a.to, b.to) || "qrbn".indexOf(a.promotion) - "qrbn".indexOf(b.promotion))
        .map((m) => ({
            label: `→ ${m.to}`,
            value: m.from + m.to + (m.promotion || ""),
            description: describeMove(m)
        }));
    const menus = [];
    for (let i = 0; i < options.length; i += MAX_OPTIONS) menus.push(options.slice(i, i + MAX_OPTIONS));
    return menus;
}

// Cases à signaler sur l'échiquier pour la pièce choisie
function targetSquares(chess, from) {
    const seen = new Map();
    for (const m of chess.moves({ square: from, verbose: true })) {
        seen.set(m.to, { square: m.to, capture: Boolean(m.captured) });
    }
    return [...seen.values()];
}

// Joue la valeur d'une option de coup ; null si le coup n'est plus légal
function playOption(chess, value) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(value)) return null;
    try {
        return chess.move({ from: value.slice(0, 2), to: value.slice(2, 4), promotion: value[4] });
    } catch {
        return null;
    }
}

module.exports = { pieceOptions, targetOptions, targetSquares, playOption, pieceLabel, MAX_OPTIONS };
