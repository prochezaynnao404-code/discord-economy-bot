const test = require("node:test");
const assert = require("node:assert");
const express = require("express");

const { Economy } = require("../utils/db");
const {
    FACTORY,
    MACHINES,
    machineCost,
    factoryRates,
    factoryLevel,
    levelThreshold,
    dailyCap,
    weekKey,
    PRESTIGE,
    CONTRACTS,
    ClickTracker
} = require("../utils/factory");
const {
    openFactorySession,
    getFactorySession,
    submitAction,
    factoryView,
    produce
} = require("../utils/factorySessions");
const { openFactoryPanel } = require("../utils/factoryPanel");
const { mountFactoryRoutes } = require("../web/factoryRoutes");

const T0 = Date.UTC(2026, 10, 15, 12);

// Identifiants différents à chaque test : la limite de clics est suivie par joueur
let run = 0;
function setup(now = T0) {
    const eco = new Economy(":memory:");
    const boss = `boss${++run}`;
    const worker = `worker${run}`;
    eco.addMoney(boss, 10_000);
    eco.business.createBusiness(boss, "Corp", 1000, now);
    const { id } = eco.business.getBusinessByOwner(boss);
    eco.business.hire(id, worker, now);
    return { eco, id, boss, worker };
}

test("règles : prix croissants, paliers, niveaux et plafond", () => {
    assert.strictEqual(machineCost("chariot", 0), MACHINES.chariot.cost);
    assert.ok(machineCost("chariot", 1) > machineCost("chariot", 0));
    const oneByOne = Array.from({ length: 10 }, (_, i) => machineCost("tapis", 3 + i)).reduce((a, b) => a + b);
    assert.strictEqual(machineCost("tapis", 3, 10), oneByOne);
    assert.strictEqual(machineCost("tapis", FACTORY.MACHINE_MAX), null);
    assert.strictEqual(machineCost("tapis", FACTORY.MACHINE_MAX - 5, 10), null);

    assert.deepStrictEqual(factoryRates({}), { perSecond: 0, perClick: 1 });
    assert.strictEqual(factoryRates({ bras: 24 }).perSecond, 240);
    assert.strictEqual(factoryRates({ bras: 25 }).perSecond, 500); // palier : production doublée
    assert.strictEqual(factoryRates({ presse: 2 }).perClick, 3);

    assert.strictEqual(factoryLevel(0), 1);
    assert.strictEqual(factoryLevel(levelThreshold(5) - 1), 4);
    assert.strictEqual(factoryLevel(levelThreshold(5)), 5);
    assert.strictEqual(factoryLevel(Infinity), FACTORY.LEVEL_MAX);
    assert.ok(dailyCap(2) > dailyCap(1));
});

test("clics : réservés aux membres, partagés et classés", () => {
    const { eco, id, boss, worker } = setup();
    assert.strictEqual(eco.factory.produce(id, boss, 10, 1, T0), 10);
    assert.strictEqual(eco.factory.produce(id, worker, 10, 2, T0), 20);
    assert.strictEqual(eco.factory.produce(id, "inconnu", 10, 1, T0), null);
    assert.strictEqual(eco.factory.getFactory(id, T0).crates, 30);
    assert.deepStrictEqual(
        eco.factory.topWorkers(id).map((w) => [w.userId, w.clicks, w.produced]),
        [
            [worker, 10, 20],
            [boss, 10, 10]
        ]
    );
    eco.business.removeEmployee(worker, id, T0);
    assert.strictEqual(eco.factory.produce(id, worker, 1, 1, T0), null);
    assert.deepStrictEqual(
        eco.factory.topWorkers(id).map((w) => w.userId),
        [boss]
    );
});

