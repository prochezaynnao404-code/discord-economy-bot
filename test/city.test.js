const test = require("node:test");
const assert = require("node:assert");
const express = require("express");

const { Economy } = require("../utils/db");
const { MONUMENTS, DESIGNS } = require("../utils/monument");
const { cleanWord, WORD_MAX } = require("../utils/cityLife");
const { cityClock } = require("../web/city3d/calendar");
const { ADMIN_IDS } = require("../config");
const web = require("../utils/citySessions");
const { mountCityRoutes } = require("../web/cityRoutes");
const { CITY_BUTTON, cityRow, startCity } = require("../utils/cityPanel");

const FIRST = MONUMENTS[0].goal;

function setup() {
    const sent = [];
    const channel = { isTextBased: () => true, send: async (payload) => sent.push(payload) };
    const client = {
        users: { cache: new Map([["a", { username: "alice" }]]), fetch: async () => null },
        channels: { fetch: async () => channel }
    };
    const eco = new Economy(":memory:");
    const session = web.openCitySession({ client, economy: eco, userId: "a", channelId: "c" });
    return { eco, client, session, sent };
}

test("ville : une seule session par joueur, qui expire", () => {
    const { eco, client, session } = setup();
    assert.strictEqual(web.openCitySession({ client, economy: eco, userId: "a" }), session);
    assert.ok(session.url.endsWith(`/ville/${session.token}`));
    assert.strictEqual(web.getCitySession("inconnu"), null);
    assert.strictEqual(web.getCitySession(session.token, session.expiresAt), null);
    eco.close();
});

test("ville : vue de départ, un chantier et des terrains à venir", () => {
    const { eco, session } = setup();
    const view = web.cityView(session);
    assert.strictEqual(view.monuments.length, MONUMENTS.length);
    assert.deepStrictEqual(
        view.monuments.map((m) => m.state),
        ["current", ...Array(MONUMENTS.length - 1).fill("planned")]
    );
    assert.deepStrictEqual(view.residents, []);
    eco.close();
});

test("ville : un don avance le chantier, loge le donateur et annonce le monument fini", async () => {
    const { eco, session, sent } = setup();
    eco.addMoney("a", FIRST + 5_000);
    assert.strictEqual((await web.submitDonation(session.token, { amount: 5_000 })).status, "ok");
    let view = web.cityView(session);
    assert.strictEqual(view.monuments[0].raised, 5_000);
    assert.deepStrictEqual(view.residents, [{ name: "alice", amount: 5_000, you: true, tier: 0 }]);
    assert.strictEqual(sent.length, 0);

    const r = await web.submitDonation(session.token, { amount: FIRST });
    assert.deepStrictEqual(r.completed, [0]);
    assert.ok(r.titles.includes("Grand architecte"));
    view = web.cityView(session);
    assert.strictEqual(view.monuments[0].state, "done");
    assert.strictEqual(view.monuments[0].architect, "alice");
    assert.ok(view.monuments[0].bonusLeft > 0);
    assert.strictEqual(view.monuments[1].raised, 5_000);
    assert.strictEqual(view.money, 0);
    assert.strictEqual(sent.length, 1);
    assert.match(sent[0].content, /Statue du fondateur est terminé/);
    eco.close();
});

test("ville : dons refusés ou invalides, sans rien débiter", async () => {
    const { eco, session } = setup();
    eco.addMoney("a", 2_000);
    const status = async (amount) => (await web.submitDonation(session.token, { amount })).status;
    assert.strictEqual(await status(999), "refused");
    assert.strictEqual(await status(5_000), "refused");
    for (const bad of [0, -5_000, 1500.5, "2000", null, Infinity]) assert.strictEqual(await status(bad), "invalid");
    assert.strictEqual((await web.submitDonation("inconnu", { amount: 2_000 })).status, "expired");
    assert.strictEqual(eco.getUser("a").money, 2_000);
    eco.close();
});

test("ville : la liste s'allonge avec les Merveilles et la maison grandit", () => {
    const { eco, session } = setup();
    eco.db.prepare("UPDATE monument_state SET current = 7").run();
    const view = web.cityView(session);
    assert.strictEqual(view.monuments.length, 9);
    assert.strictEqual(view.monuments[7].state, "current");
    assert.deepStrictEqual([1_000, 1_000_000, 50_000_000, 2_000_000_000].map(web.houseTier), [0, 1, 2, 4]);
    eco.close();
});

