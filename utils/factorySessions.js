const crypto = require("crypto");

const { publicUrl } = require("./drawSessions");
const { businessIcon, iconVersion } = require("./businessRender");
const { businessColor } = require("./businessProfile");
const { syncTitles } = require("./titles");
const { PERKS, perksOf } = require("./business");
const { COMPLEX, RESOURCES, BUILDINGS, isBuilding, isResource, buildingCost, chainBalance } = require("./complex");
const {
    FACTORY,
    PRESTIGE,
    CONTRACTS,
    MACHINES,
    QUANTITIES,
    isMachine,
    machineCost,
    milestoneBoost,
    machineStars,
    levelThreshold,
    dailyCap,
    starMultiplier,
    isContract,
    contractReward,
    ClickTracker
} = require("./factory");

/*
==================================================
USINE : ACTIONS ET LIENS WEB
Chaque membre de l'entreprise reçoit un lien secret vers /usine/<jeton>.
La page n'envoie que des intentions (nombre de clics, machine voulue, livraison) :
le bot vérifie que le joueur travaille toujours là, puis fait tous les calculs.
==================================================
*/

const TTL = 12 * 60 * 60 * 1000;
const sessions = new Map(); // jeton -> session
const tracker = new ClickTracker();

const webFactoryEnabled = () => Boolean(publicUrl());

// Renvoie le lien en cours de ce joueur s'il en a déjà un
function openFactorySession({ economy, userId, businessId, userName = (id) => id }, now = Date.now()) {
    for (const s of sessions.values()) {
        if (s.userId === userId && s.businessId === businessId && s.economy === economy && s.expiresAt > now) {
            s.expiresAt = now + TTL;
            return s;
        }
    }
    const token = crypto.randomBytes(24).toString("base64url");
    const session = {
        token,
        economy,
        userId,
        businessId,
        userName,
        expiresAt: now + TTL,
        url: `${publicUrl()}/usine/${token}`
    };
    sessions.set(token, session);
    return session;
}

// null si le lien est inconnu ou expiré, ou si le joueur ne travaille plus dans l'entreprise
function getFactorySession(token, now = Date.now()) {
    const session = typeof token === "string" ? sessions.get(token) : null;
    if (!session) return null;
    if (session.expiresAt <= now || !session.economy.factory.getRole(session.businessId, session.userId)) {
        sessions.delete(token);
        return null;
    }
    return session;
}

// Clics d'un joueur, limités puis multipliés par la cadence et l'équipe (page web et Discord)
function produce({ economy, businessId, userId }, clicks, now = Date.now()) {
    if (!economy.factory.getRole(businessId, userId)) return null;
    const { accepted, multiplier } = tracker.register(userId, businessId, clicks, now);
    return economy.factory.produce(businessId, userId, accepted, multiplier, now);
}

