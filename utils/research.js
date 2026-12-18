/*
==================================================
RECHERCHE D'ENTREPRISE (/entreprise menu → Recherche)
- 6 branches de 5 niveaux, améliorations permanentes
- Le fondateur paie de sa poche (l'argent est détruit) et la
  recherche prend du temps ; une seule recherche à la fois
- Coût ×3 à chaque niveau, durée 2 h × niveau visé
==================================================
*/

const M = 1_000_000;
const HOUR = 60 * 60 * 1000;

const RESEARCH = { MAX_LEVEL: 5, COST_GROWTH: 3, DURATION: 2 * HOUR };

// effect : bonus par niveau ; complex : il faut avoir construit le complexe
const BRANCHES = {
    gestion: { emoji: "💼", name: "Gestion", effect: 0.1, base: 25 * M, about: "revenu passif" },
    robots: { emoji: "🤖", name: "Robotique avancée", effect: 0.15, base: 50 * M, about: "revenu des robots" },
    usine: { emoji: "🏭", name: "Automatisation", effect: 0.1, base: 50 * M, about: "production de l'usine" },
    logistique: {
        emoji: "🚚",
        name: "Logistique",
        effect: 0.1,
        base: 100 * M,
        about: "plafond de livraison de l'usine"
    },
    chaine: {
        emoji: "⚙️",
        name: "Chaîne optimisée",
        effect: 0.1,
        base: 200 * M,
        complex: true,
        about: "vitesse du complexe"
    },
    export: {
        emoji: "🚢",
        name: "Export",
        effect: 0.15,
        base: 200 * M,
        complex: true,
        about: "expéditions du complexe par jour"
    }
};

const isBranch = (id) => Object.hasOwn(BRANCHES, id);

// Coût pour passer du niveau `level` au suivant (null au max)
function researchCost(branch, level) {
    if (level >= RESEARCH.MAX_LEVEL) return null;
    return BRANCHES[branch].base * RESEARCH.COST_GROWTH ** level;
}

const researchDuration = (level) => RESEARCH.DURATION * (level + 1);

// Multiplicateur d'une branche : 1 + niveau × effet
const researchBonus = (levels, branch) => 1 + (levels?.[branch] || 0) * BRANCHES[branch].effect;

const effectText = (branch, level = 1) =>
    `+${Math.round(BRANCHES[branch].effect * level * 100)} % de ${BRANCHES[branch].about}`;

module.exports = { RESEARCH, BRANCHES, isBranch, researchCost, researchDuration, researchBonus, effectText };