test("ville : tous les donateurs sont logés, le joueur toujours compris", () => {
    const { eco, session } = setup();
    const give = (id, amount) => {
        eco.addMoney(id, amount);
        eco.monument.donate(id, amount);
    };
    for (let i = 0; i < 40; i++) give(`d${i}`, 2_000 + i);
    give("a", 1_000);
    assert.strictEqual(web.cityView(session).residents.length, 41);

    for (let i = 40; i < 230; i++) give(`d${i}`, 2_000 + i);
    const { residents } = web.cityView(session);
    assert.strictEqual(residents.length, 200);
    assert.strictEqual(residents.filter((r) => r.you).length, 1);
    eco.close();
});

test("ville : style de maison acheté une fois, puis gratuit", () => {
    const { eco, session } = setup();
    const choose = (part, item) => web.submitHouse(session.token, { part, item }).status;
    eco.addMoney("a", 1_000_000);
    assert.strictEqual(web.cityView(session).house, null);
    assert.strictEqual(choose("wall", "rose"), "refused"); // pas encore de maison
    eco.monument.donate("a", 1_000);

    assert.strictEqual(choose("wall", "rose"), "ok");
    assert.strictEqual(eco.getUser("a").money, 499_000);
    assert.deepStrictEqual(web.cityView(session).residents[0].style, { wall: "#f0a8b8" });
    assert.strictEqual(choose("wall", "origine"), "ok");
    assert.strictEqual(web.cityView(session).residents[0].style, undefined);
    assert.strictEqual(choose("wall", "rose"), "ok"); // déjà acheté
    assert.strictEqual(choose("roof", "or"), "refused"); // trop cher
    for (const [part, item] of [
        ["wall", "inconnu"],
        ["constructor", "name"],
        ["wall", "toString"],
        [null, 3]
    ])
        assert.strictEqual(choose(part, item), "invalid");
    assert.strictEqual(web.submitHouse("inconnu", {}).status, "expired");
    assert.strictEqual(eco.getUser("a").money, 499_000);
    eco.close();
});

test("ville : les entreprises ont un bâtiment qui grandit, celle du joueur toujours visible", () => {
    const { eco, session } = setup();
    for (let i = 0; i < 45; i++) {
        eco.addMoney(`p${i}`, 1_000);
        eco.business.createBusiness(`p${i}`, `Boîte ${i}`, 0);
    }
    eco.db.prepare("UPDATE businesses SET totalEarned = 10, marketing = 10, bureaux = 6, color = '#12ab34'").run();
    eco.db.prepare("UPDATE businesses SET color = '\"><script>' WHERE ownerId = 'p1'").run();
    eco.business.createBusiness("a", "Chez Alice", 0);
    const { firms } = web.cityView(session);
    assert.strictEqual(firms.length, 40);
    const { id, logo, ...mine } = firms.at(-1);
    assert.deepStrictEqual(mine, {
        ...{ name: "Chez Alice", slogan: null, sector: null, employees: 0, champion: false },
        ...{ owner: "alice", you: true, tier: 0, color: null }
    });
    assert.strictEqual(id, eco.business.getBusinessByOwner("a").id);
    assert.match(logo, /^[0-9a-f]{10}$/);
    assert.strictEqual(firms[0].tier, 2);
    assert.strictEqual(firms[0].color, "#12ab34");
    assert.strictEqual(firms[1].color, null);
    assert.strictEqual(web.firmTier({ upgrades: 34, rank: 5 }), 4);
    eco.close();
});

test("ville : logo des entreprises en PNG, rien pour une entreprise inconnue", async () => {
    const { eco, session } = setup();
    eco.business.createBusiness("a", "Chez Alice", 0);
    const { id } = eco.business.getBusinessByOwner("a");
    const png = await web.firmLogo(session, id);
    assert.strictEqual(png.subarray(1, 4).toString(), "PNG");
    assert.strictEqual(await web.firmLogo(session, id), png); // gardé en mémoire
    for (const bad of [NaN, -1, 1.5, id + 1]) assert.strictEqual(web.firmLogo(session, bad), null);
    eco.close();
});

test("ville : décor du Nouvel An pendant la fête seulement", () => {
    const { eco, session } = setup();
    const party = (...date) => web.cityView(session, Date.UTC(...date)).party;
    assert.strictEqual(party(2026, 11, 30, 12), null);
    assert.deepStrictEqual(party(2026, 11, 31, 12), { id: "nouvelan", text: "🎆 2027 arrive à minuit !" });
    assert.deepStrictEqual(party(2027, 0, 3, 12), { id: "nouvelan", text: "🎆 Bonne année 2027 !" });
    assert.strictEqual(party(2027, 0, 7, 12), null);
    eco.close();
});

