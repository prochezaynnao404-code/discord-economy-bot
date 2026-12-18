const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { FACTORY, PRESTIGE, levelThreshold } = require("../utils/factory");
const {
    COMPLEX,
    RESOURCES,
    BUILDINGS,
    buildingCost,
    simulate,
    chainBalance,
    storageOf,
    shippingCap
} = require("../utils/complex");
const { openFactorySession, submitAction, factoryView } = require("../utils/factorySessions");
const { PERKS } = require("../utils/business");

const T0 = Date.UTC(2026, 10, 15, 12);
const HOUR = 3600 * 1000;

let run = 0;
function setup() {
    const eco = new Economy(":memory:");
    const boss = `cboss${++run}`;
    const worker = `cworker${run}`;
    eco.addMoney(boss, 1_000_000_000);
    eco.business.createBusiness(boss, "Corp", 1000, T0);
    const { id } = eco.business.getBusinessByOwner(boss);
    eco.business.hire(id, worker, T0);
    return { eco, id, boss, worker };
}

function maxOut(eco, id, boss, now = T0) {
    eco.factory.produce(id, boss, 1, 1, now);
    eco.db
        .prepare("UPDATE factories SET produced = ?, crates = ? WHERE businessId = ?")
        .run(levelThreshold(FACTORY.LEVEL_MAX), 1e9, id);
}

test("simulation : chaîne, ingrédients manquants et entrepôt plein", () => {
    const run1 = simulate({ stock: {}, buildings: { mine: 1, fonderie: 1 }, storage: 1e9, speed: 1 }, 100);
    // La mine fait 0,5 minerai/s ; la fonderie en voudrait 0,5 (2 par cycle × 0,25) : tout est fondu
    assert.ok(Math.abs(run1.made.minerai - 50) < 1e-6);
    assert.ok(Math.abs(run1.made.acier - 25) < 1e-6);
    assert.ok(run1.stock.minerai < 1e-6);

    // Fonderie sans mine : rien
    assert.strictEqual(simulate({ stock: {}, buildings: { fonderie: 3 }, storage: 1e9, speed: 1 }, 100).made.acier, 0);
    // Stock existant consommé
    const fromStock = simulate({ stock: { minerai: 10 }, buildings: { fonderie: 3 }, storage: 1e9, speed: 1 }, 100);
    assert.ok(Math.abs(fromStock.made.acier - 5) < 1e-6);

    // Entrepôt plein : la mine s'arrête
    const full = simulate({ stock: { minerai: 100 }, buildings: { mine: 5 }, storage: 100, speed: 1 }, 100);
    assert.strictEqual(full.made.minerai, 0);
    // Vitesse
    const fast = simulate({ stock: {}, buildings: { mine: 1 }, storage: 1e9, speed: 2 }, 10);
    assert.ok(Math.abs(fast.made.minerai - 10) < 1e-6);

    // Équilibre : 1 mine pour 2 fonderies -> 50 %, il manque du minerai
    const balance = chainBalance({ mine: 1, fonderie: 2 }, 1);
    assert.ok(Math.abs(balance.buildings.fonderie.efficiency - 0.5) < 1e-9);
    assert.strictEqual(balance.buildings.fonderie.missing, "minerai");
    assert.strictEqual(balance.buildings.mine.efficiency, 1);
    assert.ok(Math.abs(balance.flows.acier - 0.25) < 1e-9);

    // Prix croissants et matériaux pour les ateliers avancés
    assert.ok(buildingCost("mine", 1).money > buildingCost("mine", 0).money);
    assert.deepStrictEqual(buildingCost("atelier", 0).parts, { acier: 500 });
    assert.strictEqual(buildingCost("mine", COMPLEX.BUILDING_MAX), null);
    // Plus c'est élaboré, plus ça vaut cher
    assert.ok(RESOURCES.voiture.value > RESOURCES.piece.value && RESOURCES.piece.value > RESOURCES.acier.value);
});

