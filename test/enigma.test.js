const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { loadPack, normalizeAnswer, openLock, sealLock, tryLock } = require("../utils/enigma");
const { answer, enigmaView, herald, onButton, remember, whisper } = require("../utils/enigmaPanel");
const { MAX_TRIES } = require("../utils/db/enigma");
const { UNIQUE_CARD } = require("../utils/collection");
const { syncTitles } = require("../utils/titles");
const enigme = require("../slashCommands/enigme");

const DAY = 24 * 60 * 60 * 1000;
const textOf = (view) => view.embeds[0].toJSON().description;

// Fausse énigme de trois portes, sans rapport avec la vraie
async function fakePack() {
    return {
        first: { text: "début", herald: "appel", hints: ["un", "deux"] },
        locks: [
            await sealLock(["Été", "saison"], {
                text: "milieu",
                found: ["ÉTÉ"],
                whispers: [{ path: ["bank", "work"], text: "murmure" }]
            }),
            await sealLock(["deux"], { text: "dalle", shards: ["A", "B", "C"] }),
            await sealLock(["trois"], { text: "fin" })
        ]
    };
}

function player(economy, id, extra = {}) {
    const sent = [];
    const push = async (view) => sent.push(view);
    return {
        ...{ sent, client: { economy }, user: { id, toString: () => `<@${id}>` } },
        ...{ deferReply: async () => {}, editReply: push, followUp: push, reply: push, replied: true },
        ...extra
    };
}

test("serrure : plusieurs écritures acceptées, sinon fermée", async () => {
    assert.strictEqual(normalizeAnswer(" L'Œuf d'été ! "), "LOEUFDETE");
    const lock = await sealLock(["Été", "saison"], { text: "ok" });
    assert.strictEqual(await tryLock(lock, "hiver"), null);
    for (const value of ["ETE", "été", "Saison"]) {
        assert.deepStrictEqual(openLock(lock, await tryLock(lock, value)), { text: "ok" });
    }
    // Pas « ok » : deux lettres peuvent sortir par hasard dans du base64
    assert.ok(!Buffer.from(lock.body, "base64").toString("latin1").includes('"text"'));
});

test("parcours : le premier a la carte unique et les deux titres, le second un seul", async () => {
    const eco = new Economy(":memory:");
    const pack = await fakePack();
    for (const id of ["a", "b"]) {
        const me = player(eco, id);
        await answer(me, "faux", pack);
        assert.match(me.sent.at(-1), /Rien ne bouge/);
        for (const value of ["saison", "deux", "trois"]) await answer(me, value, pack);
        assert.match(me.sent.at(-1).content, id === "a" ? /première personne/ : /a résolu/);
        assert.strictEqual(textOf(enigmaView(eco, id, { pack })), "fin");
        await answer(me, "trois", pack);
        assert.match(me.sent.at(-1), /déjà/);
        syncTitles(eco, id);
    }
    assert.strictEqual(eco.collection.cardsOf("a").get(UNIQUE_CARD), 1);
    assert.ok(!eco.collection.cardsOf("b").has(UNIQUE_CARD));
    // Elle reste avec son propriétaire
    eco.collection.grant("b", "chat");
    assert.strictEqual(eco.cardMarket.sell("a", UNIQUE_CARD, 5_000).status, "unique");
    assert.strictEqual(eco.collection.swap("b", "a", "chat", UNIQUE_CARD).status, "unique");
    assert.deepStrictEqual([eco.hasTitle("a", "maitreclefs"), eco.hasTitle("a", "initie")], [true, true]);
    assert.deepStrictEqual([eco.hasTitle("b", "maitreclefs"), eco.hasTitle("b", "initie")], [false, true]);
    eco.close();
});

test("double réponse en même temps : une seule porte s'ouvre", async () => {
    const eco = new Economy(":memory:");
    const pack = await fakePack();
    const me = player(eco, "a");
    await Promise.all([answer(me, "saison", pack), answer(me, "saison", pack)]);
    assert.strictEqual(eco.enigma.get("a").stage, 2);
    eco.close();
});

