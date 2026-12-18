/*
==================================================
PERSONNALISATION (/style)
- Fonds de carte de profil : achetés une fois, gardés pour toujours
  (certains ne s'obtiennent qu'aux enchères)
- Couleur du profil : remplace la couleur du niveau (anneau, barre d'XP…)
- Rôle coloré : loué à la semaine, retiré automatiquement à l'échéance
- L'argent dépensé est détruit
==================================================
*/

const M = 1_000_000;

// colors : [haut-gauche, bas-droite, détails] ; pattern : motif dessiné par la carte de profil
const BACKGROUNDS = {
    nuit: {
        emoji: "🌌",
        name: "Nuit étoilée",
        price: 2 * M,
        colors: ["#0b1033", "#1b2a6b", "#ffffff"],
        pattern: "stars"
    },
    aurore: {
        emoji: "🌠",
        name: "Aurore boréale",
        price: 5 * M,
        colors: ["#04202a", "#2a0d45", "#3ef0a4"],
        pattern: "waves"
    },
    coucher: {
        emoji: "🌅",
        name: "Coucher de soleil",
        price: 5 * M,
        colors: ["#3a0d2e", "#f2784b", "#ffd166"],
        pattern: "sun"
    },
    abysses: {
        emoji: "🌊",
        name: "Abysses",
        price: 10 * M,
        colors: ["#021526", "#03506f", "#4fd1ff"],
        pattern: "waves"
    },
    neon: { emoji: "🕹️", name: "Néon", price: 20 * M, colors: ["#12002b", "#2b0046", "#ff2fd6"], pattern: "grid" },
    lingots: {
        emoji: "🪙",
        name: "Lingots d'or",
        price: 100 * M,
        colors: ["#2b1d05", "#6b4a0b", "#f7c948"],
        pattern: "stripes"
    },

    // Exclusifs : uniquement aux enchères
    cosmos: { emoji: "🪐", name: "Cosmos", auction: true, colors: ["#05010f", "#251050", "#c9a7ff"], pattern: "stars" },
    diamant: {
        emoji: "💎",
        name: "Diamant",
        auction: true,
        colors: ["#06202b", "#1d5c74", "#bff4ff"],
        pattern: "facets"
    },
    pourpre: {
        emoji: "👑",
        name: "Pourpre royal",
        auction: true,
        colors: ["#22031f", "#5c0f4a", "#f7c948"],
        pattern: "stripes"
    },
    volcan: { emoji: "🌋", name: "Volcan", auction: true, colors: ["#120302", "#5c1206", "#ff7a1a"], pattern: "sun" }
};

// Couleur du profil (et du rôle loué)
const COLORS = {
    rubis: { emoji: "❤️", name: "Rubis", hex: "#e0115f" },
    corail: { emoji: "🧡", name: "Corail", hex: "#ff7f50" },
    soleil: { emoji: "💛", name: "Soleil", hex: "#f1c40f" },
    emeraude: { emoji: "💚", name: "Émeraude", hex: "#2ecc71" },
    glace: { emoji: "🩵", name: "Glace", hex: "#7fdbff" },
    saphir: { emoji: "💙", name: "Saphir", hex: "#2f6fed" },
    amethyste: { emoji: "💜", name: "Améthyste", hex: "#9b59b6" },
    platine: { emoji: "🤍", name: "Platine", hex: "#e5e4e2" }
};

const STYLE = {
    COLOR_PRICE: 500_000, // couleur du profil, achetée une fois
    ROLE_WEEK_PRICE: 1_000_000, // rôle coloré : prix par semaine
    ROLE_WEEK: 7 * 24 * 60 * 60 * 1000,
    ROLE_MAX_WEEKS: 4 // durée maximale réservée d'avance
};

const isBackground = (id) => Object.hasOwn(BACKGROUNDS, id);
const isColor = (id) => Object.hasOwn(COLORS, id);
const shopBackgrounds = () => Object.entries(BACKGROUNDS).filter(([, b]) => !b.auction);

module.exports = { BACKGROUNDS, COLORS, STYLE, isBackground, isColor, shopBackgrounds };
