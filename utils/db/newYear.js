const {
    NEW_YEAR,
    CONFETTI,
    SHOP,
    RESOLUTIONS,
    RESOLUTION_REWARD,
    TOMBOLA,
    tombolaPot,
    drawTombola,
    giftReward,
    toastMoney
} = require("../newYear");
const { randInt } = require("../helpers");

// Le boss de Noël a été retiré : s'il est déjà invoqué, il devient le Gardien du Temps.
// advent_doors : historique de l'ancien calendrier, encore lu pour les titres de Noël.
function migrateNewYear(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS newyear_gifts (
            userId TEXT NOT NULL,
            edition INTEGER NOT NULL,
            day INTEGER NOT NULL,
            money INTEGER NOT NULL,
            xp INTEGER NOT NULL,
            vintage INTEGER NOT NULL DEFAULT 0,
            openedAt INTEGER NOT NULL,
            PRIMARY KEY (userId, edition, day)
        );
        CREATE TABLE IF NOT EXISTS newyear_toasts (
            userId TEXT NOT NULL,
            edition INTEGER NOT NULL,
            toastedAt INTEGER NOT NULL,
            PRIMARY KEY (userId, edition)
        );
        CREATE TABLE IF NOT EXISTS newyear_confetti (
            userId TEXT NOT NULL,
            edition INTEGER NOT NULL,
            earned INTEGER NOT NULL DEFAULT 0,
            spent INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (userId, edition)
        );
        CREATE TABLE IF NOT EXISTS newyear_resolutions (
            userId TEXT NOT NULL,
            edition INTEGER NOT NULL,
            key TEXT NOT NULL,
            baseline INTEGER NOT NULL,
            startedAt INTEGER NOT NULL,
            doneAt INTEGER,
            PRIMARY KEY (userId, edition, key)
        );
        CREATE TABLE IF NOT EXISTS newyear_tickets (
            userId TEXT NOT NULL,
            edition INTEGER NOT NULL,
            tickets INTEGER NOT NULL,
            PRIMARY KEY (userId, edition)
        );
        CREATE TABLE IF NOT EXISTS newyear_draws (
            edition INTEGER PRIMARY KEY,
            winnerId TEXT NOT NULL,
            pot INTEGER NOT NULL,
            tickets INTEGER NOT NULL,
            drawnAt INTEGER NOT NULL
        );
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
        UPDATE bosses SET bossKey = 'gardien_temps' WHERE bossKey = 'pere_noel';
    `);
}

// Nouvel An : étrennes du jour et toast de minuit.
// `users` fournit ensureUser, addMoney et addXp (l'instance Economy) : mêmes connexion et transactions.
class NewYearRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    getGifts(userId, edition) {
        return this.db
            .prepare("SELECT day, money, xp, vintage FROM newyear_gifts WHERE userId = ? AND edition = ? ORDER BY day")
            .all(userId, edition);
    }

    // Renvoie { ok: false } si les étrennes du jour ont déjà été reçues
    openGift(userId, edition, day, { multiplier = 1, roll = Math.random() } = {}, now = Date.now()) {
        return this.db.transaction(() => {
            const opened = this.getGifts(userId, edition).length;
            const reward = giftReward(day, { multiplier, roll, opened });
            const insert = this.db
                .prepare(
                    "INSERT OR IGNORE INTO newyear_gifts (userId, edition, day, money, xp, vintage, openedAt) VALUES (?, ?, ?, ?, ?, ?, ?)"
                )
                .run(userId, edition, day, reward.money, reward.xp, reward.vintage ? 1 : 0, now);
            if (insert.changes === 0) return { ok: false };
            this.users.addMoney(userId, reward.money);
            const level = this.users.addXp(userId, reward.xp);
            const confetti = CONFETTI.gift + (reward.full ? CONFETTI.full : 0);
            this.addConfetti(userId, edition, confetti);
            return { ok: true, ...reward, confetti, opened: opened + 1, level };
        })();
    }

    // Une seule fois par personne et par édition, tous serveurs confondus
    toast(userId, edition, now = Date.now()) {
        return this.db.transaction(() => {
            const insert = this.db
                .prepare("INSERT OR IGNORE INTO newyear_toasts (userId, edition, toastedAt) VALUES (?, ?, ?)")
                .run(userId, edition, now);
            if (insert.changes === 0) return { ok: false };
            const money = toastMoney(edition);
            this.users.addMoney(userId, money);
            const level = this.users.addXp(userId, NEW_YEAR.TOAST_XP);
            this.addConfetti(userId, edition, CONFETTI.toast);
            return { ok: true, money, xp: NEW_YEAR.TOAST_XP, confetti: CONFETTI.toast, level };
        })();
    }

    // ---------- Confettis et boutique ----------

    addConfetti(userId, edition, amount) {
        this.db
            .prepare(
                `INSERT INTO newyear_confetti (userId, edition, earned) VALUES (?, ?, ?)
                 ON CONFLICT(userId, edition) DO UPDATE SET earned = earned + excluded.earned`
            )
            .run(userId, edition, amount);
    }

    confetti(userId, edition) {
        return (
            this.db
                .prepare("SELECT earned - spent AS n FROM newyear_confetti WHERE userId = ? AND edition = ?")
                .get(userId, edition)?.n ?? 0
        );
    }

    // status : "ok" | "confetti" (pas assez) | "boost" (un boost personnel du même effet est déjà actif)
    buy(userId, edition, key, now = Date.now()) {
        const item = SHOP[key];
        if (!item) throw new Error(`Article inconnu : ${key}`);
        return this.db.transaction(() => {
            const { boosts } = this.users;
            // give() remplacerait le boost en cours, peut-être meilleur
            if (item.boost && boosts.active(userId, now).some((b) => !b.global && b.effect === item.boost.effect)) {
                return { status: "boost" };
            }
            const paid = this.db
                .prepare(
                    "UPDATE newyear_confetti SET spent = spent + ? WHERE userId = ? AND edition = ? AND earned - spent >= ?"
                )
                .run(item.price, userId, edition, item.price);
            if (paid.changes === 0) return { status: "confetti" };
            if (item.boost) {
                const { effect, value, duration } = item.boost;
                return { status: "ok", expiresAt: boosts.give(userId, effect, value, duration, null, now).expiresAt };
            }
            const money = randInt(...item.surprise);
            this.users.addMoney(userId, money);
            return { status: "ok", money };
        })();
    }

    // ---------- Bonnes résolutions ----------

    // Toutes les résolutions prises : { key, doneAt, current, goal }
    resolutions(userId, edition) {
        const user = this.users.getUser(userId);
        return this.db
            .prepare("SELECT key, baseline, doneAt FROM newyear_resolutions WHERE userId = ? AND edition = ?")
            .all(userId, edition)
            .map(({ key, baseline, doneAt }) => {
                const { column, divisor = 1, goal } = RESOLUTIONS[key];
                const current = doneAt ? goal : Math.floor((user[column] - baseline) / divisor);
                return { key, doneAt, goal, current: Math.min(goal, Math.max(0, current)) };
            });
    }

    // status : "ok" | "active" (une autre est en cours) | "taken" (déjà prise cette année)
    takeResolution(userId, edition, key, now = Date.now()) {
        const resolution = RESOLUTIONS[key];
        if (!resolution) throw new Error(`Résolution inconnue : ${key}`);
        return this.db.transaction(() => {
            const taken = this.resolutions(userId, edition);
            if (taken.some((r) => r.key === key)) return "taken";
            if (taken.some((r) => !r.doneAt)) return "active";
            this.db
                .prepare(
                    "INSERT INTO newyear_resolutions (userId, edition, key, baseline, startedAt) VALUES (?, ?, ?, ?, ?)"
                )
                .run(userId, edition, key, this.users.getUser(userId)[resolution.column], now);
            return "ok";
        })();
    }

    // Paie la résolution en cours si elle est tenue ; null sinon
    claimResolution(userId, edition, now = Date.now()) {
        return this.db.transaction(() => {
            const done = this.resolutions(userId, edition).find((r) => !r.doneAt && r.current >= r.goal);
            if (!done) return null;
            this.db
                .prepare("UPDATE newyear_resolutions SET doneAt = ? WHERE userId = ? AND edition = ? AND key = ?")
                .run(now, userId, edition, done.key);
            this.users.addMoney(userId, RESOLUTION_REWARD.money);
            const level = this.users.addXp(userId, RESOLUTION_REWARD.xp);
            this.addConfetti(userId, edition, CONFETTI.resolution);
            return { key: done.key, level };
        })();
    }

    // Paie toutes les résolutions tenues ; renvoie [{ userId, key, level }]
    settleResolutions(edition, now = Date.now()) {
        return this.db
            .prepare("SELECT userId FROM newyear_resolutions WHERE edition = ? AND doneAt IS NULL")
            .all(edition)
            .map(({ userId }) => ({ userId, ...this.claimResolution(userId, edition, now) }))
            .filter((r) => r.key);
    }

    // ---------- Tombola ----------

    tombola(edition, userId = null) {
        const entries = this.db
            .prepare("SELECT userId, tickets FROM newyear_tickets WHERE edition = ? ORDER BY userId")
            .all(edition);
        const total = entries.reduce((sum, e) => sum + e.tickets, 0);
        const mine = entries.find((e) => e.userId === userId)?.tickets ?? 0;
        return { entries, total, mine, pot: tombolaPot(total) };
    }

    // status : "ok" | "max" | "money"
    buyTickets(userId, edition, count) {
        return this.db.transaction(() => {
            if (this.tombola(edition, userId).mine + count > TOMBOLA.MAX_TICKETS) return "max";
            if (!this.users.takeMoney(userId, count * TOMBOLA.PRICE)) return "money";
            this.db
                .prepare(
                    `INSERT INTO newyear_tickets (userId, edition, tickets) VALUES (?, ?, ?)
                     ON CONFLICT(userId, edition) DO UPDATE SET tickets = tickets + excluded.tickets`
                )
                .run(userId, edition, count);
            return "ok";
        })();
    }

    getDraw(edition) {
        return this.db.prepare("SELECT * FROM newyear_draws WHERE edition = ?").get(edition) || null;
    }

    // Tire et paie le gagnant une seule fois ; null si personne n'a joué
    draw(edition, roll = Math.random(), now = Date.now()) {
        return this.db.transaction(() => {
            const existing = this.getDraw(edition);
            if (existing) return existing;
            const { entries, total, pot } = this.tombola(edition);
            if (!total) return null;
            const winnerId = drawTombola(entries, roll);
            this.db
                .prepare("INSERT INTO newyear_draws (edition, winnerId, pot, tickets, drawnAt) VALUES (?, ?, ?, ?, ?)")
                .run(edition, winnerId, pot, total, now);
            this.users.addMoney(winnerId, pot);
            return this.getDraw(edition);
        })();
    }

    // ---------- Titres et classement ----------

    // Meilleures valeurs sur une même édition
    titleStats(userId) {
        const max = (sql) => this.db.prepare(sql).get(userId)?.n ?? 0;
        return {
            confettiSpent: max("SELECT MAX(spent) AS n FROM newyear_confetti WHERE userId = ?"),
            resolutionsKept: max(
                "SELECT COUNT(doneAt) AS n FROM newyear_resolutions WHERE userId = ? GROUP BY edition ORDER BY n DESC LIMIT 1"
            ),
            tombolaWins: max("SELECT COUNT(*) AS n FROM newyear_draws WHERE winnerId = ?"),
            // Ancien calendrier de l'Avent (titres de Noël)
            adventBest: max(
                "SELECT COUNT(*) AS n FROM advent_doors WHERE userId = ? GROUP BY year ORDER BY n DESC LIMIT 1"
            )
        };
    }

    toastCount(userId) {
        return this.db.prepare("SELECT COUNT(*) AS n FROM newyear_toasts WHERE userId = ?").get(userId).n;
    }

    // Meilleur nombre d'étrennes reçues sur une même édition (pour les titres)
    bestGifts(userId) {
        return (
            this.db
                .prepare(
                    "SELECT COUNT(*) AS n FROM newyear_gifts WHERE userId = ? GROUP BY edition ORDER BY n DESC LIMIT 1"
                )
                .get(userId)?.n ?? 0
        );
    }

    top(edition, limit = 10) {
        return this.db
            .prepare(
                `SELECT userId, COUNT(*) AS gifts, SUM(money) AS money FROM newyear_gifts WHERE edition = ?
                 GROUP BY userId ORDER BY gifts DESC, money DESC LIMIT ?`
            )
            .all(edition, limit);
    }
}

module.exports = { NewYearRepo, migrateNewYear };
