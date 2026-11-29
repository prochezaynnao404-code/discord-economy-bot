const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const {
    SIZE,
    DRAWING,
    WORD_LIST,
    createCanvasState,
    serialize,
    isBlank,
    isValidPixels,
    applyAction,
    checkGuess,
    wordHint,
    letterIndexes,
    roundPoints,
    DUEL
} = require("../utils/drawing");
const { renderEditor, renderArtwork } = require("../utils/drawingRender");
const { syncTitles } = require("../utils/titles");

const at = (s, x, y) => s.pixels[y * SIZE + x];

const row = (s, y) => Array.from({ length: SIZE }, (_, x) => at(s, x, y));

test("cases : on coche plusieurs cases d'une ligne d'un coup ; décocher efface", () => {
    const s = createCanvasState();
    assert.ok(isBlank(s));
    applyAction(s, "color", "4");
    applyAction(s, "row", "2");
    assert.ok(applyAction(s, "cells", ["0", "1", "5"]));
    assert.deepStrictEqual(row(s, 2).slice(0, 6), [4, 4, 0, 0, 0, 4]);

    // Mêmes cases : rien ne change, pas d'étape d'annulation en plus
    assert.strictEqual(applyAction(s, "cells", ["0", "1", "5"]), false);
    assert.strictEqual(s.history.length, 1);

    // Décocher la case B3 la remet en blanc ; une autre couleur n'est pas touchée
    applyAction(s, "color", "1");
    applyAction(s, "cells", ["3"]);
    applyAction(s, "color", "4");
    applyAction(s, "cells", ["0", "5"]);
    assert.deepStrictEqual(row(s, 2).slice(0, 6), [4, 0, 0, 1, 0, 4]);

    assert.strictEqual(applyAction(s, "row", "16"), false); // hors de la toile
    assert.strictEqual(applyAction(s, "color", "99"), false);
    assert.strictEqual(applyAction(s, "tool", "pinceau"), false);
});

test("formes en deux points : trait, rectangle, cercle", () => {
    const s = createCanvasState();
    const point = (x, y) => {
        applyAction(s, "row", String(y));
        applyAction(s, "point", String(x));
    };

    applyAction(s, "tool", "line");
    point(0, 0);
    assert.deepStrictEqual(s.anchor, { x: 0, y: 0 });
    assert.ok(isBlank(s)); // rien n'est peint avant le point B
    point(3, 3);
    assert.strictEqual(s.anchor, null);
    assert.deepStrictEqual(
        [0, 1, 2, 3].map((i) => at(s, i, i)),
        [1, 1, 1, 1]
    );

    applyAction(s, "clear");
    applyAction(s, "tool", "rect");
    point(2, 2);
    point(5, 4);
    assert.deepStrictEqual(row(s, 2).slice(2, 6), [1, 1, 1, 1]);
    assert.deepStrictEqual(row(s, 3).slice(2, 6), [1, 0, 0, 1]); // contour seulement

    applyAction(s, "clear");
    applyAction(s, "tool", "ellipseFill");
    point(0, 0);
    point(4, 4);
    assert.strictEqual(at(s, 2, 2), 1); // centre rempli
    assert.strictEqual(at(s, 0, 0), 0); // coins vides
    const disk = s.pixels.filter((p) => p === 1).length;

    applyAction(s, "clear");
    applyAction(s, "tool", "ellipse");
    point(0, 0);
    point(4, 4);
    assert.strictEqual(at(s, 2, 2), 0); // cercle vide au centre
    assert.strictEqual(at(s, 2, 0), 1);
    assert.ok(s.pixels.filter((p) => p === 1).length < disk);

    // Changer d'outil oublie le point A
    point(1, 1);
    applyAction(s, "tool", "line");
    assert.strictEqual(s.anchor, null);
});

test("remplissage, annuler et tout effacer", () => {
    const s = createCanvasState();
    // trait vertical noir en colonne I (x = 8)
    applyAction(s, "tool", "line");
    applyAction(s, "row", "0");
    applyAction(s, "point", "8");
    applyAction(s, "row", String(SIZE - 1));
    applyAction(s, "point", "8");

    applyAction(s, "tool", "fill");
    applyAction(s, "color", "6");
    applyAction(s, "row", "5");
    applyAction(s, "point", "0");
    assert.strictEqual(at(s, 7, 5), 6);
    assert.strictEqual(at(s, 9, 5), 0); // de l'autre côté du trait
    assert.strictEqual(applyAction(s, "point", "0"), false); // déjà de cette couleur

    applyAction(s, "undo");
    assert.strictEqual(at(s, 7, 5), 0);
    assert.strictEqual(at(s, 8, 5), 1);

    applyAction(s, "clear");
    assert.ok(isBlank(s));
    applyAction(s, "undo");
    assert.strictEqual(at(s, 8, 0), 1);
});

