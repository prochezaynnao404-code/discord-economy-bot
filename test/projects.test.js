const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { DECISIONS, decisionFor, cashNeeded, drawOutcome } = require("../utils/decisions");
const { SENIORITY, seniorityOf, POSTS } = require("../utils/posts");
const { priceRange, TRADE } = require("../utils/trade");
const { ALLIANCE } = require("../utils/alliance");
const { LEAGUE, SOURCES } = require("../utils/league");
const { dayKey, weekKey } = require("../utils/factory");
const { renderProjects, contextOf, act } = require("../utils/projectsPanel");
const { fallbackRows } = require("../utils/factoryPanel");
const { runBusinessWeek } = require("../utils/businessWeek");
const { setEventChannel } = require("../utils/randomEvents");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Mercredi 15 avril 2026, midi à Paris
const T0 = Date.UTC(2026, 3, 15, 10);

// Des entreprises « a », « b »… avec chacune un employé « a1 », « b1 »…
function setup(...owners) {
    const eco = new Economy(":memory:");
    const ids = {};
    for (const o of owners) {
        eco.addMoney(o, 1_000_000);
        eco.business.createBusiness(o, `Corp ${o}`, 0, T0);
        ids[o] = eco.business.getBusinessByOwner(o).id;
        eco.business.hire(ids[o], `${o}1`, T0);
    }
    return { eco, ids };
}
const crates = (eco, id, now = T0) => eco.factory.getFactory(id, now).crates;
const vault = (eco, id) => eco.business.getBusiness(id).vault;

/* ---------- Postes et ancienneté ---------- */

test("postes : effets sur le revenu, les clics et les machines, places limitées", () => {
    const { eco, ids } = setup("a");
    const [biz, id] = [eco.business, ids.a];
    const hourly = () => biz.getBusinessView(id, T0).stats.hourly;
    const before = hourly();
    assert.strictEqual(biz.setPost("a", "a1", "vendeur", T0), "ok");
    assert.ok(hourly() > before);

    const plain = eco.factory.produce(id, "a1", 100, 1, T0);
    biz.setPost("a", "a1", "ouvrier", T0);
    assert.ok(Math.abs(eco.factory.produce(id, "a1", 100, 1, T0) - plain * 1.25) < 1e-6);
    assert.strictEqual(hourly(), before);

    eco.db.prepare("INSERT INTO factory_machines VALUES (?, 'tapis', 10)").run(id);
    const speed = () => eco.factory.getFactory(id, T0).steady.perSecond;
    const slow = speed();
    biz.setPost("a", "a1", "ingenieur", T0);
    assert.ok(Math.abs(speed() - slow * 1.05) < 1e-6);

    eco.db.prepare("UPDATE businesses SET bureaux = 5").run();
    biz.hire(id, "a2", T0);
    assert.strictEqual(biz.setPost("a", "a1", "bras_droit", T0), "ok");
    assert.strictEqual(biz.setPost("a", "a1", "bras_droit", T0), "ok"); // déjà à ce poste
    assert.strictEqual(biz.setPost("a", "a2", "bras_droit", T0), "full");
    assert.strictEqual(biz.setPost("a", "inconnu", "ouvrier", T0), "none");
    assert.strictEqual(biz.setPost("a1", "a2", "ouvrier", T0), "none"); // seul le patron nomme
    assert.throws(() => biz.setPost("a", "a1", "constructor", T0));
    eco.close();
});

test("postes : un changement ne modifie pas la production déjà faite", () => {
    const { eco, ids } = setup("a");
    eco.factory.produce(ids.a, "a", 1, 1, T0);
    eco.db.prepare("INSERT INTO factory_machines VALUES (?, 'tapis', 10)").run(ids.a);
    const later = T0 + 5 * HOUR;
    const [made, cash] = [crates(eco, ids.a, later), eco.business.getBusinessView(ids.a, later).passive];
    eco.business.setPost("a", "a1", "ingenieur", later);
    assert.ok(Math.abs(crates(eco, ids.a, later) - made) < 1e-6);
    eco.business.setPost("a", "a1", "vendeur", later);
    assert.strictEqual(eco.business.getBusinessView(ids.a, later).passive, cash);
    eco.close();
});