test("choix au niveau max : délocaliser ou investir dans le complexe, à chaque fois", () => {
    const { eco, id, boss, worker } = setup();
    assert.deepStrictEqual(eco.factory.expand(id, boss, T0), { status: "level" });
    maxOut(eco, id, boss);
    const f = eco.factory.getFactory(id, T0);
    assert.ok(f.canDelocalize && f.canExpand);
    assert.deepStrictEqual(eco.factory.expand(id, worker, T0), { status: "none" });

    assert.deepStrictEqual(eco.factory.expand(id, boss, T0), { status: "ok", complexLevel: 1 });
    const after = eco.factory.getFactory(id, T0);
    assert.strictEqual(after.level, 1);
    assert.strictEqual(after.stars, 0); // pas d'étoile avec ce choix
    assert.strictEqual(after.crates, 0);
    assert.strictEqual(eco.complex.levelOf(id), 1);
    // Plus de choix tant que l'usine n'est pas revenue au niveau max
    assert.deepStrictEqual(eco.factory.expand(id, boss, T0), { status: "level" });

    // Deuxième fois au niveau max : on peut choisir la délocalisation
    maxOut(eco, id, boss);
    assert.strictEqual(eco.factory.delocalize(id, boss, T0).status, "ok");
    assert.strictEqual(eco.complex.levelOf(id), 1); // le complexe n'est pas touché
    // Troisième : on agrandit (les étoiles restent, avec leurs caisses de départ)
    maxOut(eco, id, boss);
    assert.deepStrictEqual(eco.factory.expand(id, boss, T0), { status: "ok", complexLevel: 2 });
    assert.strictEqual(eco.factory.getFactory(id, T0).stars, 1);
    assert.strictEqual(eco.factory.getFactory(id, T0).crates, PRESTIGE.STARTER_CRATES);

    // Complexe au maximum : seule la délocalisation reste
    eco.db.prepare("UPDATE complexes SET level = ? WHERE businessId = ?").run(COMPLEX.MAX_LEVEL, id);
    maxOut(eco, id, boss);
    assert.strictEqual(eco.factory.getFactory(id, T0).canExpand, false);
    assert.deepStrictEqual(eco.factory.expand(id, boss, T0), { status: "max" });
    assert.strictEqual(eco.factory.getFactory(id, T0).level, FACTORY.LEVEL_MAX); // rien n'a été remis à zéro

    // Titre
    const { syncTitles } = require("../utils/titles");
    assert.ok(syncTitles(eco, boss, T0).some((t) => t.id === "capitaine"));
});

