const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { DRINKS, TIME_POTION, POTION_TARGETS, IVRESSE, currentIvresse, ivresseState } = require("../utils/bar");

const MIN = 60 * 1000;

function fresh() {
    const eco = new Economy(":memory:");
    eco.addMoney("a", 10_000_000);
    return eco;
}

test("acheter une boisson : paie, applique le bonus, puis il expire", () => {
    const eco = fresh();
    const t0 = 1_000_000;
    const r = eco.bar.buyDrink("a", "a", "biere", t0);
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(eco.getUser("a").money, 10_000_000 - DRINKS.biere.price);
    assert.strictEqual(eco.bar.drinkBoost("a", "gains", 1000, t0 + MIN), 1100);
    assert.strictEqual(eco.bar.drinkBoost("a", "xp", 1000, t0 + MIN), 1000);
    assert.strictEqual(eco.bar.drinkBoost("a", "gains", 1000, t0 + DRINKS.biere.duration + 1), 1000);
});

test("un effet plus faible ne remplace pas un plus fort", () => {
    const eco = fresh();
    eco.bar.buyDrink("a", "a", "whisky", 0);
    const r = eco.bar.buyDrink("a", "a", "soda", MIN);
    assert.strictEqual(r.effects[0].kept, "whisky");
    assert.strictEqual(eco.bar.drinkBoost("a", "gains", 1000, 2 * MIN), 1300);
    // Champagne : gains 25 % < whisky 30 % (whisky conservé), mais l'effet XP s'applique
    const c = eco.bar.buyDrink("a", "a", "champagne", 3 * MIN);
    assert.deepStrictEqual(
        c.effects.map((e) => [e.effect, e.kept]),
        [
            ["gains", "whisky"],
            ["xp", null]
        ]
    );
    assert.strictEqual(eco.bar.drinkBoost("a", "gains", 1000, 4 * MIN), 1300);
    assert.strictEqual(eco.bar.drinkBoost("a", "xp", 1000, 4 * MIN), 1250);
    // Un plus fort remplace : la bière (10 %) d'un autre joueur est remplacée par le cocktail (20 %)
    eco.bar.buyDrink("a", "b", "biere", 0);
    eco.bar.buyDrink("a", "b", "cocktail", MIN);
    assert.strictEqual(eco.bar.drinkBoost("b", "gains", 1000, 2 * MIN), 1200);
});

test("pas assez d'argent", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(eco.bar.buyDrink("a", "a", "cafe").status, "money");
    assert.throws(() => eco.bar.buyDrink("a", "a", "poison"));
});

test("ivresse : monte, redescend avec le temps, le café dessoûle, refus au maximum", () => {
    const eco = fresh();
    for (let i = 0; i < 3; i++) eco.bar.buyDrink("a", "a", "cocktail", 0);
    assert.strictEqual(eco.bar.getIvresse("a", 0), IVRESSE.MAX);
    assert.strictEqual(eco.bar.buyDrink("a", "a", "biere", 0).status, "drunk");
    assert.strictEqual(eco.bar.buyDrink("a", "a", "soda", 0).status, "ok"); // sans alcool : servi
    assert.strictEqual(eco.bar.buyDrink("a", "a", "cafe", 0).ivresse, IVRESSE.MAX - 2);
    assert.strictEqual(eco.bar.getIvresse("a", IVRESSE.DECAY * 2), IVRESSE.MAX - 4);
    assert.strictEqual(currentIvresse(3, 0, IVRESSE.DECAY * 10), 0);
    assert.strictEqual(ivresseState(0).workFail, 0);
    assert.ok(ivresseState(IVRESSE.MAX).workFail > ivresseState(2).workFail);
});

test("offrir : l'acheteur paie, le joueur reçoit l'effet", () => {
    const eco = fresh();
    assert.strictEqual(eco.bar.buyDrink("a", "b", "vin", 0).status, "ok");
    assert.strictEqual(eco.getUser("a").money, 10_000_000 - DRINKS.vin.price);
    assert.strictEqual(eco.bar.drinkBoost("b", "xp", 100, MIN), 115);
    assert.strictEqual(eco.bar.drinkBoost("a", "xp", 100, MIN), 100);
    assert.strictEqual(eco.getUser("a").drinksOffered, 1);
    assert.strictEqual(eco.getUser("b").drinks, 1);
});

test("potion du temps : efface l'attente, payée seulement si besoin", () => {
    const eco = fresh();
    const hour = 60 * MIN;
    const t0 = 100 * hour;
    // Pas d'attente en cours : rien n'est payé
    assert.strictEqual(eco.bar.drinkTimePotion("a", "work", t0).status, "ready");
    assert.strictEqual(eco.getUser("a").money, 10_000_000);

    assert.strictEqual(eco.tryCooldown("a", "lastWork", POTION_TARGETS.work.cooldown, t0), 0);
    const r = eco.bar.drinkTimePotion("a", "work", t0 + 10 * MIN);
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(r.saved, POTION_TARGETS.work.cooldown - 10 * MIN);
    assert.strictEqual(eco.getUser("a").money, 10_000_000 - TIME_POTION.price);
    assert.strictEqual(eco.tryCooldown("a", "lastWork", POTION_TARGETS.work.cooldown, t0 + 10 * MIN), 0);

    // Daily : la série est conservée
    eco.claimDaily("a", { reward: 100, streakMax: 10, cooldown: 24 * hour }, t0);
    eco.bar.drinkTimePotion("a", "daily", t0 + hour);
    const d = eco.claimDaily("a", { reward: 100, streakMax: 10, cooldown: 24 * hour }, t0 + hour);
    assert.strictEqual(d.ok, true);
    assert.strictEqual(d.streak, 2);

    // Pas assez d'argent
    const poor = new Economy(":memory:");
    poor.tryCooldown("p", "lastRob", POTION_TARGETS.rob.cooldown, t0);
    assert.strictEqual(poor.bar.drinkTimePotion("p", "rob", t0 + 1).status, "money");
    assert.throws(() => eco.bar.drinkTimePotion("a", "money", t0));
});

test("potion du temps à emporter : rangée dans l'inventaire, bue en priorité", () => {
    const eco = fresh();
    const t0 = 100 * 60 * MIN;
    assert.strictEqual(eco.bar.buyTimePotion("a"), "ok");
    assert.strictEqual(eco.itemCount("a", TIME_POTION.item), 1);
    eco.tryCooldown("a", "lastWork", POTION_TARGETS.work.cooldown, t0);
    const money = eco.getUser("a").money;
    const r = eco.bar.drinkTimePotion("a", "work", t0 + MIN);
    assert.strictEqual(r.fromInventory, true);
    assert.strictEqual(eco.getUser("a").money, money); // rien payé
    assert.strictEqual(eco.itemCount("a", TIME_POTION.item), 0);
    assert.strictEqual(new Economy(":memory:").bar.buyTimePotion("pauvre"), "money");
});