test("bras droit : livre et honore les commandes, les potions vont au patron", () => {
    const { eco, ids } = setup("a");
    const id = ids.a;
    eco.factory.addCrates(id, 1e6, T0);
    assert.strictEqual(eco.factory.sellCrates(id, "a1", T0), null);
    assert.strictEqual(eco.factory.fulfillContract(id, "a1", "grosse", T0).status, "none");
    eco.business.setPost("a", "a1", "bras_droit", T0);
    assert.ok(eco.factory.sellCrates(id, "a1", T0).crates > 0);
    assert.strictEqual(eco.factory.fulfillContract(id, "a1", "grosse", T0).status, "ok");
    assert.strictEqual(eco.getItem?.("a1", "potion_temps") ?? 0, 0);
    const potions = eco.db.prepare("SELECT userId, amount FROM inventory WHERE item = 'potion_temps'").all();
    assert.deepStrictEqual(potions, [{ userId: "a", amount: 1 }]);
    assert.strictEqual(eco.factory.delocalize(id, "a1", T0).status, "none"); // réservé au patron
    const labels = JSON.stringify(fallbackRows(eco, eco.business.getBusiness(id), "a1"));
    assert.match(labels, /factory:sell/);
    eco.close();
});

test("ancienneté : paliers et primes payées une seule fois", () => {
    assert.deepStrictEqual(seniorityOf(T0, T0 + 6 * DAY), {
        days: 6,
        level: 0,
        bonus: 0,
        prime: 0,
        next: SENIORITY[0]
    });
    assert.strictEqual(seniorityOf(T0, T0 + 30 * DAY).level, 2);
    assert.strictEqual(seniorityOf(T0, T0 + 500 * DAY).next, null);

    const { eco } = setup("a");
    const work = (n) => eco.db.prepare("UPDATE employees SET works = ?").run(n);
    assert.deepStrictEqual(eco.business.payLoyalty(T0 + 7 * DAY), []); // présent mais n'a jamais travaillé
    work(100);
    assert.deepStrictEqual(eco.business.payLoyalty(T0 + DAY), []);
    assert.strictEqual(eco.business.payLoyalty(T0 + 7 * DAY)[0].prime, SENIORITY[0].prime);
    assert.deepStrictEqual(eco.business.payLoyalty(T0 + 8 * DAY), []);
    // Bot arrêté longtemps : seul le palier atteint est payé
    assert.strictEqual(eco.business.payLoyalty(T0 + 95 * DAY)[0].level, 3);
    assert.strictEqual(eco.getUser("a1").money, SENIORITY[0].prime + SENIORITY[2].prime);
    // Nouvel emploi : les primes déjà touchées ne reviennent pas
    eco.business.removeEmployee("a1", null, T0 + 96 * DAY);
    eco.business.hire(eco.business.getBusinessByOwner("a").id, "a1", T0 + 96 * DAY);
    work(500);
    assert.deepStrictEqual(eco.business.payLoyalty(T0 + 190 * DAY), []);
    assert.strictEqual(eco.business.payLoyalty(T0 + 280 * DAY)[0].level, 4);
    eco.close();
});

/* ---------- Décision du jour ---------- */

test("décisions : règles de chaque situation", () => {
    assert.strictEqual(new Set(DECISIONS.map((d) => d.id)).size, DECISIONS.length);
    for (const d of DECISIONS) {
        assert.ok(d.choices.length >= 2 && d.choices.length <= 3, d.id);
        assert.ok(
            d.choices.some((c) => cashNeeded(c, 10_000) === 0),
            `${d.id} : un choix sans risque`
        );
        for (const c of d.choices) {
            assert.ok(Math.abs(c.outcomes.reduce((s, o) => s + o.chance, 0) - 1) < 1e-9, c.label);
            assert.ok(c.label.length <= 80);
            const gain = c.outcomes.reduce((s, o) => s + o.chance * o.hours, 0) - c.cost;
            const boost = c.outcomes.some((o) => o.boost);
            assert.ok(gain <= 1.5 && (boost || gain > 0), `${c.label} : ${gain}`);
        }
    }
    const [first, second] = [{ chance: 0.6 }, { chance: 0.4 }];
    assert.strictEqual(drawOutcome({ outcomes: [first, second] }, 0.59), first);
    assert.strictEqual(drawOutcome({ outcomes: [first, second] }, 0.61), second);
    assert.strictEqual(drawOutcome({ outcomes: [first, second] }, 1), second);
    const days = Array.from({ length: DECISIONS.length }, (_, i) => decisionFor(3, dayKey(T0 + i * DAY)).id);
    assert.strictEqual(new Set(days).size, DECISIONS.length);
});

