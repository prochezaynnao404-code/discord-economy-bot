const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { FACTORY, levelThreshold } = require("../utils/factory");
const {
    BUSINESS,
    PERKS,
    PERK_EFFECTS,
    perksOf,
    workBonus,
    businessStats,
    employeeOfMonthPrize
} = require("../utils/business");
const { computeWealthTax } = require("../utils/tax");
const { openFactorySession, submitAction } = require("../utils/factorySessions");

const T0 = Date.UTC(2026, 10, 15, 12);
const HOUR = 3600 * 1000;

let run = 0;
function setup() {
    const eco = new Economy(":memory:");
    const boss = `pboss${++run}`;
    const worker = `pworker${run}`;
    eco.addMoney(boss, 10_000_000);
    eco.business.createBusiness(boss, "Corp", 1000, T0);
    const { id } = eco.business.getBusinessByOwner(boss);
    eco.business.hire(id, worker, T0);
    return { eco, id, boss, worker };
}

// Rang voulu, sans passer par l'usine (étoiles)
function setRank(eco, id, boss, rank) {
    eco.factory.produce(id, boss, 1, 1, T0);
    eco.db.prepare("UPDATE factories SET stars = ? WHERE businessId = ?").run(rank, id);
}

test("avantages : débloqués dans l'ordre, un par rang", () => {
    assert.deepStrictEqual(
        PERKS.map((p) => p.rank),
        PERKS.map((_, i) => i + 1)
    );
    assert.strictEqual(new Set(PERKS.map((p) => p.id)).size, PERKS.length);
    assert.strictEqual(perksOf(0).unlocked.length, 0);
    assert.strictEqual(perksOf(0).next.id, "banque");
    assert.strictEqual(perksOf(3).unlocked.length, 3);
    assert.strictEqual(perksOf(PERKS.length).next, null);
    assert.strictEqual(workBonus(0), BUSINESS.WORK_BONUS);
    assert.strictEqual(workBonus(10), BUSINESS.WORK_BONUS + PERK_EFFECTS.primeBonus);

    const biz = { marketing: 0, bureaux: 0, coffre: 0, automatisation: 0 };
    const base = businessStats(biz, {}, 0, 0);
    const full = businessStats(biz, {}, 0, PERKS.length);
    assert.strictEqual(full.storageHours, base.storageHours + PERK_EFFECTS.entrepotHours);
    assert.strictEqual(full.maxEmployees, base.maxEmployees + PERK_EFFECTS.annexeSlots);
    assert.strictEqual(full.maxBots, base.maxBots + PERK_EFFECTS.robotiqueSlots);
    assert.ok(Math.abs(full.multiplier - (1 + PERK_EFFECTS.marque + PERK_EFFECTS.holding)) < 1e-9);
});

test("rang : un cran par choix au niveau max, délocalisation ou complexe", () => {
    const { eco, id, boss } = setup();
    assert.strictEqual(eco.business.perkRank(id), 0);
    const max = () => {
        eco.factory.produce(id, boss, 1, 1, T0);
        eco.db
            .prepare("UPDATE factories SET produced = ?, crates = 1e9 WHERE businessId = ?")
            .run(levelThreshold(FACTORY.LEVEL_MAX), id);
    };
    max();
    eco.factory.delocalize(id, boss, T0);
    assert.strictEqual(eco.business.perkRank(id), 1);
    max();
    eco.factory.expand(id, boss, T0);
    assert.strictEqual(eco.business.perkRank(id), 2);
    assert.strictEqual(eco.business.getBusinessView(id, T0).perks.unlocked.length, 2);
});

test("virement direct : l'encaissement va en banque", () => {
    const { eco, id, boss } = setup();
    setRank(eco, id, boss, 1);
    eco.db.prepare("UPDATE businesses SET vault = 5000 WHERE id = ?").run(id);
    const before = eco.getUser(boss);
    const r = eco.business.collectBusiness(boss, T0);
    assert.strictEqual(r.toBank, true);
    const after = eco.getUser(boss);
    assert.strictEqual(after.money, before.money);
    assert.strictEqual(after.bank, before.bank + r.amount);
});

test("encaissement automatique : garde la paie du lendemain au coffre", () => {
    const { eco, id, boss } = setup();
    eco.business.setSalary(boss, 1000);
    eco.db.prepare("UPDATE businesses SET vault = 50_000 WHERE id = ?").run(id);
    // Sans l'avantage : rien
    assert.deepStrictEqual(eco.business.autoCollect(T0), []);

    setRank(eco, id, boss, 2);
    const view = eco.business.getBusinessView(id, T0 + HOUR);
    const bank = eco.getUser(boss).bank;
    const [done] = eco.business.autoCollect(T0 + HOUR);
    assert.strictEqual(done.amount, view.collectable - 1000); // 1 employé à 1 000 $
    assert.strictEqual(done.toBank, true); // rang 2 : virement direct aussi
    assert.strictEqual(eco.getUser(boss).bank, bank + done.amount);
    const biz = eco.business.getBusiness(id);
    assert.strictEqual(biz.vault, 1000);
    assert.strictEqual(biz.pending, 0);
    assert.strictEqual(biz.autoCollected, done.amount);
    assert.strictEqual(biz.autoCollectedAt, T0 + HOUR);

    // La paie suivante passe grâce à la réserve
    const [payroll] = eco.business.runPayroll(T0 + HOUR);
    assert.strictEqual(payroll.unpaid.length, 0);
});

test("prime, fiscalité et employé du mois", () => {
    const { eco, id, boss, worker } = setup();
    setRank(eco, id, boss, PERKS.length);
    // Réduction d'impôt pour le fondateur seulement
    assert.strictEqual(eco.business.taxDiscount(boss), PERK_EFFECTS.fiscal);
    assert.strictEqual(eco.business.taxDiscount(worker), 0);
    eco.addMoney(boss, 1_000_000_000);
    const wealth = eco.getUser(boss).money + eco.getUser(boss).bank;
    const { payers } = eco.tax.collectWealthTax(
        (w, userId) => Math.floor(computeWealthTax(w).total * (1 - eco.business.taxDiscount(userId))),
        T0
    );
    const paid = payers.find((p) => p.userId === boss).amount;
    assert.strictEqual(paid, Math.floor(computeWealthTax(wealth).total * (1 - PERK_EFFECTS.fiscal)));

    // Employé du mois : prime doublée
    eco.business.recordEmployeeWork(worker, 10_000, T0);
    const month = new Date(T0).toISOString().slice(0, 7);
    const [winner] = eco.business.awardEmployeesOfMonth(month, employeeOfMonthPrize);
    assert.strictEqual(winner.prize, employeeOfMonthPrize(winner.contributed) * PERK_EFFECTS.eotm);
});

test("page : le choix annonce et débloque l'avantage suivant", () => {
    const { eco, id, boss } = setup();
    const link = openFactorySession({ economy: eco, userId: boss, businessId: id }, T0);
    eco.factory.produce(id, boss, 1, 1, T0);
    eco.db
        .prepare("UPDATE factories SET produced = ?, crates = 1e9 WHERE businessId = ?")
        .run(levelThreshold(FACTORY.LEVEL_MAX), id);
    const done = submitAction(link.token, { type: "delocalize" }, T0);
    assert.strictEqual(done.perk.name, PERKS[0].name);
});
