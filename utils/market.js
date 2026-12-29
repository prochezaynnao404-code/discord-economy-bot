/*
==================================================
MARCHÉ ENTRE JOUEURS
- On met en vente un titre de la boutique, un titre gagné aux enchères ou un objet de l'inventaire
- L'objet est retiré au vendeur dès la mise en vente (rendu s'il retire l'annonce)
- À l'achat, une taxe est détruite (anti-inflation), le reste va au vendeur
- Les titres gagnés par des exploits ne se vendent pas
==================================================
*/

const { TITLE_BY_ID, titleLabel } = require("./titles");
const { isItem, itemLabel } = require("./items");

const MARKET = {
    TAX: 0.05, // 5 % du prix détruit à chaque vente
    MAX_LISTINGS: 10, // annonces actives par joueur
    MIN_PRICE: 100,
    MAX_PRICE: 10_000_000_000
};

// Titres de la boutique et lots uniques des enchères (Pharaon, Tsar…)
const isTradableTitle = (id) => TITLE_BY_ID[id]?.category === "boutique" || !!TITLE_BY_ID[id]?.auction;

function isTradable(kind, ref) {
    if (kind === "title") return isTradableTitle(ref);
    if (kind === "item") return isItem(ref);
    return false;
}

function listingLabel(kind, ref) {
    if (kind === "title") return `🏷️ Titre ${TITLE_BY_ID[ref] ? titleLabel(TITLE_BY_ID[ref]) : ref}`;
    return itemLabel(ref);
}

// Libellé sans markdown (menus et suggestions Discord)
const plainLabel = (kind, ref) => listingLabel(kind, ref).replaceAll("**", "");

const marketTax = (price) => Math.floor(price * MARKET.TAX);

module.exports = { MARKET, isTradable, isTradableTitle, listingLabel, plainLabel, marketTax };
