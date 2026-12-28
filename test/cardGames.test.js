const test = require("node:test");
const assert = require("node:assert");

const { embedLength } = require("discord.js");

const { titleContext } = require("../utils/titles");
const titres = require("../slashCommands/titres");
const { Economy } = require("../utils/db");
const { cardSheet, withShowcase } = require("../utils/cardRender");
const { TEAM, fight, forceOf, powerOf } = require("../utils/cardDuel");
const { refusal, resultView, settle } = require("../utils/cardDuelPanel");
const { marketView, takeListing } = require("../utils/cardMarketPanel");
const { showcaseViews } = require("../utils/cardRankPanel");
const { MARKET } = require("../utils/db/cardMarket");
const { launchEvent } = require("../utils/randomEvents");
const cartes = require("../slashCommands/cartes");
const {
    CARDS,
    EVENT_CARDS,
    PACKS,
    RARITIES,
    SHINY_DUST,
    cardOf,
    currentEvent,
    drawPack,
    isShiny,
    rarityOf
} = require("../utils/collection");

const PARTY = Date.UTC(2027, 0, 2);
const NORMAL = Date.UTC(2026, 11, 20);
const setup = () => new Economy(":memory:");
const give = (eco, userId, ...ids) => ids.forEach((id) => eco.collection.grant(userId, id));
const clientOf = (economy) => ({ economy, users: { fetch: async () => null, cache: new Map() } });
const purse = (eco, id) => eco.getUser(id).money;
const isPng = (image) => assert.strictEqual(image.subarray(1, 4).toString(), "PNG");

test("brillante : rare, compte comme la normale, rend plus d'éclats", () => {
    const eco = setup();
    const { collection } = eco;
    assert.ok(drawPack("classique", [], () => 0.999, NORMAL).every(isShiny));
    assert.ok(!drawPack("classique", [], () => 0.5, NORMAL).some(isShiny));
    assert.ok(Object.values(PACKS).every((p) => p.shiny > 0 && p.shiny <= 0.05));
    give(eco, "a", "chat*", "chat*", "chat");
    assert.strictEqual(collection.countDistinct("a"), 1);
    assert.strictEqual(collection.recycle("a").dust, RARITIES.commune.dust * SHINY_DUST);
    assert.strictEqual(collection.craft("a", "chat").status, "owned");
    assert.strictEqual(collection.craft("a", "lune*").status, "invalid");
    give(eco, "b", "poisson*", "hibou", "renard", "panda", "baleine");
    assert.deepStrictEqual(collection.grant("b", "chat*").families, ["animaux"]);
    assert.strictEqual(forceOf("chat*"), forceOf("chat") + 1);
    assert.strictEqual(rarityOf("nimporte*"), null);
    eco.close();
});

test("cartes du Nouvel An : seulement pendant la fête de 2027", () => {
    const eco = setup();
    assert.strictEqual(currentEvent(PARTY).edition, 2027);
    assert.strictEqual(currentEvent(NORMAL), undefined);
    assert.strictEqual(currentEvent(Date.UTC(2028, 0, 2)), undefined);
    assert.strictEqual(rarityOf(drawPack("gratuit", [], () => 0, PARTY)[0]), "evenement");
    assert.strictEqual(rarityOf(drawPack("gratuit", [], () => 0, NORMAL)[0]), "commune");
    give(eco, "a", ...EVENT_CARDS.map((c) => c.id));
    assert.strictEqual(eco.collection.countDistinct("a"), 0); // hors des 30 cartes
    assert.strictEqual(eco.collection.specials("a").event, EVENT_CARDS.length);
    assert.strictEqual(eco.collection.craft("a", EVENT_CARDS[0].id).status, "invalid");
    eco.close();
});