// Avance jusqu'au jour où cette situation tombe
function dayOf(id, decision) {
    let now = T0;
    while (decisionFor(id, dayKey(now)).id !== decision) now += DAY;
    return now;
}

test("décision : une par jour, gains et pertes au coffre, impossible de parier sans l'argent", () => {
    const { eco, ids } = setup("a");
    const id = ids.a;
    const now = dayOf(id, "commande");
    eco.db.prepare("UPDATE businesses SET lastSettle = ?, pending = 0, vault = 0").run(now);
    const choose = (user, index, roll, at = now) => eco.decisions.choose(id, user, "commande", index, at, () => roll);
    assert.strictEqual(choose("a", 0, 0.9).status, "cash");
    assert.strictEqual(choose("a1", 1, 0).status, "none");
    assert.strictEqual(choose("a", 7, 0).status, "stale");

    eco.db.prepare("UPDATE businesses SET vault = 100000").run();
    const lost = choose("a", 0, 0.9);
    assert.strictEqual(lost.status, "ok");
    assert.ok(lost.amount < 0);
    assert.strictEqual(vault(eco, id), 100_000 + lost.amount);
    assert.strictEqual(choose("a", 1, 0).status, "done");
    assert.strictEqual(choose("a", 1, 0, now + DAY).status, "stale");
    assert.strictEqual(eco.decisions.today(id, now).done.choice, 0);
    eco.close();
});

test("décision : le boost accélère l'usine et prolonge celui en cours", () => {
    const { eco, ids } = setup("a");
    const now = dayOf(ids.a, "equipe");
    eco.db.prepare("UPDATE businesses SET vault = 1000000, lastSettle = ?").run(now);
    eco.factory.grantBoost(ids.a, 3, HOUR, now);
    assert.strictEqual(eco.decisions.choose(ids.a, "a", "equipe", 0, now, () => 0).status, "ok");
    assert.deepStrictEqual(eco.factory.getFactory(ids.a, now).boost, { mult: 3, until: now + 3 * HOUR });
    eco.close();
});

/* ---------- Échanges ---------- */

test("échanges : vente de caisses, taxe, prix encadré et lots rendus", () => {
    const { eco, ids } = setup("a", "b");
    const { trade } = eco;
    eco.factory.addCrates(ids.a, 1000, T0);
    const { min, max } = priceRange("caisse", 1000);
    const sell = (units, price, user = "a") => trade.sell(ids.a, user, "caisse", units, price, T0).status;
    assert.strictEqual(sell(1000, min - 1), "price");
    assert.strictEqual(sell(1000, max + 1), "price");
    assert.strictEqual(sell(1001, max), "stock");
    assert.strictEqual(sell(5, 25), "invalid");
    assert.strictEqual(sell(1000, max, "a1"), "none");
    assert.strictEqual(trade.sell(ids.a, "a", "constructor", 100, 100, T0).status, "invalid");
    assert.strictEqual(sell(1000, 10_000), "ok");
    assert.ok(crates(eco, ids.a) < 1e-6);

    const [offer] = trade.offers(T0);
    assert.strictEqual(trade.buy("a", offer.id, T0).status, "own");
    assert.strictEqual(trade.buy("b1", offer.id, T0).status, "none");
    assert.strictEqual(trade.buy("b", offer.id, T0).received, 9_500);
    assert.strictEqual(trade.buy("b", offer.id, T0).status, "gone");
    assert.strictEqual(eco.getUser("b").money, 990_000);
    assert.strictEqual(vault(eco, ids.a), 9_500);
    assert.strictEqual(crates(eco, ids.b), 1000);
    assert.strictEqual(eco.factory.getFactory(ids.b, T0).produced, 0); // acheter ne fait pas monter de niveau

    // Retiré ou expiré : le lot revient
    trade.sell(ids.b, "b", "caisse", 400, 2_000, T0);
    assert.strictEqual(trade.cancel(ids.a, "a", trade.offers(T0)[0].id, T0), "none");
    assert.strictEqual(trade.cancel(ids.b, "b", trade.offers(T0)[0].id, T0), "ok");
    trade.sell(ids.b, "b", "caisse", 400, 2_000, T0);
    assert.strictEqual(crates(eco, ids.b), 600);
    assert.deepStrictEqual(trade.offers(T0 + TRADE.TTL), []);
    assert.strictEqual(crates(eco, ids.b, T0 + TRADE.TTL), 1000);
    eco.close();
});

