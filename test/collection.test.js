const test = require("node:test");
const assert = require("node:assert");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");

const { Economy } = require("../utils/db");
const { cardGif, openingGif } = require("../utils/cardAnimation");
const { planFlips } = require("../utils/cardOpening");
const { cardSheet } = require("../utils/cardRender");
const {
    CARDS,
    EVENT_CARDS,
    UNIQUE_CARDS,
    FAMILIES,
    FAMILY_REWARD,
    PACKS,
    RARITIES,
    cardOf,
    currentEvent,
    drawPack,
    drawRarity,
    memberCard,
    rarityOf
} = require("../utils/collection");
const cartes = require("../slashCommands/cartes");

const DRAWN = [...CARDS, ...EVENT_CARDS, ...UNIQUE_CARDS].map((c) => c.id).sort();
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 3, 15, 10);

const setup = () => new Economy(":memory:");
// Donne des cartes directement
const give = (eco, userId, ...ids) => ids.forEach((id) => eco.collection.grant(userId, id));
const dust = (eco, userId, amount) =>
    eco.db
        .prepare(
            "INSERT INTO card_players (userId, dust) VALUES (?, ?) ON CONFLICT(userId) DO UPDATE SET dust = excluded.dust"
        )
        .run(userId, amount);

test("cartes : 30 cartes dessinées, chances qui font 100 %", () => {
    assert.strictEqual(CARDS.length, 30);
    assert.strictEqual(new Set(CARDS.map((c) => c.id)).size, 30);
    // Chaque carte a son illustration et son sujet détouré, plus le fond des cartes de membre
    const expected = [...DRAWN.flatMap((id) => [`${id}.sujet.webp`, `${id}.webp`]), "membre.webp"].sort();
    assert.deepStrictEqual(fs.readdirSync(path.join(__dirname, "../assets/cards")).sort(), expected);
    for (const { odds } of Object.values(PACKS)) {
        const sum = Object.values(odds).reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(sum - 1) < 1e-9);
        assert.strictEqual(drawRarity(odds, 0), Object.keys(odds)[0]);
        assert.strictEqual(drawRarity(odds, 0.9999), "legendaire");
    }
    assert.strictEqual(rarityOf("constructor"), null);
});

test("cartes : la carte d'un membre ne sort que s'il y en a", () => {
    assert.strictEqual(drawPack("classique", [], () => 0).length, 5);
    assert.ok(drawPack("classique", [], () => 0).every((id) => rarityOf(id) === "commune"));
    assert.strictEqual(drawPack("classique", ["bob"], () => 0).at(-1), memberCard("bob"));
    assert.notStrictEqual(rarityOf(drawPack("classique", ["bob"], () => 0.99).at(-1)), "membre");
});

test("paquets : un gratuit par jour, les autres payés", () => {
    const eco = setup();
    const { collection } = eco;
    const first = collection.open("a", "gratuit", null, T0, () => 0);
    assert.deepStrictEqual(
        first.cards.map((c) => c.fresh),
        [true, false, false]
    );
    assert.strictEqual(collection.open("a", "gratuit", null, T0).status, "wait");
    assert.strictEqual(collection.open("a", "gratuit", null, T0 + DAY).status, "ok");
    assert.strictEqual(collection.open("a", "classique", null, T0).status, "money");
    eco.addMoney("a", PACKS.classique.price);
    assert.strictEqual(collection.open("a", "classique", null, T0).status, "ok");
    assert.strictEqual(eco.getUser("a").money % 500_000, 0); // au pire une famille complète en plus
    const total = [...collection.cardsOf("a").values()].reduce((x, y) => x + y, 0);
    assert.strictEqual(total, 3 + 3 + 5);
    assert.throws(() => collection.open("a", "constructor", null, T0));
    eco.close();
});

