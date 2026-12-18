const { MONUMENT, monumentAt, activeBonus } = require("../monument");

function migrateMonument(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS monument_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            current INTEGER NOT NULL DEFAULT 0,
            raised INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO monument_state (id) VALUES (1);
        CREATE TABLE IF NOT EXISTS monuments_done (
            idx INTEGER PRIMARY KEY,
            completedAt INTEGER NOT NULL,
            topDonor TEXT
        );
        CREATE TABLE IF NOT EXISTS monument_donations (
            idx INTEGER NOT NULL,
            userId TEXT NOT NULL,
            amount INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (idx, userId)
        );
    `);
}

class MonumentRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    #state() {
        return this.db.prepare("SELECT current, raised FROM monument_state WHERE id = 1").get();
    }

    completed() {
        return this.db.prepare('SELECT idx AS "index", completedAt, topDonor FROM monuments_done ORDER BY idx').all();
    }

    bonus(now = Date.now()) {
        return activeBonus(this.completed(), now);
    }

    topDonors(index, limit = 5) {
        return this.db
            .prepare("SELECT userId, amount FROM monument_donations WHERE idx = ? ORDER BY amount DESC, userId LIMIT ?")
            .all(index, limit);
    }

    allTimeDonors(limit = 10) {
        return this.db
            .prepare("SELECT userId, donated AS amount FROM users WHERE donated > 0 ORDER BY donated DESC LIMIT ?")
            .all(limit);
    }

    // Nombre de monuments terminés dont le joueur était le premier donateur
    architectCount(userId) {
        return this.db.prepare("SELECT COUNT(*) AS n FROM monuments_done WHERE topDonor = ?").get(userId).n;
    }

    status(now = Date.now()) {
        const { current, raised } = this.#state();
        return { monument: monumentAt(current), raised, bonus: this.bonus(now), top: this.topDonors(current) };
    }

    // { status: "ok" | "min" | "money", given, completed: [{ ...monument, topDonor }] }
    donate(userId, amount, now = Date.now()) {
        if (!Number.isSafeInteger(amount) || amount < MONUMENT.MIN_DONATION) return { status: "min" };
        return this.db.transaction(() => {
            if (!this.users.takeMoney(userId, amount)) return { status: "money" };
            this.db.prepare("UPDATE users SET donated = donated + ? WHERE userId = ?").run(amount, userId);

            let { current, raised } = this.#state();
            let left = amount;
            const completed = [];
            while (left > 0) {
                const monument = monumentAt(current);
                const part = Math.min(left, monument.goal - raised);
                left -= part;
                raised += part;
                this.db
                    .prepare(
                        `INSERT INTO monument_donations (idx, userId, amount) VALUES (?, ?, ?)
                         ON CONFLICT(idx, userId) DO UPDATE SET amount = amount + excluded.amount`
                    )
                    .run(current, userId, part);
                if (raised < monument.goal) break;
                const topDonor = this.topDonors(current, 1)[0]?.userId ?? null;
                this.db
                    .prepare("INSERT INTO monuments_done (idx, completedAt, topDonor) VALUES (?, ?, ?)")
                    .run(current, now, topDonor);
                completed.push({ ...monument, topDonor });
                current += 1;
                raised = 0;
            }
            this.db.prepare("UPDATE monument_state SET current = ?, raised = ? WHERE id = 1").run(current, raised);
            return { status: "ok", given: amount, completed };
        })();
    }
}

module.exports = { MonumentRepo, migrateMonument };
