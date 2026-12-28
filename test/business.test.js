const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { BUSINESS, BOTS, HOUR, upgradeCost, monthKey, employeeOfMonthPrize } = require("../utils/business");

function setup(now = 1_000_000) {
    const eco = new Economy(":memory:");
    eco.addMoney("boss", 100_000_000);
    assert.strictEqual(eco.business.createBusiness("boss", "Corp", 1000, now), "ok");
    return { eco, biz: eco.business.getBusinessByOwner("boss") };
}

test("revenu passif : s'accumule puis se plafonne au coffre", () => {
    const t0 = 1_000_000;
    const { eco, biz } = setup(t0);
    let view = eco.business.getBusinessView(biz.id, t0 + 2 * HOUR);
    assert.strictEqual(view.passive, 2 * BUSINESS.BASE_INCOME);
    view = eco.business.getBusinessView(biz.id, t0 + 1000 * HOUR);
    assert.strictEqual(view.passive, BUSINESS.BASE_STORAGE_HOURS * BUSINESS.BASE_INCOME);
});

test("encaisser verse le passif + les parts employés, puis remet à zéro", () => {
    const t0 = 1_000_000;
    const { eco, biz } = setup(t0);
    const before = eco.getUser("boss").money;
    eco.business.hire(biz.id, "w", t0);
    eco.business.recordEmployeeWork("w", 500, t0);
    const now = t0 + HOUR;
    const expectedPassive = Math.floor(BUSINESS.BASE_INCOME * (1 + BUSINESS.EMPLOYEE_BONUS));
    const r = eco.business.collectBusiness("boss", now);
    assert.deepStrictEqual(r, { amount: expectedPassive + 500, passive: expectedPassive, vault: 500, toBank: false });
    assert.strictEqual(eco.getUser("boss").money, before + r.amount);
    assert.strictEqual(eco.business.collectBusiness("boss", now).amount, 0);
    assert.strictEqual(eco.business.getBusiness(biz.id).totalEarned, r.amount);
});

test("acheter un robot ne change pas rétroactivement le revenu déjà accumulé", () => {
    const t0 = 1_000_000;
    const { eco, biz } = setup(t0);
    assert.strictEqual(eco.business.buyBot("boss", "ia", t0 + HOUR), "ok");
    const view = eco.business.getBusinessView(biz.id, t0 + 2 * HOUR);
    // 1re heure au taux de base, 2e heure avec l'IA
    assert.strictEqual(view.passive, BUSINESS.BASE_INCOME + BUSINESS.BASE_INCOME + BOTS.ia.income);
});

test("robots : emplacements limités, revente à 50 %", () => {
    const { eco } = setup();
    assert.strictEqual(eco.business.buyBot("boss", "basique"), "ok");
    assert.strictEqual(eco.business.buyBot("boss", "basique"), "ok");
    assert.strictEqual(eco.business.buyBot("boss", "basique"), "full");
    const money = eco.getUser("boss").money;
    assert.strictEqual(eco.business.sellBot("boss", "basique"), BOTS.basique.cost / 2);
    assert.strictEqual(eco.getUser("boss").money, money + BOTS.basique.cost / 2);
    assert.strictEqual(eco.business.sellBot("boss", "avance"), 0);
    assert.throws(() => eco.business.buyBot("boss", "x; DROP TABLE users"));
});

test("améliorations : coût croissant, niveau max, colonnes protégées", () => {
    const { eco, biz } = setup();
    assert.ok(upgradeCost("marketing", 1) > upgradeCost("marketing", 0));
    assert.strictEqual(upgradeCost("coffre", 6), null);
    assert.strictEqual(eco.business.buyUpgrade("boss", "automatisation", upgradeCost("automatisation", 0)), "ok");
    assert.strictEqual(eco.business.getBusiness(biz.id).automatisation, 1);
    assert.strictEqual(eco.business.getBusinessView(biz.id).stats.maxBots, BUSINESS.BASE_BOT_SLOTS + 2);
    assert.throws(() => eco.business.buyUpgrade("boss", "money", 1));
    eco.takeMoney("boss", eco.getUser("boss").money);
    assert.strictEqual(eco.business.buyUpgrade("boss", "marketing", 1), "money");
});

