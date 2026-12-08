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
    },
    // Matériaux lâchés par les boss de serveur (améliorations : /boss combattre)
    boss_fer: {
        emoji: "🔩",
        name: "Ferraille de boss",
        description: "Matériau commun pour améliorer ton équipement de boss"
    },
    boss_cristal: {
        emoji: "💎",
        name: "Cristal de boss",
        description: "Matériau rare pour les améliorations de boss (niveau 5 et plus)"
    },
    boss_ame: {
        emoji: "👻",
        name: "Âme de boss",
        description: "Matériau légendaire : podium et coup fatal (améliorations niveau 15 et plus)"
    }
};

const isItem = (id) => Object.hasOwn(ITEMS, id);
const itemLabel = (id) => (isItem(id) ? `${ITEMS[id].emoji} ${ITEMS[id].name}` : id);

module.exports = { ITEMS, isItem, itemLabel };