test("machines : achetées par le patron ou les employés, production automatique limitée à 12 h", () => {
    const { eco, id, boss, worker } = setup();
    assert.strictEqual(eco.factory.buyMachine(id, boss, "bras", 1, T0), "crates");
    eco.factory.produce(id, boss, 2000, 1, T0);
    assert.strictEqual(eco.factory.buyMachine(id, "inconnu", "bras", 1, T0), "none");
    assert.strictEqual(eco.factory.buyMachine(id, worker, "bras", 1, T0), "ok");
    assert.strictEqual(eco.factory.buyMachine(id, boss, "bras", 1, T0), "crates"); // la 2e coûte plus cher
    assert.throws(() => eco.factory.buyMachine(id, boss, "toString", 1, T0));
    assert.throws(() => eco.factory.buyMachine(id, boss, "bras", -1, T0));

    const start = eco.factory.getFactory(id, T0);
    assert.strictEqual(start.crates, 500);
    // Acheter n'est pas fabriquer : le total produit ne baisse pas
    assert.strictEqual(start.produced, 2000);
    assert.strictEqual(eco.factory.getFactory(id, T0 + 10_000).crates, 600);
    const max = 500 + (FACTORY.OFFLINE_MS / 1000) * 10;
    assert.strictEqual(eco.factory.getFactory(id, T0 + 10 * FACTORY.OFFLINE_MS).crates, max);

    // Une horloge qui recule ne fait pas compter deux fois la même période
    eco.factory.produce(id, boss, 1, 1, T0 + 10_000);
    const { crates } = eco.factory.getFactory(id, T0 + 10_000);
    eco.factory.buyMachine(id, boss, "chariot", 1, T0);
    assert.strictEqual(eco.factory.getFactory(id, T0 + 10_000).crates, crates - MACHINES.chariot.cost);
});

test("livraison : plafond par jour, argent au coffre, réservée au patron", () => {
    const { eco, id, boss, worker } = setup();
    eco.factory.produce(id, boss, 900, 1, T0);
    assert.strictEqual(eco.factory.sellCrates(id, worker, T0), null);
    assert.deepStrictEqual(eco.factory.sellCrates(id, boss, T0), {
        crates: 900,
        value: 4500,
        vault: 4500, // seul le patron a cliqué : tout va au coffre
        payouts: []
    });
    assert.deepStrictEqual(eco.factory.sellCrates(id, boss, T0), { crates: 0, value: 0, vault: 0, payouts: [] });
    assert.strictEqual(eco.business.getBusiness(id).vault, 4500);

    eco.factory.produce(id, boss, 1_000_000, 1, T0);
    const { level } = eco.factory.getFactory(id, T0);
    assert.strictEqual(eco.factory.sellCrates(id, boss, T0).value, dailyCap(level) - 4500);
    assert.strictEqual(eco.factory.sellCrates(id, boss, T0).value, 0);
    // Le lendemain, on peut de nouveau livrer ; l'argent s'encaisse avec le reste du coffre
    const tomorrow = T0 + 24 * 3600 * 1000;
    assert.strictEqual(eco.factory.sellCrates(id, boss, tomorrow).value, dailyCap(level));
    assert.strictEqual(eco.business.collectBusiness(boss, tomorrow).vault, dailyCap(level) * 2);
});

test("limite de clics par joueur, cadence et bonus d'équipe", () => {
    const tracker = new ClickTracker();
    assert.strictEqual(tracker.register("a", 1, 1000, T0).accepted, FACTORY.CLICK_BURST);
    assert.strictEqual(tracker.register("a", 1, 1000, T0).accepted, 0);
    assert.strictEqual(tracker.register("a", 1, 1000, T0 + 1000).accepted, FACTORY.CLICK_RATE);
    // Changer d'entreprise ne recharge pas les clics
    assert.strictEqual(tracker.register("a", 2, 1000, T0 + 1000).accepted, 0);

    const { cadence } = tracker.register("b", 1, 20, T0);
    assert.strictEqual(cadence, 1.2);
    assert.strictEqual(tracker.peek("b", 1, T0 + 60_000).cadence, 1);

    const team = new ClickTracker();
    for (let i = 0; i < 8; i++) team.register(`m${i}`, 1, 1, T0);
    team.register("ailleurs", 2, 1, T0);
    assert.strictEqual(team.peek("m0", 1, T0).mates, FACTORY.TEAM_MAX);
    assert.strictEqual(team.peek("ailleurs", 2, T0).mates, 0);
    assert.strictEqual(team.peek("m0", 1, T0 + FACTORY.TEAM_WINDOW).mates, 0);
    team.sweep(T0 + 120_000);
    assert.strictEqual(team.workers.size, 0);
});

