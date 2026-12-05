const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { MARKET, marketTax } = require("../utils/market");

function fresh() {
    const eco = new Economy(":memory:");
    eco.addMoney("vendeur", 1_000_000);
    eco.addMoney("acheteur", 1_000_000);
    return eco;
}

test("marché : vendre un titre de la boutique, taxe détruite, le titre change de main", () => {
    const eco = fresh();
    eco.unlockTitles("vendeur", ["baron", "pipelette"].filter(Boolean), 0);
    eco.equipTitle("vendeur", "baron");
    // Seuls les titres de la boutique se vendent
    assert.deepStrictEqual(
        eco.market.sellables("vendeur").map((s) => s.ref),
        ["baron"]
    );
    assert.strictEqual(eco.market.createListing("vendeur", "title", "pipelette", 1000).status, "invalid");
    assert.strictEqual(eco.market.createListing("vendeur", "title", "baron", 1).status, "price");

    const { status, id } = eco.market.createListing("vendeur", "title", "baron", 500_000);
    assert.strictEqual(status, "ok");
    // Mis de côté : retiré au vendeur et déséquipé
    assert.strictEqual(eco.hasTitle("vendeur", "baron"), false);
    assert.strictEqual(eco.getUser("vendeur").title, null);
    assert.strictEqual(eco.market.createListing("vendeur", "title", "baron", 500_000).status, "notowned");

    assert.strictEqual(eco.market.buy("vendeur", id).status, "self");
    const r = eco.market.buy("acheteur", id);
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(r.tax, marketTax(500_000));
    assert.strictEqual(eco.getUser("acheteur").money, 500_000);
    assert.strictEqual(eco.getUser("vendeur").money, 1_000_000 + 500_000 - r.tax);
    assert.ok(eco.hasTitle("acheteur", "baron"));
    assert.strictEqual(eco.market.buy("acheteur", id).status, "gone");
    assert.strictEqual(eco.market.recentSales(1)[0].price, 500_000);
});

test("marché : objets, retrait d'annonce, limites", () => {
    const eco = fresh();
    eco.addItem("vendeur", "potion_temps", 2);
    const { id } = eco.market.createListing("vendeur", "item", "potion_temps", 150_000);
    assert.strictEqual(eco.itemCount("vendeur", "potion_temps"), 1);
    assert.strictEqual(eco.market.cancel("acheteur", id).status, "notyours");
    assert.strictEqual(eco.market.cancel("vendeur", id).status, "ok");
    assert.strictEqual(eco.itemCount("vendeur", "potion_temps"), 2);

    const pricey = eco.market.createListing("vendeur", "item", "potion_temps", 2_000_000).id;
    assert.strictEqual(eco.market.buy("acheteur", pricey).status, "money");
    assert.strictEqual(eco.itemCount("vendeur", "potion_temps"), 1);

    // Titre déjà possédé : achat refusé
    eco.unlockTitles("vendeur", ["comte"], 0);
    eco.unlockTitles("acheteur", ["comte"], 0);
    const t = eco.market.createListing("vendeur", "title", "comte", 1000).id;
    assert.strictEqual(eco.market.buy("acheteur", t).status, "owned");

    eco.addItem("vendeur", "potion_temps", MARKET.MAX_LISTINGS);
    while (eco.market.listingsOf("vendeur").length < MARKET.MAX_LISTINGS) {
        eco.market.createListing("vendeur", "item", "potion_temps", 1000);
    }
    assert.strictEqual(eco.market.createListing("vendeur", "item", "potion_temps", 1000).status, "max");
    assert.strictEqual(eco.market.createListing("vendeur", "item", "inconnu", 1000).status, "invalid");
});
