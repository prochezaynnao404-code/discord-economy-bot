const { applyBonus } = require("./levels");
const { ivresseState } = require("./bar");

/*
==================================================
BOSS DE SERVEUR : RÈGLES (sans Discord ni base de données)
- Chaque clic sur « Frapper » inflige des dégâts et coûte 1 d'endurance
- L'endurance remonte de 1 toutes les 15 s (barre de 100 au départ)
- Dégâts d'un clic : arme × bonus de niveau × boisson « dégâts » du /bar,
  coups critiques (précision), un joueur ivre rate parfois
- Butin à chaque clic : un peu de ferraille, rarement un cristal
- Fin du combat : argent + matériaux selon la part des dégâts,
  des âmes de boss pour le podium et le coup fatal (en cas de victoire)
- Améliorations (argent + matériaux) : arme, précision, endurance,
  mercenaires (dégâts automatiques chaque minute tant qu'on se bat)
==================================================
*/

const SEC = 1000;
const MIN = 60 * SEC;

const CONFIG = {
    DURATION: 24 * 60 * MIN,
    CRIT_MULTIPLIER: 2,
    KILL_BONUS: 0.1,
    DEFEAT_SHARE: 0.25,
    STAMINA_REGEN: 15 * SEC, // +1 d'endurance
    CLICK_RATE: 8, // clics comptés par seconde et par joueur (anti auto-clic)
    CLICK_BURST: 16, // réserve pour les envois groupés de la page web
    MERC_WINDOW: 30 * MIN, // les mercenaires frappent si on a cliqué récemment
    MAX_HP: 100_000_000,
    MAX_REWARD: 1_000_000_000
};

const DIFFICULTIES = {
    facile: { label: "Facile", hp: 30_000, reward: 500_000 },
    normal: { label: "Normal", hp: 100_000, reward: 1_500_000 },
    difficile: { label: "Difficile", hp: 400_000, reward: 5_000_000 },
    legendaire: { label: "Légendaire", hp: 1_500_000, reward: 20_000_000 }
};

const BOSSES = {
    golem: {
        name: "Golem d'or",
        emoji: "🗿",
        intro: "Un colosse de pièces d'or fondues s'est réveillé au milieu du serveur !",
        hitLines: ["Des pièces volent dans tous les sens !", "Le golem se fissure…", "Un lingot se détache !"]
    },
    dragon: {
        name: "Dragon du Fisc",
        emoji: "🐉",
        intro: "Le Dragon du Fisc réclame ses impôts… en crachant du feu !",
        hitLines: ["Le dragon rugit de douleur !", "Une écaille tombe !", "Il crache une feuille d'impôts enflammée !"]
    },
    kraken: {
        name: "Kraken du Casino",
        emoji: "🐙",
        intro: "Le Kraken du Casino sort des profondeurs et avale les jetons de tout le monde !",
        hitLines: ["Un tentacule recule !", "Des jetons s'échappent de sa bouche !", "Le kraken crache de l'encre !"]
    },
    robot: {
        name: "Robot banquier",
        emoji: "🤖",
        intro: "Le Robot banquier a planté : il veut saisir tous les comptes du serveur !",
        hitLines: ["ERREUR 404 : défense introuvable !", "Des étincelles jaillissent !", "Un boulon saute !"]
    },
    gardien_temps: {
        name: "Gardien du Temps",
        emoji: "🕛",
        intro: "Le Gardien du Temps a bloqué l'horloge : sans vous, minuit ne sonnera jamais !",
        hitLines: ["Une aiguille se tord !", "Les engrenages grincent…", "Il perd quelques secondes !"]
    }
};

// Matériaux lâchés par les boss (rangés dans l'inventaire, déclarés dans utils/items.js)
const MATERIALS = {
    fer: { item: "boss_fer", emoji: "🔩", name: "Ferraille de boss" },
    cristal: { item: "boss_cristal", emoji: "💎", name: "Cristal de boss" },
    ame: { item: "boss_ame", emoji: "👻", name: "Âme de boss" }
};

// Matériaux pour atteindre le niveau `level` : ferraille toujours, cristaux dès le 5, âmes dès le 15
function materialCost(level) {
    return {
        fer: 4 * level,
        cristal: level >= 5 ? 2 * (level - 4) : 0,
        ame: level >= 15 ? level - 14 : 0
    };
}

const upgrade = (def) => ({
    ...def,
    cost: (level) => ({ money: Math.round(def.price * def.growth ** (level - 1)), materials: materialCost(level) })
});