test("échanges : ressources réservées aux complexes, dans la limite de l'entrepôt et du nombre de lots", () => {
    const { eco, ids } = setup("a", "b");
    eco.complex.addLevel(ids.a, T0);
    eco.complex.addStock(ids.a, "acier", 500, T0);
    eco.db.prepare("INSERT OR REPLACE INTO complex_stock VALUES (?, 'acier', 9000)").run(ids.a);
    assert.strictEqual(eco.trade.sell(ids.a, "a", "acier", 5000, 75_000, T0).status, "ok");
    const [{ id }] = eco.trade.offers(T0);
    assert.strictEqual(eco.trade.buy("b", id, T0).status, "missing");
    eco.complex.addLevel(ids.b, T0);
    eco.complex.settle(ids.b, T0);
    eco.complex.addStock(ids.b, "acier", 6000, T0);
    assert.strictEqual(eco.trade.buy("b", id, T0).status, "space");
    eco.complex.takeStock(ids.b, "acier", 6000, T0);
    eco.db.prepare("UPDATE users SET money = 0 WHERE userId = 'b'").run();
    assert.strictEqual(eco.trade.buy("b", id, T0).status, "money");
    assert.strictEqual(eco.trade.offers(T0).length, 1);
    eco.addMoney("b", 75_000);
    assert.strictEqual(eco.trade.buy("b", id, T0).status, "ok");
    assert.strictEqual(eco.complex.getComplex(ids.b, T0).stock.acier, 5000);
    for (let i = 0; i < TRADE.MAX_OFFERS; i++) eco.trade.sell(ids.a, "a", "acier", 10, 150, T0);
    assert.strictEqual(eco.trade.sell(ids.a, "a", "acier", 10, 150, T0).status, "full");
    eco.close();
});

/* ---------- Contrats communs ---------- */

test("contrat commun : associés, efforts partagés et paiement", () => {
    const { eco, ids } = setup("a", "b", "c", "d");
    const { alliance } = eco;
    assert.strictEqual(alliance.open(ids.a, "a1", T0), "none");
    assert.strictEqual(alliance.open(ids.a, "a", T0), "ok");
    assert.strictEqual(alliance.open(ids.a, "a", T0), "already");
    for (const o of ["a", "b"]) eco.factory.addCrates(ids[o], 1e9, T0);
    assert.strictEqual(alliance.deliver(ids.a, "a", 1, T0).status, "alone");
    const [{ id }] = alliance.joinable(T0);
    assert.strictEqual(alliance.join(ids.b, "b", id, T0), "ok");
    assert.strictEqual(alliance.join(ids.c, "c", id, T0), "ok");
    assert.strictEqual(alliance.join(ids.d, "d", id, T0), "gone"); // complet
    assert.strictEqual(alliance.leave(ids.c, "c", T0), "ok");

    const first = alliance.deliver(ids.a, "a", 1, T0);
    assert.strictEqual(first.payouts, null);
    assert.strictEqual(alliance.leave(ids.b, "b", T0), "started");
    assert.strictEqual(alliance.join(ids.c, "c", id, T0), "gone"); // déjà commencé
    assert.strictEqual(alliance.deliver(ids.a, "a", 1, T0).status, "full");
    const { payouts } = alliance.deliver(ids.b, "b", 1, T0);
    const { members, state } = alliance.current(ids.a, T0);
    assert.strictEqual(state, "done");
    assert.deepStrictEqual(
        members.map((m) => Math.round(m.effort * 100)),
        [ALLIANCE.MAX_EFFORT * 100, 50]
    );
    assert.strictEqual(payouts[0].amount, Math.round(members[0].reward * 1.5));
    assert.strictEqual(vault(eco, ids.a), payouts[0].amount);
    assert.strictEqual(alliance.deliver(ids.a, "a", 1, T0).status, "done");
    eco.close();
});

test("contrat commun raté : les caisses sont rendues, une seule fois", () => {
    const { eco, ids } = setup("a", "b");
    eco.alliance.open(ids.a, "a", T0);
    eco.alliance.join(ids.b, "b", eco.alliance.joinable(T0)[0].id, T0);
    eco.factory.addCrates(ids.a, 1000, T0);
    eco.alliance.deliver(ids.a, "a", 0.5, T0);
    assert.strictEqual(crates(eco, ids.a), 500);
    assert.strictEqual(eco.alliance.closeOld(T0), 0);
    assert.strictEqual(eco.alliance.closeOld(T0 + 7 * DAY), 1);
    assert.strictEqual(eco.alliance.closeOld(T0 + 7 * DAY), 0);
    assert.strictEqual(crates(eco, ids.a, T0 + 7 * DAY), 1000);
    assert.strictEqual(eco.alliance.current(ids.a, T0 + 7 * DAY), null);
    eco.close();
});