test("ville 3D : tous les bâtiments se construisent, sur leur parcelle", () => {
    const { buildCity, createTraffic } = require("../web/city3d/scene");
    const monuments = [...DESIGNS.map((d) => d.kind), "merveille", "roue", undefined].map((kind, index) => ({
        ...{ index, kind, raised: 5, goal: 10 },
        state: { 11: "current", 12: "planned" }[index] ?? "done"
    }));
    const gardens = ["fleurs", "sapins", "lanternes", "fontaine", undefined];
    const residents = gardens.map((garden, tier) => ({ tier, you: tier === 1, style: { garden }, word: "Salut !" }));
    const pixels = Array.from({ length: 24 }, (_, r) => Array(24).fill(r % 2 ? "#ffffff" : "#204060"));
    const firms = [0, 1, 2, 3, 4].map((tier) => ({ tier, you: tier === 2, color: null, champion: tier === 4, pixels }));
    const block = (i, own) => ({
        x: (i % 4) * 4,
        y: -Math.floor(i / 4) * 4,
        monument: null,
        homes: null,
        firms: null,
        ...own
    });
    const blocks = [
        ...monuments.map((_, i) => block(i, { monument: i })),
        ...[0, 4].map((homes, i) => block(13 + i, { homes })),
        ...[0, 4].map((firm, i) => block(15 + i, { firms: firm }))
    ];
    const shoreline = (rows, grow) =>
        Array.from({ length: 96 }, (_, i) => {
            const a = (i / 96) * Math.PI * 2;
            return [7.5 + Math.cos(a) * (12 + grow), -4.5 + Math.sin(a) * (12 + grow)];
        });
    const LOTS = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1]
    ];
    const city = {
        state: { monuments, residents, firms, party: { year: 2027 } },
        rows: 5,
        season: "hiver",
        blocks,
        shoreline,
        LOTS
    };
    const built = buildCity({ ...city, PITCH: 4, COLS: 4 });

    assert.strictEqual(built.plots.length, monuments.length + residents.length + firms.length);
    for (const { buffer, index } of [built.solid, built.site]) {
        const [view, count] = [new DataView(buffer), buffer.byteLength / 20];
        assert.ok(index.length > 0 && index.every((i) => i < count));
        for (let i = 0; i < count; i++) assert.ok(Number.isFinite(view.getFloat32(i * 20 + 8, true)));
    }
    assert.ok(built.siteInfo.cut > 0 && built.crane);
    assert.strictEqual(built.wheels.length, 1);
    assert.ok(built.emitters.some(([, , , kind]) => kind === 5)); // il neige
    const moving = createTraffic({ ...city, PITCH: 4, COLS: 4 }, built.center, built.radius)(12.5);
    assert.strictEqual(moving.beams.length, 8);
    assert.ok(
        Object.values(moving)
            .flat(2)
            .every((v) => typeof v === "string" || Number.isFinite(v))
    );
});

test("livre d'or : un mot par habitant, nettoyé, sans lien", () => {
    const { eco, session } = setup();
    assert.strictEqual(web.submitWord(session.token, { text: "Salut" }).status, "refused"); // pas de maison
    eco.addMoney("a", 5_000);
    eco.monument.donate("a", 5_000);
    assert.strictEqual(web.submitWord(session.token, { text: 12 }).status, "invalid");
    assert.strictEqual(web.submitWord(session.token, { text: "viens sur discord.gg/abc" }).status, "refused");
    assert.strictEqual(web.submitWord(session.token, { text: "a".repeat(WORD_MAX + 1) }).status, "refused");
    assert.strictEqual(web.submitWord(session.token, { text: "  Bonjour \n  à tous  " }).status, "ok");
    assert.strictEqual(web.submitWord(session.token, { text: "Bienvenue <b>chez moi</b>" }).status, "ok");
    const view = web.cityView(session);
    assert.strictEqual(view.residents[0].word, "Bienvenue <b>chez moi</b>");
    assert.strictEqual(view.residents[0].id, undefined); // réservé aux admins
    assert.strictEqual(view.journal.filter((n) => n.type === "mot").length, 1);
    assert.strictEqual(web.submitWord(session.token, { text: "" }).status, "ok");
    assert.strictEqual(web.cityView(session).word, "");
    assert.deepStrictEqual(cleanWord("  un \t mot "), { status: "ok", text: "un mot" });
    eco.close();
});