// État de l'usine vu par ce joueur (objet JSON pour la page)
function factoryView({ economy, businessId, userId, userName }, now = Date.now()) {
    const biz = economy.business.getBusiness(businessId);
    const f = economy.factory.getFactory(businessId, now);
    const { cadence, team, mates } = tracker.peek(userId, businessId, now);
    const maxed = f.level >= FACTORY.LEVEL_MAX;
    const color = businessColor(biz);
    return {
        name: biz.name,
        slogan: biz.slogan,
        color,
        // Change dès que le logo change : la page sait quand le recharger
        iconVersion: iconVersion(economy, biz),
        isOwner: biz.ownerId === userId, // construire, délocaliser
        canManage: economy.business.canManage(businessId, userId), // livrer, expédier, honorer les commandes
        myPending: economy.factory.pendingCrates(businessId, userId), // caisses pas encore payées par une livraison
        crates: f.crates,
        produced: f.produced,
        perSecond: f.perSecond,
        perClick: f.perClick,
        cadence,
        team,
        mates,
        level: {
            value: f.level,
            from: levelThreshold(f.level),
            next: maxed ? null : levelThreshold(f.level + 1),
            nextCap: maxed ? null : dailyCap(f.level + 1, f.stars)
        },
        prestige: {
            stars: f.stars,
            max: PRESTIGE.MAX_STARS,
            production: f.starMultiplier,
            capBonus: f.stars * PRESTIGE.CAP,
            canDelocalize: f.canDelocalize,
            // Ce que donnerait la prochaine étoile
            next:
                f.stars < PRESTIGE.MAX_STARS
                    ? {
                          production: starMultiplier(f.stars + 1),
                          capBonus: (f.stars + 1) * PRESTIGE.CAP,
                          starter: PRESTIGE.STARTER_CRATES * (f.stars + 1),
                          unlocks: Object.values(MACHINES)
                              .filter((m) => m.stars === f.stars + 1)
                              .map((m) => `${m.emoji} ${m.name}`)
                      }
                    : null
        },
        boost: f.boost,
        ownerBoost: f.ownerBoost,
        choice: {
            delocalize: f.canDelocalize,
            expand: f.canExpand,
            complexLevel: economy.complex.levelOf(businessId),
            complexMax: COMPLEX.MAX_LEVEL,
            // Avantage d'entreprise débloqué par le prochain choix (null s'ils le sont tous)
            nextPerk: perkInfo(perksOf(economy.business.perkRank(businessId)).next)
        },
        complex: complexView(economy, businessId, now),
        contractsDone: f.contractsDone,
        contracts: economy.factory.getContracts(businessId, now).map((c) => ({
            slot: c.slot,
            period: c.period,
            emoji: CONTRACTS[c.slot].emoji,
            name: CONTRACTS[c.slot].name,
            weekly: Boolean(CONTRACTS[c.slot].weekly),
            client: c.client,
            crates: c.crates,
            reward: contractReward(c),
            done: c.done
        })),
        sale: f.sale,
        vault: biz.vault,
        machines: Object.entries(MACHINES).map(([type, m]) => {
            const owned = f.machines[type] || 0;
            const milestone = (Math.floor(owned / FACTORY.MILESTONE) + 1) * FACTORY.MILESTONE;
            return {
                type,
                stars: machineStars(type), // étoiles nécessaires
                locked: machineStars(type) > f.stars,
                name: m.name,
                emoji: m.emoji,
                owned,
                unit: (m.rate || m.click) * milestoneBoost(owned) * f.starMultiplier, // apport actuel d'un exemplaire
                perClick: Boolean(m.click),
                milestone: milestone > FACTORY.MACHINE_MAX ? null : milestone,
                costs: Object.fromEntries(QUANTITIES.map((q) => [q, machineCost(type, owned, q)]))
            };
        }),
        workers: economy.factory.topWorkers(businessId).map((w) => ({
            name: userName(w.userId),
            you: w.userId === userId,
            clicks: w.clicks,
            produced: w.produced
        })),
        rules: {
            price: FACTORY.CRATE_PRICE,
            workerShare: FACTORY.WORKER_SHARE,
            clickRate: FACTORY.CLICK_RATE,
            cadenceFull: FACTORY.CADENCE_FULL,
            cadenceDecay: FACTORY.CADENCE_DECAY
        }
    };
}

const perkInfo = (p) => p && { emoji: p.emoji, name: p.name, description: p.description };

// Avantage débloqué en atteignant ce rang (null au-delà du dernier)
const perkAt = (rank) => perkInfo(PERKS.find((p) => p.rank === rank) || null);

