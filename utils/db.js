const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const { xpForLevel, levelFromTotal } = require("./levels");
const { BusinessRepo, migrateBusiness, BUSINESS_METHODS } = require("./db/business");
const { DRINKS, IVRESSE, currentIvresse } = require("./bar");
const { DRAWING } = require("./drawing");
const { doorReward } = require("./advent");

// Colonnes de la table users : ajoutées automatiquement si elles manquent
const USER_COLUMNS = {
    money: "INTEGER NOT NULL DEFAULT 0",
    bank: "INTEGER NOT NULL DEFAULT 0",
    messages: "INTEGER NOT NULL DEFAULT 0",
    voiceTime: "INTEGER NOT NULL DEFAULT 0",
    xp: "INTEGER NOT NULL DEFAULT 0",
    level: "INTEGER NOT NULL DEFAULT 1",
    lastDaily: "INTEGER NOT NULL DEFAULT 0",
    dailyStreak: "INTEGER NOT NULL DEFAULT 0",
    activeQuest: "TEXT NOT NULL DEFAULT 'none'",
    questProgress: "INTEGER NOT NULL DEFAULT 0",
    questGoal: "INTEGER NOT NULL DEFAULT 0",
    questCompleted: "INTEGER NOT NULL DEFAULT 0",
    lastRob: "INTEGER NOT NULL DEFAULT 0",
    lastWork: "INTEGER NOT NULL DEFAULT 0",
    joinedAt: "INTEGER NOT NULL DEFAULT 0",
    ivresse: "INTEGER NOT NULL DEFAULT 0",
    ivresseAt: "INTEGER NOT NULL DEFAULT 0",
    drinks: "INTEGER NOT NULL DEFAULT 0",
    drinksOffered: "INTEGER NOT NULL DEFAULT 0",
    title: "TEXT",
    lastHeist: "INTEGER NOT NULL DEFAULT 0",
    heists: "INTEGER NOT NULL DEFAULT 0",
    heistsWon: "INTEGER NOT NULL DEFAULT 0",
    heistLoot: "INTEGER NOT NULL DEFAULT 0",
    jailUntil: "INTEGER NOT NULL DEFAULT 0",
    jailBail: "INTEGER NOT NULL DEFAULT 0",
    jailCount: "INTEGER NOT NULL DEFAULT 0",
    drawGames: "INTEGER NOT NULL DEFAULT 0",
    drawGuesses: "INTEGER NOT NULL DEFAULT 0",
    drawBest: "INTEGER NOT NULL DEFAULT 0",
    lastDrawReward: "INTEGER NOT NULL DEFAULT 0"
};

const COOLDOWN_COLUMNS = new Set(["lastDaily", "lastRob", "lastWork", "lastDrawReward"]);
const LEADERBOARD_COLUMNS = new Set(["money", "bank", "level", "messages", "voiceTime"]);

// Ancienne courbe (100 × niveau) : sert seulement à convertir les niveaux existants
function oldTotalXp(level, xp) {
    return (100 * (level - 1) * level) / 2 + xp;
}

// Passage à la courbe progressive : l'XP totale de chacun est conservée
function migrateLevelCurve(db) {
    const done = db.prepare("SELECT value FROM settings WHERE key = 'levels.curve'").get();
    if (done?.value === "2") return;
    db.transaction(() => {
        const update = db.prepare("UPDATE users SET level = ?, xp = ? WHERE userId = ?");
        for (const u of db.prepare("SELECT userId, level, xp FROM users WHERE level > 1 OR xp > 0").all()) {
            const { level, xp } = levelFromTotal(oldTotalXp(u.level, u.xp));
            update.run(level, xp, u.userId);
        }
        db.prepare(
            "INSERT INTO settings (key, value) VALUES ('levels.curve', '2') ON CONFLICT(key) DO UPDATE SET value = '2'"
        ).run();
    })();
}

