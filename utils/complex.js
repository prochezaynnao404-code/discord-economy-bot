/*
==================================================
COMPLEXE INDUSTRIEL (deuxième usine, sans clics)
- Débloqué par un choix au niveau max de l'usine : au lieu de délocaliser,
  le patron investit dans le complexe (l'usine à clics repart de zéro dans les deux cas)
- Chaîne de production : des ateliers transforment des matières premières en
  produits de plus en plus élaborés (et de plus en plus chers)
- Chaque atelier consomme ses ingrédients dans le stock : s'il en manque, il ralentit.
  Un entrepôt plein arrête les ateliers qui le remplissent. Tout l'intérêt : équilibrer.
- Les produits sont expédiés contre de l'argent (au coffre) ; la capacité d'expédition
  se compte en unités par jour : les produits élaborés rapportent bien plus par unité
- Chaque niveau du complexe : nouvel étage de la chaîne (niveaux 1 à 3), puis vitesse,
  stockage et expédition en plus
Ce fichier ne contient que les règles : la base est dans utils/db/complex.js.
==================================================
*/

const COMPLEX = {
    MAX_LEVEL: 10,
    OFFLINE_MS: 12 * 60 * 60 * 1000, // sans visite, le complexe s'arrête au bout de 12 h
    STEPS: 600, // pas de simulation au maximum pour une période (précision / rapidité)
    STORAGE_BASE: 10_000, // unités par ressource
    STORAGE_PER_LEVEL: 5_000,
    SHIP_BASE: 5_000, // unités expédiées par jour au niveau 1
    SHIP_PER_LEVEL: 2_500,
    SPEED_PER_LEVEL: 0.1, // +10 % de vitesse par niveau après le premier
    EMPLOYEE_BONUS: 0.05, // +5 % de vitesse par employé
    BUILDING_MAX: 25,
    COST_GROWTH: 1.18
};

// value : $ par unité expédiée
const RESOURCES = {
    minerai: { emoji: "⛏️", name: "Minerai", value: 5 },
    bois: { emoji: "🌲", name: "Bois", value: 5 },
    petrole: { emoji: "🛢️", name: "Pétrole", value: 5 },
    acier: { emoji: "🔩", name: "Acier", value: 15 },
    planche: { emoji: "🪵", name: "Planches", value: 15 },
    plastique: { emoji: "🧴", name: "Plastique", value: 15 },
    piece: { emoji: "⚙️", name: "Pièces mécaniques", value: 60 },
    siege: { emoji: "💺", name: "Sièges", value: 60 },
    voiture: { emoji: "🚗", name: "Voitures", value: 450 }
};

// Ateliers, dans l'ordre de la chaîne (chacun ne fabrique qu'une ressource).
// rate : cycles par seconde et par atelier ; input / output : unités par cycle
// level : niveau du complexe qui débloque l'atelier ; cost : $ (poche du patron) ; parts : ressources du stock
const BUILDINGS = {
    mine: { emoji: "⛏️", name: "Mine", level: 1, rate: 0.5, input: {}, output: "minerai", cost: 100_000 },
    scierie: { emoji: "🪓", name: "Scierie", level: 1, rate: 0.5, input: {}, output: "bois", cost: 100_000 },
    puits: { emoji: "🛢️", name: "Puits de pétrole", level: 1, rate: 0.5, input: {}, output: "petrole", cost: 150_000 },
    fonderie: {
        emoji: "🔥",
        name: "Fonderie",
        level: 1,
        rate: 0.25,
        input: { minerai: 2 },
        output: "acier",
        cost: 300_000
    },
    menuiserie: {
        emoji: "🪚",
        name: "Menuiserie",
        level: 1,
        rate: 0.25,
        input: { bois: 2 },
        output: "planche",
        cost: 300_000
    },
    raffinerie: {
        emoji: "🏭",
        name: "Raffinerie",
        level: 1,
        rate: 0.25,
        input: { petrole: 2 },
        output: "plastique",
        cost: 400_000
    },
    atelier: {
        emoji: "🔧",
        name: "Atelier mécanique",
        level: 2,
        rate: 0.1,
        input: { acier: 2, plastique: 1 },
        output: "piece",
        cost: 2_000_000,
        parts: { acier: 500 }
    },
    sellerie: {
        emoji: "🧵",
        name: "Sellerie",
        level: 2,
        rate: 0.1,
        input: { planche: 2, plastique: 1 },
        output: "siege",
        cost: 2_000_000,
        parts: { planche: 500 }
    },
    montage: {
        emoji: "🚗",
        name: "Chaîne de montage",
        level: 3,
        rate: 0.02,
        input: { piece: 4, siege: 2 },
        output: "voiture",
        cost: 15_000_000,
        parts: { piece: 300, siege: 150 }
    }
};

