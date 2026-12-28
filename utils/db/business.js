const {
    UPGRADES,
    BOTS,
    PERK_EFFECTS,
    hasPerk,
    perksOf,
    businessStats,
    accruedPassive,
    monthKey
} = require("../business");
const { POSTS, DEPUTY, isPost, SENIORITY, primeLevel } = require("../posts");
const { addColumns } = require("./columns");

const PAY_LOG_KEEP = 30 * 24 * 60 * 60 * 1000;

// Colonnes ajoutées aux tables existantes (entreprises v2)
const BUSINESS_COLUMNS = {
    marketing: "INTEGER NOT NULL DEFAULT 0",
    bureaux: "INTEGER NOT NULL DEFAULT 0",
    coffre: "INTEGER NOT NULL DEFAULT 0",
    automatisation: "INTEGER NOT NULL DEFAULT 0",
    pending: "INTEGER NOT NULL DEFAULT 0", // revenu passif accumulé (plafonné)
    vault: "INTEGER NOT NULL DEFAULT 0", // parts des employés et livraisons de l'usine (non plafonné)
    lastSettle: "INTEGER NOT NULL DEFAULT 0",
    totalEarned: "INTEGER NOT NULL DEFAULT 0",
    salary: "INTEGER NOT NULL DEFAULT 0", // salaire quotidien de chaque employé, choisi par le patron
    // Dernier encaissement automatique (avantage « auto »)
    autoCollected: "INTEGER NOT NULL DEFAULT 0",
    autoCollectedAt: "INTEGER NOT NULL DEFAULT 0",
    // Profil public (NULL = non renseigné ; couleur NULL = automatique)
    slogan: "TEXT",
    description: "TEXT",
    sector: "TEXT",
    color: "TEXT"
};
const PROFILE_COLUMNS = new Set(["name", "slogan", "description", "sector", "color"]);
const EMPLOYEE_COLUMNS = {
    contributed: "INTEGER NOT NULL DEFAULT 0",
    works: "INTEGER NOT NULL DEFAULT 0",
    salaryEarned: "INTEGER NOT NULL DEFAULT 0", // salaires reçus depuis l'embauche
    factoryEarned: "INTEGER NOT NULL DEFAULT 0", // parts des livraisons de l'usine reçues
    post: "TEXT" // voir utils/posts.js ; NULL = sans poste
};

