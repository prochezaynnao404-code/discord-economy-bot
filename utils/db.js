const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const { xpForLevel, levelFromTotal } = require("./levels");
const { BusinessRepo, migrateBusiness } = require("./db/business");
const { FactoryRepo, migrateFactory } = require("./db/factory");
const { ComplexRepo, migrateComplex } = require("./db/complex");
const { DrawingRepo, migrateDrawing } = require("./db/drawing");
const { BarRepo, migrateBar } = require("./db/bar");
const { NewYearRepo, migrateNewYear } = require("./db/newYear");
const { HeistRepo } = require("./db/heist");
const { TaxRepo, migrateTax } = require("./db/tax");
const { MarketRepo, migrateMarket } = require("./db/market");
const { LoanRepo, migrateLoans } = require("./db/loans");
const { ChessRepo, migrateChess } = require("./db/chess");
const { TournamentRepo, migrateTournaments } = require("./db/tournament");
const { BossRepo, migrateBoss } = require("./db/boss");
const { BoostRepo, migrateBoosts } = require("./db/boosts");
const { CosmeticsRepo, migrateCosmetics } = require("./db/cosmetics");
const { AuctionRepo, migrateAuction } = require("./db/auction");
const { MonumentRepo, migrateMonument } = require("./db/monument");
const { HouseRepo, migrateHouse } = require("./db/house");
const { CityLifeRepo, migrateCityLife } = require("./db/cityLife");
const { CityGoalsRepo, migrateCityGoals } = require("./db/cityGoals");
const { ResearchRepo, migrateResearch } = require("./db/research");
const { MarriageRepo, migrateMarriage } = require("./db/marriage");
const { DecisionRepo, migrateDecisions } = require("./db/decisions");
const { TradeRepo, migrateTrade } = require("./db/trade");
const { AllianceRepo, migrateAlliance } = require("./db/alliance");
const { LeagueRepo, migrateLeague } = require("./db/league");
const { CollectionRepo, migrateCollection } = require("./db/collection");
const { CardMarketRepo, migrateCardMarket } = require("./db/cardMarket");
const { EnigmaRepo, migrateEnigma } = require("./db/enigma");
const { AbyssRepo, migrateAbyss } = require("./db/abyss");
const { AvatarRepo, migrateAvatar } = require("./db/avatar");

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
    lastDrawReward: "INTEGER NOT NULL DEFAULT 0",
    workShifts: "INTEGER NOT NULL DEFAULT 0",
    workEarned: "INTEGER NOT NULL DEFAULT 0",
    eventWins: "INTEGER NOT NULL DEFAULT 0",
    bossDamage: "INTEGER NOT NULL DEFAULT 0",
    bossKills: "INTEGER NOT NULL DEFAULT 0",
    auctionsWon: "INTEGER NOT NULL DEFAULT 0",
    donated: "INTEGER NOT NULL DEFAULT 0",
    paySent: "INTEGER NOT NULL DEFAULT 0", // total envoyé avec /pay
    payReceived: "INTEGER NOT NULL DEFAULT 0"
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
    migrateFactory(db);
    migrateComplex(db);
    migrateDrawing(db);
    migrateBar(db);
    migrateTax(db);
    migrateMarket(db);
    migrateLoans(db);
    migrateChess(db);
    migrateTournaments(db);
    migrateBoss(db);
    migrateNewYear(db);
    migrateBoosts(db);
    migrateCosmetics(db);
    migrateAuction(db);
    migrateMonument(db);
    migrateHouse(db);
    migrateCityLife(db);
    migrateCityGoals(db);
    migrateResearch(db);
    migrateMarriage(db);
    migrateDecisions(db);
    migrateTrade(db);
    migrateAlliance(db);
    migrateLeague(db);
    migrateCollection(db);
    migrateCardMarket(db);
    migrateEnigma(db);
    migrateAbyss(db);
    migrateAvatar(db);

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
        CREATE TABLE IF NOT EXISTS user_titles (
            userId TEXT NOT NULL,
            titleId TEXT NOT NULL,
            unlockedAt INTEGER NOT NULL,
            PRIMARY KEY (userId, titleId)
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
        this.factory = new FactoryRepo(this.db, this);
        this.complex = new ComplexRepo(this.db, this);
        this.drawing = new DrawingRepo(this.db, this);
        this.bar = new BarRepo(this.db, this);
        this.newYear = new NewYearRepo(this.db, this);
        this.heist = new HeistRepo(this.db, this);
        this.tax = new TaxRepo(this.db);
        this.market = new MarketRepo(this.db, this);
        this.loans = new LoanRepo(this.db, this);
        this.chess = new ChessRepo(this.db);
        this.tournaments = new TournamentRepo(this.db, this);
        this.boss = new BossRepo(this.db, this);
        this.boosts = new BoostRepo(this.db);
        this.cosmetics = new CosmeticsRepo(this.db, this);
        this.auction = new AuctionRepo(this.db, this);
        this.cityLife = new CityLifeRepo(this.db, this); // avant monument, qui écrit dans le journal
        this.cityGoals = new CityGoalsRepo(this.db, this);
        this.monument = new MonumentRepo(this.db, this);
        this.house = new HouseRepo(this.db, this);
        this.research = new ResearchRepo(this.db, this);
        this.marriage = new MarriageRepo(this.db, this);
        this.decisions = new DecisionRepo(this.db, this);
        this.trade = new TradeRepo(this.db, this);
        this.alliance = new AllianceRepo(this.db, this);
        this.league = new LeagueRepo(this.db, this);
        this.collection = new CollectionRepo(this.db, this);
        this.cardMarket = new CardMarketRepo(this.db, this, this.collection);
        this.enigma = new EnigmaRepo(this.db, this.collection);
        this.abyss = new AbyssRepo(this.db, this.collection);
        this.avatar = new AvatarRepo(this.db, this);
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

    // Retrait forcé (commande du propriétaire) : from = "poche" | "banque" | "tout" (poche puis banque).
    // amount = null : tout l'argent du ou des comptes visés. Renvoie { pocket, bank } effectivement retirés.
    removeMoney(userId, amount, from = "poche") {
        return this.db.transaction(() => {
            const user = this.getUser(userId);
            let left = amount ?? Infinity;
            const pocket = from === "banque" ? 0 : Math.min(user.money, left);
            left -= pocket;
            const bank = from === "poche" ? 0 : Math.min(user.bank, left);
            this.db
                .prepare("UPDATE users SET money = money - ?, bank = bank - ? WHERE userId = ?")
                .run(pocket, bank, userId);
            return { pocket, bank };
        })();
    }

    // Paiement entre joueurs (/pay), compté pour le classement des plus généreux
    transfer(fromId, toId, amount) {
        return this.db.transaction(() => {
            if (!this.takeMoney(fromId, amount)) return false;
            this.addMoney(toId, amount);
            this.db.prepare("UPDATE users SET paySent = paySent + ? WHERE userId = ?").run(amount, fromId);
            this.db.prepare("UPDATE users SET payReceived = payReceived + ? WHERE userId = ?").run(amount, toId);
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

    // Ramène l'attente restante à `remaining` (ex. service raté : on peut retenter plus tôt)
    shortenCooldown(userId, column, cooldown, remaining, now = Date.now()) {
        if (!COOLDOWN_COLUMNS.has(column)) throw new Error(`Colonne invalide : ${column}`);
        this.ensureUser(userId);
        this.db
            .prepare(`UPDATE users SET ${column} = MIN(${column}, ?) WHERE userId = ?`)
            .run(now - cooldown + remaining, userId);
    }

    // ---------- Travail ----------

    // Verse le salaire et compte le service pour la carrière ; renvoie le nombre de services
    recordWork(userId, gain) {
        this.ensureUser(userId);
        this.db
            .prepare(
                "UPDATE users SET money = money + ?, workShifts = workShifts + 1, workEarned = workEarned + ? WHERE userId = ?"
            )
            .run(gain, gain, userId);
        return this.findUser(userId).workShifts;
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

    // ---------- Événements aléatoires ----------

    // Verse le gain (négatif = piège, sans passer sous 0) et compte la victoire ; renvoie le montant appliqué
    rewardEvent(userId, amount) {
        return this.db.transaction(() => {
            this.ensureUser(userId);
            let applied = amount;
            if (amount >= 0) this.addMoney(userId, amount);
            else applied = -this.takeUpTo(userId, -amount);
            this.db.prepare("UPDATE users SET eventWins = eventWins + 1 WHERE userId = ?").run(userId);
            return applied;
        })();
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

    // Les plus généreux avec /pay. On retire ce qu'ils ont reçu : se renvoyer
    // la même somme entre amis ne fait donc pas monter.
    topPayers(limit = 10) {
        return this.db
            .prepare(
                `SELECT userId, paySent, payReceived, paySent - payReceived AS given FROM users
                 WHERE paySent > payReceived ORDER BY given DESC, userId LIMIT ?`
            )
            .all(limit);
    }

    levelRank(userId) {
        const user = this.findUser(userId);
        if (!user) return null;
        const { above } = this.db
            .prepare("SELECT COUNT(*) AS above FROM users WHERE level > ? OR (level = ? AND xp > ?)")
            .get(user.level, user.level, user.xp);
        return above + 1;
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

    // ---------- Inventaire ----------

    getInventory(userId) {
        return this.db
            .prepare("SELECT item, amount FROM inventory WHERE userId = ? AND amount > 0 ORDER BY item")
            .all(userId);
    }

    itemCount(userId, item) {
        const row = this.db.prepare("SELECT amount FROM inventory WHERE userId = ? AND item = ?").get(userId, item);
        return row ? row.amount : 0;
    }

    addItem(userId, item, amount = 1) {
        this.db
            .prepare(
                `INSERT INTO inventory (userId, item, amount) VALUES (?, ?, ?)
                 ON CONFLICT(userId, item) DO UPDATE SET amount = amount + excluded.amount`
            )
            .run(userId, item, amount);
    }

    // Retire l'objet seulement si le joueur en a assez (atomique)
    takeItem(userId, item, amount = 1) {
        const result = this.db
            .prepare("UPDATE inventory SET amount = amount - ? WHERE userId = ? AND item = ? AND amount >= ?")
            .run(amount, userId, item, amount);
        return result.changes === 1;
    }

    // Retire un titre (vente sur le marché) ; il est déséquipé s'il était porté
    removeTitle(userId, titleId) {
        return this.db.transaction(() => {
            const result = this.db
                .prepare("DELETE FROM user_titles WHERE userId = ? AND titleId = ?")
                .run(userId, titleId);
            if (result.changes !== 1) return false;
            this.db.prepare("UPDATE users SET title = NULL WHERE userId = ? AND title = ?").run(userId, titleId);
            return true;
        })();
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

module.exports = { Economy, xpForLevel };
