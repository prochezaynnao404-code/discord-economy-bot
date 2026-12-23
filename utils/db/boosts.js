/*
==================================================
BOOSTS DONNÉS PAR LE PROPRIÉTAIRE (/boost)
- Effets : gains (argent), xp, degats (boss), chance, usine (production)
- Un boost par membre et par effet ; userId "*" = tout le monde
- Les boosts s'additionnent aux boissons du bar et entre eux
  (personnel + global)
==================================================
*/

const { addColumns } = require("./columns");

const EVERYONE = "*";

const EFFECTS = {
    gains: { emoji: "💰", label: "Argent", max: 10 },
    xp: { emoji: "✨", label: "XP", max: 10 },
    degats: { emoji: "⚔️", label: "Dégâts", max: 10 },
    chance: { emoji: "🍀", label: "Chance", max: 1 },
    usine: { emoji: "🏭", label: "Usine", max: 10 }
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
    // startsAt : la production de l'usine ne compte le boost qu'à partir de son don
    addColumns(db, "boosts", { startsAt: "INTEGER NOT NULL DEFAULT 0" });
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
                `INSERT INTO boosts (userId, effect, value, expiresAt, givenBy, startsAt) VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT(userId, effect) DO UPDATE SET value = excluded.value,
                 expiresAt = excluded.expiresAt, givenBy = excluded.givenBy, startsAt = excluded.startsAt`
            )
            .run(userId, effect, capped, expiresAt, givenBy, now);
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

    // Périodes actives d'un effet entre from et to (personnel + global), pour la production
    // écoulée de l'usine. Valeurs réduites ensemble si leur somme dépasse le plafond.
    windows(userId, effect, from, to) {
        const rows = this.db
            .prepare(
                "SELECT value, startsAt, expiresAt FROM boosts WHERE userId IN (?, ?) AND effect = ? AND expiresAt > ? AND startsAt < ?"
            )
            .all(userId, EVERYONE, effect, from, to);
        const sum = rows.reduce((s, r) => s + r.value, 0);
        const scale = sum > (EFFECTS[effect]?.max ?? Infinity) ? EFFECTS[effect].max / sum : 1;
        return rows.map((r) => ({
            start: Math.max(r.startsAt, from),
            end: Math.min(r.expiresAt, to),
            value: r.value * scale
        }));
    }

    purgeExpired(now = Date.now()) {
        return this.db.prepare("DELETE FROM boosts WHERE expiresAt <= ?").run(now).changes;
    }
}

module.exports = { BoostRepo, migrateBoosts, EFFECTS, EVERYONE };
