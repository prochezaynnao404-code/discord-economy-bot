const crypto = require("crypto");

const { publicUrl } = require("./drawSessions");
const { applyBonus } = require("./levels");
const { strikeMany, afterDamage, TIRED_TEXT } = require("./boss");
const { CONFIG, BOSSES, MATERIALS, UPGRADES, mercDamage } = require("./bossRules");

/*
==================================================
BOSS : ARÈNE WEB
Chaque joueur reçoit un lien secret vers /arene/<jeton> (depuis /boss combattre).
La page n'envoie que des intentions (nombre de clics, amélioration voulue) :
le bot limite la cadence, vérifie l'endurance et fait tous les calculs.
==================================================
*/

const TTL = 12 * 60 * 60 * 1000;
const MAX_BATCH = 50;
const sessions = new Map(); // jeton -> session

const webBossEnabled = () => Boolean(publicUrl());

// Réutilise le lien en cours du joueur sur ce serveur s'il en a déjà un
function openBossSession({ client, economy, userId, guildId }, now = Date.now()) {
    for (const s of sessions.values()) {
        if (s.userId === userId && s.guildId === guildId && s.economy === economy && s.expiresAt > now) {
            s.expiresAt = now + TTL;
            return s;
        }
    }
    const token = crypto.randomBytes(24).toString("base64url");
    const session = {
        token,
        client,
        economy,
        userId,
        guildId,
        expiresAt: now + TTL,
        url: `${publicUrl()}/arene/${token}`
    };
    sessions.set(token, session);
    return session;
}

function getBossSession(token, now = Date.now()) {
    const session = typeof token === "string" ? sessions.get(token) : null;
    if (!session) return null;
    if (session.expiresAt <= now) {
        sessions.delete(token);
        return null;
    }
    return session;
}

function userName(client, id) {
    const cached = client?.users?.cache?.get(id);
    if (!cached) client?.users?.fetch?.(id).catch(() => {}); // prêt à la prochaine actualisation
    return cached ? cached.globalName || cached.username : "Combattant";
}

// État vu par ce joueur (objet JSON pour la page)
function bossView({ client, economy, userId, guildId }, now = Date.now()) {
    const boss = economy.boss.activeInGuild(guildId);
    const gear = economy.boss.getGear(userId, now);
    const user = economy.getUser(userId);
    const mats = economy.boss.materials(userId);
    const drink = economy.bar.drinkBoost(userId, "degats", 100, now) - 100;

    let fight = null;
    if (boss) {
        const b = BOSSES[boss.bossKey];
        const hits = economy.boss.hits(boss.id);
        const index = hits.findIndex((h) => h.userId === userId);
        fight = {
            name: b.name,
            emoji: b.emoji,
            intro: b.intro,
            hp: boss.hp,
            maxHp: boss.maxHp,
            reward: boss.reward,
            endsIn: Math.max(0, boss.endsAt - now),
            fighters: hits.length,
            myDamage: index === -1 ? 0 : hits[index].damage,
            rank: index === -1 ? null : index + 1,
            top: hits
                .filter((h) => h.damage > 0)
                .slice(0, 10)
                .map((h) => ({ name: userName(client, h.userId), damage: h.damage, you: h.userId === userId }))
        };
    }

    return {
        fight,
        stamina: {
            value: gear.stamina,
            max: gear.maxStamina,
            nextIn: gear.stamina < gear.maxStamina ? Math.max(0, gear.staminaAt + CONFIG.STAMINA_REGEN - now) : null,
            regen: CONFIG.STAMINA_REGEN
        },
        stats: {
            perClick: Math.floor((applyBonus(UPGRADES.arme.effect(gear.arme), user.level) * (100 + drink)) / 100),
            crit: UPGRADES.precision.effect(gear.precision),
            critMultiplier: CONFIG.CRIT_MULTIPLIER,
            mercPerMin: mercDamage(gear),
            drink
        },
        money: user.money,
        materials: Object.entries(MATERIALS).map(([key, m]) => ({
            key,
            emoji: m.emoji,
            name: m.name,
            amount: mats[key]
        })),
        upgrades: Object.entries(UPGRADES).map(([key, u]) => {
            const level = gear[key];
            const maxed = level >= u.max;
            const cost = maxed ? null : u.cost(level + 1);
            return {
                key,
                emoji: u.emoji,
                name: u.name,
                level,
                max: u.max,
                current: u.format(u.effect(level)),
                next: maxed ? null : u.format(u.effect(level + 1)),
                cost: cost && {
                    money: cost.money,
                    materials: Object.entries(cost.materials)
                        .filter(([, n]) => n > 0)
                        .map(([k, n]) => ({ emoji: MATERIALS[k].emoji, amount: n, enough: mats[k] >= n }))
                },
                affordable:
                    Boolean(cost) &&
                    user.money >= cost.money &&
                    Object.entries(cost.materials).every(([k, n]) => mats[k] >= n)
            };
        }),
        rules: { clickRate: CONFIG.CLICK_RATE, burst: CONFIG.CLICK_BURST, mercWindow: CONFIG.MERC_WINDOW }
    };
}

const UPGRADE_ERRORS = {
    max: "Niveau maximum déjà atteint.",
    money: "Pas assez d'argent en poche.",
    materials: "Pas assez de matériaux."
};

/**
 * Action reçue de la page : { type: "click", clicks } | { type: "upgrade", key }
 * Renvoie { status: "ok" | "expired" | "invalid" | "refused", error?, hit? }
 */
async function submitBossAction(token, body, now = Date.now()) {
    const session = getBossSession(token, now);
    if (!session) return { status: "expired" };
    const { client, economy, userId, guildId } = session;
    const { type, clicks, key } = body || {};
    session.expiresAt = now + TTL;

    if (type === "click") {
        if (!Number.isInteger(clicks) || clicks < 1 || clicks > MAX_BATCH) return { status: "invalid" };
        const boss = economy.boss.activeInGuild(guildId);
        if (!boss) return { status: "refused", error: "Aucun boss en vie pour l'instant." };
        const hit = strikeMany(economy, boss.id, userId, clicks, now);
        if (hit.accepted) await afterDamage(client, economy, boss.id, hit.killed);
        if (hit.status === "tired") return { status: "refused", error: TIRED_TEXT, hit };
        if (hit.status === "over") return { status: "refused", error: "Ce boss n'est plus là.", hit };
        return { status: "ok", hit };
    }
    if (type === "upgrade") {
        if (typeof key !== "string" || !Object.hasOwn(UPGRADES, key)) return { status: "invalid" };
        const status = economy.boss.upgrade(userId, key, now);
        if (status !== "ok") return { status: "refused", error: UPGRADE_ERRORS[status] };
        return { status: "ok" };
    }
    return { status: "invalid" };
}

setInterval(() => {
    const now = Date.now();
    for (const [token, s] of sessions) if (s.expiresAt <= now) sessions.delete(token);
}, 60 * 1000).unref();

module.exports = { webBossEnabled, openBossSession, getBossSession, bossView, submitBossAction, MAX_BATCH };