function migrateBusiness(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS businesses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ownerId TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            createdAt INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS employees (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            userId TEXT NOT NULL UNIQUE,
            hiredAt INTEGER NOT NULL,
            PRIMARY KEY (businessId, userId)
        );
        -- Dernier palier d'ancienneté récompensé : gardé même si le joueur change d'entreprise
        CREATE TABLE IF NOT EXISTS loyalty_primes (
            userId TEXT PRIMARY KEY,
            level INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS business_bots (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            type TEXT NOT NULL,
            amount INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, type)
        );
        CREATE TABLE IF NOT EXISTS employee_month_stats (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            userId TEXT NOT NULL,
            month TEXT NOT NULL,
            works INTEGER NOT NULL DEFAULT 0,
            contributed INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, userId, month)
        );
        CREATE TABLE IF NOT EXISTS employee_awards (
            month TEXT NOT NULL,
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            userId TEXT NOT NULL,
            works INTEGER NOT NULL,
            contributed INTEGER NOT NULL,
            prize INTEGER NOT NULL,
            PRIMARY KEY (month, businessId)
        );
        -- Historique de paye des employés (salaire, part de l'usine, prime), gardé 30 jours
        CREATE TABLE IF NOT EXISTS pay_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            userId TEXT NOT NULL,
            kind TEXT NOT NULL, -- "salaire" | "usine" | "prime" | "anciennete"
            amount INTEGER NOT NULL,
            at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pay_log_user ON pay_log(userId, at);
        CREATE INDEX IF NOT EXISTS idx_pay_log_business ON pay_log(businessId, at);
        -- Logo importé (PNG), à part : lire "businesses" ne charge pas l'image.
        -- Pas de ligne = logo créé automatiquement.
        CREATE TABLE IF NOT EXISTS business_icons (
            businessId INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
            png BLOB NOT NULL,
            updatedAt INTEGER NOT NULL
        );
    `);
    addColumns(db, "businesses", BUSINESS_COLUMNS);
    addColumns(db, "employees", EMPLOYEE_COLUMNS);
    // Entreprises existantes : le revenu passif démarre maintenant
    db.prepare("UPDATE businesses SET lastSettle = ? WHERE lastSettle = 0").run(Date.now());
}

// Entreprises, robots, employés et employé du mois.
// `money` fournit takeMoney/addMoney (l'instance Economy) : mêmes connexion et transactions.
class BusinessRepo {
    constructor(db, money) {
        this.db = db;
        this.money = money;
    }

    getBusinessByOwner(ownerId) {
        return this.db.prepare("SELECT * FROM businesses WHERE ownerId = ?").get(ownerId) || null;
    }

    // Suppression par le propriétaire du bot. Employés, robots, stats et primes partent avec (ON DELETE CASCADE).
    // Renvoie ce qui a été supprimé, ou null si le joueur n'a pas d'entreprise.
    deleteBusiness(ownerId) {
        return this.db.transaction(() => {
            const biz = this.getBusinessByOwner(ownerId);
            if (!biz) return null;
            const employees = this.getEmployees(biz.id).length;
            const bots = Object.values(this.getBusinessBots(biz.id)).reduce((sum, n) => sum + n, 0);
            this.db.prepare("DELETE FROM businesses WHERE id = ?").run(biz.id);
            return { biz, employees, bots };
        })();
    }

    getBusiness(id) {
        return this.db.prepare("SELECT * FROM businesses WHERE id = ?").get(id) || null;
    }

    createBusiness(ownerId, name, price, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.getBusinessByOwner(ownerId)) return "exists";
            if (this.getEmployment(ownerId)) return "employed";
            if (!this.money.takeMoney(ownerId, price)) return "money";
            this.db
                .prepare("INSERT INTO businesses (ownerId, name, createdAt, lastSettle) VALUES (?, ?, ?, ?)")
                .run(ownerId, name, now, now);
            return "ok";
        })();
    }

    getBusinessBots(businessId) {
        const bots = {};
        const rows = this.db
            .prepare("SELECT type, amount FROM business_bots WHERE businessId = ? AND amount > 0")
            .all(businessId);
        for (const r of rows) bots[r.type] = r.amount;
        return bots;
    }

    getEmployees(businessId) {
        return this.db
            .prepare("SELECT * FROM employees WHERE businessId = ? ORDER BY contributed DESC, hiredAt ASC")
            .all(businessId);
    }

    // Vue complète : entreprise + robots + employés + stats + argent en attente
    // Rang des avantages : étoiles de l'usine + niveau du complexe (un par choix au niveau max de l'usine)
    perkRank(businessId) {
        const row = this.db
            .prepare(
                `SELECT COALESCE((SELECT stars FROM factories WHERE businessId = ?), 0)
                 + COALESCE((SELECT level FROM complexes WHERE businessId = ?), 0) AS rank`
            )
            .get(businessId, businessId);
        return row?.rank ?? 0;
    }

    // Réduction d'impôt sur la fortune du joueur (avantage « fiscal » de l'entreprise qu'il a fondée)
    taxDiscount(userId) {
        const biz = this.getBusinessByOwner(userId);
        return biz && hasPerk(this.perkRank(biz.id), "fiscal") ? PERK_EFFECTS.fiscal : 0;
    }

    getBusinessView(businessId, now = Date.now()) {
        const biz = this.getBusiness(businessId);
        if (!biz) return null;
        const bots = this.getBusinessBots(businessId);
        const employees = this.getEmployees(businessId);
        const perks = perksOf(this.perkRank(businessId));
        const research = this.money.research.levels(businessId, now);
        const sellers = employees.filter((e) => e.post === "vendeur").length;
        const stats = businessStats(biz, bots, employees.length, perks.rank, research, sellers);
        const passive = accruedPassive(biz, stats, now);
        return { biz, bots, employees, stats, perks, passive, collectable: passive + biz.vault };
    }

    // Verse un encaissement au fondateur : en banque avec l'avantage « Virement direct », sinon en poche
    #payOwner(ownerId, amount, rank) {
        if (amount <= 0) return false;
        this.money.addMoney(ownerId, amount);
        if (!hasPerk(rank, "banque")) return false;
        this.money.deposit(ownerId, amount);
        return true;
    }

    // Fige le revenu passif accumulé avant tout changement de taux (robots, employés, améliorations)
    settleBusiness(businessId, now = Date.now()) {
        const view = this.getBusinessView(businessId, now);
        if (!view) return null;
        this.db
            .prepare("UPDATE businesses SET pending = ?, lastSettle = ? WHERE id = ?")
            .run(view.passive, now, businessId);
        return view;
    }

    // Ajoute (ou retire, si delta est négatif) de l'argent au coffre, puis au revenu passif.
    // Faux si l'entreprise n'a pas assez : rien n'est retiré.
    moveCash(businessId, delta, now = Date.now()) {
        return this.db.transaction(() => {
            const view = this.settleBusiness(businessId, now);
            if (!view || view.collectable + delta < 0) return false;
            const vault = view.biz.vault + delta;
            this.db
                .prepare("UPDATE businesses SET vault = ?, pending = ? WHERE id = ?")
                .run(Math.max(0, vault), view.passive + Math.min(0, vault), businessId);
            return true;
        })();
    }

    collectBusiness(ownerId, now = Date.now()) {
        return this.db.transaction(() => {
            const biz = this.getBusinessByOwner(ownerId);
            if (!biz) return null;
            const view = this.settleBusiness(biz.id, now);
            const amount = view.passive + view.biz.vault;
            this.db
                .prepare("UPDATE businesses SET pending = 0, vault = 0, totalEarned = totalEarned + ? WHERE id = ?")
                .run(amount, biz.id);
            const toBank = this.#payOwner(ownerId, amount, view.perks.rank);
            return { amount, passive: view.passive, vault: view.biz.vault, toBank };
        })();
    }

    // Avantage « Encaissement automatique » (chaque nuit, après les salaires) : tout est versé au fondateur,
    // sauf la paie du lendemain (salaire × employés), gardée au coffre.
    // Renvoie [{ businessId, ownerId, amount, toBank }]
    autoCollect(now = Date.now()) {
        return this.db.transaction(() => {
            const done = [];
            for (const { id } of this.db.prepare("SELECT id FROM businesses").all()) {
                const rank = this.perkRank(id);
                if (!hasPerk(rank, "auto")) continue;
                const view = this.settleBusiness(id, now);
                const reserve = view.biz.salary * view.employees.length;
                const amount = Math.max(0, view.collectable - reserve);
                const keep = view.collectable - amount;
                this.db
                    .prepare(
                        `UPDATE businesses SET pending = 0, vault = ?, totalEarned = totalEarned + ?,
                         autoCollected = ?, autoCollectedAt = ? WHERE id = ?`
                    )
                    .run(keep, amount, amount, now, id);
                const toBank = this.#payOwner(view.biz.ownerId, amount, rank);
                done.push({ businessId: id, ownerId: view.biz.ownerId, amount, toBank });
            }
            return done;
        })();
    }

    // Salaire quotidien versé à chaque employé, sans maximum : il n'est payé que si l'entreprise a l'argent. "ok" | "none" | "invalid"
    setSalary(ownerId, amount) {
        if (!Number.isSafeInteger(amount) || amount < 0) return "invalid";
        const result = this.db.prepare("UPDATE businesses SET salary = ? WHERE ownerId = ?").run(amount, ownerId);
        return result.changes ? "ok" : "none";
    }

    // Paie du jour : chaque employé (du plus ancien au plus récent) reçoit son salaire, pris dans le coffre
    // puis dans le revenu passif. Plus assez d'argent : les suivants ne sont pas payés.
    // Renvoie [{ businessId, businessName, ownerId, salary, paid: [userId], unpaid: [userId] }]
    runPayroll(now = Date.now()) {
        return this.db.transaction(() => {
            const results = [];
            this.db.prepare("DELETE FROM pay_log WHERE at < ?").run(now - PAY_LOG_KEEP);
            const businesses = this.db.prepare("SELECT id FROM businesses WHERE salary > 0").all();
            const pay = this.db.prepare(
                "UPDATE employees SET salaryEarned = salaryEarned + ? WHERE businessId = ? AND userId = ?"
            );
            for (const { id } of businesses) {
                const view = this.settleBusiness(id, now);
                const employees = [...view.employees].sort((a, b) => a.hiredAt - b.hiredAt);
                if (!employees.length) continue;
                const { salary } = view.biz;
                let vault = view.biz.vault;
                let pending = view.passive;
                const paid = [];
                const unpaid = [];
                for (const e of employees) {
                    if (vault + pending < salary) {
                        unpaid.push(e.userId);
                        continue;
                    }
                    const fromVault = Math.min(vault, salary);
                    vault -= fromVault;
                    pending -= salary - fromVault;
                    this.money.addMoney(e.userId, salary);
                    pay.run(salary, id, e.userId);
                    this.logPay(id, e.userId, "salaire", salary, now);
                    paid.push(e.userId);
                }
                this.db.prepare("UPDATE businesses SET vault = ?, pending = ? WHERE id = ?").run(vault, pending, id);
                results.push({
                    businessId: id,
                    businessName: view.biz.name,
                    ownerId: view.biz.ownerId,
                    salary,
                    paid,
                    unpaid
                });
            }
            return results;
        })();
    }

    // Primes d'ancienneté : le palier atteint par chaque employé, payé une seule fois par la maison.
    // Renvoie [{ userId, businessName, level, prime }]
    payLoyalty(now = Date.now()) {
        return this.db.transaction(() => {
            const paid = [];
            const mark = this.db.prepare(
                "INSERT INTO loyalty_primes (userId, level) VALUES (?, ?) ON CONFLICT(userId) DO UPDATE SET level = excluded.level"
            );
            const rows = this.db
                .prepare(
                    `SELECT e.*, b.name, COALESCE(l.level, 0) AS paidLevel FROM employees e
                     JOIN businesses b ON b.id = e.businessId LEFT JOIN loyalty_primes l ON l.userId = e.userId`
                )
                .all();
            for (const e of rows) {
                const level = primeLevel(e.hiredAt, e.works, now);
                if (level <= e.paidLevel) continue;
                const { prime } = SENIORITY[level - 1];
                mark.run(e.userId, level);
                this.money.addMoney(e.userId, prime);
                this.logPay(e.businessId, e.userId, "anciennete", prime, now);
                paid.push({ userId: e.userId, businessName: e.name, level, prime });
            }
            return paid;
        })();
    }

    // ---------- Historique de paye ----------

    logPay(businessId, userId, kind, amount, now = Date.now()) {
        this.db
            .prepare("INSERT INTO pay_log (businessId, userId, kind, amount, at) VALUES (?, ?, ?, ?, ?)")
            .run(businessId, userId, kind, amount, now);
    }

    // Paye reçue par un joueur depuis `since` (toutes entreprises confondues), la plus récente d'abord
    payHistory(userId, since) {
        return this.db
            .prepare(
                `SELECT p.*, b.name AS businessName FROM pay_log p JOIN businesses b ON b.id = p.businessId
                 WHERE p.userId = ? AND p.at >= ? ORDER BY p.at DESC, p.id DESC`
            )
            .all(userId, since);
    }

    // Paye versée par une entreprise depuis `since` : totaux par employé et par type
    businessPayTotals(businessId, since) {
        return this.db
            .prepare(
                `SELECT userId, kind, SUM(amount) AS total, COUNT(*) AS n FROM pay_log
                 WHERE businessId = ? AND at >= ? GROUP BY userId, kind`
            )
            .all(businessId, since);
    }

    // "ok" | "none" | "max" | "money"
    buyUpgrade(ownerId, key, cost, now = Date.now()) {
        if (!UPGRADES[key]) throw new Error(`Amélioration invalide : ${key}`);
        return this.db.transaction(() => {
            const biz = this.getBusinessByOwner(ownerId);
            if (!biz) return "none";
            if (biz[key] >= UPGRADES[key].max) return "max";
            if (!this.money.takeMoney(ownerId, cost)) return "money";
            this.settleBusiness(biz.id, now);
            this.db.prepare(`UPDATE businesses SET ${key} = ${key} + 1 WHERE id = ?`).run(biz.id);
            return "ok";
        })();
    }

    // "ok" | "none" | "full" | "money"
    buyBot(ownerId, type, now = Date.now()) {
        const bot = BOTS[type];
        if (!bot) throw new Error(`Robot invalide : ${type}`);
        return this.db.transaction(() => {
            const biz = this.getBusinessByOwner(ownerId);
            if (!biz) return "none";
            const view = this.getBusinessView(biz.id, now);
            if (view.stats.botCount >= view.stats.maxBots) return "full";
            if (!this.money.takeMoney(ownerId, bot.cost)) return "money";
            this.settleBusiness(biz.id, now);
            this.db
                .prepare(
                    `INSERT INTO business_bots (businessId, type, amount) VALUES (?, ?, 1)
                     ON CONFLICT(businessId, type) DO UPDATE SET amount = amount + 1`
                )
                .run(biz.id, type);
            return "ok";
        })();
    }

    // Revend un robot à 50 % de son prix. Renvoie le montant remboursé (0 si impossible).
    sellBot(ownerId, type, now = Date.now()) {
        const bot = BOTS[type];
        if (!bot) throw new Error(`Robot invalide : ${type}`);
        return this.db.transaction(() => {
            const biz = this.getBusinessByOwner(ownerId);
            if (!biz || !this.getBusinessBots(biz.id)[type]) return 0;
            this.settleBusiness(biz.id, now);
            this.db
                .prepare("UPDATE business_bots SET amount = amount - 1 WHERE businessId = ? AND type = ?")
                .run(biz.id, type);
            const refund = Math.floor(bot.cost / 2);
            this.money.addMoney(ownerId, refund);
            return refund;
        })();
    }

    getEmployment(userId) {
        return (
            this.db
                .prepare(
                    "SELECT e.*, b.name, b.ownerId FROM employees e JOIN businesses b ON b.id = e.businessId WHERE e.userId = ?"
                )
                .get(userId) || null
        );
    }

    // Le patron, ou son bras droit : livrer, vendre, décider
    canManage(businessId, userId) {
        if (this.getBusiness(businessId)?.ownerId === userId) return true;
        const job = this.getEmployment(userId);
        return job?.businessId === businessId && job.post === DEPUTY;
    }

    // Le patron donne un poste à un employé (null : aucun). "ok" | "none" | "full" (plus de place à ce poste)
    setPost(ownerId, userId, post, now = Date.now()) {
        if (post !== null && !isPost(post)) throw new Error(`Poste invalide : ${post}`);
        return this.db.transaction(() => {
            const biz = this.getBusinessByOwner(ownerId);
            const job = this.getEmployment(userId);
            if (!biz || job?.businessId !== biz.id) return "none";
            const others = this.getEmployees(biz.id).filter((e) => e.post === post && e.userId !== userId);
            if (post && POSTS[post].max !== null && others.length >= POSTS[post].max) return "full";
            // Les postes changent la production : on enregistre d'abord ce qui est déjà fait
            this.settleBusiness(biz.id, now);
            this.money.factory.settle(biz.id, now);
            this.money.complex.settle(biz.id, now);
            this.db.prepare("UPDATE employees SET post = ? WHERE userId = ?").run(post, userId);
            return "ok";
        })();
    }

    countPost(businessId, post) {
        return this.db
            .prepare("SELECT COUNT(*) AS n FROM employees WHERE businessId = ? AND post = ?")
            .get(businessId, post).n;
    }

    // "ok" | "taken" (déjà employé ou patron) | "full" (plus de place)
    hire(businessId, userId, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.getEmployment(userId) || this.getBusinessByOwner(userId)) return "taken";
            const view = this.getBusinessView(businessId, now);
            if (!view) return "taken";
            if (view.employees.length >= view.stats.maxEmployees) return "full";
            this.settleBusiness(businessId, now);
            this.db
                .prepare("INSERT INTO employees (businessId, userId, hiredAt) VALUES (?, ?, ?)")
                .run(businessId, userId, now);
            return "ok";
        })();
    }

    // Licenciement (businessId donné) ou démission (businessId = null)
    removeEmployee(userId, businessId = null, now = Date.now()) {
        return this.db.transaction(() => {
            const job = this.getEmployment(userId);
            if (!job || (businessId !== null && job.businessId !== businessId)) return false;
            this.settleBusiness(job.businessId, now);
            this.db.prepare("DELETE FROM employees WHERE userId = ?").run(userId);
            return true;
        })();
    }

    // Un employé a fait /work : une part (créée, pas retirée à l'employé) va au coffre de l'entreprise
    recordEmployeeWork(userId, share, now = Date.now()) {
        return this.db.transaction(() => {
            const job = this.getEmployment(userId);
            if (!job) return null;
            this.db.prepare("UPDATE businesses SET vault = vault + ? WHERE id = ?").run(share, job.businessId);
            this.db
                .prepare("UPDATE employees SET contributed = contributed + ?, works = works + 1 WHERE userId = ?")
                .run(share, userId);
            this.db
                .prepare(
                    `INSERT INTO employee_month_stats (businessId, userId, month, works, contributed) VALUES (?, ?, ?, 1, ?)
                     ON CONFLICT(businessId, userId, month) DO UPDATE SET works = works + 1,
                     contributed = contributed + excluded.contributed`
                )
                .run(job.businessId, userId, monthKey(now), share);
            this.money.league.add(job.businessId, "travail", 1, now);
            return job;
        })();
    }

    // Classement du mois (seulement les employés encore en poste)
    monthRanking(businessId, month) {
        return this.db
            .prepare(
                `SELECT s.* FROM employee_month_stats s
                 JOIN employees e ON e.userId = s.userId AND e.businessId = s.businessId
                 WHERE s.businessId = ? AND s.month = ? AND s.contributed > 0
                 ORDER BY s.contributed DESC, s.works DESC`
            )
            .all(businessId, month);
    }

    recentAwards(businessId, limit = 5) {
        return this.db
            .prepare("SELECT * FROM employee_awards WHERE businessId = ? ORDER BY month DESC LIMIT ?")
            .all(businessId, limit);
    }

    // Désigne l'employé du mois de chaque entreprise et verse sa prime (une seule fois par mois et par entreprise)
    awardEmployeesOfMonth(month, prizeOf) {
        return this.db.transaction(() => {
            const winners = [];
            const insert = this.db.prepare(
                `INSERT OR IGNORE INTO employee_awards (month, businessId, userId, works, contributed, prize)
                 VALUES (?, ?, ?, ?, ?, ?)`
            );
            for (const biz of this.db.prepare("SELECT id, name, ownerId FROM businesses").all()) {
                const [top] = this.monthRanking(biz.id, month);
                if (!top) continue;
                const prize =
                    prizeOf(top.contributed) * (hasPerk(this.perkRank(biz.id), "eotm") ? PERK_EFFECTS.eotm : 1);
                if (insert.run(month, biz.id, top.userId, top.works, top.contributed, prize).changes !== 1) continue;
                this.money.addMoney(top.userId, prize);
                this.logPay(biz.id, top.userId, "prime", prize);
                winners.push({
                    businessId: biz.id,
                    businessName: biz.name,
                    ownerId: biz.ownerId,
                    userId: top.userId,
                    works: top.works,
                    contributed: top.contributed,
                    prize
                });
            }
            return winners;
        })();
    }

    countEmployeeAwards(userId) {
        return this.db.prepare("SELECT COUNT(*) AS n FROM employee_awards WHERE userId = ?").get(userId).n;
    }

    // ---------- Profil public ----------

    // Logo importé { png, updatedAt }, ou null si l'entreprise utilise le logo automatique
    getIcon(businessId) {
        return (
            this.db.prepare("SELECT png, updatedAt FROM business_icons WHERE businessId = ?").get(businessId) || null
        );
    }

    // Date du logo importé, sans charger l'image (0 = logo automatique)
    getIconVersion(businessId) {
        const row = this.db.prepare("SELECT updatedAt FROM business_icons WHERE businessId = ?").get(businessId);
        return row?.updatedAt ?? 0;
    }

    // Modifie le profil de l'entreprise dont `ownerId` est le fondateur (personne d'autre ne le peut).
    // changes : { name, slogan, description, sector, color }
    // icon : PNG à enregistrer, null = retour au logo automatique, absent = inchangé
    // Renvoie l'entreprise à jour, ou null si ce joueur n'en dirige aucune.
    updateProfile(ownerId, { icon, ...changes }, now = Date.now()) {
        for (const key of Object.keys(changes)) {
            if (!PROFILE_COLUMNS.has(key)) throw new Error(`Champ de profil invalide : ${key}`);
        }
        return this.db.transaction(() => {
            const biz = this.getBusinessByOwner(ownerId);
            if (!biz) return null;
            for (const [key, value] of Object.entries(changes)) {
                this.db.prepare(`UPDATE businesses SET ${key} = ? WHERE id = ?`).run(value, biz.id);
            }
            if (icon === null) {
                this.db.prepare("DELETE FROM business_icons WHERE businessId = ?").run(biz.id);
            } else if (icon) {
                this.db
                    .prepare(
                        `INSERT INTO business_icons (businessId, png, updatedAt) VALUES (?, ?, ?)
                         ON CONFLICT(businessId) DO UPDATE SET png = excluded.png, updatedAt = excluded.updatedAt`
                    )
                    .run(biz.id, icon, now);
            }
            return this.getBusiness(biz.id);
        })();
    }

    // Recherche par nom sans tenir compte des majuscules ni des accents
    // (nom exact d'abord, puis début du nom, puis le reste)
    searchBusinesses(query, limit = 25) {
        const simplify = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
        const q = simplify(query);
        const score = (name) => (name === q ? 0 : name.startsWith(q) ? 1 : 2);
        return this.db
            .prepare("SELECT * FROM businesses ORDER BY totalEarned DESC, id ASC")
            .all()
            .map((biz) => ({ biz, name: simplify(biz.name) }))
            .filter(({ name }) => name.includes(q))
            .sort((a, b) => score(a.name) - score(b.name))
            .slice(0, limit)
            .map(({ biz }) => biz);
    }

    // Place au classement des entreprises (argent encaissé)
    businessRank(businessId) {
        return this.db
            .prepare(
                `SELECT COUNT(*) + 1 AS rank FROM businesses
                 WHERE totalEarned > (SELECT totalEarned FROM businesses WHERE id = ?)`
            )
            .get(businessId).rank;
    }

    // Entreprises à dessiner en ville : améliorations achetées et rang (usine + complexe)
    cityBusinesses(limit) {
        return this.db
            .prepare(
                `SELECT b.id, b.ownerId, b.name, b.color, b.slogan, b.sector,
                        (SELECT COUNT(*) FROM employees e WHERE e.businessId = b.id) AS employees,
                        b.marketing + b.bureaux + b.coffre + b.automatisation AS upgrades,
                        COALESCE(f.stars, 0) + COALESCE(c.level, 0) AS rank
                 FROM businesses b
                 LEFT JOIN factories f ON f.businessId = b.id
                 LEFT JOIN complexes c ON c.businessId = b.id
                 ORDER BY b.totalEarned DESC, b.id LIMIT ?`
            )
            .all(limit);
    }

    topBusinesses(limit = 10) {
        return this.db
            .prepare(
                `SELECT b.*, (SELECT COUNT(*) FROM employees e WHERE e.businessId = b.id) AS employeeCount
                 FROM businesses b ORDER BY totalEarned DESC LIMIT ?`
            )
            .all(limit);
    }
}

module.exports = { BusinessRepo, migrateBusiness };
