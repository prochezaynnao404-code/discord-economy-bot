/*
==================================================
BOOSTS DONNÉS PAR LE PROPRIÉTAIRE (/boost)
- Effets : gains (argent), xp, degats (boss), chance
- Un boost par membre et par effet ; userId "*" = tout le monde
- Les boosts s'additionnent aux boissons du bar et entre eux
  (personnel + global)
==================================================
*/

const EVERYONE = "*";

const EFFECTS = {
    gains: { emoji: "💰", label: "Argent", max: 10 },
    xp: { emoji: "✨", label: "XP", max: 10 },
    degats: { emoji: "⚔️", label: "Dégâts", max: 10 },
    chance: { emoji: "🍀", label: "Chance", max: 1 }
};

function migrateBoosts(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS boosts (
            userId TEXT NOT NULL,
            effect TEXT NOT NULL,
            value REAL NOT NULL,
            expiresAt INTEGER NOT NULL,
            givenBy TEXT,
            PRIMARY KEY (userId, effect)
        );
    `);
}

class BoostRepo {
    constructor(db) {
        this.db = db;
    }

    // value : 0.5 = +50 %. Remplace un boost du même effet déjà actif. userId EVERYONE = global
    give(userId, effect, value, duration, givenBy = null, now = Date.now()) {
        const info = EFFECTS[effect];
        if (!info) throw new Error(`Effet inconnu : ${effect}`);
        if (!(value > 0) || !(duration > 0)) throw new Error("Valeur et durée doivent être positives");
        const capped = Math.min(value, info.max);
        const expiresAt = now + duration;
        this.db
            .prepare(
                `INSERT INTO boosts (userId, effect, value, expiresAt, givenBy) VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(userId, effect) DO UPDATE SET value = excluded.value,
                 expiresAt = excluded.expiresAt, givenBy = excluded.givenBy`
            )
            .run(userId, effect, capped, expiresAt, givenBy);
        return { userId, effect, value: capped, expiresAt };
    }

    // effect null = tous les effets. Renvoie le nombre de boosts retirés
    remove(userId, effect = null) {
        const r = effect
            ? this.db.prepare("DELETE FROM boosts WHERE userId = ? AND effect = ?").run(userId, effect)
            : this.db.prepare("DELETE FROM boosts WHERE userId = ?").run(userId);
        return r.changes;
    }

    // Boosts actifs d'un membre : les siens et ceux de tout le monde
    active(userId, now = Date.now()) {
        return this.db
            .prepare("SELECT * FROM boosts WHERE userId IN (?, ?) AND expiresAt > ? ORDER BY effect, userId")
            .all(userId, EVERYONE, now)
            .map((b) => ({ ...b, global: b.userId === EVERYONE }));
    }

    // Tous les boosts actifs (pour la vue d'ensemble du propriétaire)
    all(now = Date.now()) {
        return this.db.prepare("SELECT * FROM boosts WHERE expiresAt > ? ORDER BY userId, effect").all(now);
    }

    // Bonus total d'un effet (0.5 = +50 %), plafonné
    total(userId, effect, now = Date.now()) {
        const row = this.db
            .prepare("SELECT SUM(value) AS v FROM boosts WHERE userId IN (?, ?) AND effect = ? AND expiresAt > ?")
            .get(userId, EVERYONE, effect, now);
        return Math.min(row?.v || 0, EFFECTS[effect]?.max ?? Infinity);
    }

    purgeExpired(now = Date.now()) {
        return this.db.prepare("DELETE FROM boosts WHERE expiresAt <= ?").run(now).changes;
    }
}

module.exports = { BoostRepo, migrateBoosts, EFFECTS, EVERYONE };
