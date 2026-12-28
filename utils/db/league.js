const { SOURCES, LEAGUE, isSource } = require("../league");
const { weekKey } = require("../factory");
const { addDays } = require("../cityGoals");

function migrateLeague(db) {
    db.exec(`
        -- Points de la semaine en cours ; effacés une fois les prix versés
        CREATE TABLE IF NOT EXISTS business_week (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            week TEXT NOT NULL,
            source TEXT NOT NULL,
            points REAL NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, week, source)
        );
        CREATE TABLE IF NOT EXISTS business_week_awards (
            week TEXT NOT NULL,
            rank INTEGER NOT NULL,
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            points INTEGER NOT NULL,
            prize INTEGER NOT NULL,
            PRIMARY KEY (week, rank)
        );
    `);
}

class LeagueRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // share : part d'une activité entière (0.5 = la moitié du plafond du jour livrée)
    add(businessId, source, share = 1, now = Date.now()) {
        if (!isSource(source)) throw new Error(`Activité inconnue : ${source}`);
        const { points, max } = SOURCES[source];
        const gain = points * Math.min(1, share);
        if (!(gain > 0)) return;
        this.db
            .prepare(
                `INSERT INTO business_week (businessId, week, source, points) VALUES (?, ?, ?, ?)
                 ON CONFLICT(businessId, week, source) DO UPDATE SET points = MIN(?, points + excluded.points)`
            )
            .run(businessId, weekKey(now), source, gain, max);
    }

    #ranking(week) {
        return this.db
            .prepare(
                `SELECT w.businessId, b.name, b.ownerId, CAST(ROUND(SUM(w.points)) AS INTEGER) AS points
                 FROM business_week w JOIN businesses b ON b.id = w.businessId
                 WHERE w.week = ? GROUP BY w.businessId ORDER BY SUM(w.points) DESC, w.businessId`
            )
            .all(week);
    }

    ranking(now = Date.now()) {
        return this.#ranking(weekKey(now));
    }

    // Points de l'entreprise par activité : { travail: 35, … }
    detail(businessId, now = Date.now()) {
        const rows = this.db
            .prepare("SELECT source, points FROM business_week WHERE businessId = ? AND week = ?")
            .all(businessId, weekKey(now));
        const points = Object.fromEntries(rows.map((r) => [r.source, Math.round(r.points)]));
        return Object.fromEntries(Object.keys(SOURCES).map((s) => [s, points[s] ?? 0]));
    }

    #award(week, now) {
        const best = this.#ranking(week).filter((b) => b.points >= LEAGUE.MIN_POINTS);
        LEAGUE.PRIZE_HOURS.forEach((hours, i) => {
            const winner = best[i];
            if (!winner) return;
            const prize = this.users.business.getBusinessView(winner.businessId, now).stats.hourly * hours;
            this.users.business.moveCash(winner.businessId, prize, now);
            this.db
                .prepare(
                    "INSERT INTO business_week_awards (week, rank, businessId, points, prize) VALUES (?, ?, ?, ?, ?)"
                )
                .run(week, i + 1, winner.businessId, winner.points, prize);
        });
    }

    // Verse les prix des semaines terminées, une seule fois
    closeOld(now = Date.now()) {
        return this.db.transaction(() => {
            const old = this.db
                .prepare("SELECT DISTINCT week FROM business_week WHERE week < ? ORDER BY week")
                .all(weekKey(now));
            for (const { week } of old) {
                this.#award(week, now);
                this.db.prepare("DELETE FROM business_week WHERE week = ?").run(week);
            }
            return old.length;
        })();
    }

    // Podium de la semaine dernière : [{ rank, businessId, name, ownerId, points, prize }]
    podium(now = Date.now()) {
        return this.db
            .prepare(
                `SELECT a.rank, a.businessId, a.points, a.prize, b.name, b.ownerId FROM business_week_awards a
                 JOIN businesses b ON b.id = a.businessId WHERE a.week = ? ORDER BY a.rank`
            )
            .all(addDays(weekKey(now), -7));
    }

    // Entreprise de la semaine en titre, ou null
    champion(now = Date.now()) {
        return this.podium(now).find((a) => a.rank === 1)?.businessId ?? null;
    }

    wins(businessId) {
        return this.db
            .prepare("SELECT COUNT(*) AS n FROM business_week_awards WHERE businessId = ? AND rank = 1")
            .get(businessId).n;
    }
}

module.exports = { LeagueRepo, migrateLeague };