test("complexe : construire, produire en continu, expédier au coffre", () => {
    const { eco, id, boss, worker } = setup();
    assert.strictEqual(eco.complex.getComplex(id, T0), null);
    assert.strictEqual(eco.complex.build(id, boss, "mine", T0), "missing");
    maxOut(eco, id, boss);
    eco.factory.expand(id, boss, T0);

    assert.strictEqual(eco.complex.build(id, worker, "mine", T0), "none");
    assert.strictEqual(eco.complex.build(id, boss, "atelier", T0), "locked");
    assert.throws(() => eco.complex.build(id, boss, "toString", T0));
    const money = eco.getUser(boss).money;
    assert.strictEqual(eco.complex.build(id, boss, "mine", T0), "ok");
    assert.strictEqual(eco.getUser(boss).money, money - buildingCost("mine", 0).money);
    assert.strictEqual(eco.complex.build(id, boss, "mine", T0), "ok");
    assert.strictEqual(eco.complex.build(id, boss, "fonderie", T0), "ok");

    // Une heure : 2 mines = 1 minerai/s (+5 % avec l'employé) ; la fonderie en fond la moitié
    const c = eco.complex.getComplex(id, T0 + HOUR);
    assert.strictEqual(c.speed, 1.05);
    assert.ok(Math.abs(c.stock.acier - 0.25 * 1.05 * 3600) < 1);
    assert.ok(Math.abs(c.stock.minerai - (1 - 0.5) * 1.05 * 3600) < 1);
    // 12 h au maximum sans visite, et l'entrepôt plafonne
    const later = eco.complex.getComplex(id, T0 + 100 * HOUR);
    assert.ok(later.stock.minerai <= storageOf(1) + 1e-6);

    // Expédition : les plus chers d'abord, dans la limite du jour, argent au coffre
    assert.deepStrictEqual(eco.complex.ship(id, worker, null, T0 + HOUR), { status: "none" });
    const vault = eco.business.getBusiness(id).vault;
    const shipped = eco.complex.ship(id, boss, null, T0 + HOUR);
    assert.strictEqual(shipped.lines[0].resource, "acier");
    assert.strictEqual(
        shipped.value,
        shipped.lines.reduce((s, l) => s + l.units * RESOURCES[l.resource].value, 0)
    );
    assert.strictEqual(eco.business.getBusiness(id).vault, vault + shipped.value);
    assert.ok(eco.complex.getComplex(id, T0 + HOUR).stock.acier < 1);

    // Limite d'unités par jour
    eco.db.prepare("UPDATE complex_stock SET amount = 1e6 WHERE businessId = ? AND resource = 'bois'").run(id);
    const capped = eco.complex.ship(id, boss, "bois", T0 + HOUR);
    assert.strictEqual(capped.units, shippingCap(1) - shipped.units);
    assert.strictEqual(eco.complex.ship(id, boss, "bois", T0 + HOUR).units, 0);
    // Le lendemain, ça repart
    assert.strictEqual(eco.complex.ship(id, boss, "bois", T0 + 25 * HOUR).units, shippingCap(1));

    // Ateliers avancés : niveau 2 et matériaux du stock
    maxOut(eco, id, boss, T0 + 25 * HOUR);
    eco.factory.expand(id, boss, T0 + 25 * HOUR);
    eco.db.prepare("UPDATE complex_stock SET amount = 0 WHERE businessId = ? AND resource = 'acier'").run(id);
    assert.strictEqual(eco.complex.build(id, boss, "atelier", T0 + 25 * HOUR), "parts");
    eco.db.prepare("UPDATE complex_stock SET amount = 600 WHERE businessId = ? AND resource = 'acier'").run(id);
    assert.strictEqual(eco.complex.build(id, boss, "atelier", T0 + 25 * HOUR), "ok");
    assert.ok(eco.complex.getComplex(id, T0 + 25 * HOUR).stock.acier < 101);

    // Pas assez d'argent
    eco.takeMoney(boss, eco.getUser(boss).money);
    assert.strictEqual(eco.complex.build(id, boss, "mine", T0 + 25 * HOUR), "money");

    // Supprimer l'entreprise efface le complexe
    eco.business.deleteBusiness(boss);
    for (const table of ["complexes", "complex_buildings", "complex_stock"]) {
        assert.strictEqual(eco.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
    }
});

test("voitures : chaîne complète et titre", () => {
    const { eco, id, boss } = setup();
    for (let i = 0; i < 3; i++) {
        maxOut(eco, id, boss);
        eco.factory.expand(id, boss, T0);
    }
    assert.strictEqual(eco.complex.levelOf(id), 3);
    eco.db
        .prepare(
            "INSERT INTO complex_buildings (businessId, type, amount) VALUES (?, 'montage', 1) ON CONFLICT DO UPDATE SET amount = 1"
        )
        .run(id);
    eco.db
        .prepare(
            "INSERT INTO complex_stock (businessId, resource, amount) VALUES (?, 'piece', 4000), (?, 'siege', 2000) ON CONFLICT DO UPDATE SET amount = excluded.amount"
        )
        .run(id, id);
    const c = eco.complex.getComplex(id, T0 + 12 * HOUR);
    assert.ok(c.stock.voiture > 900);
    eco.db.prepare("UPDATE complexes SET carsShipped = 999 WHERE businessId = ?").run(id);
    eco.complex.ship(id, boss, "voiture", T0 + 12 * HOUR);
    const { syncTitles } = require("../utils/titles");
    assert.ok(syncTitles(eco, boss, T0 + 12 * HOUR).some((t) => t.id === "automobile"));
});

test("page : choix, ateliers et expéditions passent par submitAction", () => {
    const { eco, id, boss, worker } = setup();
    const bossLink = openFactorySession({ economy: eco, userId: boss, businessId: id }, T0);
    const workerLink = openFactorySession({ economy: eco, userId: worker, businessId: id }, T0);
    assert.strictEqual(factoryView(bossLink, T0).complex, null);
    assert.match(submitAction(bossLink.token, { type: "expand" }, T0).error, /niveau/);
    maxOut(eco, id, boss);
    assert.deepStrictEqual(factoryView(bossLink, T0).choice, {
        delocalize: true,
        expand: true,
        complexLevel: 0,
        complexMax: COMPLEX.MAX_LEVEL,
        nextPerk: { emoji: PERKS[0].emoji, name: PERKS[0].name, description: PERKS[0].description }
    });
    assert.match(submitAction(workerLink.token, { type: "expand" }, T0).error, /fondateur/);
    const expanded = submitAction(bossLink.token, { type: "expand" }, T0);
    assert.strictEqual(expanded.complexLevel, 1);
    assert.ok(expanded.titles.includes("Capitaine d'industrie"));

    for (const body of [
        { type: "build", building: "nope" },
        { type: "build" },
        { type: "ship", resource: "or" },
        { type: "ship", resource: 3 }
    ]) {
        assert.strictEqual(submitAction(bossLink.token, body, T0).status, "invalid", JSON.stringify(body));
    }
    assert.match(submitAction(workerLink.token, { type: "build", building: "mine" }, T0).error, /fondateur/);
    assert.strictEqual(submitAction(bossLink.token, { type: "build", building: "mine" }, T0).status, "ok");
    assert.match(submitAction(bossLink.token, { type: "ship" }, T0).error, /Rien/);
    const shipped = submitAction(bossLink.token, { type: "ship", resource: null }, T0 + HOUR);
    assert.ok(shipped.shipped.value > 0);

    const view = factoryView(bossLink, T0 + HOUR).complex;
    assert.strictEqual(view.level, 1);
    assert.strictEqual(view.buildings.find((b) => b.type === "mine").owned, 1);
    assert.ok(view.buildings.find((b) => b.type === "montage").locked);
    assert.strictEqual(view.resources.length, Object.keys(RESOURCES).length);
    assert.strictEqual(view.buildings.length, Object.keys(BUILDINGS).length);
});
