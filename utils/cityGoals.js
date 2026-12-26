const { zonedToUtc } = require("./tax");

/*
==================================================
OBJECTIF DE LA SEMAINE ET DONS RÉGULIERS : RÈGLES (sans Discord ni base de données)
- Du lundi au dimanche soir (heure de Paris), tous les dons comptent
- Objectif réussi : la même petite prime pour chaque participant, petit
  ou gros, à partir de MEMBER_MIN donnés dans la semaine. La prime ne
  dépasse jamais ce minimum : donner pour la toucher ne rapporte rien
- L'objectif suit le serveur : il monte après une réussite, baisse après un échec
- Série : donner chaque jour, même le minimum, compte autant pour tout le monde
==================================================
*/

const WEEK_GOAL = {
    START: 50_000_000,
    MIN: 10_000_000,
    MAX: 500_000_000,
    UP: 1.25,
    DOWN: 0.8,
    STEP: 5_000_000, // objectifs arrondis
    MEMBER_MIN: 25_000,
    REWARD: { money: 25_000, xp: 500 }
};

const STREAK_SHOWN = 3; // à partir de ce nombre de jours, la série s'affiche en ville

// last : { target, raised } de la dernière semaine terminée, ou rien
function nextTarget(last) {
    if (!last) return WEEK_GOAL.START;
    const { UP, DOWN, STEP, MIN, MAX } = WEEK_GOAL;
    const wanted = last.raised >= last.target ? last.target * UP : last.target * DOWN;
    return Math.min(MAX, Math.max(MIN, Math.round(wanted / STEP) * STEP));
}

// "2026-12-31" + 1 -> "2027-01-01"
function addDays(day, count) {
    const [y, m, d] = day.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10);
}

// Fin de la semaine qui commence ce lundi : le lundi suivant à 0 h
function weekEnd(week) {
    const [y, m, d] = addDays(week, 7).split("-").map(Number);
    return zonedToUtc(y, m, d, 0, 0, "Europe/Paris");
}

module.exports = { WEEK_GOAL, STREAK_SHOWN, nextTarget, addDays, weekEnd };
