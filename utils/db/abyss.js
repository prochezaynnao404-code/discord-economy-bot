const { UNIQUE_CARDS_BY_RIDDLE } = require("../collection");

const MAX_TRIES = 3; // par heure
const HOUR = 60 * 60 * 1000;

function migrateAbyss(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS abyss_players (
            userId TEXT PRIMARY KEY,
            stage INTEGER NOT NULL DEFAULT 1,
            stageAt INTEGER NOT NULL, -- arrivée à cette porte
            vars TEXT NOT NULL DEFAULT '{}', -- notes de la porte en cours, vidées à la suivante
            tries INTEGER NOT NULL DEFAULT 0,
            triesHour INTEGER NOT NULL DEFAULT 0,
            finishedAt INTEGER
        );
    `);
}

class AbyssRepo {
    constructor(db, collection) {
        this.db = db;
        this.collection = collection;
    }

    get(userId) {
        const row = this.db.prepare("SELECT * FROM abyss_players WHERE userId = ?").get(userId);
        return row && { ...row, vars: JSON.parse(row.vars) };
    }

    join(userId, now = Date.now()) {
        this.db.prepare("INSERT OR IGNORE INTO abyss_players (userId, stageAt) VALUES (?, ?)").run(userId, now);
        return this.get(userId);
    }

    // Seulement si le joueur est toujours à cette porte
    setVars(userId, stage, vars) {
        this.db
            .prepare("UPDATE abyss_players SET vars = ? WHERE userId = ? AND stage = ?")
            .run(JSON.stringify(vars), userId, stage);
    }

    // Compte un essai ; faux si le joueur en a trop fait cette heure-ci
    useTry(userId, now = Date.now()) {
        const hour = Math.floor(now / HOUR);
        return (
            this.db
                .prepare(
                    `UPDATE abyss_players
                     SET tries = CASE WHEN triesHour = @hour THEN tries + 1 ELSE 1 END, triesHour = @hour
                     WHERE userId = @userId AND (triesHour <> @hour OR tries < @max)`
                )
                .run({ userId, hour, max: MAX_TRIES }).changes === 1
        );
    }

    // Porte suivante, avec ses trois essais. { status: "ok", first, finished } | { status: "late" } (déjà passée)
    advance(userId, from, { last = false, now = Date.now() } = {}) {
        return this.db.transaction(() => {
            const first = last && !this.winner();
            const { changes } = this.db
                .prepare(
                    `UPDATE abyss_players SET stage = stage + 1, stageAt = ?, vars = '{}', tries = 0, finishedAt = ?
                     WHERE userId = ? AND stage = ? AND finishedAt IS NULL`
                )
                .run(now, last ? now : null, userId, from);
            if (!changes) return { status: "late" };
            if (first) this.collection.grant(userId, UNIQUE_CARDS_BY_RIDDLE.abime);
            return { status: "ok", first, finished: last };
        })();
    }

    winner() {
        return this.db
            .prepare("SELECT userId FROM abyss_players WHERE finishedAt IS NOT NULL ORDER BY finishedAt, rowid LIMIT 1")
            .get()?.userId;
    }

    titleStats(userId) {
        return {
            abyssFirst: this.winner() === userId ? 1 : 0,
            abyssDone: this.get(userId)?.finishedAt ? 1 : 0
        };
    }
}

module.exports = { MAX_TRIES, AbyssRepo, migrateAbyss };
