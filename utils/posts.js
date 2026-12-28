/*
==================================================
POSTES ET ANCIENNETÉ DES EMPLOYÉS : RÈGLES
- Le patron donne un poste à chaque employé (/entreprise menu → Employés)
- Le bras droit peut livrer, expédier, honorer les commandes, vendre des
  marchandises et prendre la décision du jour. Tout va au coffre : il ne
  touche jamais à l'argent du patron
- Ancienneté : plus un employé reste, plus son salaire /work monte ; chaque
  palier donne aussi une prime payée par la maison, une seule fois dans la vie
  du joueur, s'il a fait au moins un /work par jour en moyenne
==================================================
*/

const DAY = 24 * 60 * 60 * 1000;

const POST_EFFECTS = {
    clicks: 0.25, // ouvrier : caisses fabriquées à la presse
    income: 0.05, // vendeur : revenu passif, en plus du bonus de tout employé
    machines: 0.05 // ingénieur : machines de l'usine et ateliers du complexe
};
const pct = (x) => `+${Math.round(x * 100)} %`;

// max : places par entreprise (null = sans limite)
const POSTS = {
    ouvrier: {
        emoji: "👷",
        name: "Ouvrier",
        max: null,
        effect: `${pct(POST_EFFECTS.clicks)} de caisses à chaque clic`
    },
    vendeur: { emoji: "🛍️", name: "Vendeur", max: 3, effect: `${pct(POST_EFFECTS.income)} de revenu passif` },
    ingenieur: {
        emoji: "🔧",
        name: "Ingénieur",
        max: 3,
        effect: `${pct(POST_EFFECTS.machines)} de production des machines et du complexe`
    },
    bras_droit: {
        emoji: "🤝",
        name: "Bras droit",
        max: 1,
        effect: "peut livrer, vendre et décider à la place du patron"
    }
};
const DEPUTY = "bras_droit";

const isPost = (id) => Object.hasOwn(POSTS, id);
const postLabel = (id) => (isPost(id) ? `${POSTS[id].emoji} ${POSTS[id].name}` : "Sans poste");

// bonus : salaire /work en plus ; prime : versée une fois en atteignant le palier
const SENIORITY = [
    { days: 7, bonus: 0.02, prime: 25_000 },
    { days: 30, bonus: 0.05, prime: 100_000 },
    { days: 90, bonus: 0.1, prime: 300_000 },
    { days: 180, bonus: 0.15, prime: 750_000 }
];

// { days, level, bonus, prime, next } ; level 0 : aucun palier atteint
function seniorityOf(hiredAt, now = Date.now()) {
    const days = Math.floor(Math.max(0, now - hiredAt) / DAY);
    const level = SENIORITY.filter((s) => days >= s.days).length;
    const { bonus, prime } = SENIORITY[level - 1] ?? { bonus: 0, prime: 0 };
    return { days, level, bonus, prime, next: SENIORITY[level] ?? null };
}

// Palier dont la prime est méritée : assez de jours et assez de services
const primeLevel = (hiredAt, works, now = Date.now()) =>
    Math.min(seniorityOf(hiredAt, now).level, SENIORITY.filter((s) => works >= s.days).length);

module.exports = { primeLevel, POSTS, POST_EFFECTS, DEPUTY, SENIORITY, isPost, postLabel, seniorityOf };