// Complexe industriel vu par la page (null s'il n'est pas construit)
function complexView(economy, businessId, now = Date.now()) {
    const c = economy.complex.getComplex(businessId, now);
    if (!c) return null;
    const balance = chainBalance(c.buildings, c.speed);
    return {
        level: c.level,
        maxLevel: COMPLEX.MAX_LEVEL,
        speed: c.speed,
        employees: c.employees,
        storage: c.storage,
        shipping: c.shipping,
        shippedTotal: c.shippedTotal,
        resources: Object.entries(RESOURCES).map(([id, r]) => ({
            id,
            emoji: r.emoji,
            name: r.name,
            value: r.value,
            amount: c.stock[id],
            flow: balance.flows[id], // net par seconde, chaîne équilibrée
            full: c.stock[id] >= c.storage - 1e-6
        })),
        buildings: Object.entries(BUILDINGS).map(([type, b]) => {
            const owned = c.buildings[type] || 0;
            const cost = buildingCost(type, owned);
            const state = balance.buildings[type];
            return {
                type,
                emoji: b.emoji,
                name: b.name,
                owned,
                locked: b.level > c.level,
                level: b.level,
                recipe:
                    (Object.keys(b.input).length
                        ? Object.entries(b.input)
                              .map(([res, n]) => `${n} ${RESOURCES[res].emoji}`)
                              .join(" + ") + " → "
                        : "") + `1 ${RESOURCES[b.output].emoji}`,
                perSecond: b.rate * c.speed, // cycles par seconde pour un atelier
                efficiency: state ? state.efficiency : null,
                missing: state?.missing ? RESOURCES[state.missing].name : null,
                outputFull: c.stock[b.output] >= c.storage - 1e-6,
                cost: cost && {
                    money: cost.money,
                    parts: Object.entries(cost.parts).map(([res, n]) => ({ id: res, emoji: RESOURCES[res].emoji, n }))
                }
            };
        })
    };
}

const BUILD_ERRORS = {
    none: "Seul le fondateur peut construire des ateliers.",
    missing: "Le complexe n'est pas encore construit.",
    locked: "Cet atelier se débloque avec un niveau de complexe de plus.",
    max: "Nombre maximum atteint pour cet atelier.",
    money: "Pas assez d'argent en poche.",
    parts: "Pas assez de matériaux dans le stock du complexe."
};

const EXPAND_ERRORS = {
    none: "Seul le fondateur peut investir dans le complexe.",
    level: `L'usine doit être au niveau ${FACTORY.LEVEL_MAX} pour investir dans le complexe.`,
    max: `Le complexe est déjà au niveau ${COMPLEX.MAX_LEVEL} : le maximum.`
};

const BUY_ERRORS = {
    none: "Tu ne travailles plus dans cette entreprise.",
    locked: "Cette machine se débloque avec une délocalisation de plus.",
    max: "Nombre maximum atteint pour cette machine.",
    crates: "Pas assez de caisses."
};

const DELOCALIZE_ERRORS = {
    none: "Seul le fondateur peut délocaliser l'usine.",
    level: `L'usine doit être au niveau ${FACTORY.LEVEL_MAX} pour être délocalisée.`,
    max: `Ton usine a déjà ${PRESTIGE.MAX_STARS} étoiles : le maximum.`
};

const CONTRACT_ERRORS = {
    none: "Seuls le fondateur et son bras droit peuvent honorer les commandes.",
    invalid: "Cette commande n'est plus disponible.",
    done: "Cette commande a déjà été honorée.",
    crates: "Pas assez de caisses en stock pour cette commande."
};

/**
 * Action reçue de la page : { type: "click", clicks } | { type: "buy", machine, quantity } | { type: "sell" }
 *   | { type: "delocalize" } | { type: "expand" } | { type: "contract", slot }
 *   | { type: "build", building } | { type: "ship", resource? }
 * Renvoie { status: "ok" | "expired" | "invalid" | "refused", error?, sold?, stars?, complexLevel?, shipped?,
 *   contract?, titles? }
 */
