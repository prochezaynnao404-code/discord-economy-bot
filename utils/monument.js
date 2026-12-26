/*
==================================================
MONUMENT DU SERVEUR (/monument)
- Chantier commun : chacun verse ce qu'il veut, l'argent est détruit
- Chaque monument terminé donne à tout le serveur un bonus sur
  /work et /daily pendant 7 jours (les bonus actifs s'additionnent)
- Bonus à vie : +1 % par monument terminé auquel le joueur a donné au moins
  0,5 % du prix (plafond +10 %), en plus des bonus de 7 jours
- Le surplus d'un don passe au monument suivant
- Le prix et le bonus dépendent du rang du chantier ; le serveur vote en ville
  pour choisir quel monument sera construit à ce prix
- Quand tout est construit, des « Merveilles » de plus en plus chères
==================================================
*/

const M = 1_000_000;

// Repère : une entreprise au maximum rapporte environ 35 à 40 M $ par jour
const MONUMENTS = [
    { kind: "statue", emoji: "🗿", name: "Statue du fondateur", goal: 25 * M, bonus: 0.05 },
    { kind: "fontaine", emoji: "⛲", name: "Fontaine monumentale", goal: 75 * M, bonus: 0.05 },
    { kind: "jardins", emoji: "🌳", name: "Jardins suspendus", goal: 200 * M, bonus: 0.1 },
    { kind: "stade", emoji: "🏟️", name: "Grand stade", goal: 500 * M, bonus: 0.1 },
    { kind: "tour", emoji: "🗼", name: "Tour de verre", goal: 1000 * M, bonus: 0.15 },
    { kind: "spatioport", emoji: "🚀", name: "Spatioport", goal: 2000 * M, bonus: 0.2 }
];

// Tout ce qui peut être construit, dans l'ordre proposé au vote
const DESIGNS = [
    ...MONUMENTS.map(({ kind, emoji, name }) => ({ kind, emoji, name })),
    { kind: "phare", emoji: "🔦", name: "Grand phare" },
    { kind: "roue", emoji: "🎡", name: "Grande roue" },
    { kind: "chateau", emoji: "🏰", name: "Château" },
    { kind: "pyramide", emoji: "🔺", name: "Pyramide de cristal" }
];
const WONDER = "merveille";
const VOTE_CHOICES = 3;

const wonderDesign = (n) => ({ kind: WONDER, emoji: "🏛️", name: `Merveille n°${n}` });

// Monument de ce rang tant qu'aucun vote n'en a décidé autrement
const defaultKind = (index) => MONUMENTS[index]?.kind ?? WONDER;

// Projets proposés au vote : le suivant de la liste, un du milieu et le dernier
function voteChoices(built) {
    const left = DESIGNS.filter((d) => !built.includes(d.kind));
    if (left.length <= VOTE_CHOICES) return left;
    return [left[0], left[Math.floor(left.length / 2)], left[left.length - 1]];
}

const MONUMENT = {
    BONUS_DURATION: 7 * 24 * 60 * 60 * 1000,
    BONUS_MAX: 0.5, // plafond des bonus cumulés
    LIFETIME_STEP: 0.01, // bonus à vie par monument auquel on a vraiment participé
    LIFETIME_SHARE: 0.005, // part du prix à donner pour l'obtenir
    LIFETIME_MAX: 0.1,
    MIN_DONATION: 1_000,
    WONDER_GROWTH: 1.25 // chaque Merveille coûte 25 % de plus que la précédente
};

// Monument n° index (0 = le premier)
function monumentAt(index) {
    if (index < MONUMENTS.length) return { index, ...MONUMENTS[index] };
    const n = index - MONUMENTS.length + 1;
    const last = MONUMENTS[MONUMENTS.length - 1];
    return {
        index,
        ...wonderDesign(n),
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

// Don à faire sur un monument pour en garder un bonus à vie
const lifetimeNeeded = (index) => Math.ceil(monumentAt(index).goal * MONUMENT.LIFETIME_SHARE);

// donations : dons du joueur aux monuments terminés ([{ index, amount }])
function lifetimeBonus(donations) {
    const built = donations.filter((d) => d.amount >= lifetimeNeeded(d.index)).length;
    return Math.min(MONUMENT.LIFETIME_MAX, built * MONUMENT.LIFETIME_STEP);
}

const applyMonumentBonus = (amount, bonus) => Math.floor(amount * (1 + bonus));

// Annonce d'un monument terminé ; m : { emoji, name, bonus, topDonor }
const completionText = (m) =>
    `🎉 **${m.emoji} ${m.name} est terminé !** Tout le serveur gagne **+${Math.round(m.bonus * 100)} %** sur \`/work\` et \`/daily\` pendant 7 jours, et ses bâtisseurs gardent **+${Math.round(MONUMENT.LIFETIME_STEP * 100)} %** à vie.` +
    (m.topDonor ? `\n🏗️ Plus gros donateur : <@${m.topDonor}>, nommé **Grand architecte**.` : "");

module.exports = {
    DESIGNS,
    WONDER,
    wonderDesign,
    defaultKind,
    voteChoices,
    lifetimeNeeded,
    lifetimeBonus,
    completionText,
    MONUMENTS,
    MONUMENT,
    monumentAt,
    activeBonus,
    applyMonumentBonus
};