test("embauche limitée par les bureaux, licenciement et démission", () => {
    const { eco, biz } = setup();
    for (let i = 0; i < BUSINESS.BASE_EMPLOYEES; i++) assert.strictEqual(eco.business.hire(biz.id, `w${i}`), "ok");
    assert.strictEqual(eco.business.hire(biz.id, "extra"), "full");
    assert.strictEqual(eco.business.removeEmployee("w0", 999), false); // pas ton employé
    assert.ok(eco.business.removeEmployee("w0", biz.id));
    assert.ok(eco.business.removeEmployee("w1")); // démission
    assert.strictEqual(eco.business.getEmployees(biz.id).length, 1);
    // Un employé ne peut pas fonder d'entreprise
    eco.addMoney("w2", 5000);
    assert.strictEqual(eco.business.createBusiness("w2", "X", 1000), "employed");
});

test("employé du mois : meilleur contributeur, prime versée une seule fois", () => {
    const now = Date.UTC(2026, 10, 15);
    const month = monthKey(now);
    const { eco, biz } = setup(now);
    eco.business.hire(biz.id, "a", now);
    eco.business.hire(biz.id, "b", now);
    eco.business.recordEmployeeWork("a", 1000, now);
    eco.business.recordEmployeeWork("b", 3000, now);
    eco.business.recordEmployeeWork("a", 1500, now);

    assert.deepStrictEqual(
        eco.business.monthRanking(biz.id, month).map((r) => [r.userId, r.contributed, r.works]),
        [
            ["b", 3000, 1],
            ["a", 2500, 2]
        ]
    );

    const winners = eco.business.awardEmployeesOfMonth(month, employeeOfMonthPrize);
    assert.strictEqual(winners.length, 1);
    assert.strictEqual(winners[0].userId, "b");
    assert.strictEqual(eco.getUser("b").money, employeeOfMonthPrize(3000));
    assert.strictEqual(eco.business.awardEmployeesOfMonth(month, employeeOfMonthPrize).length, 0);
    assert.strictEqual(eco.business.recentAwards(biz.id)[0].userId, "b");
});

test("monthKey suit l'heure de Paris", () => {
    // 31 octobre 23 h 30 UTC = 1er novembre 00 h 30 à Paris
    assert.strictEqual(monthKey(Date.UTC(2026, 9, 31, 23, 30)), "2026-11");
    assert.strictEqual(monthKey(Date.UTC(2026, 9, 31, 22, 30)), "2026-10");
});