test("éclats : recycler garde un exemplaire, fabriquer complète une famille une seule fois", () => {
    const eco = setup();
    const { collection } = eco;
    give(eco, "a", "chat", "chat", "chat", "baleine", "baleine", "membre:bob", "membre:bob");
    const expected = 2 * RARITIES.commune.dust + RARITIES.legendaire.dust + RARITIES.membre.dust;
    assert.deepStrictEqual(collection.recycle("a"), { count: 4, dust: expected });
    assert.deepStrictEqual(collection.recycle("a"), { count: 0, dust: 0 });
    assert.strictEqual(collection.dust("a"), expected);
    assert.strictEqual(collection.craft("a", "chat").status, "owned");
    assert.strictEqual(collection.craft("a", "trounoir").status, "dust");
    assert.strictEqual(collection.craft("a", "membre:bob").status, "invalid");

    give(eco, "a", "poisson", "hibou", "renard");
    dust(eco, "a", RARITIES.epique.craft);
    assert.deepStrictEqual(collection.craft("a", "panda"), { status: "ok", families: ["animaux"] });
    assert.strictEqual(collection.dust("a"), 0);
    assert.strictEqual(eco.getUser("a").money, FAMILY_REWARD.money);

    // Perdre puis retrouver une carte ne repaie pas la famille
    give(eco, "b", "pizza");
    collection.swap("a", "b", "panda", "pizza");
    assert.deepStrictEqual(collection.swap("a", "b", "pizza", "panda"), { status: "ok" });
    assert.strictEqual(eco.getUser("a").money, FAMILY_REWARD.money);
    eco.close();
});

test("échange : rien ne se perd ni ne se crée", () => {
    const eco = setup();
    const { collection } = eco;
    give(eco, "a", "chat", "chat");
    give(eco, "b", "lune");
    assert.strictEqual(collection.swap("a", "a", "chat", "lune").status, "same");
    assert.strictEqual(collection.swap("a", "b", "lune", "chat").status, "mine");
    assert.strictEqual(collection.swap("a", "b", "chat", "phare").status, "theirs");
    assert.strictEqual(collection.swap("a", "b", "chat", "lune").status, "ok");
    assert.deepStrictEqual(
        [...collection.cardsOf("a")],
        [
            ["chat", 1],
            ["lune", 1]
        ]
    );
    assert.deepStrictEqual([...collection.cardsOf("b")], [["chat", 1]]);
    assert.strictEqual(collection.swap("a", "b", "chat", "lune").status, "theirs"); // deuxième clic
    eco.close();
});

test("carte de membre : seulement sur son serveur, et cachée s'il change d'avis", async () => {
    const eco = setup();
    const { collection } = eco;
    collection.addMember("g1", "bob");
    assert.deepStrictEqual(collection.members("g1"), ["bob"]);
    assert.deepStrictEqual(collection.members("g2"), []);
    assert.deepStrictEqual(collection.members(null), []);
    give(eco, "a", memberCard("bob"));
    assert.strictEqual(collection.ownersOf("bob"), 1);
    const user = { id: "a", username: "alice", displayAvatarURL: () => null };
    const bob = { id: "bob", username: "bob-le-vrai", displayAvatarURL: () => null };
    const client = { economy: eco, users: { fetch: async () => bob, cache: new Map([["bob", bob]]) } };
    const names = async () => {
        const seen = [];
        await cartes.autocomplete({
            client,
            user,
            options: { getFocused: () => ({ name: "donne", value: "" }), get: () => null },
            respond: async (list) => seen.push(...list.map((c) => c.name))
        });
        return seen.join();
    };
    assert.match(await names(), /bob-le-vrai/);
    collection.addMember("g2", "bob");
    collection.removeMember("bob", "g1"); // il a quitté g1
    assert.deepStrictEqual([collection.members("g1"), collection.members("g2")], [[], ["bob"]]);
    collection.removeMember("bob");
    assert.ok(!collection.isShown(memberCard("bob")));
    assert.doesNotMatch(await names(), /bob/);
    eco.close();
});

test("commande : album et paquet s'affichent dans les limites de Discord", async () => {
    const eco = setup();
    const user = { id: "a", username: "alice", displayAvatarURL: () => null };
    const client = { economy: eco, users: { fetch: async () => null, cache: new Map() } };
    give(eco, "a", "chat", "chat", ...Array.from({ length: 12 }, (_, i) => `membre:${i}`));
    for (const page of ["index", ...Object.keys(FAMILIES), "membres-0", "membres-1"]) {
        const view = await cartes.albumPage(client, user, page);
        view.embeds[0].toJSON();
        const [select] = view.components[0].toJSON().components;
        assert.strictEqual(select.options.length, Object.keys(FAMILIES).length + 3 + (currentEvent() ? 1 : 0));
        assert.strictEqual(view.files[0].attachment.subarray(1, 4).toString(), "PNG");
    }
    const opened = await cartes.openPack(client, "a", "gratuit", null);
    opened.embeds[0].toJSON();
    assert.strictEqual(opened.files.length, opened.embeds.length); // 2 si une belle carte est sortie
    assert.match((await cartes.openPack(client, "a", "gratuit", null)).content, /demain/);
    cartes.data.toJSON();
    eco.close();
});