test("liens : réutilisés, coupés au licenciement, actions vérifiées", () => {
    const { eco, id, boss, worker } = setup();
    const open = (userId) => openFactorySession({ economy: eco, userId, businessId: id }, T0);
    const bossLink = open(boss);
    const workerLink = open(worker);
    assert.strictEqual(open(boss).token, bossLink.token);
    assert.notStrictEqual(bossLink.token, workerLink.token);

    assert.strictEqual(submitAction(workerLink.token, { type: "click", clicks: 1000 }, T0).status, "ok");
    assert.strictEqual(eco.factory.topWorkers(id)[0].clicks, FACTORY.CLICK_BURST);
    for (const body of [
        null,
        {},
        { type: "click", clicks: -5 },
        { type: "click", clicks: 1.5 },
        { type: "click", clicks: "10" },
        { type: "buy", machine: "constructor", quantity: 1 },
        { type: "buy", machine: ["chariot"], quantity: 1 },
        { type: "buy", machine: "chariot", quantity: 0 },
        { type: "give" }
    ]) {
        assert.strictEqual(submitAction(bossLink.token, body, T0).status, "invalid", JSON.stringify(body));
    }
    const buy = { type: "buy", machine: "chariot", quantity: 1 };
    assert.strictEqual(submitAction(workerLink.token, buy, T0).status, "ok"); // les employés achètent aussi
    assert.strictEqual(submitAction(workerLink.token, { type: "sell" }, T0).status, "refused");
    assert.strictEqual(submitAction(bossLink.token, buy, T0).status, "ok");
    assert.ok(factoryView(bossLink, T0).canManage);
    assert.ok(!factoryView(workerLink, T0).canManage);

    eco.business.removeEmployee(worker, id, T0);
    assert.strictEqual(getFactorySession(workerLink.token, T0), null);
    assert.strictEqual(produce({ economy: eco, businessId: id, userId: worker }, 5, T0), null);
    assert.strictEqual(getFactorySession(bossLink.token, T0 + 13 * 3600 * 1000), null);
});