test("essais : limités par heure", () => {
    const eco = new Economy(":memory:");
    const now = 1000 * DAY;
    eco.enigma.join("a", now);
    for (let i = 0; i < MAX_TRIES; i++) assert.ok(eco.enigma.useTry("a", now));
    assert.ok(!eco.enigma.useTry("a", now));
    assert.ok(eco.enigma.useTry("a", now + DAY));
    eco.close();
});

test("indices : un de plus tous les trois jours", async () => {
    const eco = new Economy(":memory:");
    const pack = await fakePack();
    const at = (days) => textOf(enigmaView(eco, "a", { now: 1000 * DAY + days * DAY, pack }));
    assert.doesNotMatch(at(0), /un/);
    assert.match(at(3), /un/);
    assert.doesNotMatch(at(3), /deux/);
    assert.match(at(30), /deux/);
    eco.close();
});

test("murmure : seulement au bon joueur, après les bonnes commandes dans l'ordre", async () => {
    const eco = new Economy(":memory:");
    const pack = await fakePack();
    const run = async (id, ...names) => {
        const me = player(eco, id);
        for (const commandName of names) await whisper(me, remember({ ...me, commandName }), pack);
        return me.sent.length;
    };
    assert.strictEqual(await run("z", "bank", "work"), 0); // ne joue pas
    await answer(player(eco, "a"), "saison", pack);
    assert.strictEqual(await run("a", "work", "bank"), 0);
    assert.strictEqual(await run("a", "daily", "bank", "work"), 1);
    assert.strictEqual(await run("a", "bank", "daily", "work"), 0);
    eco.close();
});

test("dalle : chaque personne voit un morceau différent, toujours le même", async () => {
    const eco = new Economy(":memory:");
    const pack = await fakePack();
    const me = player(eco, "a");
    await answer(me, "saison", pack);
    await answer(me, "deux", pack);
    assert.strictEqual(me.sent.at(-1).components.length, 1);
    const click = async (id, customId) => {
        const who = player(eco, id, { customId, message: { id: "m" } });
        await onButton(who, pack);
        return who.sent[0];
    };
    assert.match((await click("b", "enigme:montrer")).content, /plus là/);
    const { customId } = (await click("a", "enigme:montrer")).components[0].toJSON().components[0].custom_id
        ? { customId: "enigme:regarder:3" }
        : {};
    const seen = [];
    for (const id of ["a", "b", "c", "a"]) seen.push(textOf(await click(id, customId)));
    assert.deepStrictEqual(seen, ["A", "B", "C", "A"]);
    eco.close();
});

test("appel : une fois par semaine, jusqu'à la victoire", async () => {
    const eco = new Economy(":memory:");
    const pack = await fakePack();
    let posts = 0;
    const guild = { id: "g", members: { me: {} } };
    const channel = {
        ...{ guild, isTextBased: () => true, permissionsFor: () => ({ has: () => true }) },
        send: async () => posts++
    };
    guild.channels = { cache: new Map([["c", channel]]) };
    const client = { guilds: { cache: new Map([["g", guild]]) } };
    const now = 1000 * DAY;
    await herald(client, eco, now, pack);
    assert.strictEqual(posts, 0); // aucun salon choisi
    eco.setSetting("events.channel.g", "c");
    for (const days of [0, 1, 8]) await herald(client, eco, now + days * DAY, pack);
    assert.strictEqual(posts, 2);
    eco.close();
});

test("la vraie énigme se charge et tient dans les limites de Discord", () => {
    const pack = loadPack();
    assert.strictEqual(pack.locks.length, 8);
    assert.ok(pack.first.text.length < 3000 && pack.first.herald.length < 3000);
    assert.ok(pack.locks.every((l) => l.salt && l.wraps.length && l.body.length < 8 * 1024 * 1024));
    enigme.data.toJSON();
});