function submitAction(token, body, now = Date.now()) {
    const session = getFactorySession(token, now);
    if (!session) return { status: "expired" };
    const { economy, businessId, userId } = session;
    const { type, clicks, machine, quantity, slot, building, resource } = body || {};
    const result = { status: "ok" };

    if (type === "click") {
        if (!Number.isInteger(clicks) || clicks < 1 || clicks > 1000) return { status: "invalid" };
        produce(session, clicks, now);
    } else if (type === "buy") {
        if (typeof machine !== "string" || !isMachine(machine) || !QUANTITIES.includes(quantity)) {
            return { status: "invalid" };
        }
        const status = economy.factory.buyMachine(businessId, userId, machine, quantity, now);
        if (status !== "ok") return { status: "refused", error: BUY_ERRORS[status] };
    } else if (type === "sell") {
        const sold = economy.factory.sellCrates(businessId, userId, now);
        if (!sold) return { status: "refused", error: "Seuls le fondateur et son bras droit peuvent livrer." };
        if (!sold.crates) return { status: "refused", error: "Aucune caisse à livrer pour l'instant." };
        result.sold = sold;
    } else if (type === "delocalize") {
        const done = economy.factory.delocalize(businessId, userId, now);
        if (done.status !== "ok") return { status: "refused", error: DELOCALIZE_ERRORS[done.status] };
        result.stars = done.stars;
        result.perk = perkAt(economy.business.perkRank(businessId));
        result.titles = syncTitles(economy, userId, now).map((t) => t.name);
    } else if (type === "expand") {
        const done = economy.factory.expand(businessId, userId, now);
        if (done.status !== "ok") return { status: "refused", error: EXPAND_ERRORS[done.status] };
        result.complexLevel = done.complexLevel;
        result.perk = perkAt(economy.business.perkRank(businessId));
        result.titles = syncTitles(economy, userId, now).map((t) => t.name);
    } else if (type === "build") {
        if (typeof building !== "string" || !isBuilding(building)) return { status: "invalid" };
        const status = economy.complex.build(businessId, userId, building, now);
        if (status !== "ok") return { status: "refused", error: BUILD_ERRORS[status] };
    } else if (type === "ship") {
        if (resource != null && (typeof resource !== "string" || !isResource(resource))) {
            return { status: "invalid" };
        }
        const done = economy.complex.ship(businessId, userId, resource ?? null, now);
        if (done.status === "none")
            return { status: "refused", error: "Seuls le fondateur et son bras droit peuvent expédier." };
        if (done.status === "missing") return { status: "refused", error: BUILD_ERRORS.missing };
        if (!done.units)
            return { status: "refused", error: "Rien à expédier (stock vide ou limite du jour atteinte)." };
        result.shipped = { units: done.units, value: done.value };
        result.titles = syncTitles(economy, userId, now).map((t) => t.name);
    } else if (type === "contract") {
        if (typeof slot !== "string" || !isContract(slot)) return { status: "invalid" };
        const done = economy.factory.fulfillContract(businessId, userId, slot, now);
        if (done.status !== "ok") return { status: "refused", error: CONTRACT_ERRORS[done.status] };
        result.contract = { name: CONTRACTS[slot].name, reward: contractReward(done.contract) };
        result.titles = syncTitles(economy, userId, now).map((t) => t.name);
    } else {
        return { status: "invalid" };
    }
    session.expiresAt = now + TTL;
    return result;
}

const sessionIcon = ({ economy, businessId }) => businessIcon(economy, economy.business.getBusiness(businessId));

setInterval(() => {
    const now = Date.now();
    tracker.sweep(now);
    for (const [token, s] of sessions) if (s.expiresAt <= now) sessions.delete(token);
}, 60 * 1000).unref();

module.exports = {
    openFactorySession,
    getFactorySession,
    submitAction,
    factoryView,
    produce,
    sessionIcon,
    webFactoryEnabled,
    BUY_ERRORS,
    DELOCALIZE_ERRORS,
    CONTRACT_ERRORS,
    EXPAND_ERRORS,
    BUILD_ERRORS,
    complexView
};