test("marché : la carte change de main une seule fois, la taxe est détruite", () => {
    const eco = setup();
    const { cardMarket: market, collection } = eco;
    give(eco, "a", "lune");
    for (const price of [0, -5, 1500.5, MARKET.MAX_PRICE + 1]) {
        assert.strictEqual(market.sell("a", "lune", price).status, "price");
    }
    assert.strictEqual(market.sell("a", "phare", 100_000).status, "card");
    assert.strictEqual(market.sell("a", "lune", 100_000).status, "ok");
    assert.ok(!collection.cardsOf("a").has("lune"));
    const [{ id }] = market.all();
    assert.strictEqual(market.buy("a", id).status, "own");
    assert.strictEqual(market.buy("b", id).status, "money");
    eco.addMoney("b", 100_000);
    const [seller, buyer] = [purse(eco, "a"), purse(eco, "b")];
    assert.strictEqual(market.buy("b", id).status, "ok");
    assert.strictEqual(market.buy("b", id).status, "gone");
    assert.strictEqual(purse(eco, "b"), buyer - 100_000);
    assert.strictEqual(purse(eco, "a"), seller + 95_000);
    assert.ok(collection.cardsOf("b").has("lune"));
    market.sell("b", "lune", 5_000);
    const again = market.all()[0].id;
    assert.strictEqual(market.withdraw("a", again).status, "gone");
    assert.strictEqual(market.withdraw("b", again).status, "ok");
    assert.strictEqual(collection.cardsOf("b").get("lune"), 1);
    give(eco, "c", ...Array(MARKET.MAX_LISTINGS + 1).fill("chat"));
    for (let i = 0; i < MARKET.MAX_LISTINGS; i++) assert.strictEqual(market.sell("c", "chat", 1_000).status, "ok");
    assert.strictEqual(market.sell("c", "chat", 1_000).status, "full");
    eco.close();
});

test("marché : la page s'affiche, et un achat donne la carte", async () => {
    const eco = setup();
    const client = clientOf(eco);
    const state = { page: 9, missing: false, selected: null, notice: "" };
    assert.match((await marketView(client, "b", state)).embeds[0].toJSON().description, /Aucune carte/);
    give(eco, "a", "lune", "chat*");
    eco.cardMarket.sell("a", "lune", 1_000);
    eco.cardMarket.sell("a", "chat*", 2_000);
    state.selected = eco.cardMarket.all()[0].id;
    const view = await marketView(client, "b", state);
    view.components.forEach((r) => r.toJSON());
    isPng(view.files[0].attachment);
    eco.addMoney("b", 1_000);
    assert.match(await takeListing(client, { id: "b" }, state.selected), /Tu achètes/);
    assert.match(await takeListing(client, { id: "b" }, state.selected), /Trop tard/);
    const missing = await marketView(client, "b", { ...state, missing: true });
    assert.doesNotMatch(missing.embeds[0].toJSON().description, /Lune/);
    eco.close();
});

test("prime de famille : les mêmes cartes ne paient pas deux joueurs", () => {
    const eco = setup();
    const animals = CARDS.filter((c) => c.family === "animaux").map((c) => c.id);
    give(eco, "a", ...animals);
    eco.addMoney("b", 10_000);
    const before = purse(eco, "b");
    for (const id of animals) {
        eco.cardMarket.sell("a", id, 1_000);
        assert.strictEqual(eco.cardMarket.buy("b", eco.cardMarket.all()[0].id).status, "ok");
    }
    assert.strictEqual(purse(eco, "b"), before - 6_000);
    assert.strictEqual(eco.collection.countDistinct("b"), 6);
    assert.deepStrictEqual(eco.collection.grant("b", animals[0]).families, []);
    eco.close();
});

test("cartes de membres : ceux qui sont partis sans être vus sortent des paquets", async () => {
    const eco = setup();
    ["bob", "zoe"].forEach((id) => eco.collection.addMember("g", id));
    const guild = { id: "g", members: { fetch: async () => new Map([["bob", {}]]) } };
    await cartes.forgetGone(guild, eco.collection);
    assert.deepStrictEqual(eco.collection.members("g"), ["bob"]);
    await cartes.forgetGone(null, eco.collection);
    eco.close();
});

test("titres : la liste reste sous la limite de Discord", () => {
    const eco = setup();
    const real = titleContext(eco, "a");
    // Pire cas : de longs nombres partout
    const ctx = Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === "number" ? 888_888 : v]));
    for (const c of [real, ctx]) {
        const embed = titres.collectionEmbed({ username: "x".repeat(32) }, eco.getUser("a"), [], c, true);
        assert.ok(embedLength(embed.data) <= 6000);
    }
    eco.close();
});