function migrate(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS users (userId TEXT PRIMARY KEY)`);

    const existing = new Set(
        db
            .prepare("PRAGMA table_info(users)")
            .all()
            .map((c) => c.name)
    );
    for (const [name, type] of Object.entries(USER_COLUMNS)) {
        if (!existing.has(name)) {
            db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
        }
    }

    migrateBusiness(db);

    db.exec(`
        CREATE TABLE IF NOT EXISTS inventory (
            userId TEXT NOT NULL,
            item TEXT NOT NULL,
            amount INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (userId, item)
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT
        );
        CREATE TABLE IF NOT EXISTS tax_payments (
            userId TEXT NOT NULL,
            amount INTEGER NOT NULL,
            wealth INTEGER NOT NULL,
            at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tax_payments_user ON tax_payments(userId, at DESC);
        CREATE TABLE IF NOT EXISTS tax_runs (
            at INTEGER NOT NULL,
            total INTEGER NOT NULL,
            payers INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS member_joins (
            guildId TEXT NOT NULL,
            userId TEXT NOT NULL,
            inviterId TEXT,
            code TEXT,
            joinedAt INTEGER NOT NULL,
            PRIMARY KEY (guildId, userId)
        );
        CREATE TABLE IF NOT EXISTS game_stats (
            userId TEXT NOT NULL,
            game TEXT NOT NULL,
            wins INTEGER NOT NULL DEFAULT 0,
            losses INTEGER NOT NULL DEFAULT 0,
            draws INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (userId, game)
        );
        CREATE TABLE IF NOT EXISTS drawings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            userId TEXT NOT NULL,
            name TEXT NOT NULL,
            pixels TEXT NOT NULL,
            createdAt INTEGER NOT NULL,
            updatedAt INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_drawings_user ON drawings(userId, updatedAt DESC);
        CREATE TABLE IF NOT EXISTS drawing_likes (
            drawingId INTEGER NOT NULL REFERENCES drawings(id) ON DELETE CASCADE,
            userId TEXT NOT NULL,
            PRIMARY KEY (drawingId, userId)
        );
        CREATE TABLE IF NOT EXISTS user_titles (
            userId TEXT NOT NULL,
            titleId TEXT NOT NULL,
            unlockedAt INTEGER NOT NULL,
            PRIMARY KEY (userId, titleId)
        );
        CREATE TABLE IF NOT EXISTS drink_effects (
            userId TEXT NOT NULL,
            effect TEXT NOT NULL,
            value REAL NOT NULL,
            expiresAt INTEGER NOT NULL,
            drink TEXT NOT NULL,
            PRIMARY KEY (userId, effect)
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
        CREATE INDEX IF NOT EXISTS idx_users_money ON users(money DESC);
        CREATE INDEX IF NOT EXISTS idx_users_level ON users(level DESC, xp DESC);
    `);
    migrateLevelCurve(db);
}

class Economy {
    constructor(file) {
        this.file = file;
        this.db = new Database(file);
        this.db.pragma("journal_mode = WAL");
        this.db.pragma("foreign_keys = ON");
        migrate(this.db);
        this.business = new BusinessRepo(this.db, this);
    }

    // ---------- Utilisateurs ----------

    ensureUser(userId, joinedAt = 0) {
        this.db.prepare("INSERT OR IGNORE INTO users (userId, joinedAt) VALUES (?, ?)").run(userId, joinedAt);
    }

    getUser(userId) {
        this.ensureUser(userId);
        return this.db.prepare("SELECT * FROM users WHERE userId = ?").get(userId);
    }

    findUser(userId) {
        return this.db.prepare("SELECT * FROM users WHERE userId = ?").get(userId) || null;
    }

    // ---------- Argent ----------

    addMoney(userId, amount) {
        this.ensureUser(userId);
        this.db.prepare("UPDATE users SET money = money + ? WHERE userId = ?").run(amount, userId);
    }

    // Retire l'argent seulement si le solde suffit (atomique)
    takeMoney(userId, amount) {
        this.ensureUser(userId);
        const result = this.db
            .prepare("UPDATE users SET money = money - ? WHERE userId = ? AND money >= ?")
            .run(amount, userId, amount);
        return result.changes === 1;
    }

    // Retire jusqu'à `amount` (sans passer sous 0) et renvoie le montant retiré
    takeUpTo(userId, amount) {
        return this.db.transaction(() => {
            const { money } = this.getUser(userId);
            const taken = Math.max(0, Math.min(money, amount));
            this.db.prepare("UPDATE users SET money = money - ? WHERE userId = ?").run(taken, userId);
            return taken;
        })();
    }

    transfer(fromId, toId, amount) {
        return this.db.transaction(() => {
            if (!this.takeMoney(fromId, amount)) return false;
            this.addMoney(toId, amount);
            return true;
        })();
    }

    deposit(userId, amount) {
        return this.db.transaction(() => {
            if (!this.takeMoney(userId, amount)) return false;
            this.db.prepare("UPDATE users SET bank = bank + ? WHERE userId = ?").run(amount, userId);
            return true;
        })();
    }

    withdraw(userId, amount) {
        this.ensureUser(userId);
        return this.db.transaction(() => {
            const result = this.db
                .prepare("UPDATE users SET bank = bank - ? WHERE userId = ? AND bank >= ?")
                .run(amount, userId, amount);
            if (result.changes !== 1) return false;
            this.addMoney(userId, amount);
            return true;
        })();
    }

    // ---------- Expérience ----------

    // Ajoute de l'XP en gardant le surplus au passage de niveau
    addXp(userId, amount) {
        return this.db.transaction(() => {
            const user = this.getUser(userId);
            let xp = user.xp + amount;
            let level = user.level;
            while (xp >= xpForLevel(level)) {
                xp -= xpForLevel(level);
                level++;
            }
            this.db.prepare("UPDATE users SET xp = ?, level = ? WHERE userId = ?").run(xp, level, userId);
            return { level, xp, previous: user.level, leveledUp: level > user.level };
        })();
    }

    // ---------- Cooldowns ----------

    // Démarre le cooldown si possible. Renvoie 0 si OK, sinon le temps restant (ms).
    tryCooldown(userId, column, cooldown, now = Date.now()) {
        if (!COOLDOWN_COLUMNS.has(column)) throw new Error(`Colonne invalide : ${column}`);
        this.ensureUser(userId);
        const result = this.db
            .prepare(`UPDATE users SET ${column} = ? WHERE userId = ? AND ${column} <= ?`)
            .run(now, userId, now - cooldown);
        if (result.changes === 1) return 0;
        const last = this.findUser(userId)[column];
        return Math.max(1, last + cooldown - now);
    }

    // ---------- Daily ----------

    claimDaily(userId, { reward, streakMax, cooldown, multiplier = 1 }, now = Date.now()) {
        return this.db.transaction(() => {
            const user = this.getUser(userId);
            if (user.lastDaily && now - user.lastDaily < cooldown) {
                return { ok: false, remaining: user.lastDaily + cooldown - now };
            }
            // Série perdue si plus de 48 h depuis le dernier daily
            const kept = user.lastDaily && now - user.lastDaily < cooldown * 2;
            let streak = (kept ? user.dailyStreak : 0) + 1;
            let gain = Math.floor(reward * multiplier);
            const bonus = streak >= streakMax;
            if (bonus) gain *= 2;
            this.db
                .prepare("UPDATE users SET money = money + ?, lastDaily = ?, dailyStreak = ? WHERE userId = ?")
                .run(gain, now, bonus ? 0 : streak, userId);
            return { ok: true, gain, streak, bonus };
        })();
    }

    // ---------- Quêtes ----------

    // Fait progresser la quête si elle correspond. Renvoie true si elle vient d'être terminée.
    progressQuest(userId, type, amount = 1) {
        return this.db.transaction(() => {
            const user = this.findUser(userId);
            if (!user || user.activeQuest !== type || user.questCompleted) return false;
            const progress = Math.min(user.questGoal, user.questProgress + amount);
            const completed = progress >= user.questGoal ? 1 : 0;
            this.db
                .prepare("UPDATE users SET questProgress = ?, questCompleted = ? WHERE userId = ?")
                .run(progress, completed, userId);
            return completed === 1;
        })();
    }

    startQuest(userId, type, goal) {
        this.ensureUser(userId);
        this.db
            .prepare(
                "UPDATE users SET activeQuest = ?, questGoal = ?, questProgress = 0, questCompleted = 0 WHERE userId = ?"
            )
            .run(type, goal, userId);
    }

    // Récupère la récompense de façon atomique (impossible de la réclamer deux fois)
    claimQuest(userId, reward) {
        this.ensureUser(userId);
        const result = this.db
            .prepare(
                `UPDATE users SET money = money + ?, activeQuest = 'none', questProgress = 0,
                 questGoal = 0, questCompleted = 0 WHERE userId = ? AND questCompleted = 1`
            )
            .run(reward, userId);
        return result.changes === 1;
    }

    // ---------- Activité ----------

    recordMessage(userId, gain) {
        this.ensureUser(userId);
        this.db
            .prepare("UPDATE users SET money = money + ?, messages = messages + 1 WHERE userId = ?")
            .run(gain, userId);
    }

    addVoiceTime(userId, seconds) {
        if (seconds <= 0) return;
        this.ensureUser(userId);
        this.db.prepare("UPDATE users SET voiceTime = voiceTime + ? WHERE userId = ?").run(seconds, userId);
    }

    // ---------- Classements ----------

    top(column = "money", limit = 10) {
        if (!LEADERBOARD_COLUMNS.has(column)) throw new Error(`Colonne invalide : ${column}`);
        const order = column === "level" ? "level DESC, xp DESC" : `${column} DESC`;
        return this.db.prepare(`SELECT * FROM users ORDER BY ${order} LIMIT ?`).all(limit);
    }

    levelRank(userId) {
        const user = this.findUser(userId);
        if (!user) return null;
        const { above } = this.db
            .prepare("SELECT COUNT(*) AS above FROM users WHERE level > ? OR (level = ? AND xp > ?)")
            .get(user.level, user.level, user.xp);
        return above + 1;
    }

    // ---------- Bar ----------

    getIvresse(userId, now = Date.now()) {
        const user = this.findUser(userId);
        return user ? currentIvresse(user.ivresse, user.ivresseAt, now) : 0;
    }

    getDrinkEffects(userId, now = Date.now()) {
        return this.db
            .prepare("SELECT * FROM drink_effects WHERE userId = ? AND expiresAt > ? ORDER BY effect")
            .all(userId, now);
    }

    // Applique les bonus de boisson actifs à un montant (type : "gains" ou "xp")
    drinkBoost(userId, type, amount, now = Date.now()) {
        const row = this.db
            .prepare("SELECT value FROM drink_effects WHERE userId = ? AND effect = ? AND expiresAt > ?")
            .get(userId, type, now);
        return row ? Math.floor((amount * (100 + Math.round(row.value * 100))) / 100) : amount;
    }

    // buyerId paie, targetId boit (identiques si on commande pour soi)
    // status : "ok" | "money" | "drunk"
    buyDrink(buyerId, targetId, key, now = Date.now()) {
        const drink = DRINKS[key];
        if (!drink) throw new Error(`Boisson invalide : ${key}`);
        return this.db.transaction(() => {
            const target = this.getUser(targetId);
            const before = currentIvresse(target.ivresse, target.ivresseAt, now);
            if (drink.ivresse > 0 && before >= IVRESSE.MAX) return { status: "drunk", ivresse: before };
            if (!this.takeMoney(buyerId, drink.price)) return { status: "money" };

            const find = this.db.prepare(
                "SELECT * FROM drink_effects WHERE userId = ? AND effect = ? AND expiresAt > ?"
            );
            const save = this.db.prepare(
                `INSERT INTO drink_effects (userId, effect, value, expiresAt, drink) VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(userId, effect) DO UPDATE SET value = excluded.value,
                 expiresAt = excluded.expiresAt, drink = excluded.drink`
            );
            const effects = [];
            for (const [effect, value] of Object.entries(drink.effects)) {
                const active = find.get(targetId, effect, now);
                const expiresAt = now + drink.duration;
                if (active && active.value > value) {
                    // Un effet plus fort est déjà actif : on le garde
                    effects.push({ effect, value: active.value, expiresAt: active.expiresAt, kept: active.drink });
                    continue;
                }
                const finalExpiry =
                    active && active.value === value ? Math.max(active.expiresAt, expiresAt) : expiresAt;
                save.run(targetId, effect, value, finalExpiry, key);
                effects.push({ effect, value, expiresAt: finalExpiry, kept: null });
            }

            const ivresse = Math.max(0, before + drink.ivresse);
            this.db
                .prepare("UPDATE users SET ivresse = ?, ivresseAt = ?, drinks = drinks + 1 WHERE userId = ?")
                .run(ivresse, now, targetId);
            if (buyerId !== targetId) {
                this.db.prepare("UPDATE users SET drinksOffered = drinksOffered + 1 WHERE userId = ?").run(buyerId);
            }
            return { status: "ok", effects, ivresse, before };
        })();
    }

    topDrinkers(limit = 10) {
        return this.db
            .prepare("SELECT userId, drinks, drinksOffered FROM users WHERE drinks > 0 ORDER BY drinks DESC LIMIT ?")
            .all(limit);
    }

    // ---------- Titres ----------

    getUnlockedTitles(userId) {
        return this.db
            .prepare("SELECT titleId, unlockedAt FROM user_titles WHERE userId = ? ORDER BY unlockedAt")
            .all(userId);
    }

    hasTitle(userId, titleId) {
        return !!this.db.prepare("SELECT 1 FROM user_titles WHERE userId = ? AND titleId = ?").get(userId, titleId);
    }

    // Renvoie les identifiants réellement nouveaux
    unlockTitles(userId, titleIds, now = Date.now()) {
        if (!titleIds.length) return [];
        return this.db.transaction(() => {
            const insert = this.db.prepare(
                "INSERT OR IGNORE INTO user_titles (userId, titleId, unlockedAt) VALUES (?, ?, ?)"
            );
            return titleIds.filter((id) => insert.run(userId, id, now).changes === 1);
        })();
    }

    // "ok" | "owned" | "money"
    buyTitle(userId, titleId, price, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.hasTitle(userId, titleId)) return "owned";
            if (!this.takeMoney(userId, price)) return "money";
            this.unlockTitles(userId, [titleId], now);
            return "ok";
        })();
    }

    // titleId null = retirer le titre. Refuse un titre non débloqué.
    equipTitle(userId, titleId) {
        if (titleId !== null && !this.hasTitle(userId, titleId)) return false;
        this.ensureUser(userId);
        this.db.prepare("UPDATE users SET title = ? WHERE userId = ?").run(titleId, userId);
        return true;
    }

    // ---------- Braquage en équipe et prison ----------

    // null si libre, sinon { until, remaining, bail }
    getJail(userId, now = Date.now()) {
        const u = this.findUser(userId);
        if (!u || u.jailUntil <= now) return null;
        return { until: u.jailUntil, remaining: u.jailUntil - now, bail: u.jailBail };
    }

    // Vérifie une recrue (sans rien modifier) : null si OK, sinon { reason, remaining }
    heistBlocker(userId, { fee, cooldown }, now = Date.now()) {
        const u = this.getUser(userId);
        if (u.jailUntil > now) return { reason: "jail", remaining: u.jailUntil - now };
        if (u.lastHeist + cooldown > now) return { reason: "cooldown", remaining: u.lastHeist + cooldown - now };
        if (u.money < fee) return { reason: "money", remaining: 0 };
        return null;
    }

    // Départ du braquage : tout le monde paie le matériel, ou personne
    startHeist(userIds, { fee, cooldown }, now = Date.now()) {
        return this.db.transaction(() => {
            const problems = [];
            for (const userId of userIds) {
                const blocker = this.heistBlocker(userId, { fee, cooldown }, now);
                if (blocker) problems.push({ userId, ...blocker });
            }
            if (problems.length) return { ok: false, problems };
            const start = this.db.prepare(
                "UPDATE users SET money = money - ?, lastHeist = ?, heists = heists + 1 WHERE userId = ?"
            );
            for (const userId of userIds) start.run(fee, now, userId);
            return { ok: true, problems: [] };
        })();
    }

    // outcomes : [{ userId, caught, gain }]
    finishHeist(outcomes, { jail, bail }, now = Date.now()) {
        this.db.transaction(() => {
            const arrest = this.db.prepare(
                "UPDATE users SET jailUntil = ?, jailBail = ?, jailCount = jailCount + 1 WHERE userId = ?"
            );
            const pay = this.db.prepare(
                "UPDATE users SET money = money + ?, heistsWon = heistsWon + 1, heistLoot = heistLoot + ? WHERE userId = ?"
            );
            for (const o of outcomes) {
                this.ensureUser(o.userId);
                if (o.caught) arrest.run(now + jail, bail, o.userId);
                else if (o.gain > 0) pay.run(o.gain, o.gain, o.userId);
            }
        })();
    }

    // La caution est détruite. { status: "free" | "money" | "ok", bail }
    payBail(userId, now = Date.now()) {
        return this.db.transaction(() => {
            const jail = this.getJail(userId, now);
            if (!jail) return { status: "free", bail: 0 };
            if (!this.takeMoney(userId, jail.bail)) return { status: "money", bail: jail.bail };
            this.db.prepare("UPDATE users SET jailUntil = 0, jailBail = 0 WHERE userId = ?").run(userId);
            return { status: "ok", bail: jail.bail };
        })();
    }

    topHeisters(limit = 10) {
        return this.db
            .prepare(
                "SELECT userId, heists, heistsWon, heistLoot, jailCount FROM users WHERE heists > 0 " +
                    "ORDER BY heistLoot DESC, heistsWon DESC LIMIT ?"
            )
            .all(limit);
    }

    // ---------- Dessins ----------

    // Nouvelle œuvre (id null) ou mise à jour. { status: "ok" | "full" | "notfound", id }
    saveDrawing(userId, name, pixels, id = null, now = Date.now()) {
        return this.db.transaction(() => {
            if (id) {
                const r = this.db
                    .prepare("UPDATE drawings SET name = ?, pixels = ?, updatedAt = ? WHERE id = ? AND userId = ?")
                    .run(name, pixels, now, id, userId);
                return r.changes ? { status: "ok", id } : { status: "notfound", id: null };
            }
            const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM drawings WHERE userId = ?").get(userId);
            if (n >= DRAWING.MAX_PER_USER) return { status: "full", id: null };
            const r = this.db
                .prepare("INSERT INTO drawings (userId, name, pixels, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)")
                .run(userId, name, pixels, now, now);
            return { status: "ok", id: Number(r.lastInsertRowid) };
        })();
    }

    getDrawings(userId) {
        return this.db
            .prepare(
                `SELECT d.*, (SELECT COUNT(*) FROM drawing_likes l WHERE l.drawingId = d.id) AS likes
                 FROM drawings d WHERE d.userId = ? ORDER BY d.updatedAt DESC, d.id DESC`
            )
            .all(userId);
    }

    getDrawing(id) {
        return (
            this.db
                .prepare(
                    `SELECT d.*, (SELECT COUNT(*) FROM drawing_likes l WHERE l.drawingId = d.id) AS likes
                     FROM drawings d WHERE d.id = ?`
                )
                .get(id) || null
        );
    }

    deleteDrawing(userId, id) {
        return this.db.prepare("DELETE FROM drawings WHERE id = ? AND userId = ?").run(id, userId).changes === 1;
    }

    hasLiked(drawingId, userId) {
        return !!this.db
            .prepare("SELECT 1 FROM drawing_likes WHERE drawingId = ? AND userId = ?")
            .get(drawingId, userId);
    }

    // J'aime / je n'aime plus. null si l'œuvre n'existe pas ou est la sienne
    toggleLike(drawingId, userId) {
        return this.db.transaction(() => {
            const d = this.getDrawing(drawingId);
            if (!d || d.userId === userId) return null;
            const liked = !this.hasLiked(drawingId, userId);
            if (liked)
                this.db.prepare("INSERT INTO drawing_likes (drawingId, userId) VALUES (?, ?)").run(drawingId, userId);
            else this.db.prepare("DELETE FROM drawing_likes WHERE drawingId = ? AND userId = ?").run(drawingId, userId);
            return { liked, likes: this.getDrawing(drawingId).likes };
        })();
    }

    likesReceived(userId) {
        return this.db
            .prepare(
                "SELECT COUNT(*) AS n FROM drawing_likes l JOIN drawings d ON d.id = l.drawingId WHERE d.userId = ?"
            )
            .get(userId).n;
    }

    topArtists(limit = 10) {
        return this.db
            .prepare(
                `SELECT d.userId, COUNT(l.userId) AS likes, COUNT(DISTINCT d.id) AS works
                 FROM drawings d LEFT JOIN drawing_likes l ON l.drawingId = d.id
                 GROUP BY d.userId ORDER BY likes DESC, works DESC LIMIT ?`
            )
            .all(limit);
    }

    // Fin d'une partie de « Dessine et devine » : players [{ userId, guesses }], score de l'équipe
    recordDrawGame(players, score) {
        this.db.transaction(() => {
            const update = this.db.prepare(
                "UPDATE users SET drawGames = drawGames + 1, drawGuesses = drawGuesses + ?, drawBest = MAX(drawBest, ?) WHERE userId = ?"
            );
            for (const p of players) {
                this.ensureUser(p.userId);
                update.run(p.guesses, score, p.userId);
            }
        })();
    }

    topDrawScores(limit = 10) {
        return this.db
            .prepare(
                "SELECT userId, drawBest, drawGames, drawGuesses FROM users WHERE drawGames > 0 ORDER BY drawBest DESC LIMIT ?"
            )
            .all(limit);
    }

    // ---------- Calendrier de l'Avent ----------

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
            this.ensureUser(userId);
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
            this.addMoney(userId, reward.money);
            const level = this.addXp(userId, reward.xp);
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

    // ---------- Inventaire ----------

    getInventory(userId) {
        return this.db
            .prepare("SELECT item, amount FROM inventory WHERE userId = ? AND amount > 0 ORDER BY item")
            .all(userId);
    }

    // ---------- Mini-jeux ----------

    recordGame(userId, game, outcome) {
        const column = { win: "wins", loss: "losses", draw: "draws" }[outcome];
        if (!column) throw new Error(`Résultat invalide : ${outcome}`);
        this.db
            .prepare(
                `INSERT INTO game_stats (userId, game, ${column}) VALUES (?, ?, 1)
                 ON CONFLICT(userId, game) DO UPDATE SET ${column} = ${column} + 1`
            )
            .run(userId, game);
    }

    getGameStats(userId) {
        return this.db.prepare("SELECT * FROM game_stats WHERE userId = ? ORDER BY game").all(userId);
    }

    topGamePlayers(game, limit = 10) {
        return this.db
            .prepare("SELECT * FROM game_stats WHERE game = ? AND wins > 0 ORDER BY wins DESC, losses ASC LIMIT ?")
            .all(game, limit);
    }

    // ---------- Invitations ----------

    recordJoin(guildId, userId, inviterId, code, joinedAt) {
        this.db
            .prepare(
                `INSERT INTO member_joins (guildId, userId, inviterId, code, joinedAt) VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(guildId, userId) DO UPDATE SET inviterId = excluded.inviterId,
                 code = excluded.code, joinedAt = excluded.joinedAt`
            )
            .run(guildId, userId, inviterId, code, joinedAt);
    }

    getJoin(guildId, userId) {
        return (
            this.db
                .prepare("SELECT inviterId, code, joinedAt FROM member_joins WHERE guildId = ? AND userId = ?")
                .get(guildId, userId) || null
        );
    }

    // ---------- Réglages ----------

    getSetting(key) {
        return this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? null;
    }

    setSetting(key, value) {
        this.db
            .prepare(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
            .run(key, value);
    }

    // ---------- Impôt sur la fortune ----------

    // taxOf(patrimoine) -> montant. Prélève la poche d'abord, puis la banque. L'argent est détruit.
    collectWealthTax(taxOf, now = Date.now()) {
        return this.db.transaction(() => {
            const users = this.db.prepare("SELECT userId, money, bank FROM users WHERE money + bank > 0").all();
            const takeMoney = this.db.prepare("UPDATE users SET money = money - ?, bank = bank - ? WHERE userId = ?");
            const log = this.db.prepare("INSERT INTO tax_payments (userId, amount, wealth, at) VALUES (?, ?, ?, ?)");
            const payers = [];
            let total = 0;

            for (const u of users) {
                const wealth = u.money + u.bank;
                const amount = Math.min(wealth, taxOf(wealth));
                if (amount <= 0) continue;
                const fromPocket = Math.min(u.money, amount);
                takeMoney.run(fromPocket, amount - fromPocket, u.userId);
                log.run(u.userId, amount, wealth, now);
                payers.push({ userId: u.userId, amount, wealth });
                total += amount;
            }

            this.db.prepare("INSERT INTO tax_runs (at, total, payers) VALUES (?, ?, ?)").run(now, total, payers.length);
            return { total, payers };
        })();
    }

    getTaxSummary(userId) {
        const last = this.db
            .prepare("SELECT amount, wealth, at FROM tax_payments WHERE userId = ? ORDER BY at DESC LIMIT 1")
            .get(userId);
        const { total, count } = this.db
            .prepare("SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count FROM tax_payments WHERE userId = ?")
            .get(userId);
        return { last: last || null, total, count };
    }

    recentTaxRuns(limit = 5) {
        return this.db.prepare("SELECT * FROM tax_runs ORDER BY at DESC LIMIT ?").all(limit);
    }

    totalTaxDestroyed() {
        return this.db.prepare("SELECT COALESCE(SUM(total), 0) AS total FROM tax_runs").get().total;
    }

    // ---------- Sauvegardes ----------

    async backup(dir, keep) {
        fs.mkdirSync(dir, { recursive: true });
        const date = new Date().toISOString().replace(/[:.]/g, "-");
        const file = path.join(dir, `database-${date}.sqlite`);
        // API de backup SQLite : copie cohérente même pendant les écritures
        await this.db.backup(file);

        const old = fs
            .readdirSync(dir)
            .filter((f) => /^database-.*\.sqlite$/.test(f))
            .sort()
            .reverse()
            .slice(keep);
        for (const f of old) fs.unlinkSync(path.join(dir, f));
        return file;
    }

    close() {
        this.db.close();
    }
}

// Entreprises : economy.hire(...) reste valable, en attendant de migrer les appels vers economy.business.hire(...)
for (const name of BUSINESS_METHODS) {
    Economy.prototype[name] = function (...args) {
        return this.business[name](...args);
    };
}

module.exports = { Economy, xpForLevel };
