/*
==================================================
BAR
- Les boissons donnent un bonus temporaire (gains ou XP)
- Un effet plus fort remplace le plus faible ; le même effet
  rafraîchit la durée ; un effet plus faible est ignoré
- L'alcool rend ivre : /work peut rater, et au-delà d'un seuil
  le barman refuse de servir. L'ivresse redescend avec le temps.
- La potion du temps remet à zéro l'attente d'une commande au choix
- L'argent dépensé au bar est détruit (anti-inflation)
==================================================
*/

const { ECONOMY } = require("../config");
const { HEIST } = require("./heist");

const MIN = 60 * 1000;

const DRINKS = {
    cafe: {
        emoji: "☕",
        name: "Café",
        price: 500,
        effects: { xp: 0.1 },
        duration: 30 * MIN,
        ivresse: -2,
        line: "Un petit noir bien serré. Ça réveille."
    },
    soda: {
        emoji: "🥤",
        name: "Soda",
        price: 1_000,
        effects: { gains: 0.05 },
        duration: 30 * MIN,
        ivresse: 0,
        line: "Sucré, pétillant, sans risque."
    },
    biere: {
        emoji: "🍺",
        name: "Bière",
        price: 2_500,
        effects: { gains: 0.1 },
        duration: 60 * MIN,
        ivresse: 1,
        line: "Une pression bien fraîche."
    },
    vin: {
        emoji: "🍷",
        name: "Vin rouge",
        price: 6_000,
        effects: { xp: 0.15 },
        duration: 60 * MIN,
        ivresse: 1,
        line: "Un verre de grand cru, pour l'inspiration."
    },
    cocktail: {
        emoji: "🍸",
        name: "Cocktail",
        price: 15_000,
        effects: { gains: 0.2 },
        duration: 60 * MIN,
        ivresse: 2,
        line: "La spécialité de la maison."
    },
    whisky: {
        emoji: "🥃",
        name: "Whisky",
        price: 40_000,
        effects: { gains: 0.3 },
        duration: 120 * MIN,
        ivresse: 2,
        line: "Vieilli 18 ans en fût de chêne."
    },
    energisante: {
        emoji: "⚡",
        name: "Boisson énergisante",
        price: 3_000,
        effects: { degats: 0.25 },
        duration: 60 * MIN,
        ivresse: 0,
        line: "Des ailes pour frapper le boss. Sans alcool."
    },
    rhum: {
        emoji: "🏴‍☠️",
        name: "Rhum du pirate",
        price: 12_000,
        effects: { degats: 0.5 },
        duration: 60 * MIN,
        ivresse: 2,
        line: "Ça donne du courage… et ça fait tanguer."
    },
    hydromel: {
        emoji: "🍯",
        name: "Hydromel du Viking",
        price: 50_000,
        effects: { degats: 1 },
        duration: 120 * MIN,
        ivresse: 3,
        line: "La boisson des guerriers : dégâts doublés."
    },
    champagne: {
        emoji: "🍾",
        name: "Champagne",
        price: 150_000,
        effects: { gains: 0.25, xp: 0.25 },
        duration: 180 * MIN,
        ivresse: 2,
        line: "Pour fêter ça comme il se doit."
    }
};

// Potion du temps : l'attente de la commande choisie est remise à zéro
const TIME_POTION = {
    emoji: "🧪",
    name: "Potion du temps",
    price: 100_000,
    item: "potion_temps", // identifiant dans l'inventaire (utils/items.js)
    line: "Une fiole bleutée qui fait tourner les aiguilles à l'envers."
};

// Commandes dont on peut effacer l'attente (colonne de users qui stocke le dernier usage)
const POTION_TARGETS = {
    work: { label: "/work", emoji: "💼", column: "lastWork", cooldown: ECONOMY.WORK_COOLDOWN },
    daily: { label: "/daily", emoji: "🎁", column: "lastDaily", cooldown: 24 * 60 * MIN },
    rob: { label: "/rob", emoji: "🦹", column: "lastRob", cooldown: ECONOMY.ROB_COOLDOWN },
    braquage: { label: "/braquage", emoji: "🏦", column: "lastHeist", cooldown: HEIST.COOLDOWN }
};

const EFFECT_LABELS = { gains: "💰 Gains", xp: "✨ XP", degats: "⚔️ Dégâts (boss)" };

const IVRESSE = {
    DECAY: 30 * MIN, // -1 point toutes les 30 minutes
    MAX: 6, // au-delà, plus d'alcool servi
    STATES: [
        { from: 0, label: "Sobre", emoji: "🙂", workFail: 0 },
        { from: 2, label: "Pompette", emoji: "😊", workFail: 0.15 },
        { from: 4, label: "Ivre", emoji: "🥴", workFail: 0.35 },
        { from: 6, label: "Complètement saoul", emoji: "🤢", workFail: 0.6 }
    ]
};

// Ivresse actuelle à partir de la valeur stockée et de l'heure à laquelle elle a été stockée
function currentIvresse(value, at, now = Date.now()) {
    if (value <= 0) return 0;
    return Math.max(0, value - Math.floor(Math.max(0, now - at) / IVRESSE.DECAY));
}

function ivresseState(level) {
    return [...IVRESSE.STATES].reverse().find((s) => level >= s.from);
}

// Heure à laquelle on redevient sobre
function soberAt(value, at) {
    return value > 0 ? at + value * IVRESSE.DECAY : at;
}

const percent = (value) => `+${Math.round(value * 100)} %`;

module.exports = {
    DRINKS,
    TIME_POTION,
    POTION_TARGETS,
    EFFECT_LABELS,
    IVRESSE,
    currentIvresse,
    ivresseState,
    soberAt,
    percent
};
