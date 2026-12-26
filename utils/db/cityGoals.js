const { dayKey, weekKey } = require("../factory");
const { WEEK_GOAL, nextTarget, addDays, weekEnd } = require("../cityGoals");

const GIFTS_KEPT = 35; // jours de détail gardés

function migrateCityGoals(db) {
    db.exec(`
        -- Dons par jour (heure de Paris)
        CREATE TABLE IF NOT EXISTS city_gifts (
            day TEXT NOT NULL,
            userId TEXT NOT NULL,
            amount INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (day, userId)
        );
        -- Objectif de chaque semaine (week : le lundi) ; closed : terminé et primes versées
        CREATE TABLE IF NOT EXISTS city_weeks (
            week TEXT PRIMARY KEY,
            target INTEGER NOT NULL,
            raised INTEGER NOT NULL DEFAULT 0,
            members INTEGER NOT NULL DEFAULT 0,
            closed INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS city_streaks (
            userId TEXT PRIMARY KEY,
            current INTEGER NOT NULL,
            best INTEGER NOT NULL,
            lastDay TEXT NOT NULL
        );
    `);
}

class CityGoalsRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // ---------- Semaine ----------

    #total(week) {
        return this.db
            .prepare("SELECT COALESCE(SUM(amount), 0) AS n FROM city_gifts WHERE day BETWEEN ? AND ?")
            .get(week, addDays(week, 6)).n;
    }

    // Donateurs de la semaine, du plus gros au plus petit
    #donors(week, { min = 1, limit = -1 } = {}) {
        return this.db
            .prepare(
                `SELECT userId, SUM(amount) AS amount FROM city_gifts WHERE day BETWEEN ? AND ?
                 GROUP BY userId HAVING SUM(amount) >= ? ORDER BY amount DESC, userId LIMIT ?`
            )
            .all(week, addDays(week, 6), min, limit);
    }

    #close({ week, target }) {
        const raised = this.#total(week);
        const members = this.#donors(week, { min: WEEK_GOAL.MEMBER_MIN });
        if (raised >= target) {
            for (const { userId } of members) {
                this.users.addMoney(userId, WEEK_GOAL.REWARD.money);
                this.users.addXp(userId, WEEK_GOAL.REWARD.xp);
            }
        }
        this.db
            .prepare("UPDATE city_weeks SET raised = ?, members = ?, closed = 1 WHERE week = ?")
            .run(raised, members.length, week);
    }

    // Termine les semaines passées (primes versées une seule fois) et ouvre celle en cours
    #open(now) {
        const week = weekKey(now);
        this.db.transaction(() => {
            const over = this.db
                .prepare("SELECT week, target FROM city_weeks WHERE closed = 0 AND week < ? ORDER BY week")
                .all(week);
            over.forEach((w) => this.#close(w));
            if (this.db.prepare("SELECT 1 FROM city_weeks WHERE week = ?").get(week)) return;
            const last = this.db
                .prepare("SELECT target, raised FROM city_weeks WHERE closed = 1 ORDER BY week DESC LIMIT 1")
                .get();
            this.db.prepare("INSERT INTO city_weeks (week, target) VALUES (?, ?)").run(week, nextTarget(last));
            this.db.prepare("DELETE FROM city_gifts WHERE day < ?").run(addDays(week, -GIFTS_KEPT));
        })();
        return this.db.prepare("SELECT week, target FROM city_weeks WHERE week = ?").get(week);
    }

    // { week, target, raised, endsAt, reached }
    current(now = Date.now()) {
        const { week, target } = this.#open(now);
        const raised = this.#total(week);
        return { week, target, raised, endsAt: weekEnd(week), reached: raised >= target };
    }

    // Résultat de la semaine d'avant : { target, raised, members, reached }, ou null
    previous(now = Date.now()) {
        const { week } = this.#open(now);
        const last = this.db
            .prepare("SELECT target, raised, members FROM city_weeks WHERE closed = 1 AND week = ?")
            .get(addDays(week, -7));
        return last ? { ...last, reached: last.raised >= last.target } : null;
    }

    top(now = Date.now(), limit = 5) {
        return this.#donors(weekKey(now), { limit });
    }

    givenBy(userId, now = Date.now()) {
        const week = weekKey(now);
        return this.db
            .prepare("SELECT COALESCE(SUM(amount), 0) AS n FROM city_gifts WHERE userId = ? AND day BETWEEN ? AND ?")
            .get(userId, week, addDays(week, 6)).n;
    }

    // ---------- Séries de jours ----------

    #extendStreak(userId, day) {
        const row = this.db.prepare("SELECT current, best, lastDay FROM city_streaks WHERE userId = ?").get(userId);
        if (row && row.lastDay >= day) return;
        const current = row?.lastDay === addDays(day, -1) ? row.current + 1 : 1;
        this.db
            .prepare(
                `INSERT INTO city_streaks (userId, current, best, lastDay) VALUES (?, ?, ?, ?)
                 ON CONFLICT(userId) DO UPDATE SET current = excluded.current, best = excluded.best, lastDay = excluded.lastDay`
            )
            .run(userId, current, Math.max(current, row?.best ?? 0), day);
    }

    // Séries encore en cours : dernier don aujourd'hui ou hier. Map joueur -> jours
    streaks(now = Date.now()) {
        const rows = this.db
            .prepare("SELECT userId, current FROM city_streaks WHERE lastDay >= ?")
            .all(addDays(dayKey(now), -1));
        return new Map(rows.map((r) => [r.userId, r.current]));
    }

    // { current, best, today } ; today : a déjà donné aujourd'hui
    streak(userId, now = Date.now()) {
        const row = this.db.prepare("SELECT current, best, lastDay FROM city_streaks WHERE userId = ?").get(userId);
        if (!row) return { current: 0, best: 0, today: false };
        const day = dayKey(now);
        const alive = row.lastDay >= addDays(day, -1);
        return { current: alive ? row.current : 0, best: row.best, today: row.lastDay >= day };
    }

    // ---------- Dons ----------

    // Appelé par chaque don au chantier, dans la même transaction
    record(userId, amount, now = Date.now()) {
        const before = this.current(now);
        const day = dayKey(now);
        this.db
            .prepare(
                `INSERT INTO city_gifts (day, userId, amount) VALUES (?, ?, ?)
                 ON CONFLICT(day, userId) DO UPDATE SET amount = amount + excluded.amount`
            )
            .run(day, userId, amount);
        this.#extendStreak(userId, day);
        if (!before.reached && before.raised + amount >= before.target) {
            this.users.cityLife.logGoal(before.target, now);
        }
    }
}

module.exports = { CityGoalsRepo, migrateCityGoals };
