const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { BUSINESS, HOUR, businessStats } = require("../utils/business");
const { BRANCHES, RESEARCH, researchCost, researchDuration, researchBonus } = require("../utils/research");
const { RINGS, divorceFee, jointTax } = require("../utils/marriage");
const { computeWealthTax, runWealthTax } = require("../utils/tax");
const { syncTitles } = require("../utils/titles");

const T0 = 1_000_000;
const DAY = 24 * HOUR;

function setup(now = T0) {
    const eco = new Economy(":memory:");
    eco.addMoney("boss", 10_000_000_000);
    assert.strictEqual(eco.business.createBusiness("boss", "Corp", 1000, now), "ok");
    return { eco, biz: eco.business.getBusinessByOwner("boss") };
}

// ---------- Recherche ----------

test("recherche : coût ×3 par niveau, durée croissante, bonus par niveau", () => {
    assert.strictEqual(researchCost("gestion", 0), BRANCHES.gestion.base);
    assert.strictEqual(researchCost("gestion", 2), BRANCHES.gestion.base * 9);
    assert.strictEqual(researchCost("gestion", RESEARCH.MAX_LEVEL), null);
    assert.ok(researchDuration(3) > researchDuration(0));
    assert.strictEqual(researchBonus({ gestion: 3 }, "gestion"), 1 + 3 * BRANCHES.gestion.effect);
    assert.strictEqual(researchBonus({}, "usine"), 1);
});

test("recherche : une à la fois, payée, terminée après la durée", () => {
    const { eco, biz } = setup();
    assert.strictEqual(eco.research.start("nobody", "gestion", T0).status, "none");
    const before = eco.getUser("boss").money;
    const r = eco.research.start("boss", "gestion", T0);
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(eco.getUser("boss").money, before - BRANCHES.gestion.base);
    assert.strictEqual(eco.research.start("boss", "robots", T0).status, "busy");
    assert.strictEqual(eco.research.levels(biz.id, r.endsAt - 1).gestion, 0);
    assert.strictEqual(eco.research.levels(biz.id, r.endsAt).gestion, 1);
    assert.strictEqual(eco.research.view(biz.id, r.endsAt).active, null);
    // Branches du complexe verrouillées sans complexe
    assert.strictEqual(eco.research.start("boss", "chaine", r.endsAt).status, "locked");
    eco.takeMoney("boss", eco.getUser("boss").money);
    assert.strictEqual(eco.research.start("boss", "robots", r.endsAt).status, "money");
});

test("recherche : niveau max", () => {
    const { eco, biz } = setup();
    let now = T0;
    for (let i = 0; i < RESEARCH.MAX_LEVEL; i++) {
        const r = eco.research.start("boss", "gestion", now);
        assert.strictEqual(r.status, "ok", `niveau ${i + 1}`);
        now = r.endsAt;
    }
    assert.strictEqual(eco.research.levels(biz.id, now).gestion, RESEARCH.MAX_LEVEL);
    assert.strictEqual(eco.research.start("boss", "gestion", now).status, "max");
});

test("recherche : gestion et robotique augmentent le revenu passif", () => {
    const biz = { marketing: 0, coffre: 0, bureaux: 0, automatisation: 0 };
    const base = businessStats(biz, { basique: 2 });
    const boosted = businessStats(biz, { basique: 2 }, 0, 0, { gestion: 2, robots: 1 });
    assert.strictEqual(boosted.botIncome, Math.floor(base.botIncome * 1.15));
    assert.ok(Math.abs(boosted.multiplier - base.multiplier * 1.2) < 1e-9);
    assert.ok(boosted.hourly > base.hourly);

    const { eco, biz: b } = setup();
    const r = eco.research.start("boss", "gestion", T0);
    const view = eco.business.getBusinessView(b.id, r.endsAt);
    assert.strictEqual(view.stats.hourly, Math.floor(BUSINESS.BASE_INCOME * (1 + BRANCHES.gestion.effect)));
});

