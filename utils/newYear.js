const { zonedToUtc } = require("./tax");

/*
==================================================
NOUVEL AN : RÈGLES (sans Discord ni base de données)
- Du 31 décembre au 6 janvier (heure de Paris), des étrennes
  par jour avec /nouvelan etrennes ; un jour raté est perdu
- Les gains suivent le bonus de niveau, comme le daily, et
  une petite chance de tomber sur un grand millésime (×3)
- Les 7 étrennes d'une même édition donnent un bonus
- À minuit pile le 1er janvier : annonce dans le salon des
  événements, avec un bouton « Trinquer » (une fois par personne)
- Confettis : monnaie de la fête (étrennes, toast, feux d'artifice,
  résolutions), à dépenser à la boutique avant le 7 janvier
- Résolutions : un objectif à la fois, chacun une fois par édition
- Tombola : tickets en argent, un seul gagnant tiré le 7 janvier à 0 h
- Pendant la fête, les feux d'artifice s'ajoutent aux
  événements aléatoires (utils/randomEvents.js)
L'édition porte l'année qui commence : le 31 décembre 2026
fait partie de l'édition 2027.
==================================================
*/

const TIME_ZONE = "Europe/Paris";

const NEW_YEAR = {
    DAYS: 7, // 31 décembre → 6 janvier
    VINTAGE_CHANCE: 0.08, // grand millésime : gains ×3
    VINTAGE_MULTIPLIER: 3,
    FULL_BONUS: 250_000, // 7/7 étrennes, versé avec les dernières
    TOAST_DAY: 2, // on trinque le 1er janvier
    TOAST_XP: 500,
    COUNTDOWN: 10 * 60 * 1000 // annonce « plus que 10 minutes »
};

// Confettis gagnés
const CONFETTI = { gift: 10, full: 30, toast: 20, artifice: 3, resolution: 25 };

const HOUR = 60 * 60 * 1000;

// Boutique : `boost` (effets de /boost) ou `surprise` (argent, [min, max])
const SHOP = {
    gains: {
        emoji: "💰",
        name: "Élan de richesse",
        price: 30,
        boost: { effect: "gains", value: 0.5, duration: 2 * HOUR }
    },
    xp: { emoji: "✨", name: "Élan d'expérience", price: 25, boost: { effect: "xp", value: 0.5, duration: 2 * HOUR } },
    chance: { emoji: "🍀", name: "Trèfle de l'An", price: 40, boost: { effect: "chance", value: 0.2, duration: HOUR } },
    surprise: { emoji: "🎁", name: "Pochette surprise", price: 20, surprise: [10_000, 80_000] }
};

// column : compteur de la table users ; la progression part de sa valeur au moment du choix
const RESOLUTIONS = {
    bavard: { emoji: "💬", name: "Donner plus de nouvelles", goal: 100, unit: "messages", column: "messages" },
    bosseur: { emoji: "💼", name: "Travailler davantage", goal: 8, unit: "services /work", column: "workShifts" },
    chasseur: { emoji: "🎲", name: "Saisir les occasions", goal: 3, unit: "événements gagnés", column: "eventWins" },
    vocal: {
        emoji: "🎙️",
        name: "Voir plus ses amis",
        goal: 120,
        unit: "min en vocal",
        column: "voiceTime",
        divisor: 60
    }
};
const RESOLUTION_REWARD = { money: 75_000, xp: 1000 };

const TOMBOLA = { PRICE: 5_000, MAX_TICKETS: 50, BASE_POT: 200_000 };
const tombolaPot = (tickets) => TOMBOLA.BASE_POT + tickets * TOMBOLA.PRICE;

// entries : [{ userId, tickets }] ; roll dans [0, 1[ ; une chance par ticket
function drawTombola(entries, roll = Math.random()) {
    const total = entries.reduce((sum, e) => sum + e.tickets, 0);
    let left = Math.floor(roll * total);
    for (const e of entries) {
        if (left < e.tickets) return e.userId;
        left -= e.tickets;
    }
    return null;
}

