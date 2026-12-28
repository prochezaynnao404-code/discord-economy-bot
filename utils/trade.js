const { FACTORY } = require("./factory");
const { RESOURCES } = require("./complex");

/*
==================================================
ÉCHANGES ENTRE ENTREPRISES : RÈGLES
- Une entreprise met en vente un lot de caisses ou de ressources du complexe
- Le lot quitte son stock tout de suite ; il revient s'il est retiré ou expiré
- L'acheteur paie de sa poche, l'argent va au coffre du vendeur moins une taxe
- Prix encadré autour de la valeur : ni cadeau à un ami, ni arnaque
==================================================
*/

const CRATE = "caisse";
const TRADE = {
    TAX: 0.05,
    MAX_OFFERS: 5, // lots en vente par entreprise
    TTL: 48 * 60 * 60 * 1000,
    MIN_UNITS: 10,
    MAX_UNITS: 1_000_000_000,
    PRICE_MIN: 0.5, // fois la valeur
    PRICE_MAX: 3
};

const GOODS = { [CRATE]: { emoji: "📦", name: "Caisses", value: FACTORY.CRATE_PRICE }, ...RESOURCES };

const isGood = (id) => Object.hasOwn(GOODS, id);
const goodLabel = (good, units) => `${units.toLocaleString("fr-FR")} ${GOODS[good].emoji} ${GOODS[good].name}`;

// { min, max } : prix autorisé pour tout le lot
function priceRange(good, units) {
    const value = GOODS[good].value * units;
    return { min: Math.ceil(value * TRADE.PRICE_MIN), max: Math.floor(value * TRADE.PRICE_MAX) };
}

const tradeTax = (price) => Math.floor(price * TRADE.TAX);

module.exports = { CRATE, TRADE, GOODS, isGood, goodLabel, priceRange, tradeTax };
