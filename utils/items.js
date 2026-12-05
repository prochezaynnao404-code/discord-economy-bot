/*
==================================================
OBJETS D'INVENTAIRE
Rangés dans la table inventory (userId, item, amount).
Ils peuvent être revendus aux autres joueurs sur /marche.
==================================================
*/

const ITEMS = {
    potion_temps: {
        emoji: "🧪",
        name: "Potion du temps",
        description: "Remet à zéro l'attente d'une commande : /bar potion"
    }
};

const isItem = (id) => Object.hasOwn(ITEMS, id);
const itemLabel = (id) => (isItem(id) ? `${ITEMS[id].emoji} ${ITEMS[id].name}` : id);

module.exports = { ITEMS, isItem, itemLabel };
