const { UNIQUE_CARD } = require("../collection");

const MAX_TRIES = 8; // par heure
const HOUR = 60 * 60 * 1000;

function migrateEnigma(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS enigma_players (
            userId TEXT PRIMARY KEY,
            stage INTEGER NOT NULL DEFAULT 1,
            tries INTEGER NOT NULL DEFAULT 0,
            triesHour INTEGER NOT NULL DEFAULT 0,
            finishedAt INTEGER
        );
        -- Étapes déjà atteintes par quelqu'un, avec la clé qui les ouvre
        CREATE TABLE IF NOT EXISTS enigma_keys (
            stage INTEGER PRIMARY KEY,
            key BLOB,
            openedAt INTEGER NOT NULL
        );
    `);
}

class EnigmaRepo {
    constructor(db, collection) {
        this.db = db;
        this.collection = collection;
    }

    get(userId) {
        return this.db.prepare("SELECT * FROM enigma_players WHERE userId = ?").get(userId);
    }

    // Première visite : le joueur entre à l'étape 1
    join(userId, now = Date.now()) {
        this.db.prepare("INSERT OR IGNORE INTO enigma_players (userId) VALUES (?)").run(userId);
        this.#open(1, null, now);
        return this.get(userId);
    }

    #open(stage, key, now) {
        this.db
            .prepare(
                "INSERT INTO enigma_keys (stage, key, openedAt) VALUES (?, ?, ?) ON CONFLICT(stage) DO UPDATE SET key = excluded.key"
            )
            .run(stage, key, now);
    }

    // { key, openedAt } ; openedAt : quand le premier joueur y est arrivé
    opened(stage) {
        return this.db.prepare("SELECT key, openedAt FROM enigma_keys WHERE stage = ?").get(stage);
    }

    // Compte un essai ; faux si le joueur en a trop fait cette heure-ci
    useTry(userId, now = Date.now()) {
        const hour = Math.floor(now / HOUR);
        return (
            this.db
                .prepare(
                    `UPDATE enigma_players
                     SET tries = CASE WHEN triesHour = @hour THEN tries + 1 ELSE 1 END, triesHour = @hour
                     WHERE userId = @userId AND (triesHour <> @hour OR tries < @max)`
                )
                .run({ userId, hour, max: MAX_TRIES }).changes === 1
        );
    }

    // Passe à l'étape suivante. { status: "ok", first, finished } | { status: "late" } (déjà passé)
    advance(userId, from, key, { last = false, now = Date.now() } = {}) {
        return this.db.transaction(() => {
            const first = last && !this.winner();
            const { changes } = this.db
                .prepare("UPDATE enigma_players SET stage = stage + 1, finishedAt = ? WHERE userId = ? AND stage = ?")
                .run(last ? now : null, userId, from);
            if (!changes) return { status: "late" };
            this.#open(from + 1, key, now);
            if (first) this.collection.grant(userId, UNIQUE_CARD);
            return { status: "ok", first, finished: last };
        })();
    }

    // Le premier à avoir terminé
    winner() {
        return this.db
            .prepare(
                "SELECT userId FROM enigma_players WHERE finishedAt IS NOT NULL ORDER BY finishedAt, rowid LIMIT 1"
            )
            .get()?.userId;
    }

    titleStats(userId) {
        return {
            enigmaFirst: this.winner() === userId ? 1 : 0,
            enigmaDone: this.get(userId)?.finishedAt ? 1 : 0
        };
    }
}

module.exports = { MAX_TRIES, EnigmaRepo, migrateEnigma };