// Étrennes du jour 1 (31 décembre) au jour 7 (6 janvier)
const GIFTS = [
    { date: "31 décembre", emoji: "🎉", label: "Réveillon", money: 50_000, xp: 1000 },
    { date: "1er janvier", emoji: "🎆", label: "Jour de l'An", money: 100_000, xp: 2000 },
    { date: "2 janvier", emoji: "🥂", label: "Coupe de champagne", money: 25_000, xp: 400 },
    { date: "3 janvier", emoji: "📝", label: "Bonnes résolutions", money: 30_000, xp: 500 },
    { date: "4 janvier", emoji: "🎊", label: "Pluie de confettis", money: 35_000, xp: 600 },
    { date: "5 janvier", emoji: "🍀", label: "Porte-bonheur", money: 40_000, xp: 700 },
    { date: "6 janvier", emoji: "👑", label: "Galette des rois", money: 75_000, xp: 1500 }
];

function parisDate(ms = Date.now()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(new Date(ms));
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    return { year: get("year"), month: get("month"), day: get("day") };
}

const startOf = (edition) => zonedToUtc(edition - 1, 12, 31, 0, 0, TIME_ZONE);
const midnightOf = (edition) => zonedToUtc(edition, 1, 1, 0, 0, TIME_ZONE);
const endOf = (edition) => zonedToUtc(edition, 1, 7, 0, 0, TIME_ZONE);

// État de la fête :
// - "ouvert" : day = 1 (31 décembre) à 7 (6 janvier)
// - "avant"  : le reste de l'année, en attendant la prochaine édition
function newYearState(ms = Date.now()) {
    const { year, month, day } = parisDate(ms);
    const open = (edition, giftDay) => ({
        phase: "ouvert",
        edition,
        day: giftDay,
        midnightAt: midnightOf(edition),
        endsAt: endOf(edition)
    });
    if (month === 12 && day === 31) return open(year + 1, 1);
    if (month === 1 && day < NEW_YEAR.DAYS) return open(year, day + 1);
    return { phase: "avant", edition: year + 1, startsAt: startOf(year + 1), midnightAt: midnightOf(year + 1) };
}

const isNewYear = (ms = Date.now()) => newYearState(ms).phase === "ouvert";

// On trinque toute la journée du 1er janvier de l'édition
function canToast(edition, ms = Date.now()) {
    const state = newYearState(ms);
    return state.phase === "ouvert" && state.edition === edition && state.day === NEW_YEAR.TOAST_DAY;
}

// 2027 → 20 270 $
const toastMoney = (edition) => edition * 10;

function giftContent(day) {
    const gift = GIFTS[day - 1];
    if (!gift) throw new Error(`Étrennes invalides : ${day}`);
    return { day, ...gift };
}

// multiplier : bonus de niveau (1 + levelBonus) ; roll : tirage dans [0, 1[
// opened : étrennes déjà reçues pour cette édition, sans compter celles-ci
function giftReward(day, { multiplier = 1, roll = Math.random(), opened = 0 } = {}) {
    const gift = giftContent(day);
    const vintage = roll < NEW_YEAR.VINTAGE_CHANCE;
    const factor = vintage ? NEW_YEAR.VINTAGE_MULTIPLIER : 1;
    const full = opened === NEW_YEAR.DAYS - 1;
    return {
        gift,
        vintage,
        full,
        money: Math.floor(gift.money * multiplier * factor) + (full ? NEW_YEAR.FULL_BONUS : 0),
        xp: gift.xp * factor
    };
}

module.exports = {
    NEW_YEAR,
    CONFETTI,
    SHOP,
    RESOLUTIONS,
    RESOLUTION_REWARD,
    TOMBOLA,
    GIFTS,
    tombolaPot,
    drawTombola,
    newYearState,
    isNewYear,
    endOf,
    canToast,
    toastMoney,
    giftContent,
    giftReward
};
