const test = require("node:test");
const assert = require("node:assert");
const { Chess } = require("chess.js");

const {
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
} = require("../utils/games/chessButtons");

const ui = (view, extra = {}) => ({ view, selected: null, promotion: null, flip: false, ...extra });
const cell = (model, square) => model.rows.flat().find((c) => c.square === square);

test("quarts : 4 × 4 cases dans le sens de l'image, retournés côté noirs", () => {
    assert.deepStrictEqual(["a8", "d5", "e5", "h8", "a1", "d4", "e1", "h4"].map(quadrantOf), [
        "nw",
        "nw",
        "ne",
        "ne",
        "sw",
        "sw",
        "se",
        "se"
    ]);
    const sw = quadrantGrid("sw");
    assert.deepStrictEqual(sw[0], ["a4", "b4", "c4", "d4"]); // en haut : la rangée 4
    assert.deepStrictEqual(sw[3], ["a1", "b1", "c1", "d1"]);
    const flipped = quadrantGrid("sw", true);
    assert.deepStrictEqual(flipped[0], ["d1", "c1", "b1", "a1"]); // vue des noirs
    assert.deepStrictEqual(quadrantOrder(true), ["se", "sw", "ne", "nw"]);
    assert.deepStrictEqual(quadrantCorners("ne"), ["e5", "h8"]);
});

test("début de tour : le quart du roi, puis celui du dernier coup adverse", () => {
    const chess = new Chess();
    assert.strictEqual(defaultView(chess), "se"); // roi blanc en e1
    const move = chess.move("e4");
    const u = ui("sw", { selected: "g1" });
    resetTurn(chess, u, move);
    assert.deepStrictEqual(u, ui("se")); // e4 est dans le quart ↘
});

test("boutons : pièces jouables actives, cases vides désactivées", () => {
    const model = boardModel(new Chess(), ui("sw"));
    assert.deepStrictEqual(
        model.quadrants.map((q) => [q.id, q.range, q.active]),
        [
            ["nw", "a5–d8", false],
            ["ne", "e5–h8", false],
            ["sw", "a1–d4", true],
            ["se", "e1–h4", false]
        ]
    );
    assert.deepStrictEqual(cell(model, "b1"), { square: "b1", label: "♘ b1", kind: "own", disabled: false });
    assert.strictEqual(cell(model, "a1").disabled, true); // tour bloquée
    assert.deepStrictEqual(cell(model, "c3"), { square: "c3", label: "c3", kind: "idle", disabled: true });
});

test("clic : choisir le cavalier allume ses cases, puis le coup est joué", () => {
    const chess = new Chess();
    const u = ui("sw");
    assert.strictEqual(clickSquare(chess, u, "b1").type, "select");
    const model = boardModel(chess, u);
    assert.strictEqual(cell(model, "b1").kind, "selected");
    assert.strictEqual(cell(model, "a3").kind, "move");
    assert.strictEqual(cell(model, "c3").kind, "move");
    assert.strictEqual(model.quadrants.find((q) => q.id === "sw").count, 2);
    assert.deepStrictEqual(
        targetSquares(chess, "b1")
            .map((t) => t.square)
            .sort(),
        ["a3", "c3"]
    );
    assert.strictEqual(pieceLabel(chess, "b1"), "♘ Cavalier b1");

    const r = clickSquare(chess, u, "c3");
    assert.strictEqual(r.type, "move");
    assert.strictEqual(r.move.san, "Nc3");
    assert.strictEqual(u.selected, null);
});

test("clic : changer de pièce, la désélectionner, et les clics inutiles", () => {
    const chess = new Chess();
    const u = ui("sw");
    clickSquare(chess, u, "b1");
    assert.strictEqual(clickSquare(chess, u, "c2").type, "select"); // autre pièce
    assert.strictEqual(u.selected, "c2");
    assert.strictEqual(clickSquare(chess, u, "c2").type, "deselect");
    assert.strictEqual(clickSquare(chess, u, "e5").type, "none"); // case vide sans sélection
    assert.strictEqual(clickSquare(chess, u, "a1").type, "none"); // pièce bloquée
});

test("sélection : on bascule vers le quart où sont les cases d'arrivée", () => {
    const chess = new Chess("k7/8/8/8/8/8/8/R6K w - - 0 1");
    const u = ui("se"); // tour en a1, on regarde ↘
    clickSquare(chess, u, "h1"); // le roi a des coups en ↘ : on reste
    assert.strictEqual(u.view, "se");
    u.view = "ne";
    clickSquare(chess, u, "a1"); // aucune case de la tour dans ↗ : on va au quart qui en a le plus
    assert.strictEqual(u.view, "sw");
});

test("roque et prise : par clics, comme un coup normal", () => {
    const chess = new Chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    const u = ui("se");
    clickSquare(chess, u, "e1");
    assert.strictEqual(cell(boardModel(chess, u), "g1").kind, "move");
    assert.strictEqual(clickSquare(chess, u, "g1").move.san, "O-O");

    const c = new Chess();
    for (const m of ["e4", "d5"]) c.move(m);
    const v = ui("se");
    clickSquare(c, v, "e4");
    assert.strictEqual(cell(boardModel(c, ui("ne", { selected: "e4" })), "e5").kind, "move");
    assert.strictEqual(
        boardModel(c, ui("nw", { selected: "e4" }))
            .rows.flat()
            .find((x) => x.square === "d5").kind,
        "capture"
    );
});

test("promotion : choix de la pièce, ou annulation par un autre clic", () => {
    const chess = new Chess("8/P7/8/8/8/8/8/k6K w - - 0 1");
    const u = ui("nw");
    clickSquare(chess, u, "a7");
    assert.strictEqual(clickSquare(chess, u, "a8").type, "promote");
    assert.deepStrictEqual(u.promotion, { from: "a7", to: "a8" });
    assert.strictEqual(chess.get("a7").type, "p"); // rien n'est joué avant le choix

    clickSquare(chess, u, "a7"); // désélection : la promotion en attente est annulée
    assert.strictEqual(u.promotion, null);

    clickSquare(chess, u, "a7");
    clickSquare(chess, u, "a8");
    assert.strictEqual(choosePromotion(chess, u, "x").type, "none");
    const r = choosePromotion(chess, u, "n");
    assert.strictEqual(r.move.san, "a8=N");
    assert.strictEqual(u.promotion, null);
});