test("recherche : l'automatisation accélère l'usine, la logistique relève le plafond", () => {
    const { eco, biz } = setup();
    const f0 = eco.factory.getFactory(biz.id, T0);
    let r = eco.research.start("boss", "usine", T0);
    const f1 = eco.factory.getFactory(biz.id, r.endsAt);
    assert.ok(Math.abs(f1.steady.perClick - f0.steady.perClick * (1 + BRANCHES.usine.effect)) < 1e-9);
    r = eco.research.start("boss", "logistique", r.endsAt);
    const f2 = eco.factory.getFactory(biz.id, r.endsAt);
    assert.strictEqual(f2.sale.cap, Math.floor(f1.sale.cap * (1 + BRANCHES.logistique.effect)));
});

// ---------- Mariage ----------

test("mariage : la bague n'est payée qu'au oui, un seul mariage à la fois", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(eco.marriage.marry("a", "a", "or"), "self");
    assert.strictEqual(eco.marriage.marry("a", "b", "or"), "money");
    eco.addMoney("a", RINGS.or.price);
    assert.strictEqual(eco.marriage.marry("a", "b", "or", T0), "ok");
    assert.strictEqual(eco.getUser("a").money, 0);
    assert.strictEqual(eco.marriage.get("b").partner, "a");
    assert.strictEqual(eco.marriage.get("a").partner, "b");
    eco.addMoney("c", RINGS.or.price);
    assert.strictEqual(eco.marriage.marry("c", "b", "or"), "married");
    assert.strictEqual(eco.marriage.marry("b", "c", "or"), "married");
});

test("mariage : compte joint, divorce payant et partage en banque", () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", RINGS.diamant.price + 1_000_000);
    eco.marriage.marry("a", "b", "diamant", T0);
    assert.strictEqual(eco.marriage.deposit("a", 2_000_000).status, "money");
    assert.strictEqual(eco.marriage.deposit("a", 1_000_000).joint, 1_000_000);
    assert.strictEqual(eco.marriage.withdraw("b", 300_000).amount, 300_000);
    assert.strictEqual(eco.getUser("b").money, 300_000);
    assert.strictEqual(eco.marriage.withdraw("b").amount, 700_000); // tout
    assert.strictEqual(eco.marriage.withdraw("b").status, "empty");
    assert.strictEqual(eco.marriage.deposit("z", 1).status, "single");

    eco.marriage.deposit("b", 1_000_000);
    assert.strictEqual(eco.marriage.divorce("a").status, "money");
    eco.addMoney("a", divorceFee("diamant"));
    const r = eco.marriage.divorce("a");
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(r.share, 500_000);
    assert.strictEqual(eco.getUser("a").bank, 500_000);
    assert.strictEqual(eco.getUser("b").bank, 500_000);
    assert.strictEqual(eco.marriage.get("a"), null);
    assert.strictEqual(eco.marriage.get("b"), null);
});

test("mariage : le compte joint paie l'impôt sur la fortune", async () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", RINGS.argent.price + 50_000_000);
    eco.marriage.marry("a", "b", "argent", T0);
    eco.marriage.deposit("a", 50_000_000);
    const expected = jointTax(50_000_000, (w) => computeWealthTax(w).total);
    assert.strictEqual(expected, 2 * computeWealthTax(25_000_000).total);
    const client = { users: { fetch: async () => null } };
    const result = await runWealthTax(client, eco, T0);
    assert.deepStrictEqual(result.joint, [{ a: "a", b: "b", amount: expected, joint: 50_000_000 }]);
    assert.strictEqual(eco.marriage.get("a").joint, 50_000_000 - expected);
});

test("mariage : titres", () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", RINGS.argent.price);
    eco.marriage.marry("a", "b", "argent", Date.now() - 31 * DAY);
    const ids = syncTitles(eco, "b").map((t) => t.id);
    assert.ok(ids.includes("jeunesmaries"));
    assert.ok(ids.includes("noces"));
    assert.ok(!ids.includes("ameternelle"));
});
