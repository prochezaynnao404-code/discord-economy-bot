/*
==================================================
MONUMENT DU SERVEUR (/monument)
- Chantier commun : chacun verse ce qu'il veut, l'argent est détruit
- Chaque monument terminé donne à tout le serveur un bonus sur
  /work et /daily pendant 7 jours (les bonus actifs s'additionnent)
- Le surplus d'un don passe au monument suivant
- Après la liste, des « Merveilles » de plus en plus chères
==================================================
*/

const M = 1_000_000;

const MONUMENTS = [
    { emoji: "🗿", name: "Statue du fondateur", goal: 25 * M, bonus: 0.05 },
    { emoji: "⛲", name: "Fontaine monumentale", goal: 100 * M, bonus: 0.05 },
    { emoji: "🌳", name: "Jardins suspendus", goal: 300 * M, bonus: 0.1 },
    { emoji: "🏟️", name: "Grand stade", goal: 1000 * M, bonus: 0.1 },
    { emoji: "🗼", name: "Tour de verre", goal: 3000 * M, bonus: 0.15 },
    { emoji: "🚀", name: "Spatioport", goal: 10_000 * M, bonus: 0.2 }
];

const MONUMENT = {
    BONUS_DURATION: 7 * 24 * 60 * 60 * 1000,
    BONUS_MAX: 0.5, // plafond des bonus cumulés
    MIN_DONATION: 1_000,
    WONDER_GROWTH: 1.5 // chaque Merveille coûte 50 % de plus que la précédente
};

// Monument n° index (0 = le premier)
function monumentAt(index) {
    if (index < MONUMENTS.length) return { index, ...MONUMENTS[index] };
    const n = index - MONUMENTS.length + 1;
    const last = MONUMENTS[MONUMENTS.length - 1];
    return {
        index,
        emoji: "🏛️",
        name: `Merveille n°${n}`,
        goal: Math.round(last.goal * MONUMENT.WONDER_GROWTH ** n),
        bonus: last.bonus
    };
}

// Bonus actif : monuments terminés depuis moins de 7 jours ([{ index, completedAt }])
function activeBonus(completed, now = Date.now()) {
    const active = completed.filter((c) => now - c.completedAt < MONUMENT.BONUS_DURATION);
    const total = active.reduce((sum, c) => sum + monumentAt(c.index).bonus, 0);
    return {
        total: Math.min(MONUMENT.BONUS_MAX, total),
        until: active.length ? Math.max(...active.map((c) => c.completedAt)) + MONUMENT.BONUS_DURATION : 0,
        active: active.map((c) => ({ ...monumentAt(c.index), endsAt: c.completedAt + MONUMENT.BONUS_DURATION }))
    };
}

const applyMonumentBonus = (amount, bonus) => Math.floor(amount * (1 + bonus));

module.exports = { MONUMENTS, MONUMENT, monumentAt, activeBonus, applyMonumentBonus };