test("combat : force, famille, pouvoirs et départage", () => {
    const [weak, strong] = ["commune", "legendaire"].map((r) => CARDS.filter((c) => c.rarity === r).map((c) => c.id));
    const team = (ids) => ids.slice(0, TEAM);
    const even = fight([team(weak), team(weak)], () => 0);
    assert.strictEqual(even.winner, null);
    assert.strictEqual(fight([team(weak), team(strong)], () => 0).winner, 1);
    const animal = CARDS.find((c) => c.family === "animaux").id;
    const food = CARDS.find((c) => c.family === "cuisine" && powerOf(c.id) !== "bouclier").id;
    const { rounds } = fight([Array(3).fill(animal), Array(3).fill(food)], () => 0);
    assert.ok(rounds[0].sides[0].parts.some((p) => p.label === "famille"));
    assert.ok(!rounds[0].sides[1].parts.some((p) => p.label === "famille"));
    for (const { sides } of rounds) {
        for (const s of sides)
            assert.strictEqual(
                s.total,
                s.parts.reduce((sum, p) => sum + p.points, 0)
            );
    }
});

test("combat : la mise passe au gagnant, et rien ne bouge si l'un ne peut plus payer", async () => {
    const eco = setup();
    const players = [
        { id: "a", name: "Alice" },
        { id: "b", name: "Bob" }
    ];
    const teams = [
        ["lune", "chat", "baleine"],
        ["pizza", "phare", "chat"]
    ];
    teams.forEach((team, i) => give(eco, players[i].id, ...team));
    ["a", "b"].forEach((id) => eco.addMoney(id, 1_000));
    const total = purse(eco, "a") + purse(eco, "b");
    assert.ok(settle(eco, players, teams, purse(eco, "b") + 1).problem);
    assert.strictEqual(purse(eco, "a") + purse(eco, "b"), total);
    const start = purse(eco, "a");
    const { result } = settle(eco, players, teams, 100);
    const change = { 0: 100, 1: -100, null: 0 }[result.winner];
    assert.strictEqual(purse(eco, "a"), start + change);
    assert.strictEqual(purse(eco, "a") + purse(eco, "b"), total);
    const view = await resultView(clientOf(eco), players, teams, result, 100);
    assert.ok(view.embeds[0].toJSON().description.length < 4096);
    isPng(view.files[0].attachment);
    eco.collection.remove("a", "lune");
    assert.match(settle(eco, players, teams, 0).problem, /plus toutes ses cartes/);
    assert.match(refusal(eco, { id: "z" }, null, 0), /3 cartes/);
    assert.match(refusal(eco, { id: "b" }, null, 50), /pas contre le bot/);
    eco.close();
});

test("vitrine et classement : seulement ce qu'on possède encore", async () => {
    const eco = setup();
    give(eco, "a", "lune", "chat*");
    give(eco, "b", "lune", "chat");
    eco.collection.setShowcase("a", ["chat*", "lune"]);
    const views = await showcaseViews(clientOf(eco), "a");
    isPng(await withShowcase(await cardSheet([cardOf("chat")]), views));
    eco.collection.remove("a", "lune");
    assert.deepStrictEqual(eco.collection.showcase("a"), ["chat*"]);
    give(eco, "a", "lune");
    assert.deepStrictEqual(eco.collection.top(), [
        { userId: "a", cards: 2, shiny: 1 },
        { userId: "b", cards: 2, shiny: 0 }
    ]);
    cartes.data.toJSON();
    eco.close();
});

test("carte sauvage : le premier qui clique la garde", async () => {
    const eco = setup();
    const edits = [];
    const message = {
        awaitMessageComponent: async () => ({
            user: { id: "a", toString: () => "<@a>" },
            update: async (view) => edits.push(view)
        })
    };
    const channel = { guild: { id: "g" }, client: clientOf(eco), send: async (view) => (edits.push(view), message) };
    await launchEvent(eco, channel, "carte");
    assert.strictEqual(
        [...eco.collection.cardsOf("a").values()].reduce((x, y) => x + y, 0),
        1
    );
    isPng(edits[0].files[0].attachment);
    assert.match(edits[1].embeds[0].toJSON().description, /<@a> attrape/);
    eco.close();
});
