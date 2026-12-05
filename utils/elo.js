/*
==================================================
CLASSEMENT ELO (échecs)
- Tout le monde démarre à 1200
- K = 40 pendant les 20 premières parties (on trouve vite son niveau), puis 20
- Contre le bot : son Elo est fixe selon la difficulté, et la partie compte à moitié
- Une partie de moins de 4 demi-coups n'est pas classée (abandon immédiat)
==================================================
*/

const ELO = {
    START: 1200,
    K_NEW: 40,
    K: 20,
    NEW_GAMES: 20,
    BOT_FACTOR: 0.5,
    MIN_PLIES: 4,
    FLOOR: 100,
    BOTS: { facile: 800, normal: 1200, difficile: 1600 }
};

const RANKS = [
    { from: 0, emoji: "🪵", name: "Débutant" },
    { from: 1000, emoji: "♙", name: "Amateur" },
    { from: 1200, emoji: "♘", name: "Joueur de club" },
    { from: 1400, emoji: "♗", name: "Expert" },
    { from: 1600, emoji: "♖", name: "Maître" },
    { from: 1800, emoji: "♕", name: "Grand maître" },
    { from: 2000, emoji: "👑", name: "Champion" }
];

const rankOf = (rating) => [...RANKS].reverse().find((r) => rating >= r.from);
const rankLabel = (rating) => `${rankOf(rating).emoji} ${rankOf(rating).name}`;

// Probabilité de gagner de A contre B
const expected = (a, b) => 1 / (1 + 10 ** ((b - a) / 400));

const kFactor = (games) => (games < ELO.NEW_GAMES ? ELO.K_NEW : ELO.K);

// Variation d'Elo pour un joueur ; score : 1 victoire, 0,5 nulle, 0 défaite
function eloDelta(rating, opponent, score, games, factor = 1) {
    return Math.round(kFactor(games) * factor * (score - expected(rating, opponent)));
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

module.exports = { ELO, RANKS, rankOf, rankLabel, expected, kFactor, eloDelta, signed };
