const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { newKey, openPack, parseKey, sealPack } = require("../utils/abyss");
const { abyssView, after, answer, before, contextOf } = require("../utils/abyssPanel");
const { MAX_TRIES } = require("../utils/db/abyss");
const { UNIQUE_CARDS_BY_RIDDLE } = require("../utils/collection");
const { syncTitles } = require("../utils/titles");

const DAY = 24 * 60 * 60 * 1000;
const HOUR = DAY / 24;
const T0 = 1000 * DAY;

// Fausse énigme de deux portes, sans rapport avec la vraie
const MAIN = `
const { say } = require("#aide");
const { normalizeAnswer } = require("./enigma");
module.exports = (config) => ({
    doors: 2,
    ending: "fin",
    view: ({ stage, vars }) => ({ text: say(stage) + (vars.vu ? " vu" : "") }),
    hints: () => ["indice un", "indice deux"],
    check: ({ stage }, value) => {
        const said = normalizeAnswer(value);
        if (said === config.answers[stage - 1]) return "open";
        return said === "PIEGE" ? { trap: "piège" } : null;
    },
    before: () => "avant",
    after: (interaction, noted, contextOf) => {
        const ctx = contextOf(interaction.user.id);
        if (!ctx || interaction.commandName !== "work") return [];
        ctx.setVars({ vu: true });
        return [{ text: noted }];
    },
    button: async () => {}
});`;
const PACK = {
    config: { answers: ["UN", "DEUX"] },
    modules: { main: MAIN, aide: 'module.exports = { say: (n) => "porte " + n };' }
};
const KEY = newKey();
const rules = openPack(KEY, sealPack(KEY, PACK));

function setup(...finished) {
    const eco = new Economy(":memory:");
    for (const id of finished) {
        eco.enigma.join(id);
        eco.db.prepare("UPDATE enigma_players SET finishedAt = 1 WHERE userId = ?").run(id);
    }
    return eco;
}

function visitor(economy, id, extra = {}) {
    const sent = [];
    const push = async (view) => sent.push(view);
    return {
        ...{ sent, client: { economy }, user: { id, toString: () => `<@${id}>` }, replied: true },
        ...{ deferReply: async () => {}, editReply: push, followUp: push, reply: push },
        ...extra
    };
}
const textOf = (view) => view.embeds[0].toJSON().description;

test("abîme : le paquet ne s'ouvre qu'avec sa clé et ne montre rien", () => {
    const text = sealPack(KEY, PACK);
    assert.strictEqual(openPack(newKey(), text), null);
    assert.ok(!Buffer.from(text, "base64").toString("latin1").includes("porte"));
    assert.strictEqual(parseKey("trop court"), null);
    assert.strictEqual(parseKey(undefined), null);
    assert.deepStrictEqual(parseKey(` ${KEY.toString("base64url")}\n`), KEY);
});

test("abîme : fermé sans la clé, ou sans avoir fini la première énigme", async () => {
    const eco = setup("a");
    assert.match(textOf(await abyssView(eco, "a", { rules: null })), /rien ici/);
    assert.match(textOf(await abyssView(eco, "z", { rules })), /manque une clef/);
    assert.strictEqual(eco.abyss.get("z"), undefined);
    const me = visitor(eco, "z");
    await answer(me, "un", { rules });
    assert.match(textOf(me.sent[0]), /manque une clef/);
    assert.match(textOf(await abyssView(eco, "a", { rules })), /porte 1/);
    eco.close();
});