test("supprimer l'entreprise efface l'usine et ferme les liens", () => {
    const { eco, id, boss } = setup();
    const { token } = openFactorySession({ economy: eco, userId: boss, businessId: id }, T0);
    eco.factory.produce(id, boss, 100, 1, T0);
    eco.factory.buyMachine(id, boss, "chariot", 1, T0);
    eco.factory.getContracts(id, T0);
    eco.business.deleteBusiness(boss);
    for (const table of ["factories", "factory_machines", "factory_workers", "factory_contracts"]) {
        assert.strictEqual(eco.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
    }
    assert.strictEqual(eco.factory.getFactory(id, T0), null);
    assert.strictEqual(submitAction(token, { type: "click", clicks: 1 }, T0).status, "expired");
});

test("routes web : page, état, logo, actions et erreurs", async (t) => {
    const { eco, id, boss } = setup(Date.now());
    const { token } = openFactorySession({ economy: eco, userId: boss, businessId: id });
    const app = express();
    mountFactoryRoutes(app);
    const server = app.listen(0);
    t.after(() => server.close());
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const api = `${base}/api/usine/${token}`;
    const post = (body) =>
        fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

    assert.strictEqual((await fetch(`${base}/usine/${token}`)).status, 200);
    assert.strictEqual((await (await fetch(api)).json()).name, "Corp");

    const logo = await fetch(`${api}/logo`);
    assert.strictEqual(logo.headers.get("content-type"), "image/png");
    assert.strictEqual(Buffer.from(await logo.arrayBuffer()).toString("latin1", 1, 4), "PNG");

    const clicked = await (await post({ type: "click", clicks: 10 })).json();
    assert.ok(clicked.state.crates >= 10);
    const refused = await post({ type: "buy", machine: "orbite", quantity: 1 });
    assert.strictEqual(refused.status, 409);
    assert.match((await refused.json()).error, /caisses/);
    const sold = await (await post({ type: "sell" })).json();
    assert.ok(sold.sold.value >= 50);
    assert.strictEqual(sold.state.vault, sold.sold.value);

    assert.strictEqual((await post({ type: "click", clicks: 1e9 })).status, 400);
    const broken = { method: "POST", headers: { "Content-Type": "application/json" }, body: "{pas du json" };
    assert.strictEqual((await fetch(api, broken)).status, 400);
    assert.strictEqual((await fetch(`${base}/api/usine/inconnu`)).status, 404);
    assert.strictEqual((await fetch(`${base}/api/usine/inconnu/logo`)).status, 404);
});

test("panneau Discord : un seul bouton avec la page web, commandes complètes sans", async (t) => {
    const { eco, id, boss, worker } = setup(Date.now());
    const saved = { PUBLIC_URL: process.env.PUBLIC_URL, RENDER_EXTERNAL_URL: process.env.RENDER_EXTERNAL_URL };
    t.after(() => {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    delete process.env.RENDER_EXTERNAL_URL;

    const open = async (userId) => {
        let payload;
        let collect;
        await openFactoryPanel({
            user: { id: userId },
            client: { economy: eco, users: { cache: new Map(), fetch: async () => null } },
            reply: async (p) => {
                payload = p;
                const collector = { on: (event, fn) => event === "collect" && (collect = fn), stop: () => {} };
                return { resource: { message: { createMessageComponentCollector: () => collector } } };
            }
        });
        const rows = (payload.components || []).map((row) => row.toJSON().components);
        return { payload, rows, collect };
    };

    process.env.PUBLIC_URL = "https://exemple.test/";
    const web = await open(boss);
    assert.strictEqual(web.rows.flat().length, 1);
    assert.match(web.rows[0][0].url, /^https:\/\/exemple\.test\/usine\/[\w-]{32}$/);
    assert.match((await open("chomeur")).payload.content, /réservée aux entreprises/);

    delete process.env.PUBLIC_URL;
    const ids = ({ rows }) => rows.flat().map((c) => c.custom_id);
    assert.deepStrictEqual(ids(await open(worker)), ["factory:produce", "factory:refresh", "factory:buy"]);
    const panel = await open(boss);
    assert.deepStrictEqual(ids(panel), [
        "factory:produce",
        "factory:sell",
        "factory:refresh",
        "factory:buy",
        "factory:contract"
    ]);

    const press = async (customId, values) => {
        let update;
        await panel.collect({ customId, values, update: async (p) => (update = p) });
        return update.content;
    };
    for (let i = 0; i < 6; i++) assert.match(await press("factory:produce"), /caisses !/);
    assert.match(await press("factory:buy", ["chariot"]), /Chariot/);
    assert.match(await press("factory:buy", ["orbite"]), /Pas assez de caisses/);
    assert.match(await press("factory:sell"), /90 \$ au coffre/);
    eco.business.deleteBusiness(boss);
    assert.strictEqual(eco.factory.getFactory(id), null);
    assert.match(await press("factory:produce"), /ne travailles plus/);
});

test("livraison : 25 % aux employés selon leurs caisses, le reste au coffre", () => {
    const { eco, id, boss, worker } = setup();
    eco.factory.produce(id, boss, 1000, 1, T0); // 1000 caisses du patron
    eco.factory.produce(id, worker, 3000, 1, T0); // 3000 caisses de l'employé
    const before = eco.getUser(worker).money;
    const sold = eco.factory.sellCrates(id, boss, T0);
    assert.strictEqual(sold.crates, 4000);
    assert.strictEqual(sold.value, 4000 * FACTORY.CRATE_PRICE);
    const pool = Math.floor(sold.value * FACTORY.WORKER_SHARE);
    // L'employé a fait 3/4 des caisses : 3/4 de la part ; celle du patron reste au coffre
    assert.deepStrictEqual(sold.payouts, [{ userId: worker, amount: (pool * 3) / 4 }]);
    assert.strictEqual(eco.getUser(worker).money, before + (pool * 3) / 4);
    assert.strictEqual(sold.vault, sold.value - (pool * 3) / 4);
    assert.strictEqual(eco.business.getBusiness(id).vault, sold.vault);
    assert.strictEqual(eco.business.getEmployment(worker).factoryEarned, (pool * 3) / 4);
    assert.strictEqual(eco.factory.pendingCrates(id, worker), 0);

    // Caisses des machines : pas de part pour un employé qui n'a presque rien fait
    eco.factory.produce(id, worker, 10, 1, T0);
    const s2 = eco.factory.sellCrates(id, boss, T0 + 1);
    assert.ok(
        s2.payouts.length === 0 || s2.payouts[0].amount <= Math.floor(10 * FACTORY.CRATE_PRICE * FACTORY.WORKER_SHARE)
    );

    // Un employé parti ne touche rien
    eco.factory.produce(id, worker, 100, 1, T0);
    eco.business.removeEmployee(worker, id, T0);
    eco.factory.produce(id, boss, 100, 1, T0);
    assert.deepStrictEqual(eco.factory.sellCrates(id, boss, T0 + 2).payouts, []);
});

test("livraison plafonnée : les caisses non livrées restent en attente", () => {
    const { eco, id, boss, worker } = setup();
    const cap = eco.factory.getFactory(id, T0).sale.cap / FACTORY.CRATE_PRICE;
    // On remplit l'usine au-delà du plafond du jour
    const raw = eco.factory.produce(id, worker, 1, 1, T0);
    eco.db.prepare("UPDATE factories SET crates = ? WHERE businessId = ?").run(cap * 2, id);
    eco.db.prepare("UPDATE factory_workers SET pending = ? WHERE businessId = ?").run(cap * 2, id);
    assert.strictEqual(raw, 1);
    const sold = eco.factory.sellCrates(id, boss, T0);
    assert.strictEqual(sold.crates, cap);
    assert.strictEqual(sold.payouts[0].amount, Math.floor(sold.value * FACTORY.WORKER_SHARE));
    assert.strictEqual(eco.factory.pendingCrates(id, worker), cap);
});

// Usine au niveau max (sans passer des heures à cliquer)
function maxOut(eco, id, boss) {
    eco.factory.produce(id, boss, 1, 1, T0);
    eco.db
        .prepare("UPDATE factories SET produced = ?, crates = ? WHERE businessId = ?")
        .run(levelThreshold(FACTORY.LEVEL_MAX), 1e9, id);
}

test("délocalisation : niveau max requis, tout repart de zéro contre une étoile", () => {
    const { eco, id, boss, worker } = setup();
    eco.factory.produce(id, worker, 100, 1, T0);
    eco.factory.buyMachine(id, boss, "chariot", 1, T0);
    assert.deepStrictEqual(eco.factory.delocalize(id, boss, T0), { status: "level" });
    maxOut(eco, id, boss);
    assert.strictEqual(eco.factory.getFactory(id, T0).canDelocalize, true);
    assert.deepStrictEqual(eco.factory.delocalize(id, worker, T0), { status: "none" });
    assert.strictEqual(eco.factory.buyMachine(id, boss, "lune", 1, T0), "locked");

    assert.deepStrictEqual(eco.factory.delocalize(id, boss, T0), { status: "ok", stars: 1 });
    const f = eco.factory.getFactory(id, T0);
    assert.strictEqual(f.stars, 1);
    assert.strictEqual(f.level, 1);
    assert.strictEqual(f.produced, 0);
    assert.strictEqual(f.crates, PRESTIGE.STARTER_CRATES);
    assert.deepStrictEqual(f.machines, {});
    assert.strictEqual(f.canDelocalize, false);
    assert.strictEqual(eco.factory.pendingCrates(id, worker), 0);
    // Le classement des ouvriers est gardé
    assert.ok(eco.factory.topWorkers(id).some((w) => w.userId === worker));

    // Bonus : production et plafond
    assert.strictEqual(f.perClick, 1 + PRESTIGE.PRODUCTION);
    assert.strictEqual(f.sale.cap, dailyCap(1, 1));
    assert.ok(dailyCap(1, 1) > dailyCap(1));
    assert.strictEqual(eco.factory.produce(id, boss, 4, 1, T0), 4 * (1 + PRESTIGE.PRODUCTION));

    // Machine exclusive débloquée par l'étoile
    eco.db.prepare("UPDATE factories SET crates = 1e10 WHERE businessId = ?").run(id);
    assert.strictEqual(eco.factory.buyMachine(id, boss, "lune", 1, T0), "ok");
    assert.strictEqual(eco.factory.buyMachine(id, boss, "temporel", 1, T0), "locked");

    // Titre
    const { syncTitles } = require("../utils/titles");
    assert.ok(syncTitles(eco, boss, T0).some((t) => t.id === "delocalise"));

    // Maximum d'étoiles
    eco.db.prepare("UPDATE factories SET stars = ? WHERE businessId = ?").run(PRESTIGE.MAX_STARS, id);
    maxOut(eco, id, boss);
    assert.strictEqual(eco.factory.getFactory(id, T0).canDelocalize, false);
    assert.deepStrictEqual(eco.factory.delocalize(id, boss, T0), { status: "max" });
});

test("commandes : trois par jour, prestige au niveau max, récompenses et renouvellement", () => {
    const { eco, id, boss, worker } = setup();
    const list = eco.factory.getContracts(id, T0);
    assert.deepStrictEqual(
        list.map((c) => c.slot),
        ["petite", "moyenne", "grosse"]
    );
    // Stables pendant la journée, même après avoir acheté des machines
    const petite = list[0];
    eco.factory.produce(id, boss, 2000, 1, T0);
    eco.factory.buyMachine(id, boss, "bras", 1, T0);
    assert.deepStrictEqual(eco.factory.getContracts(id, T0 + 1000)[0], petite);
    assert.ok(petite.crates >= 5 * CONTRACTS.petite.seconds);
    assert.ok(eco.factory.getContracts(id, T0)[2].crates > petite.crates);

    assert.deepStrictEqual(eco.factory.fulfillContract(id, worker, "petite", T0), { status: "none" });
    assert.deepStrictEqual(eco.factory.fulfillContract(id, boss, "petite", T0), { status: "crates" });
    assert.deepStrictEqual(eco.factory.fulfillContract(id, boss, "prestige", T0), { status: "invalid" });
    assert.throws(() => eco.factory.fulfillContract(id, boss, "toString", T0));

    eco.db.prepare("UPDATE factories SET crates = 1e9 WHERE businessId = ?").run(id);
    const vault = eco.business.getBusiness(id).vault;
    const done = eco.factory.fulfillContract(id, boss, "petite", T0);
    assert.strictEqual(done.status, "ok");
    assert.strictEqual(eco.factory.getFactory(id, T0).crates, 1e9 - petite.crates);
    assert.strictEqual(eco.business.getBusiness(id).vault, vault + petite.money);
    assert.ok(petite.money > 0);
    assert.deepStrictEqual(eco.factory.fulfillContract(id, boss, "petite", T0), { status: "done" });
    assert.strictEqual(eco.factory.getFactory(id, T0).contractsDone, 1);

    // Potion pour le patron
    eco.factory.fulfillContract(id, boss, "grosse", T0);
    const potions = eco.db.prepare("SELECT amount FROM inventory WHERE userId = ? AND item = 'potion_temps'").get(boss);
    assert.strictEqual(potions.amount, CONTRACTS.grosse.potions);

    // Boost : production ×2 pendant 1 h, seulement pendant la durée
    const { perSecond } = eco.factory.getFactory(id, T0);
    eco.factory.fulfillContract(id, boss, "moyenne", T0);
    const boosted = eco.factory.getFactory(id, T0);
    assert.deepStrictEqual(boosted.boost, { mult: 2, until: T0 + 3600_000 });
    assert.strictEqual(boosted.perSecond, perSecond * 2);
    const before = boosted.crates;
    // 30 min dont 30 min boostées
    assert.strictEqual(eco.factory.getFactory(id, T0 + 1800_000).crates, before + perSecond * 1800 * 2);
    // 2 h : 1 h boostée + 1 h normale
    assert.strictEqual(eco.factory.getFactory(id, T0 + 7200_000).crates, before + perSecond * 3600 * 3);
    assert.strictEqual(eco.factory.getFactory(id, T0 + 7200_000).boost, null);

    // Le lendemain : nouvelles commandes
    const tomorrow = T0 + 24 * 3600 * 1000;
    assert.ok(eco.factory.getContracts(id, tomorrow).every((c) => !c.done));

    // Niveau max : commande de prestige de la semaine
    maxOut(eco, id, boss);
    const weekly = eco.factory.getContracts(id, tomorrow).find((c) => c.slot === "prestige");
    assert.strictEqual(weekly.period, weekKey(tomorrow));
    assert.ok(weekly.potions > 0 && weekly.boostMult === 3 && weekly.money > 0);
    // Elle reste après une délocalisation (mais recalculée tant qu'elle n'est pas honorée)
    eco.factory.delocalize(id, boss, tomorrow);
    const after = eco.factory.getContracts(id, tomorrow).find((c) => c.slot === "prestige");
    assert.ok(after && after.crates < weekly.crates);
});

test("semaine : lundi en heure de Paris", () => {
    assert.strictEqual(weekKey(Date.UTC(2026, 11, 14, 12)), "2026-12-14"); // lundi
    assert.strictEqual(weekKey(Date.UTC(2026, 11, 20, 22, 30)), "2026-12-14"); // dimanche 23 h 30 à Paris
    assert.strictEqual(weekKey(Date.UTC(2026, 11, 20, 23, 30)), "2026-12-21"); // lundi 0 h 30 à Paris
});

test("page : délocalisation et commandes passent par submitAction", () => {
    const { eco, id, boss, worker } = setup();
    const bossLink = openFactorySession({ economy: eco, userId: boss, businessId: id }, T0);
    const workerLink = openFactorySession({ economy: eco, userId: worker, businessId: id }, T0);
    const view = factoryView(bossLink, T0);
    assert.strictEqual(view.contracts.length, 3);
    assert.match(view.contracts[0].reward, /au coffre/);
    assert.strictEqual(view.prestige.canDelocalize, false);
    assert.ok(view.machines.find((m) => m.type === "lune").locked);

    assert.strictEqual(submitAction(bossLink.token, { type: "contract", slot: "nope" }, T0).status, "invalid");
    assert.strictEqual(submitAction(bossLink.token, { type: "contract", slot: ["petite"] }, T0).status, "invalid");
    assert.match(submitAction(workerLink.token, { type: "contract", slot: "petite" }, T0).error, /fondateur/);
    assert.match(submitAction(bossLink.token, { type: "delocalize" }, T0).error, /niveau/);

    maxOut(eco, id, boss);
    const contract = submitAction(bossLink.token, { type: "contract", slot: "petite" }, T0);
    assert.strictEqual(contract.status, "ok");
    assert.match(contract.contract.reward, /coffre/);
    assert.match(submitAction(workerLink.token, { type: "delocalize" }, T0).error, /fondateur/);
    const moved = submitAction(bossLink.token, { type: "delocalize" }, T0);
    assert.strictEqual(moved.stars, 1);
    assert.ok(moved.titles.includes("Délocalisateur"));
    assert.strictEqual(factoryView(bossLink, T0).prestige.stars, 1);
});