test("sérialisation : 256 caractères hexadécimaux, aller-retour", () => {
    const s = createCanvasState();
    applyAction(s, "color", "15");
    applyAction(s, "cells", ["8"]);
    s.anchor = { x: 3, y: 3 };
    const text = serialize(s);
    assert.ok(isValidPixels(text));
    assert.strictEqual(serialize(createCanvasState(text)), text);
    assert.ok(renderEditor(s).length > 1000);
    assert.ok(renderEditor(s, { showGuides: false }).length > 1000);
    assert.ok(renderArtwork(text, { title: "Test", author: "par moi" }).length > 1000);
});

test("devinettes : accents, pluriel, presque et indice", () => {
    assert.strictEqual(checkGuess("Gateau", "gâteau"), "exact");
    assert.strictEqual(checkGuess("  CHATS ", "chat"), "exact");
    assert.strictEqual(checkGuess("bonhomme de neige", "bonhomme de neige"), "exact");
    assert.strictEqual(checkGuess("papilon", "papillon"), "close");
    assert.strictEqual(checkGuess("chien", "chat"), "wrong");
    assert.strictEqual(checkGuess("", "chat"), "wrong");
    assert.strictEqual(checkGuess("c'est une fleur !", "fleur"), "exact");
    assert.strictEqual(checkGuess("c'est pirate", "pirate"), "exact");
    assert.strictEqual(checkGuess("un bonhomme de neige ?", "bonhomme de neige"), "exact");
    assert.strictEqual(checkGuess("arc en ciel", "arc-en-ciel"), "exact");
    assert.strictEqual(checkGuess("pile", "île"), "wrong");
    assert.strictEqual(checkGuess("chatte", "chat"), "wrong");
    assert.strictEqual(wordHint("arc-en-ciel"), "_ _ _ - _ _ - _ _ _ _");
    assert.strictEqual(wordHint("chat", new Set([0])), "C _ _ _");
    assert.deepStrictEqual(letterIndexes("arc-en"), [0, 1, 2, 4, 5]);
    assert.strictEqual(new Set(WORD_LIST.map((w) => w.word)).size, WORD_LIST.length);
    assert.ok(WORD_LIST.length >= DUEL.ROUNDS * 10);
    assert.strictEqual(roundPoints(30_500), DUEL.BASE_POINTS + 30);
});

test("galerie : limite d'œuvres, modification, j'aime et titres", () => {
    const eco = new Economy(":memory:");
    const pixels = "1".repeat(SIZE * SIZE);
    const first = eco.drawing.saveDrawing("a", "Soleil", pixels, null, 1);
    assert.strictEqual(first.status, "ok");
    for (let i = 1; i < DRAWING.MAX_PER_USER; i++) eco.drawing.saveDrawing("a", `n${i}`, pixels, null, 1 + i);
    assert.strictEqual(eco.drawing.saveDrawing("a", "trop", pixels).status, "full");

    // Modifier n'en crée pas une nouvelle ; impossible sur l'œuvre d'un autre
    assert.strictEqual(eco.drawing.saveDrawing("a", "Soleil 2", pixels, first.id, 100).status, "ok");
    assert.strictEqual(eco.drawing.getDrawing(first.id).name, "Soleil 2");
    assert.strictEqual(eco.drawing.saveDrawing("b", "vol", pixels, first.id).status, "notfound");

    assert.strictEqual(eco.drawing.toggleLike(first.id, "a"), null); // sa propre œuvre
    assert.deepStrictEqual(eco.drawing.toggleLike(first.id, "b"), { liked: true, likes: 1 });
    assert.deepStrictEqual(eco.drawing.toggleLike(first.id, "c"), { liked: true, likes: 2 });
    assert.deepStrictEqual(eco.drawing.toggleLike(first.id, "c"), { liked: false, likes: 1 });
    assert.strictEqual(eco.drawing.likesReceived("a"), 1);
    assert.strictEqual(eco.drawing.topArtists()[0].userId, "a");

    assert.ok(syncTitles(eco, "a").some((t) => t.id === "artiste"));

    assert.strictEqual(eco.drawing.deleteDrawing("b", first.id), false);
    assert.ok(eco.drawing.deleteDrawing("a", first.id));
    assert.strictEqual(eco.drawing.likesReceived("a"), 0); // j'aime supprimés avec l'œuvre
    assert.strictEqual(eco.drawing.getDrawings("a").length, DRAWING.MAX_PER_USER - 1);
});

test("parties : statistiques et meilleur score", () => {
    const eco = new Economy(":memory:");
    eco.drawing.recordDrawGame(
        [
            { userId: "a", guesses: 2 },
            { userId: "b", guesses: 1 }
        ],
        300
    );
    eco.drawing.recordDrawGame(
        [
            { userId: "a", guesses: 1 },
            { userId: "b", guesses: 0 }
        ],
        120
    );
    const a = eco.getUser("a");
    assert.strictEqual(a.drawGames, 2);
    assert.strictEqual(a.drawGuesses, 3);
    assert.strictEqual(a.drawBest, 300);
    assert.strictEqual(eco.drawing.topDrawScores()[0].drawBest, 300);
});