const isBuilding = (type) => Object.hasOwn(BUILDINGS, type);
const isResource = (id) => Object.hasOwn(RESOURCES, id);

const storageOf = (level) => COMPLEX.STORAGE_BASE + (level - 1) * COMPLEX.STORAGE_PER_LEVEL;
const shippingCap = (level) => COMPLEX.SHIP_BASE + (level - 1) * COMPLEX.SHIP_PER_LEVEL;
const speedOf = (level, employees = 0) =>
    (1 + (level - 1) * COMPLEX.SPEED_PER_LEVEL) * (1 + employees * COMPLEX.EMPLOYEE_BONUS);

// Prix du prochain atelier quand on en possède déjà `owned` : { money, parts } ou null au maximum
function buildingCost(type, owned) {
    const b = BUILDINGS[type];
    if (owned >= COMPLEX.BUILDING_MAX) return null;
    const growth = COMPLEX.COST_GROWTH ** owned;
    const parts = {};
    for (const [res, n] of Object.entries(b.parts || {})) parts[res] = Math.ceil(n * growth);
    return { money: Math.round((b.cost * growth) / 1000) * 1000, parts };
}

/**
 * Fait tourner la chaîne pendant `seconds`.
 * state : { stock, buildings, storage, speed } ; renvoie { stock, made, cycles } (nouvel objet, l'état n'est pas modifié)
 * Les ateliers travaillent dans l'ordre de la chaîne : ce que fabrique la mine pendant un pas
 * peut être fondu pendant le même pas.
 */
function simulate({ stock, buildings, storage, speed }, seconds, steps = COMPLEX.STEPS) {
    const next = Object.fromEntries(Object.keys(RESOURCES).map((r) => [r, stock[r] || 0]));
    const made = Object.fromEntries(Object.keys(RESOURCES).map((r) => [r, 0]));
    const cycles = {};
    const active = Object.entries(BUILDINGS).filter(([type]) => (buildings[type] || 0) > 0);
    if (seconds <= 0 || !active.length) return { stock: next, made, cycles };

    const n = Math.max(1, Math.min(steps, Math.ceil(seconds)));
    const dt = seconds / n;
    for (let i = 0; i < n; i++) {
        for (const [type, b] of active) {
            let count = buildings[type] * b.rate * speed * dt;
            for (const [res, qty] of Object.entries(b.input)) count = Math.min(count, next[res] / qty);
            count = Math.min(count, Math.max(0, storage - next[b.output]));
            if (count <= 0) continue;
            for (const [res, qty] of Object.entries(b.input)) next[res] = Math.max(0, next[res] - count * qty);
            next[b.output] += count;
            made[b.output] += count;
            cycles[type] = (cycles[type] || 0) + count;
        }
    }
    return { stock: next, made, cycles };
}

/**
 * Équilibre de la chaîne « à terme » (stock vide, entrepôt illimité) : ce que chaque atelier
 * arrive vraiment à faire par seconde, et l'ingrédient qui le freine.
 * Renvoie { buildings: { type: { efficiency, missing } }, flows: { ressource: net / s } }
 */
function chainBalance(buildings, speed) {
    const { cycles } = simulate({ stock: {}, buildings, storage: Infinity, speed }, 1, 1);
    const flows = Object.fromEntries(Object.keys(RESOURCES).map((r) => [r, 0]));
    const result = {};
    for (const [type, b] of Object.entries(BUILDINGS)) {
        const owned = buildings[type] || 0;
        if (!owned) continue;
        const potential = owned * b.rate * speed;
        const done = cycles[type] || 0;
        flows[b.output] += done;
        for (const [res, qty] of Object.entries(b.input)) flows[res] -= done * qty;
        // Ingrédient le plus rare par rapport au besoin
        let missing = null;
        if (done < potential - 1e-9) {
            let worst = Infinity;
            for (const [res, qty] of Object.entries(b.input)) {
                const produced = Object.entries(BUILDINGS)
                    .filter(([, other]) => other.output === res)
                    .reduce((sum, [t, other]) => sum + (buildings[t] || 0) * other.rate * speed, 0);
                const ratio = produced / (potential * qty);
                if (ratio < worst) {
                    worst = ratio;
                    missing = res;
                }
            }
        }
        result[type] = { efficiency: potential ? done / potential : 0, missing };
    }
    return { buildings: result, flows };
}

module.exports = {
    COMPLEX,
    RESOURCES,
    BUILDINGS,
    isBuilding,
    isResource,
    storageOf,
    shippingCap,
    speedOf,
    buildingCost,
    simulate,
    chainBalance
};