test("contrat commun : fini si l'associé manquant supprime son entreprise", () => {
    const { eco, ids } = setup("a", "b", "c");
    eco.alliance.open(ids.a, "a", T0);
    const [{ id }] = eco.alliance.joinable(T0);
    for (const o of ["b", "c"]) eco.alliance.join(ids[o], o, id, T0);
    const { goal } = eco.alliance.current(ids.a, T0).members[0];
    eco.factory.addCrates(ids.a, goal * 1.5, T0);
    eco.factory.addCrates(ids.b, goal * 0.5, T0);
    eco.alliance.deliver(ids.a, "a", 1, T0);
    assert.strictEqual(eco.alliance.deliver(ids.b, "b", 1, T0).payouts, null);
    eco.business.deleteBusiness("c");
    eco.alliance.closeOld(T0);
    assert.strictEqual(eco.alliance.current(ids.a, T0).state, "done");
    assert.ok(vault(eco, ids.a) > vault(eco, ids.b));
    eco.close();
});

test("usine remise à zéro : les caisses mises de côté ne reviennent pas", () => {
    const { eco, ids } = setup("a", "b");
    eco.db.prepare("INSERT OR IGNORE INTO factories (businessId, lastTick) VALUES (?, ?)").run(ids.a, T0);
    eco.db.prepare("UPDATE factories SET produced = 1e15, crates = 1e6 WHERE businessId = ?").run(ids.a);
    eco.alliance.open(ids.a, "a", T0);
    eco.alliance.join(ids.b, "b", eco.alliance.joinable(T0)[0].id, T0);
    assert.strictEqual(eco.alliance.deliver(ids.a, "a", 0.5, T0).status, "ok");
    assert.strictEqual(eco.trade.sell(ids.a, "a", "caisse", 1000, 5000, T0).status, "ok");
    assert.strictEqual(eco.factory.delocalize(ids.a, "a", T0).status, "ok");
    const fresh = crates(eco, ids.a);
    assert.deepStrictEqual(eco.trade.offers(T0), []);
    eco.alliance.closeOld(T0 + 7 * DAY);
    assert.strictEqual(crates(eco, ids.a, T0 + 7 * DAY), fresh);
    eco.close();
});

test("échanges : pas plus de caisses qu'une journée de livraison, ni de stock au-delà de l'entrepôt", () => {
    const { eco, ids } = setup("a", "b");
    eco.factory.addCrates(ids.a, 1e6, T0);
    eco.trade.sell(ids.a, "a", "caisse", 1e6, 3e6, T0);
    eco.addMoney("b", 1e7);
    assert.strictEqual(eco.trade.buy("b", eco.trade.offers(T0)[0].id, T0).status, "space");
    eco.complex.addLevel(ids.a, T0);
    const { storage } = eco.complex.getComplex(ids.a, T0);
    eco.complex.settle(ids.a, T0);
    eco.complex.addStock(ids.a, "acier", storage * 3, T0);
    assert.strictEqual(eco.complex.getComplex(ids.a, T0).stock.acier, storage);
    eco.close();
});

test("page des employés : une grande équipe tient dans les limites de Discord", () => {
    const { staffPage } = require("../slashCommands/entreprise");
    const employees = Array.from({ length: 25 }, (_, i) => ({
        ...{ userId: `12345678901234567${i}`, contributed: 1e12, works: 9999, hiredAt: T0 },
        ...{ salaryEarned: 1e12, factoryEarned: 1e12, post: "ingenieur" }
    }));
    const { eco, ids } = setup("a");
    const view = { ...eco.business.getBusinessView(ids.a, T0), employees };
    const client = { users: { cache: new Map(), fetch: async () => null } };
    return staffPage(view, client, { action: "post", arg: "1", label: "Bob" }).then((page) => {
        assert.ok(page.embeds[0].toJSON().description.length <= 4096);
        assert.ok(page.components.length <= 5);
        page.components.forEach((r) => r.toJSON());
        eco.close();
    });
});

/* ---------- Entreprise de la semaine ---------- */

