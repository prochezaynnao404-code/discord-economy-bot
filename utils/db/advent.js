const { doorReward } = require("../advent");

function migrateAdvent(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS advent_doors (
            userId TEXT NOT NULL,
            year INTEGER NOT NULL,
            day INTEGER NOT NULL,
            money INTEGER NOT NULL,
            xp INTEGER NOT NULL,
            golden INTEGER NOT NULL DEFAULT 0,
            openedAt INTEGER NOT NULL,
            PRIMARY KEY (userId, year, day)
        );
    `);
}

// Calendrier de l'Avent : une case par jour, récompense en argent et en XP.
// `users` fournit ensureUser, addMoney et addXp (l'instance Economy) : mêmes connexion et transactions.
class AdventRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    getAdventDoors(userId, year) {
        return this.db
            .prepare(
                "SELECT day, money, xp, golden, openedAt FROM advent_doors WHERE userId = ? AND year = ? ORDER BY day"
            )
            .all(userId, year);
    }

    // Ouvre la case `day` de l'année `year`. Renvoie { ok: false } si elle est déjà ouverte.
    openAdventDoor(userId, year, day, { multiplier = 1, roll = Math.random() } = {}, now = Date.now()) {
        return this.db.transaction(() => {
            this.users.ensureUser(userId);
            const opened = this.db
                .prepare("SELECT COUNT(*) AS n FROM advent_doors WHERE userId = ? AND year = ?")
                .get(userId, year).n;
            const reward = doorReward(day, { multiplier, roll, opened });
            const insert = this.db
                .prepare(
                    "INSERT OR IGNORE INTO advent_doors (userId, year, day, money, xp, golden, openedAt) VALUES (?, ?, ?, ?, ?, ?, ?)"
                )
                .run(userId, year, day, reward.money, reward.xp, reward.golden ? 1 : 0, now);
            if (insert.changes === 0) return { ok: false };
            this.users.addMoney(userId, reward.money);
            const level = this.users.addXp(userId, reward.xp);
            return { ok: true, ...reward, opened: opened + 1, level };
        })();
    }

    // Meilleur nombre de cases ouvertes sur une même année (pour les titres)
    adventBest(userId) {
        return (
            this.db
                .prepare(
                    "SELECT COUNT(*) AS n FROM advent_doors WHERE userId = ? GROUP BY year ORDER BY n DESC LIMIT 1"
                )
                .get(userId)?.n ?? 0
        );
    }

    topAdvent(year, limit = 10) {
        return this.db
            .prepare(
                `SELECT userId, COUNT(*) AS doors, SUM(money) AS money FROM advent_doors WHERE year = ?
                 GROUP BY userId ORDER BY doors DESC, money DESC LIMIT ?`
            )
            .all(year, limit);
    }
}

module.exports = { AdventRepo, migrateAdvent };
