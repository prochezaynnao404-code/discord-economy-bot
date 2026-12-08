const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const bs = require("../utils/bossRules");

const SEC = 1000;
const MIN = 60 * SEC;
const fixed = (...values) => {
    let i = 0;
    return () => values[i++ % values.length];
};
const gear0 = { arme: 0, precision: 0, endurance: 0, mercenaires: 0 };

function spawn(eco, opts = {}, now = 0) {
    return eco.boss.spawn(
        {
            guildId: "g",
            channelId: "c",
            bossKey: "golem",
            hp: 5_000,
            reward: 10_000,
            spawnedBy: "admin",
            duration: 24 * 60 * MIN,
            ...opts
        },
        now
    ).id;
}

test("boss : dégâts d'un clic (arme, boisson, critique, ivresse)", () => {
    // rng : pas raté (0.99), pas de critique (0.99)
    assert.deepStrictEqual(bs.rollClick({ gear: gear0 }, fixed(0.99, 0.99)), { damage: 10, miss: false, crit: false });
    assert.strictEqual(
        bs.rollClick({ gear: { ...gear0, arme: 5 } }, fixed(0.99, 0.99)).damage,
        bs.UPGRADES.arme.effect(5)
    );
    assert.strictEqual(bs.rollClick({ gear: gear0, drinkBoost: (n) => n * 2 }, fixed(0.99, 0.99)).damage, 20);
    const crit = bs.rollClick({ gear: gear0 }, fixed(0.99, 0));
    assert.deepStrictEqual(crit, { damage: 20, miss: false, crit: true });
    assert.strictEqual(bs.rollClick({ gear: gear0, ivresse: 6 }, fixed(0.1, 0.99)).miss, true);
    assert.strictEqual(bs.rollClick({ gear: gear0, ivresse: 0 }, fixed(0, 0.99)).miss, false);
});

test("boss : les améliorations progressent et coûtent de plus en plus", () => {
    for (const u of Object.values(bs.UPGRADES)) {
        for (let l = 1; l <= u.max; l++) {
            assert.ok(u.effect(l) > u.effect(l - 1));
            if (l > 1) assert.ok(u.cost(l).money > u.cost(l - 1).money);
        }
    }
    assert.deepStrictEqual(bs.materialCost(1), { fer: 4, cristal: 0, ame: 0 });
    assert.deepStrictEqual(bs.materialCost(5), { fer: 20, cristal: 2, ame: 0 });
    assert.deepStrictEqual(bs.materialCost(16), { fer: 64, cristal: 24, ame: 2 });
});

test("boss : endurance qui remonte avec le temps", () => {
    const R = bs.CONFIG.STAMINA_REGEN;
    assert.deepStrictEqual(bs.staminaNow(10, 0, 100, R * 3 + 5), { stamina: 13, staminaAt: R * 3 });
    assert.deepStrictEqual(bs.staminaNow(99, 0, 100, R * 50), { stamina: 100, staminaAt: R * 50 });
});

test("boss : butin d'un clic", () => {
    assert.deepStrictEqual(
        bs.rollLoot(() => 0.005),
        { cristal: 1 }
    );
    assert.deepStrictEqual(
        bs.rollLoot(() => 0.03),
        { fer: 1 }
    );
    assert.deepStrictEqual(
        bs.rollLoot(() => 0.07),
        { fer: 2 }
    );
    assert.deepStrictEqual(
        bs.rollLoot(() => 0.5),
        {}
    );
});

test("boss : récompenses en argent au prorata, bonus du coup fatal", () => {
    const hits = [
        { userId: "a", damage: 600 },
        { userId: "b", damage: 300 },
        { userId: "c", damage: 100 },
        { userId: "d", damage: 0 }
    ];
    const win = bs.computeRewards(1_000_000, hits, { victory: true, killerId: "c" });
    assert.deepStrictEqual(win, { a: 540_000, b: 270_000, c: 190_000 });
    const lose = bs.computeRewards(1_000_000, hits, { victory: false });
    assert.strictEqual(
        Object.values(lose).reduce((s, v) => s + v, 0),
        250_000
    );
    assert.deepStrictEqual(bs.computeRewards(1_000, [], { victory: true }), {});
});

test("boss : matériaux de fin de combat (âmes pour le podium et le coup fatal)", () => {
    const hits = [
        { userId: "a", damage: 600 },
        { userId: "b", damage: 300 },
        { userId: "c", damage: 50 },
        { userId: "d", damage: 50 }
    ];
    const win = bs.computeMaterialRewards(hits, { victory: true, killerId: "d" });
    assert.deepStrictEqual(win.a, { fer: 95, cristal: 15, ame: 1 });
    assert.strictEqual(win.c.ame, 1);
    assert.strictEqual(win.d.ame, 1); // hors podium mais coup fatal
    const lose = bs.computeMaterialRewards(hits, { victory: false });
    assert.deepStrictEqual(lose.a, { fer: 47, cristal: 7, ame: 0 });
});

