const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { ELO, expected, eloDelta, rankOf } = require("../utils/elo");
const { recordElo } = require("../slashCommands/echecs");

test("formule Elo : symétrique, plus de points en battant plus fort", () => {
    assert.strictEqual(expected(1200, 1200), 0.5);
    assert.strictEqual(eloDelta(1200, 1200, 1, 0), ELO.K_NEW / 2);
    assert.strictEqual(eloDelta(1200, 1200, 1, 50), ELO.K / 2);
    assert.ok(eloDelta(1200, 1600, 1, 50) > eloDelta(1200, 800, 1, 50));
    assert.strictEqual(eloDelta(1200, 1200, 0.5, 50), 0);
    assert.strictEqual(rankOf(1199).name, "Amateur");
    assert.strictEqual(rankOf(2500).name, "Champion");
});

test("duel et partie contre le bot enregistrés", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(eco.chess.getRating("a").rating, ELO.START);
    const [a, b] = eco.chess.recordDuel("a", "b", 1);
    assert.deepStrictEqual([a.delta, b.delta], [20, -20]);
    assert.strictEqual(eco.chess.getRating("a").wins, 1);
    assert.strictEqual(eco.chess.getRating("b").losses, 1);
    assert.strictEqual(eco.chess.rankPosition("a"), 1);
    assert.strictEqual(eco.chess.rankPosition("b"), 2);
    assert.strictEqual(eco.chess.rankPosition("c"), null);

    // Bot : compte à moitié, Elo fixe
    const bot = eco.chess.recordBotGame("c", "normal", 1);
    assert.strictEqual(bot.delta, (ELO.K_NEW * ELO.BOT_FACTOR) / 2);
    assert.deepStrictEqual(
        eco.chess.topRatings().map((r) => r.userId),
        ["a", "c", "b"]
    );
});

test("recordElo : parties trop courtes non classées, texte des variations", () => {
    const eco = new Economy(":memory:");
    const players = [
        { id: "a", name: "Alice" },
        { id: "b", name: "Bob" }
    ];
    const chess = (plies) => ({ history: () => Array(plies).fill("e4") });
    assert.match(recordElo(eco, { chess: chess(2), result: { winner: 0 } }, players, { vsBot: false }), /trop courte/);
    assert.strictEqual(eco.chess.getRating("a").games, 0);
    const text = recordElo(eco, { chess: chess(10), result: { winner: null } }, players, { vsBot: false });
    assert.match(text, /Alice.*1200 → \*\*1200\*\* \(0\)/);
    assert.strictEqual(recordElo(eco, { chess: chess(10), result: { abandoned: true } }, players, {}), null);
});