// effect(niveau) : valeur de la caractéristique à ce niveau
const UPGRADES = {
    arme: upgrade({
        emoji: "⚔️",
        name: "Arme",
        max: 30,
        price: 5_000,
        growth: 1.35,
        effect: (l) => Math.round(10 * 1.18 ** l),
        format: (v) => `${v} dégâts / clic`
    }),
    precision: upgrade({
        emoji: "🎯",
        name: "Précision",
        max: 20,
        price: 8_000,
        growth: 1.4,
        effect: (l) => 0.05 + 0.015 * l,
        format: (v) => `${Math.round(v * 1000) / 10} % de critiques`
    }),
    endurance: upgrade({
        emoji: "💪",
        name: "Endurance",
        max: 20,
        price: 6_000,
        growth: 1.35,
        effect: (l) => 100 + 25 * l,
        format: (v) => `${v} d'endurance max`
    }),
    mercenaires: upgrade({
        emoji: "🗡️",
        name: "Mercenaires",
        max: 20,
        price: 15_000,
        growth: 1.45,
        effect: (l) => Math.round(40 * l * 1.12 ** l),
        format: (v) => `${v} dégâts / min automatiques`
    })
};

/*
---------- Fonctions pures (testées) ----------
*/

// Endurance actuelle à partir de la valeur stockée ; garde le temps de recharge en cours
function staminaNow(stored, at, max, now = Date.now()) {
    if (stored >= max) return { stamina: max, staminaAt: now };
    const gained = Math.floor(Math.max(0, now - at) / CONFIG.STAMINA_REGEN);
    const stamina = Math.min(max, stored + gained);
    return { stamina, staminaAt: stamina >= max ? now : at + gained * CONFIG.STAMINA_REGEN };
}

// Dégâts d'un clic. ctx : { gear, level, drinkBoost(n), ivresse }
// luck : bonus de chance (/boost), multiplie les chances de coup critique
function rollClick({ gear, level = 1, drinkBoost = (n) => n, ivresse = 0, luck = 0 }, rng = Math.random) {
    if (rng() < ivresseState(ivresse).workFail) return { damage: 0, miss: true, crit: false };
    let damage = drinkBoost(applyBonus(UPGRADES.arme.effect(gear.arme), level));
    const crit = rng() < Math.min(1, UPGRADES.precision.effect(gear.precision) * (1 + luck));
    if (crit) damage *= CONFIG.CRIT_MULTIPLIER;
    return { damage, miss: false, crit };
}

// Butin d'un clic : 1 % un cristal, 8 % 1 ou 2 ferrailles (plus avec de la chance)
function rollLoot(rng = Math.random, luck = 0) {
    const r = rng() / (1 + luck);
    if (r < 0.01) return { cristal: 1 };
    if (r < 0.09) return { fer: r < 0.05 ? 1 : 2 };
    return {};
}

const mercDamage = (gear) => (gear.mercenaires > 0 ? UPGRADES.mercenaires.effect(gear.mercenaires) : 0);

const dealersOf = (hits) => hits.filter((h) => h.damage > 0).sort((a, b) => b.damage - a.damage);

// Argent { userId: montant }. hits : [{ userId, damage }]
function computeRewards(pool, hits, { victory, killerId = null } = {}) {
    const dealers = dealersOf(hits);
    const total = dealers.reduce((s, h) => s + h.damage, 0);
    if (!total || pool <= 0) return {};
    const share = victory ? pool : Math.floor(pool * CONFIG.DEFEAT_SHARE);
    const bonus = victory && killerId ? Math.floor(pool * CONFIG.KILL_BONUS) : 0;
    const rest = Math.max(0, share - bonus);
    const rewards = {};
    for (const h of dealers) rewards[h.userId] = Math.floor((rest * h.damage) / total);
    rewards[dealers[0].userId] += rest - Object.values(rewards).reduce((s, v) => s + v, 0); // arrondis
    if (bonus) rewards[killerId] = (rewards[killerId] || 0) + bonus;
    return rewards;
}

// Matériaux de fin de combat { userId: { fer, cristal, ame } }
function computeMaterialRewards(hits, { victory, killerId = null } = {}) {
    const dealers = dealersOf(hits);
    const total = dealers.reduce((s, h) => s + h.damage, 0);
    const out = {};
    dealers.forEach((h, rank) => {
        const share = h.damage / total;
        let fer = 5 + Math.round(share * 150);
        let cristal = Math.round(share * 25);
        let ame = 0;
        if (victory) {
            if (rank < 3) ame += 1;
            if (h.userId === killerId) ame += 1;
        } else {
            fer = Math.floor(fer / 2);
            cristal = Math.floor(cristal / 2);
        }
        out[h.userId] = { fer, cristal, ame };
    });
    return out;
}

function hpBar(hp, maxHp, size = 20) {
    const filled = hp <= 0 ? 0 : Math.max(1, Math.round((hp / maxHp) * size));
    return "▰".repeat(filled) + "▱".repeat(size - filled);
}

const lootText = (loot) =>
    Object.entries(loot)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${MATERIALS[k].emoji} +${n}`)
        .join(" ");

const costText = (cost, money) =>
    [
        money(cost.money),
        ...Object.entries(cost.materials)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${MATERIALS[k].emoji} ${n}`)
    ].join(" · ");

module.exports = {
    CONFIG,
    DIFFICULTIES,
    BOSSES,
    MATERIALS,
    UPGRADES,
    materialCost,
    staminaNow,
    rollClick,
    rollLoot,
    mercDamage,
    computeRewards,
    computeMaterialRewards,
    hpBar,
    lootText,
    costText
};
