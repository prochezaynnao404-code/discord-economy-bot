const { ALL_FAMILIES, RARITIES, cardOf } = require("./collection");

/*
==================================================
COMBAT DE CARTES : RÈGLES
Chacun aligne 3 cartes, dans l'ordre de son choix. À chaque manche, les deux
cartes s'affrontent : force + avantage de famille + pouvoir + un peu de hasard.
Une commune bien placée peut battre une légendaire. En cas d'égalité de
manches, le total des points départage.
==================================================
*/

const TEAM = 3;
const FAMILY_BONUS = 3;
const POWER_BONUS = 3;
const LUCK = 3; // 0, 1 ou 2 points de hasard

// Chaque famille en bat une autre ; les membres et les événements sont neutres
const BEATS = {
    animaux: { family: "cuisine", why: "les animaux mangent la cuisine" },
    cuisine: { family: "ville", why: "la cuisine nourrit la ville" },
    ville: { family: "casino", why: "la ville ferme le casino" },
    casino: { family: "espace", why: "le casino vise la lune" },
    espace: { family: "animaux", why: "l'espace fait peur aux animaux" }
};

const POWERS = {
    elan: { name: "Élan", emoji: "⚡", text: `+${POWER_BONUS} à la première manche` },
    riposte: { name: "Riposte", emoji: "🔥", text: `+${POWER_BONUS} si la manche d'avant est perdue` },
    final: { name: "Coup final", emoji: "🎯", text: `+${POWER_BONUS} à la dernière manche` },
    chance: { name: "Chance", emoji: "🍀", text: "+0 à +4 au hasard" },
    bouclier: { name: "Bouclier", emoji: "🛡️", text: "+1, et annule l'avantage de famille adverse" },
    renfort: { name: "Renfort", emoji: "🤝", text: "+2 à ta carte suivante" }
};
const POWER_IDS = Object.keys(POWERS);
const FAMILY_IDS = Object.keys(ALL_FAMILIES);

// Le pouvoir dépend de la place de la carte, décalée à chaque famille :
// la même rareté n'a donc pas toujours le même pouvoir
function powerOf(id) {
    const card = cardOf(id);
    if (!card) return "chance"; // carte de membre
    const place = ALL_FAMILIES[card.family].cards.findIndex(([art]) => art === card.art);
    return POWER_IDS[(place + FAMILY_IDS.indexOf(card.family)) % POWER_IDS.length];
}

const forceOf = (id) => cardOf(id)?.force ?? RARITIES.membre.force;

// Points d'une carte : [{ label, points }] ; before : la carte et l'issue de la manche d'avant
function pointsOf(id, foe, round, { before, lost }, random) {
    const power = powerOf(id);
    const parts = [{ label: "force", points: forceOf(id) }];
    const add = (label, points) => points && parts.push({ label, points });
    const beats = BEATS[cardOf(id)?.family]?.family;
    if (beats && beats === cardOf(foe)?.family && powerOf(foe) !== "bouclier") add("famille", FAMILY_BONUS);
    if (before && powerOf(before) === "renfort") add("renfort", 2);
    if (power === "elan" && round === 0) add("élan", POWER_BONUS);
    if (power === "final" && round === TEAM - 1) add("coup final", POWER_BONUS);
    if (power === "riposte" && lost) add("riposte", POWER_BONUS);
    if (power === "bouclier") add("bouclier", 1);
    if (power === "chance") add("chance", Math.floor(random() * 5));
    add("hasard", Math.floor(random() * LUCK));
    return { id, parts, total: parts.reduce((sum, p) => sum + p.points, 0) };
}

// teams : [[3 cartes], [3 cartes]] ; winner : 0, 1 ou null pour une égalité
function fight(teams, random = Math.random) {
    const rounds = [];
    for (let i = 0; i < TEAM; i++) {
        const previous = rounds[i - 1];
        const sides = [0, 1].map((s) =>
            pointsOf(
                teams[s][i],
                teams[1 - s][i],
                i,
                { before: teams[s][i - 1], lost: previous?.winner === 1 - s },
                random
            )
        );
        const gap = sides[0].total - sides[1].total;
        rounds.push({ sides, winner: gap > 0 ? 0 : gap < 0 ? 1 : null });
    }
    const score = [0, 1].map((s) => rounds.filter((r) => r.winner === s).length);
    const totals = [0, 1].map((s) => rounds.reduce((sum, r) => sum + r.sides[s].total, 0));
    const gap = score[0] - score[1] || totals[0] - totals[1];
    return { rounds, score, totals, winner: gap > 0 ? 0 : gap < 0 ? 1 : null };
}

module.exports = { TEAM, BEATS, POWERS, powerOf, forceOf, fight };