test("boss : clics, endurance, butin et mort du boss", () => {
    const eco = new Economy(":memory:");
    const id = spawn(eco, { hp: 25 });
    const r1 = eco.boss.click(id, "a", 10, { fer: 2 }, 0);
    assert.strictEqual(r1.status, "ok");
    assert.strictEqual(r1.gear.stamina, 99);
    assert.strictEqual(eco.boss.materials("a").fer, 2);
    assert.strictEqual(eco.boss.getHit(id, "a").hits, 1);

    const last = eco.boss.click(id, "b", 9_999, {}, SEC);
    assert.strictEqual(last.dealt, 15);
    assert.ok(last.killed);
    assert.strictEqual(eco.boss.get(id).killerId, "b");
    assert.strictEqual(eco.boss.click(id, "a", 10, {}, 2 * SEC).status, "over");
    assert.strictEqual(eco.getUser("b").bossKills, 1);
    eco.close();
});

test("boss : sans endurance on ne frappe plus", () => {
    const eco = new Economy(":memory:");
    const id = spawn(eco, { hp: 1_000_000 });
    for (let i = 0; i < 100; i++) assert.strictEqual(eco.boss.click(id, "a", 1, {}, 0).status, "ok");
    assert.strictEqual(eco.boss.click(id, "a", 1, {}, 0).status, "tired");
    assert.strictEqual(eco.boss.click(id, "a", 1, {}, bs.CONFIG.STAMINA_REGEN).status, "ok");
    eco.close();
});

test("boss : amélioration payée en argent et en matériaux", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(eco.boss.upgrade("a", "arme"), "money");
    eco.addMoney("a", 1_000_000);
    assert.strictEqual(eco.boss.upgrade("a", "arme"), "materials");
    eco.boss.giveMaterials("a", { fer: 10 });
    assert.strictEqual(eco.boss.upgrade("a", "arme"), "ok");
    assert.strictEqual(eco.boss.getGear("a").arme, 1);
    assert.strictEqual(eco.boss.materials("a").fer, 6);
    assert.strictEqual(eco.getUser("a").money, 1_000_000 - bs.UPGRADES.arme.cost(1).money);
    // L'endurance max monte, la barre aussi
    eco.boss.giveMaterials("a", { fer: 4 });
    assert.strictEqual(eco.boss.upgrade("a", "endurance"), "ok");
    assert.strictEqual(eco.boss.getGear("a").maxStamina, 125);
    assert.strictEqual(eco.boss.getGear("a").stamina, 125);
    eco.close();
});

test("boss : mercenaires sans compter de clic, paiement unique, fuite", () => {
    const eco = new Economy(":memory:");
    const id = spawn(eco, { duration: MIN });
    eco.boss.click(id, "a", 10, {}, 0);
    const merc = eco.boss.addDamage(id, "a", 500, SEC, { click: false });
    assert.strictEqual(merc.dealt, 500);
    assert.strictEqual(eco.boss.getHit(id, "a").hits, 1);
    assert.strictEqual(eco.boss.getHit(id, "a").lastHit, 0);
    assert.strictEqual(eco.boss.recentFighters(id, 0).length, 1);

    assert.strictEqual(eco.boss.expired(MIN).length, 1);
    assert.ok(eco.boss.close(id, "enfui"));
    assert.strictEqual(eco.boss.unpaid().length, 1);
    assert.ok(eco.boss.payRewards(id, { a: 2_500 }, { a: { fer: 3, cristal: 1, ame: 0 } }));
    assert.strictEqual(eco.boss.payRewards(id, { a: 2_500 }), false);
    assert.strictEqual(eco.getUser("a").money, 2_500);
    assert.deepStrictEqual(eco.boss.materials("a"), { fer: 3, cristal: 1, ame: 0 });
    eco.close();
});

test("boss : les boissons « dégâts » passent par le bar", () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", 1_000_000);
    assert.strictEqual(eco.bar.buyDrink("a", "a", "hydromel", 0).status, "ok");
    assert.strictEqual(eco.bar.drinkBoost("a", "degats", 1_000, MIN), 2_000);
    assert.strictEqual(eco.bar.drinkBoost("a", "gains", 1_000, MIN), 1_000);
    eco.close();
});