test("suppression par le propriétaire : employés, robots et stats partent avec l'entreprise", () => {
    const now = 1_000_000;
    const { eco, biz } = setup(now);
    eco.business.hire(biz.id, "w1", now);
    eco.business.buyBot("boss", "basique", now);
    eco.business.recordEmployeeWork("w1", 500, now);
    eco.business.awardEmployeesOfMonth(monthKey(now), employeeOfMonthPrize);

    assert.deepStrictEqual(
        { ...eco.business.deleteBusiness("boss"), biz: undefined },
        { biz: undefined, employees: 1, bots: 1 }
    );
    assert.strictEqual(eco.business.getBusinessByOwner("boss"), null);
    assert.strictEqual(eco.business.getEmployment("w1"), null); // l'employé est libre
    for (const table of ["employees", "business_bots", "employee_month_stats", "employee_awards"]) {
        assert.strictEqual(eco.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
    }
    assert.strictEqual(eco.business.deleteBusiness("boss"), null);
    // Le patron peut en recréer une
    assert.strictEqual(eco.business.createBusiness("boss", "Corp 2", 1000, now), "ok");
});

test("robots : chaque modèle rapporte plus, et la page tient dans Discord", () => {
    const { botsPage } = require("../slashCommands/entreprise");
    const models = Object.values(BOTS);
    models.slice(1).forEach((b, i) => {
        assert.ok(b.income > models[i].income);
        assert.ok(b.cost / b.income > models[i].cost / models[i].income); // mais moins vite rentabilisé
    });
    const { eco, biz } = setup(1_000_000);
    eco.addMoney("boss", 1e9);
    assert.strictEqual(eco.business.buyBot("boss", "autonome"), "ok");
    const page = botsPage(eco.business.getBusinessView(biz.id), 0, { action: "sell", arg: "autonome" });
    const ids = page.components.flatMap((r) => r.toJSON().components.map((c) => c.custom_id));
    for (const id of ["biz:bot:buy", "biz:bot:pick", "biz:bot:sell:autonome"]) assert.ok(ids.includes(id), id);
    assert.strictEqual(new Set(ids).size, ids.length);
    page.embeds[0].toJSON();
    assert.strictEqual(eco.business.sellBot("boss", "autonome"), BOTS.autonome.cost / 2);
    eco.close();
});

test("salaire : fixé par le patron, payé depuis le coffre puis le passif, les plus récents d'abord privés", () => {
    const t0 = 1_000_000;
    const { eco, biz } = setup(t0);
    assert.strictEqual(eco.business.setSalary("boss", -1), "invalid");
    assert.strictEqual(eco.business.setSalary("boss", 1.5), "invalid");
    assert.strictEqual(eco.business.setSalary("boss", 5_000_000_000), "ok"); // pas de maximum
    eco.business.setSalary("boss", 0);
    assert.strictEqual(eco.business.setSalary("personne", 100), "none");
    assert.deepStrictEqual(eco.business.runPayroll(t0), []); // pas de salaire : rien
    assert.strictEqual(eco.business.setSalary("boss", 10_000), "ok");

    eco.business.hire(biz.id, "ancien", t0);
    eco.business.hire(biz.id, "nouveau", t0 + 1);
    eco.business.hire(biz.id, "dernier", t0 + 2);
    eco.business.recordEmployeeWork("ancien", 8_000, t0); // coffre : 8 000
    // 1 h plus tard : passif ≈ 11 500 ; total ≈ 19 500 → un seul salaire complet... puis le 2e ? non
    const now = t0 + HOUR;
    const passive = eco.business.getBusinessView(biz.id, now).passive;
    const [r] = eco.business.runPayroll(now);
    const payable = Math.floor((8_000 + passive) / 10_000);
    assert.deepStrictEqual(r.paid, ["ancien", "nouveau", "dernier"].slice(0, payable));
    assert.deepStrictEqual(r.unpaid, ["ancien", "nouveau", "dernier"].slice(payable));
    assert.strictEqual(eco.getUser("ancien").money, 10_000);
    assert.strictEqual(eco.business.getEmployment("ancien").salaryEarned, 10_000);
    // L'argent a été pris dans le coffre d'abord, puis dans le passif
    const view = eco.business.getBusinessView(biz.id, now);
    assert.strictEqual(view.biz.vault, 0);
    assert.strictEqual(view.passive, 8_000 + passive - payable * 10_000);
});

test("historique de paye : salaires, usine et primes enregistrés, vieux éléments effacés", () => {
    const t0 = 10 * 24 * HOUR;
    const { eco, biz } = setup(t0);
    eco.business.hire(biz.id, "w", t0);
    eco.business.setSalary("boss", 1000);
    eco.business.recordEmployeeWork("w", 5000, t0);
    eco.business.logPay(biz.id, "w", "usine", 42, t0 - 31 * 24 * HOUR); // trop vieux
    eco.business.runPayroll(t0 + 1);
    eco.business.logPay(biz.id, "w", "usine", 300, t0 + 2);

    const history = eco.business.payHistory("w", t0 - 40 * 24 * HOUR);
    assert.deepStrictEqual(
        history.map((h) => [h.kind, h.amount, h.businessName]),
        [
            ["usine", 300, "Corp"],
            ["salaire", 1000, "Corp"]
        ]
    );
    const totals = eco.business.businessPayTotals(biz.id, t0);
    assert.deepStrictEqual(totals.map((t) => [t.userId, t.kind, t.total]).sort(), [
        ["w", "salaire", 1000],
        ["w", "usine", 300]
    ]);
});
