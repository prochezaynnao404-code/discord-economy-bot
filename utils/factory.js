/*
==================================================
USINE (jeu de clics de l'entreprise)
- Patron et employés actionnent la même presse : chaque clic fabrique des caisses
- Les caisses achètent des machines (production automatique, patron ou employés)
  ou sont livrées par le patron contre de l'argent, versé au coffre de l'entreprise
- Part des ouvriers : 25 % de chaque livraison va aux employés, selon les caisses
  qu'ils ont fabriquées à la presse depuis la livraison précédente
- Cadence : cliquer sans s'arrêter monte jusqu'à ×2
- Équipe : +10 % par collègue actif au même moment
- Le plafond de livraison par jour protège l'économie ; il monte avec le niveau
- Délocalisation (prestige) : au niveau max, le patron repart de zéro contre une étoile
  (production et plafond de livraison augmentés pour toujours, machines exclusives)
- Commandes spéciales : chaque jour, des contrats qui consomment des caisses contre
  des récompenses limitées (argent au coffre, potions, production accélérée)
Ce fichier ne contient que les règles : la base est dans utils/db/factory.js.
==================================================
*/

const FACTORY = {
    CRATE_PRICE: 5, // $ par caisse livrée
    WORKER_SHARE: 0.25, // part de chaque livraison versée aux employés (le reste va au coffre)
    DAILY_BASE: 50_000, // $ de livraisons par jour au niveau 1
    DAILY_PER_LEVEL: 25_000,
    LEVEL_BASE: 1_000, // caisses fabriquées au total pour le niveau 2
    LEVEL_GROWTH: 4,
    LEVEL_MAX: 20,
    COST_GROWTH: 1.17,
    MACHINE_MAX: 150,
    MILESTONE: 25, // tous les 25 exemplaires, la production de la machine double
    CLICK_SHARE: 0.02, // chaque clic ajoute 2 % de la production par seconde
    OFFLINE_MS: 12 * 60 * 60 * 1000, // sans visite, les machines s'arrêtent au bout de 12 h
    CLICK_RATE: 12, // clics comptés par seconde et par joueur
    CLICK_BURST: 36, // marge pour les envois groupés ou en retard
    CADENCE_FULL: 100, // clics enchaînés pour atteindre ×2
    CADENCE_DECAY: 4, // points de cadence perdus par seconde
    TEAM_BONUS: 0.1,
    TEAM_MAX: 5,
    TEAM_WINDOW: 10 * 1000
};

// Délocalisation : bonus permanents par étoile
const PRESTIGE = {
    MAX_STARS: 10,
    PRODUCTION: 0.25, // +25 % de production (clics et machines) par étoile
    CAP: 0.1, // +10 % de plafond de livraison par étoile
    STARTER_CRATES: 50_000 // caisses offertes au redémarrage, par étoile
};

const QUANTITIES = [1, 10];

// click : caisses par clic ; rate : caisses par seconde (par exemplaire)
const MACHINES = {
    presse: { emoji: "🔧", name: "Presse renforcée", cost: 25, click: 1 },
    chariot: { emoji: "🛒", name: "Chariot", cost: 20, rate: 0.2 },
    tapis: { emoji: "⚙️", name: "Tapis roulant", cost: 150, rate: 1.5 },
    bras: { emoji: "🦾", name: "Bras articulé", cost: 1_500, rate: 10 },
    drone: { emoji: "🛸", name: "Drone de tri", cost: 12_000, rate: 60 },
    camion: { emoji: "🚚", name: "Flotte de camions", cost: 120_000, rate: 400 },
    entrepot: { emoji: "🏬", name: "Entrepôt automatisé", cost: 1_500_000, rate: 3_000 },
    port: { emoji: "🚢", name: "Port de fret", cost: 20_000_000, rate: 25_000 },
    orbite: { emoji: "🛰️", name: "Plateforme orbitale", cost: 300_000_000, rate: 220_000 },
    // Réservées aux usines délocalisées (stars : étoiles nécessaires)
    lune: { emoji: "🌕", name: "Usine lunaire", cost: 5_000_000_000, rate: 2_000_000, stars: 1 },
    temporel: { emoji: "⏳", name: "Réacteur temporel", cost: 100_000_000_000, rate: 20_000_000, stars: 3 }
};

const isMachine = (type) => Object.hasOwn(MACHINES, type);

// Prix de `quantity` exemplaires quand on en possède déjà `owned` (null si ça dépasse le maximum)
function machineCost(type, owned, quantity = 1) {
    if (owned + quantity > FACTORY.MACHINE_MAX) return null;
    let total = 0;
    for (let i = 0; i < quantity; i++) total += Math.ceil(MACHINES[type].cost * FACTORY.COST_GROWTH ** (owned + i));
    return total;
}

