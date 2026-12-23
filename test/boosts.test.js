const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { EVERYONE } = require("../utils/db/boosts");
const { luckyDraw } = require("../utils/luck");
const rules = require("../utils/bossRules");

const HOUR = 3_600_000;

test("boosts : personnel + global, expiration et retrait", () => {
    const eco = new Economy(":memory:");
    const now = 1_000_000;
    eco.boosts.give("u1", "gains", 0.5, HOUR, "owner", now);
    eco.boosts.give(EVERYONE, "gains", 0.25, 2 * HOUR, "owner", now);
    assert.strictEqual(eco.boosts.total("u1", "gains", now), 0.75);
    assert.strictEqual(eco.boosts.total("u2", "gains", now), 0.25);
    assert.strictEqual(eco.boosts.total("u1", "xp", now), 0);
    assert.strictEqual(eco.boosts.active("u1", now).length, 2);

    // Après 1 h, seul le boost global reste
    assert.strictEqual(eco.boosts.total("u1", "gains", now + HOUR + 1), 0.25);

    // Un nouveau boost du même type remplace l'ancien
    eco.boosts.give("u1", "gains", 1, HOUR, "owner", now);
    assert.strictEqual(eco.boosts.total("u1", "gains", now), 1.25);

    assert.strictEqual(eco.boosts.remove(EVERYONE), 1);
    assert.strictEqual(eco.boosts.total("u2", "gains", now), 0);
    assert.strictEqual(eco.boosts.remove("u1", "xp"), 0);
});

test("boosts : chance plafonnée à 100 %", () => {
    const eco = new Economy(":memory:");
    const b = eco.boosts.give("u1", "chance", 5, HOUR, "owner", 0);
    assert.strictEqual(b.value, 1);
    eco.boosts.give(EVERYONE, "chance", 0.5, HOUR, "owner", 0);
    assert.strictEqual(eco.boosts.total("u1", "chance", 0), 1);
    assert.throws(() => eco.boosts.give("u1", "vitesse", 1, HOUR));
});

test("boosts : s'ajoutent aux boissons du bar pour l'argent, l'XP et les dégâts", () => {
    const eco = new Economy(":memory:");
    eco.ensureUser("u1");
    assert.strictEqual(eco.bar.drinkBoost("u1", "gains", 100), 100);
    eco.boosts.give("u1", "gains", 0.5, HOUR);
    eco.boosts.give("u1", "degats", 1, HOUR);
    assert.strictEqual(eco.bar.drinkBoost("u1", "gains", 100), 150);
    assert.strictEqual(eco.bar.drinkBoost("u1", "degats", 100), 200);
    eco.addMoney("u1", 100_000);
    assert.strictEqual(eco.bar.buyDrink("u1", "u1", "biere").status, "ok"); // +10 % d'argent
    assert.strictEqual(eco.bar.drinkBoost("u1", "gains", 100), 160);
});

test("chance : relance un tirage perdu", () => {
    let n = 0;
    const draw = () => ++n; // 1er tirage perdant (1), 2e gagnant (2)
    const isWin = (x) => x === 2;
    assert.strictEqual(
        luckyDraw(0, draw, isWin, () => 0),
        1
    );
    n = 0;
    assert.strictEqual(
        luckyDraw(0.5, draw, isWin, () => 0.4),
        2
    );
    n = 0;
    assert.strictEqual(
        luckyDraw(0.5, draw, isWin, () => 0.6),
        1
    );
    n = 1;
    assert.strictEqual(
        luckyDraw(1, draw, isWin, () => 0),
        2
    ); // déjà gagné : pas de relance
    assert.strictEqual(n, 2);
});

test("chance : plus de critiques et de butin au boss", () => {
    const gear = { arme: 0, precision: 0, endurance: 0, mercenaires: 0 };
    const base = rules.UPGRADES.precision.effect(0);
    const roll = (luck, r) =>
        rules.rollClick(
            { gear, luck },
            (() => {
                const seq = [0.99, r];
                return () => seq.shift();
            })()
        );
    const r = base * 1.5; // au-dessus de la chance normale, en dessous avec +100 %
    if (base > 0) {
        assert.strictEqual(roll(0, r).crit, false);
        assert.strictEqual(roll(1, r).crit, true);
    }
    assert.deepStrictEqual(
        rules.rollLoot(() => 0.015, 0),
        { fer: 1 }
    );
    assert.deepStrictEqual(
        rules.rollLoot(() => 0.015, 1),
        { cristal: 1 }
    );
});

test("boosts : usine du fondateur, seulement pendant le boost", () => {
    const { FACTORY } = require("../utils/factory");
    assert.ok(FACTORY.OFFLINE_MS >= 2 * HOUR);
    const eco = new Economy(":memory:");
    const T0 = 10 * HOUR;
    eco.addMoney("boss", 10_000);
    eco.business.createBusiness("boss", "Corp", 1000, T0);
    const { id } = eco.business.getBusinessByOwner("boss");
    eco.db.prepare("INSERT INTO factory_machines (businessId, type, amount) VALUES (?, 'bras', 10)").run(id);
    eco.factory.produce(id, "boss", 1, 1, T0); // crée l'usine à T0
    const base = eco.factory.getFactory(id, T0);
    assert.strictEqual(base.ownerBoost, 0);

    // +100 % pendant 1 h, donné 30 min après : rien de rétroactif
    eco.boosts.give("boss", "usine", 1, HOUR, "owner", T0 + HOUR / 2);
    const during = eco.factory.getFactory(id, T0 + HOUR);
    assert.strictEqual(during.ownerBoost, 1);
    assert.strictEqual(during.perSecond, base.perSecond * 2);
    assert.strictEqual(during.perClick, base.perClick * 2);
    assert.strictEqual(during.steady.perSecond, base.perSecond);
    const after = eco.factory.getFactory(id, T0 + 2 * HOUR);
    assert.strictEqual(after.crates, base.crates + base.perSecond * (7200 + 3600));
    assert.strictEqual(after.perSecond, base.perSecond);

    // Le boost global compte aussi, plafonné avec le boost personnel
    eco.boosts.give(EVERYONE, "usine", 10, HOUR, "owner", T0);
    eco.boosts.give("boss", "usine", 10, HOUR, "owner", T0);
    assert.strictEqual(eco.factory.getFactory(id, T0 + 1).ownerBoost, 10);
});
