const test = require("node:test");
const assert = require("node:assert");
const { Chess } = require("chess.js");

const { pieceOptions, targetOptions, targetSquares, playOption, MAX_OPTIONS } = require("../utils/games/chessMenu");

const descriptionsFrom = (chess, from) =>
    Object.fromEntries(
        targetOptions(chess, from)
            .flat()
            .map((o) => [o.value, o.description])
    );

test("menu des pièces : seulement celles qui peuvent bouger, les plus fortes d'abord", () => {
    const chess = new Chess();
    const options = pieceOptions(chess, "g1");
    assert.strictEqual(options.length, 10); // 8 pions + 2 cavaliers
    assert.deepStrictEqual(
        options.slice(0, 2).map((o) => o.label),
        ["♘ Cavalier b1", "♘ Cavalier g1"]
    );
    assert.strictEqual(options[1].description, "2 coups possibles");
    assert.deepStrictEqual(
        options.filter((o) => o.default).map((o) => o.value),
        ["g1"]
    );
    assert.strictEqual(pieceOptions(new Chess("k7/8/8/8/8/8/P7/7K w - - 0 1"))[0].description, "3 coups possibles");
});

test("menu des cases : valeurs jouables et descriptions en français", () => {
    const chess = new Chess();
    const [options] = targetOptions(chess, "g1");
    assert.deepStrictEqual(
        options.map((o) => [o.label, o.value, o.description]),
        [
            ["→ f3", "g1f3", "Case libre"],
            ["→ h3", "g1h3", "Case libre"]
        ]
    );

    chess.move("e4");
    chess.move("d5");
    assert.strictEqual(descriptionsFrom(chess, "e4").e4d5, "Prend le pion");
});

test("roques, prise en passant, promotion et échec et mat sont décrits", () => {
    const castle = descriptionsFrom(new Chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"), "e1");
    assert.strictEqual(castle.e1g1, "Petit roque");
    assert.strictEqual(castle.e1c1, "Grand roque");

    const enPassant = descriptionsFrom(new Chess("k7/8/8/3pP3/8/8/8/7K w - d6 0 1"), "e5");
    assert.strictEqual(enPassant.e5d6, "Prend le pion en passant");

    // Une option par pièce de promotion, dame en premier
    const [promo] = targetOptions(new Chess("8/P7/8/8/8/8/8/k6K w - - 0 1"), "a7");
    assert.deepStrictEqual(
        promo.map((o) => o.value),
        ["a7a8q", "a7a8r", "a7a8b", "a7a8n"]
    );
    assert.match(promo[0].description, /^Promotion en dame · échec$/);

    const fool = new Chess();
    for (const m of ["f3", "e5", "g4"]) fool.move(m);
    assert.strictEqual(descriptionsFrom(fool, "d8").d8h4, "Échec et mat !");
});

test("une dame avec 27 coups est répartie sur deux menus (limite Discord de 25)", () => {
    const menus = targetOptions(new Chess("k7/8/8/8/3Q4/8/8/7K w - - 0 1"), "d4");
    assert.deepStrictEqual(
        menus.map((m) => m.length),
        [MAX_OPTIONS, 2]
    );
    assert.ok(menus.flat().every((o) => o.label.length <= 100 && o.description.length <= 100));
});

test("échiquier : cases d'arrivée, en signalant les prises", () => {
    const chess = new Chess();
    chess.move("e4");
    chess.move("d5");
    assert.deepStrictEqual(
        targetSquares(chess, "e4").sort((a, b) => a.square.localeCompare(b.square)),
        [
            { square: "d5", capture: true },
            { square: "e5", capture: false }
        ]
    );
});

test("jouer une option : coup légal joué, sinon null sans rien changer", () => {
    const chess = new Chess();
    assert.strictEqual(playOption(chess, "g1f3").san, "Nf3");
    const fen = chess.fen();
    assert.strictEqual(playOption(chess, "e2e4"), null); // c'est aux noirs
    assert.strictEqual(playOption(chess, "n'importe quoi"), null);
    assert.strictEqual(chess.fen(), fen);

    const promo = new Chess("8/P7/8/8/8/8/8/k6K w - - 0 1");
    assert.strictEqual(playOption(promo, "a7a8n").san, "a8=N");
});
