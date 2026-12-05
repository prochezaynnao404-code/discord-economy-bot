const { ELO, eloDelta } = require("../elo");

function migrateChess(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS chess_ratings (
            userId TEXT PRIMARY KEY,
            rating INTEGER NOT NULL,
            peak INTEGER NOT NULL,
            games INTEGER NOT NULL DEFAULT 0,
            wins INTEGER NOT NULL DEFAULT 0,
            losses INTEGER NOT NULL DEFAULT 0,
            draws INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_chess_rating ON chess_ratings(rating DESC);
    `);
}

const fresh = (userId) => ({ userId, rating: ELO.START, peak: ELO.START, games: 0, wins: 0, losses: 0, draws: 0 });

// Elo des échecs
class ChessRepo {
    constructor(db) {
        this.db = db;
    }

    getRating(userId) {
        return this.db.prepare("SELECT * FROM chess_ratings WHERE userId = ?").get(userId) || fresh(userId);
    }

    #save(r, delta, score) {
        const rating = Math.max(ELO.FLOOR, r.rating + delta);
        const column = score === 1 ? "wins" : score === 0 ? "losses" : "draws";
        const next = { ...r, rating, peak: Math.max(r.peak, rating), games: r.games + 1, [column]: r[column] + 1 };
        this.db
            .prepare(
                `INSERT INTO chess_ratings (userId, rating, peak, games, wins, losses, draws)
                 VALUES (@userId, @rating, @peak, @games, @wins, @losses, @draws)
                 ON CONFLICT(userId) DO UPDATE SET rating = excluded.rating, peak = excluded.peak,
                 games = excluded.games, wins = excluded.wins, losses = excluded.losses, draws = excluded.draws`
            )
            .run(next);
        return { userId: r.userId, before: r.rating, after: rating, delta: rating - r.rating };
    }

    // Partie entre deux joueurs ; scoreA : 1, 0,5 ou 0. Renvoie [changeA, changeB]
    recordDuel(aId, bId, scoreA) {
        return this.db.transaction(() => {
            const a = this.getRating(aId);
            const b = this.getRating(bId);
            const da = eloDelta(a.rating, b.rating, scoreA, a.games);
            const db = eloDelta(b.rating, a.rating, 1 - scoreA, b.games);
            return [this.#save(a, da, scoreA), this.#save(b, db, 1 - scoreA)];
        })();
    }

    // Partie contre le bot (Elo fixe selon la difficulté, compte à moitié)
    recordBotGame(userId, level, score) {
        return this.db.transaction(() => {
            const r = this.getRating(userId);
            const bot = ELO.BOTS[level] ?? ELO.START;
            return this.#save(r, eloDelta(r.rating, bot, score, r.games, ELO.BOT_FACTOR), score);
        })();
    }

    topRatings(limit = 10) {
        return this.db
            .prepare("SELECT * FROM chess_ratings WHERE games > 0 ORDER BY rating DESC, games DESC LIMIT ?")
            .all(limit);
    }

    // Place au classement (1 = premier), null si aucune partie classée
    rankPosition(userId) {
        const r = this.db.prepare("SELECT rating FROM chess_ratings WHERE userId = ? AND games > 0").get(userId);
        if (!r) return null;
        return (
            this.db.prepare("SELECT COUNT(*) AS n FROM chess_ratings WHERE games > 0 AND rating > ?").get(r.rating).n +
            1
        );
    }
}

module.exports = { ChessRepo, migrateChess };