const milestoneBoost = (owned) => 2 ** Math.floor(owned / FACTORY.MILESTONE);

// { perSecond, perClick } hors cadence et équipe
function factoryRates(machines) {
    let perSecond = 0;
    let click = 1;
    for (const [type, owned] of Object.entries(machines)) {
        if (!isMachine(type)) continue;
        const boosted = owned * milestoneBoost(owned);
        perSecond += (MACHINES[type].rate || 0) * boosted;
        click += (MACHINES[type].click || 0) * boosted;
    }
    return { perSecond, perClick: click + perSecond * FACTORY.CLICK_SHARE };
}

// Caisses fabriquées au total pour atteindre un niveau
const levelThreshold = (level) => (level <= 1 ? 0 : FACTORY.LEVEL_BASE * FACTORY.LEVEL_GROWTH ** (level - 2));

function factoryLevel(produced) {
    let level = 1;
    while (level < FACTORY.LEVEL_MAX && produced >= levelThreshold(level + 1)) level++;
    return level;
}

const dailyCap = (level, stars = 0) =>
    Math.round((FACTORY.DAILY_BASE + (level - 1) * FACTORY.DAILY_PER_LEVEL) * (1 + stars * PRESTIGE.CAP));

// Multiplicateur de production des étoiles
const starMultiplier = (stars) => 1 + stars * PRESTIGE.PRODUCTION;

// Étoiles nécessaires pour acheter une machine
const machineStars = (type) => MACHINES[type]?.stars || 0;

// Jour au format "2026-11-30" (heure de Paris) : le plafond de livraison repart à zéro à minuit
function dayKey(ms = Date.now()) {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Paris",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date(ms));
}

// Lundi de la semaine au format "2026-11-30" (heure de Paris) : la commande de prestige change chaque lundi
function weekKey(ms = Date.now()) {
    const [year, month, day] = dayKey(ms).split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
}

/*
---------- Commandes spéciales ----------
Trois commandes par jour (et une de prestige par semaine, au niveau max ou après une délocalisation).
La quantité demandée correspond à `seconds` de production de l'usine au moment où la commande arrive.
Récompenses : money (part du plafond de livraison du jour, versée au coffre), potions (au patron),
boost (production multipliée pendant un temps).
*/
const CONTRACT_CLICKS = 5; // clics par seconde comptés dans la production estimée d'une usine
const CONTRACT_MIN_RATE = 5; // caisses par seconde au minimum (usine sans machine)

const CONTRACTS = {
    petite: { emoji: "📦", name: "Petite commande", seconds: 20 * 60, money: 0.1 },
    moyenne: { emoji: "🚛", name: "Commande moyenne", seconds: 60 * 60, boost: { mult: 2, ms: 60 * 60 * 1000 } },
    grosse: { emoji: "🏗️", name: "Grosse commande", seconds: 3 * 60 * 60, money: 0.25, potions: 1 },
    prestige: {
        emoji: "🌟",
        name: "Commande de prestige",
        seconds: 12 * 60 * 60,
        money: 0.5,
        potions: 2,
        boost: { mult: 3, ms: 2 * 60 * 60 * 1000 },
        weekly: true
    }
};

const CLIENTS = [
    "la mairie",
    "un festival de musique",
    "le chantier naval",
    "une chaîne de supermarchés",
    "un parc d'attractions",
    "une agence spatiale",
    "un collectionneur excentrique",
    "l'hôpital régional",
    "une équipe de foot",
    "un studio de cinéma",
    "le casino du coin",
    "une star de la télé"
];

const isContract = (slot) => Object.hasOwn(CONTRACTS, slot);

// La commande de prestige n'apparaît qu'au niveau max ou après un premier choix
// (`stars` : étoiles + niveau du complexe)
const contractUnlocked = (slot, level, stars) => !CONTRACTS[slot].weekly || level >= FACTORY.LEVEL_MAX || stars > 0;

const contractPeriod = (slot, ms = Date.now()) => (CONTRACTS[slot].weekly ? weekKey(ms) : dayKey(ms));

// Arrondi vers le haut à 2 chiffres significatifs (12 345 -> 13 000)
function roundUp(n) {
    if (n < 100) return Math.ceil(n);
    const unit = 10 ** (Math.floor(Math.log10(n)) - 1);
    return Math.ceil(n / unit) * unit;
}

// Petit nombre pseudo-aléatoire stable : même client pour une même commande
function stableIndex(text, size) {
    let h = 2166136261;
    for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return (h >>> 0) % size;
}

