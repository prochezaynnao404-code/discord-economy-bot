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
    orbite: { emoji: "🛰️", name: "Plateforme orbitale", cost: 300_000_000, rate: 220_000 }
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

const dailyCap = (level) => FACTORY.DAILY_BASE + (level - 1) * FACTORY.DAILY_PER_LEVEL;

// Jour au format "2026-11-30" (heure de Paris) : le plafond de livraison repart à zéro à minuit
function dayKey(ms = Date.now()) {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Paris",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date(ms));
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
    MACHINES,
    QUANTITIES,
    isMachine,
    machineCost,
    milestoneBoost,
    factoryRates,
    levelThreshold,
    factoryLevel,
    dailyCap,
    dayKey,
    compact,
    ClickTracker
};