test("livre d'or : seul un admin du bot efface le mot d'un autre", () => {
    const { eco, client, session } = setup();
    eco.addMoney("b", 5_000);
    eco.monument.donate("b", 5_000);
    eco.cityLife.setWord("b", "Un mot");
    assert.strictEqual(web.submitWord(session.token, { remove: "b" }).status, "invalid");
    assert.strictEqual(eco.cityLife.words().get("b"), "Un mot");
    if (ADMIN_IDS?.length) {
        const admin = web.openCitySession({ client, economy: eco, userId: ADMIN_IDS[0] });
        assert.strictEqual(web.cityView(admin).residents[0].id, "b");
        assert.strictEqual(web.submitWord(admin.token, { remove: "b" }).status, "ok");
        assert.strictEqual(eco.cityLife.words().size, 0);
    }
    eco.close();
});

test("journal : les dons rapprochés font une ligne, le reste s'ajoute", () => {
    const { eco, session } = setup();
    const T0 = 1_800_000_000_000;
    eco.addMoney("a", FIRST * 2);
    eco.monument.donate("a", 5_000, T0);
    eco.monument.donate("a", 7_000, T0 + 60_000);
    eco.monument.donate("a", 9_000, T0 + 5 * 60 * 60 * 1000);
    let journal = web.cityView(session).journal;
    assert.deepStrictEqual(
        journal.map((n) => [n.type, n.amount]),
        [
            ["don", 9_000],
            ["don", 12_000]
        ]
    );
    assert.deepStrictEqual([journal[0].name, journal[0].you, journal[0].home], ["alice", true, 0]);
    eco.monument.donate("a", FIRST, T0 + 6 * 60 * 60 * 1000);
    journal = web.cityView(session).journal;
    assert.ok(journal.some((n) => n.type === "construit" && n.text.includes("Statue")));
    eco.close();
});

test("vote : le projet le plus demandé est construit ensuite, au même prix", () => {
    const { eco, session } = setup();
    const kinds = eco.monument.ballot("a").map((c) => c.kind);
    assert.strictEqual(kinds.length, 3);
    assert.strictEqual(web.submitVote(session.token, { kind: kinds[2], rank: 0 }).status, "refused"); // pas de maison
    eco.addMoney("a", FIRST * 200);
    eco.monument.donate("a", 5_000);
    assert.strictEqual(web.submitVote(session.token, { kind: "statue", rank: 0 }).status, "invalid");
    assert.strictEqual(web.submitVote(session.token, { kind: kinds[1], rank: 0 }).status, "ok");
    assert.strictEqual(web.submitVote(session.token, { kind: kinds[2], rank: 0 }).status, "ok"); // change d'avis
    const ballot = web.cityView(session).ballot;
    assert.deepStrictEqual(
        ballot.map((c) => [c.votes, c.mine]),
        [
            [0, false],
            [0, false],
            [1, true]
        ]
    );
    eco.monument.donate("a", FIRST);
    const next = web.cityView(session).monuments[1];
    assert.deepStrictEqual([next.kind, next.state, next.goal], [kinds[2], "current", MONUMENTS[1].goal]);
    const late = eco.monument.ballot("a")[0].kind;
    assert.strictEqual(web.submitVote(session.token, { kind: late, rank: 0 }).status, "refused"); // page en retard
    assert.ok(eco.monument.ballot("a").every((c) => c.votes === 0));
    assert.ok(!eco.monument.ballot("a").some((c) => c.kind === kinds[2]));
    // Sans vote : l'ordre d'origine continue, et chaque projet n'est construit qu'une fois
    for (let i = 1; i < DESIGNS.length + 2; i++) {
        const { monument, raised } = eco.monument.status();
        eco.addMoney("a", monument.goal);
        eco.monument.donate("a", monument.goal - raised);
    }
    const built = eco.monument.completed().map((d) => eco.monument.at(d.index));
    assert.strictEqual(new Set(built.slice(0, DESIGNS.length).map((m) => m.kind)).size, DESIGNS.length);
    assert.strictEqual(built.at(-1).name, "Merveille n°2");
    assert.deepStrictEqual(eco.monument.ballot("a"), []);
    assert.strictEqual(web.cityView(session).monuments.at(-1).name, "Merveille n°4");
    eco.close();
});