// Commande à créer pour une usine (perSecond / perClick : avec les étoiles, sans boost temporaire)
function makeContract(slot, { businessId, perSecond, perClick, level, stars }, ms = Date.now()) {
    const c = CONTRACTS[slot];
    const period = contractPeriod(slot, ms);
    const rate = Math.max(CONTRACT_MIN_RATE, perSecond + perClick * CONTRACT_CLICKS);
    return {
        slot,
        period,
        client: CLIENTS[stableIndex(`${businessId}|${slot}|${period}`, CLIENTS.length)],
        crates: roundUp(rate * c.seconds),
        money: c.money ? Math.round((dailyCap(level, stars) * c.money) / 100) * 100 : 0,
        potions: c.potions || 0,
        boostMult: c.boost?.mult || 0,
        boostMs: c.boost?.ms || 0
    };
}

// « 💰 52 500 $ au coffre · 🧪 1 potion du temps · 🚀 ×2 pendant 1 h »
function contractReward({ money, potions, boostMult, boostMs }) {
    const parts = [];
    if (money) parts.push(`💰 ${money.toLocaleString("fr-FR")} $ au coffre`);
    if (potions) parts.push(`🧪 ${potions} potion${potions > 1 ? "s" : ""} du temps`);
    if (boostMult) parts.push(`🚀 production ×${boostMult} pendant ${Math.round(boostMs / 3_600_000)} h`);
    return parts.join(" · ");
}

// 1234567 -> "1,23 M" (les caisses montent vite)
const compact = (n) =>
    new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: n < 1000 ? 1 : 2 }).format(n);

/*
---------- Clics : limite, cadence et équipe (en mémoire) ----------
Suivi par joueur et non par lien : ouvrir plusieurs onglets ne donne pas plus de clics.
*/

class ClickTracker {
    constructor() {
        this.workers = new Map(); // userId -> { businessId, tokens, heat, at, active }
    }

    // État à l'instant `now` : recharge des clics disponibles, baisse de la cadence
    #current(userId, businessId, now) {
        const w = this.workers.get(userId);
        if (!w) return { businessId, tokens: FACTORY.CLICK_BURST, heat: 0, at: now, active: 0 };
        const seconds = Math.max(0, now - w.at) / 1000;
        const moved = w.businessId !== businessId; // nouvel emploi : la cadence repart de zéro
        return {
            businessId,
            tokens: Math.min(FACTORY.CLICK_BURST, w.tokens + seconds * FACTORY.CLICK_RATE),
            heat: moved ? 0 : Math.max(0, w.heat - seconds * FACTORY.CADENCE_DECAY),
            at: Math.max(now, w.at),
            active: moved ? 0 : w.active
        };
    }

    #bonus(worker, userId, now) {
        let mates = 0;
        for (const [id, w] of this.workers) {
            if (id !== userId && w.businessId === worker.businessId && now - w.active < FACTORY.TEAM_WINDOW) mates++;
        }
        mates = Math.min(mates, FACTORY.TEAM_MAX);
        const cadence = 1 + worker.heat / FACTORY.CADENCE_FULL;
        const team = 1 + mates * FACTORY.TEAM_BONUS;
        return { cadence, team, mates, multiplier: cadence * team };
    }

    peek(userId, businessId, now = Date.now()) {
        return this.#bonus(this.#current(userId, businessId, now), userId, now);
    }

    // Clics envoyés par la page : renvoie ceux qui comptent et le bonus qui s'applique
    register(userId, businessId, clicks, now = Date.now()) {
        const worker = this.#current(userId, businessId, now);
        const accepted = Math.min(clicks, Math.floor(worker.tokens));
        worker.tokens -= accepted;
        if (accepted > 0) {
            worker.heat = Math.min(FACTORY.CADENCE_FULL, worker.heat + accepted);
            worker.active = now;
        }
        this.workers.set(userId, worker);
        return { accepted, ...this.#bonus(worker, userId, now) };
    }

    // Oublie les joueurs inactifs (clics rechargés et cadence retombée)
    sweep(now = Date.now()) {
        for (const [id, w] of this.workers) if (now - w.at > 60 * 1000) this.workers.delete(id);
    }
}

module.exports = {
    FACTORY,
    PRESTIGE,
    CONTRACTS,
    MACHINES,
    QUANTITIES,
    isMachine,
    machineCost,
    milestoneBoost,
    factoryRates,
    levelThreshold,
    factoryLevel,
    dailyCap,
    starMultiplier,
    machineStars,
    dayKey,
    weekKey,
    isContract,
    contractUnlocked,
    contractPeriod,
    makeContract,
    roundUp,
    stableIndex,
    CONTRACT_CLICKS,
    CONTRACT_MIN_RATE,
    contractReward,
    compact,
    ClickTracker
};