test("boutons : triple clic = un seul paquet, et la réponse passe par le clic", async () => {
    const eco = setup();
    eco.addMoney("a", 10 * PACKS.classique.price);
    const user = { id: "a", username: "alice", displayAvatarURL: () => null };
    const collector = new EventEmitter();
    const shown = [];
    await cartes.execute({
        ...{ user, guildId: null },
        client: { economy: eco, users: { fetch: async () => null, cache: new Map() } },
        options: { getSubcommand: () => "ouvrir" },
        reply: async () => {},
        fetchReply: async () => ({ createMessageComponentCollector: () => collector }),
        editReply: async () => assert.fail("la commande a peut-être plus de 15 minutes")
    });
    const click = () => ({
        ...{ user, customId: "cards:open:classique" },
        deferUpdate: async () => {},
        followUp: async () => {},
        editReply: async (view) => shown.push(view)
    });
    for (let k = 0; k < 3; k++) collector.emit("collect", click());
    // L'animation d'abord, puis le résultat avec ses boutons
    while (!shown.at(-1)?.components.length) await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual(
        shown.slice(0, -1).map((v) => v.files[0].name),
        ["ouverture.gif", "ouverture.gif"]
    );
    const total = [...eco.collection.cardsOf("a").values()].reduce((x, y) => x + y, 0);
    assert.deepStrictEqual([shown.length, total], [3, 5]);
    eco.close();
});

test("carte animée : un GIF en boucle, gardé en mémoire", async () => {
    assert.ok([...CARDS, ...EVENT_CARDS].every((c) => c.text));
    const whale = CARDS.find((c) => c.id === "baleine");
    const gif = await cardGif(whale);
    assert.strictEqual(gif.subarray(0, 6).toString(), "GIF89a");
    assert.ok(gif.includes("NETSCAPE2.0"));
    assert.ok(gif.length < 8 * 1024 * 1024);
    assert.strictEqual(await cardGif(whale), gif);
    await assert.rejects(cardGif({ id: "inconnue", rarity: "commune", family: "animaux", name: "?" }));
});

test("ouverture : la plus belle carte se retourne en dernier", async () => {
    const cards = ["lune", "trounoir", "chat*", "renard", "panda"].map(cardOf);
    const { flips, end } = planFlips(cards);
    const order = cards.map((c, i) => [flips[i].start, c.id]).sort(([a], [b]) => a - b);
    assert.deepStrictEqual(
        order.map(([, id]) => id),
        ["lune", "renard", "panda", "trounoir", "chat*"]
    );
    const { gif, duration } = await openingGif("premium", cards);
    assert.strictEqual(gif.subarray(0, 6).toString(), "GIF89a");
    assert.ok(!gif.includes("NETSCAPE2.0")); // jouée une seule fois
    assert.ok(duration >= end && gif.length < 8 * 1024 * 1024);
    for (const pack of Object.keys(PACKS)) {
        for (const ext of ["gif", "webp"]) {
            assert.ok(fs.existsSync(path.join(__dirname, "../assets/boosters", `${pack}.${ext}`)));
        }
    }
});

test("voir : seulement une carte qu'on possède", async () => {
    const eco = setup();
    give(eco, "a", "chat");
    const sent = [];
    const show = (id) =>
        cartes.execute({
            user: { id: "a", username: "alice" },
            client: { economy: eco },
            options: { getSubcommand: () => "voir", getString: () => id },
            deferReply: async () => {},
            reply: async (m) => sent.push(m),
            editReply: async (m) => sent.push(m)
        });
    await show("baleine");
    await show("chat");
    assert.match(sent[0].content, /une de tes cartes/);
    assert.strictEqual(sent[1].files[0].name, "carte.gif");
    eco.close();
});

test("image : une planche vide ou sans photo ne plante pas", async () => {
    for (const cards of [[], [{ id: "membre:1", rarity: "membre", name: "👻" }]]) {
        assert.strictEqual((await cardSheet(cards)).subarray(1, 4).toString(), "PNG");
    }
});