test("ville : heure et saison de Paris", () => {
    assert.deepStrictEqual(cityClock(new Date("2026-12-26T12:00:00Z")), { season: "hiver", dark: 0 });
    assert.deepStrictEqual(cityClock(new Date("2026-07-14T22:30:00Z")), { season: "ete", dark: 1 });
    assert.strictEqual(cityClock(new Date("2026-04-10T10:00:00Z")).season, "printemps");
    const dusk = cityClock(new Date("2026-10-15T17:00:00Z")).dark;
    assert.ok(dusk > 0.3 && dusk < 0.7);
    assert.strictEqual(cityClock(new Date("2026-12-26T12:00:00Z"), { season: "automne", hour: 2 }).dark, 1);
});

test("ville : la page reçoit le nom et la photo du joueur", () => {
    const { eco, client, session } = setup();
    assert.deepStrictEqual(web.cityView(session).me, { name: "alice" });
    client.users.cache.get("a").displayAvatarURL = () => "https://cdn.discordapp.com/a.png";
    eco.addMoney("a", 5_000);
    eco.monument.donate("a", 5_000);
    const view = web.cityView(session);
    assert.strictEqual(view.me.avatar, "https://cdn.discordapp.com/a.png");
    assert.strictEqual(view.donors[0].avatar, view.me.avatar);
});

test("ville 3D : le moteur est servi en un seul script valide", async () => {
    const vm = require("node:vm");
    const app = express();
    mountCityRoutes(app);
    const server = app.listen(0);
    try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/ville3d.js`);
        assert.strictEqual(res.status, 200);
        assert.match(res.headers.get("content-type"), /javascript/);
        const window = {};
        vm.runInNewContext(await res.text(), { window });
        assert.strictEqual(typeof window.createCity3D, "function");
        assert.strictEqual(typeof window.cityClock, "function");
    } finally {
        server.close();
    }
});

test("ville : le bouton public envoie à chacun son propre lien, en privé", async () => {
    const saved = [process.env.PUBLIC_URL, process.env.RENDER_EXTERNAL_URL];
    const { eco, client } = setup();
    try {
        process.env.PUBLIC_URL = "";
        process.env.RENDER_EXTERNAL_URL = "";
        assert.deepStrictEqual(cityRow(), []);
        process.env.PUBLIC_URL = "https://exemple.test";
        assert.strictEqual(cityRow()[0].toJSON().components[0].custom_id, CITY_BUTTON);

        let handler;
        startCity({ on: (_, fn) => (handler = fn) }, eco);
        const click = async (id, customId = CITY_BUTTON) => {
            let reply = null;
            await handler({
                isButton: () => true,
                customId,
                client,
                user: { id },
                channelId: "c",
                reply: async (payload) => (reply = payload)
            });
            return reply;
        };
        const urlOf = (reply) => reply.components[0].toJSON().components[0].url;
        const [first, second] = [await click("b1"), await click("b2")];
        assert.ok(first.flags);
        assert.match(urlOf(first), /^https:\/\/exemple\.test\/ville\//);
        assert.notStrictEqual(urlOf(first), urlOf(second));
        assert.strictEqual(await click("b1", "autre"), null);
    } finally {
        for (const [i, key] of ["PUBLIC_URL", "RENDER_EXTERNAL_URL"].entries()) {
            if (saved[i] === undefined) delete process.env[key];
            else process.env[key] = saved[i];
        }
        eco.close();
    }
});

test("ville : routes HTTP", async () => {
    const { eco, session } = setup();
    eco.addMoney("a", 3_000);
    const app = express();
    mountCityRoutes(app);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (token, body) =>
        fetch(`${base}/api/ville/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    try {
        const page = await fetch(`${base}/ville/${session.token}`);
        assert.strictEqual(page.status, 200);
        assert.match(page.headers.get("content-type"), /html/);
        assert.strictEqual((await fetch(`${base}/api/ville/inconnu`)).status, 404);
        assert.strictEqual((await (await fetch(`${base}/api/ville/${session.token}`)).json()).money, 3_000);
        const ok = await post(session.token, JSON.stringify({ amount: 2_000 }));
        assert.strictEqual(ok.status, 200);
        assert.strictEqual((await ok.json()).state.money, 1_000);
        assert.strictEqual((await post(session.token, JSON.stringify({ amount: 2_000 }))).status, 409);
        assert.strictEqual((await post(session.token, "{cassé")).status, 400);
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        eco.close();
    }
});