test("abîme : le premier a la carte unique et deux titres, le suivant un seul", async () => {
    const eco = setup("a", "b");
    for (const id of ["a", "b"]) {
        const me = visitor(eco, id);
        await answer(me, "piège", { rules, now: T0 });
        assert.strictEqual(me.sent.at(-1), "piège");
        await answer(me, "un", { rules, now: T0 });
        assert.match(textOf(me.sent.at(-1)), /porte 2/);
        await answer(me, "deux", { rules, now: T0 });
        assert.match(me.sent.at(-1).content, id === "a" ? /première personne/ : /est sorti/);
        assert.strictEqual(textOf(await abyssView(eco, id, { rules })), "fin");
        syncTitles(eco, id);
    }
    const card = UNIQUE_CARDS_BY_RIDDLE.abime;
    assert.strictEqual(eco.collection.cardsOf("a").get(card), 1);
    assert.ok(!eco.collection.cardsOf("b").has(card));
    assert.deepStrictEqual([eco.hasTitle("a", "souffleabime"), eco.hasTitle("a", "remonte")], [true, true]);
    assert.deepStrictEqual([eco.hasTitle("b", "souffleabime"), eco.hasTitle("b", "remonte")], [false, true]);
    // Elle reste avec son propriétaire
    eco.collection.grant("b", "chat");
    assert.strictEqual(eco.cardMarket.sell("a", card, 5_000).status, "unique");
    assert.strictEqual(eco.collection.swap("b", "a", "chat", card).status, "unique");
    eco.close();
});

test("abîme : essais limités, et une seule porte pour deux réponses en même temps", async () => {
    const eco = setup("a", "b");
    const me = visitor(eco, "a");
    for (let i = 0; i < MAX_TRIES; i++) await answer(me, "faux", { rules, now: T0 });
    assert.match(me.sent.at(-1), /ne répond pas/);
    await answer(me, "un", { rules, now: T0 });
    assert.match(me.sent.at(-1), /essais par heure/);
    await answer(me, "un", { rules, now: T0 + HOUR });
    assert.strictEqual(eco.abyss.get("a").stage, 2);

    const other = visitor(eco, "b");
    await Promise.all([answer(other, "un", { rules, now: T0 }), answer(other, "un", { rules, now: T0 })]);
    assert.strictEqual(eco.abyss.get("b").stage, 2);
    eco.close();
});

test("abîme : un indice tous les sept jours, comptés pour chaque joueur", async () => {
    const eco = setup("a");
    eco.abyss.join("a", T0);
    const at = async (days) => textOf(await abyssView(eco, "a", { rules, now: T0 + days * DAY }));
    assert.doesNotMatch(await at(6), /indice/);
    assert.match(await at(7), /indice un/);
    assert.doesNotMatch(await at(13), /indice deux/);
    assert.match(await at(14), /indice deux/);
    eco.close();
});

test("abîme : les autres commandes parlent, et les notes s'effacent à la porte suivante", async () => {
    const eco = setup("a");
    eco.abyss.join("a", T0);
    const run = async (id, commandName) => {
        const me = visitor(eco, id, { commandName });
        await after(me, before(me, rules), { rules });
        return me.sent;
    };
    assert.strictEqual((await run("z", "work")).length, 0);
    assert.strictEqual((await run("a", "daily")).length, 0);
    assert.strictEqual(textOf((await run("a", "work"))[0]), "avant");
    assert.match(textOf(await abyssView(eco, "a", { rules, now: T0 })), /porte 1 vu/);
    const old = contextOf(eco, "a");
    eco.abyss.advance("a", 1);
    old.setVars({ vu: true }); // trop tard : la porte est passée
    assert.deepStrictEqual(eco.abyss.get("a").vars, {});
    // Sans la clé, rien ne se passe
    const me = visitor(eco, "a", { commandName: "work" });
    assert.strictEqual(before(me, null), null);
    await after(me, null, { rules: null });
    assert.strictEqual(me.sent.length, 0);
    eco.close();
});

test("abîme : une bonne réponse rend les trois essais", () => {
    const eco = new Economy(":memory:");
    eco.abyss.join("a");
    for (let i = 0; i < 3; i++) assert.ok(eco.abyss.useTry("a", 0));
    assert.ok(!eco.abyss.useTry("a", 0));
    eco.abyss.advance("a", 1, { now: 0 });
    assert.ok(eco.abyss.useTry("a", 0));
    eco.close();
});