test("semaine : points plafonnés, prix versés une fois, podium et coupe", async () => {
    const { eco, ids } = setup("a", "b");
    const { league } = eco;
    for (let i = 0; i < 100; i++) league.add(ids.a, "travail", 1, T0);
    league.add(ids.b, "contrat", 0.6, T0);
    league.add(ids.b, "livraison", -1, T0);
    assert.throws(() => league.add(ids.a, "toString", 1, T0));
    assert.strictEqual(league.detail(ids.a, T0).travail, SOURCES.travail.max);
    assert.deepStrictEqual(
        league.ranking(T0).map((r) => [r.businessId, r.points]),
        [
            [ids.a, 200],
            [ids.b, 60]
        ]
    );

    const next = T0 + 7 * DAY;
    const sent = [];
    const channel = {
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async (p) => sent.push(p)
    };
    const guild = { id: "g", members: { me: {} }, channels: { cache: new Map([["c", channel]]) } };
    channel.guild = guild;
    setEventChannel(eco, "g", "c");
    const client = { guilds: { cache: new Map([["g", guild]]) } };
    await runBusinessWeek(client, eco, T0);
    assert.strictEqual(sent.length, 0);
    await runBusinessWeek(client, eco, next);
    await runBusinessWeek(client, eco, next + HOUR);
    assert.strictEqual(sent.length, 1);
    const [gold, silver] = league.podium(next);
    assert.strictEqual(gold.prize, eco.business.getBusinessView(ids.a, next).stats.hourly * LEAGUE.PRIZE_HOURS[0]);
    assert.strictEqual(vault(eco, ids.a), gold.prize);
    assert.strictEqual(silver.businessId, ids.b);
    assert.strictEqual(league.champion(next), ids.a);
    assert.strictEqual(league.wins(ids.a), 1);
    assert.strictEqual(league.champion(next + 7 * DAY), null);
    assert.deepStrictEqual(league.ranking(next), []);
    eco.close();
});

test("semaine : l'activité donne vraiment des points", () => {
    const { eco, ids } = setup("a");
    eco.factory.addCrates(ids.a, 1e9, T0);
    eco.factory.sellCrates(ids.a, "a", T0);
    eco.factory.fulfillContract(ids.a, "a", "petite", T0);
    eco.business.recordEmployeeWork("a1", 1000, T0);
    const detail = eco.league.detail(ids.a, T0);
    assert.deepStrictEqual(detail, { travail: 5, livraison: 20, commande: 10, decision: 0, contrat: 0 });
    assert.strictEqual(weekKey(T0), "2026-04-13");
    eco.close();
});

/* ---------- Panneau ---------- */

test("panneau : tous les onglets s'affichent, selon les droits", async () => {
    const { eco, ids } = setup("a", "b");
    const client = { economy: eco, users: { fetch: async () => null } };
    const at = (user, tab, confirm) => {
        const view = renderProjects(contextOf(client, user), tab, confirm);
        const rows = view.components.map((r) => r.toJSON());
        assert.ok(rows.length <= 5);
        const seen = rows.flatMap((r) => r.components.map((c) => c.custom_id));
        assert.strictEqual(new Set(seen).size, seen.length);
        view.embeds.forEach((e) => e.toJSON());
        return seen;
    };
    eco.factory.addCrates(ids.a, 5000);
    for (const tab of ["decision", "alliance", "trade", "week"]) for (const user of ["a", "a1"]) at(user, tab);
    assert.ok(at("a", "alliance").includes("prj:open"));
    assert.ok(!at("a1", "alliance").includes("prj:open"));
    assert.strictEqual(renderProjects(contextOf(client, "personne"), "week").components.length, 0);

    const run = (user, ...args) => act(contextOf(client, user), ...args);
    assert.match(await run("a", "open"), /lancé/);
    assert.match(await run("b", "join", undefined, undefined, String(eco.alliance.joinable()[0].id)), /associés/);
    assert.match(await run("a", "give", "half"), /caisses livrées/);
    assert.match(await run("a1", "give", "max"), /❌/);
    eco.trade.sell(ids.a, "a", "caisse", 100, 500);
    const [offer] = eco.trade.offers();
    assert.ok(at("b", "trade", offer.id).includes(`prj:buy:${offer.id}`));
    assert.ok(at("a", "trade").includes("prj:cancel"));
    assert.match(await run("b", "buy", String(offer.id)), /✅/);
    const { decision } = eco.decisions.today(ids.a);
    const free = decision.choices.findIndex((c) => cashNeeded(c, 1e6) === 0);
    assert.match(await run("a", "choose", decision.id, String(free)), /🎲/);
    at("a", "decision");
    at("a", "alliance");
    assert.strictEqual(Object.keys(POSTS).length, 4);
    eco.close();
});
