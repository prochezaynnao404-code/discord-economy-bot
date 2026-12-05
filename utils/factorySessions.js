const crypto = require("crypto");

const { publicUrl } = require("./drawSessions");
const { businessIcon } = require("./businessRender");
const { businessColor } = require("./businessProfile");
const {
    FACTORY,
    MACHINES,
    QUANTITIES,
    isMachine,
    machineCost,
    milestoneBoost,
    levelThreshold,
    dailyCap,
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
        iconVersion: crypto
            .createHash("sha1")
            .update(`${economy.business.getIconVersion(biz.id)}|${color}|${biz.name}`)
            .digest("hex")
            .slice(0, 10),
        canManage: economy.factory.getRole(businessId, userId) === "owner",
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
            nextCap: maxed ? null : dailyCap(f.level + 1)
        },
        sale: f.sale,
        vault: biz.vault,
        machines: Object.entries(MACHINES).map(([type, m]) => {
            const owned = f.machines[type] || 0;
            const milestone = (Math.floor(owned / FACTORY.MILESTONE) + 1) * FACTORY.MILESTONE;
            return {
                type,
                name: m.name,
                emoji: m.emoji,
                owned,
                unit: (m.rate || m.click) * milestoneBoost(owned), // apport actuel d'un exemplaire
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

const BUY_ERRORS = {
    none: "Tu ne travailles plus dans cette entreprise.",
    max: "Nombre maximum atteint pour cette machine.",
    crates: "Pas assez de caisses."
};

/**
 * Action reçue de la page : { type: "click", clicks } | { type: "buy", machine, quantity } | { type: "sell" }
 * Renvoie { status: "ok" | "expired" | "invalid" | "refused", error?, sold? }
 */
function submitAction(token, body, now = Date.now()) {
    const session = getFactorySession(token, now);
    if (!session) return { status: "expired" };
    const { economy, businessId, userId } = session;
    const { type, clicks, machine, quantity } = body || {};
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
        if (!sold) return { status: "refused", error: "Seul le fondateur peut livrer les caisses." };
        if (!sold.crates) return { status: "refused", error: "Aucune caisse à livrer pour l'instant." };
        result.sold = sold;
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
    BUY_ERRORS
};
