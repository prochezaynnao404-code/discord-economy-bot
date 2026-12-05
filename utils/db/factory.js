const {
    FACTORY,
    QUANTITIES,
    isMachine,
    machineCost,
    factoryRates,
    factoryLevel,
    dailyCap,
    dayKey
} = require("../factory");
const { addColumns } = require("./columns");

function migrateFactory(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS factories (
            businessId INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
            crates REAL NOT NULL DEFAULT 0,
            produced REAL NOT NULL DEFAULT 0,
            lastTick INTEGER NOT NULL,
            soldDay TEXT NOT NULL DEFAULT '',
            soldToday INTEGER NOT NULL DEFAULT 0,
            soldTotal INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS factory_machines (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            type TEXT NOT NULL,
            amount INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, type)
        );
        CREATE TABLE IF NOT EXISTS factory_workers (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            userId TEXT NOT NULL,
            clicks INTEGER NOT NULL DEFAULT 0,
            produced REAL NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, userId)
        );
    `);
    // pending : caisses fabriquées à la presse et pas encore payées par une livraison
    addColumns(db, "factory_workers", { pending: "REAL NOT NULL DEFAULT 0" });
}

// Usine d'une entreprise : caisses, machines, livraisons et classement des ouvriers.
// `users` fournit addMoney (l'instance Economy) : mêmes connexion et transactions.
class FactoryRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // "owner" | "employee" | null
    getRole(businessId, userId) {
        if (this.db.prepare("SELECT 1 FROM businesses WHERE id = ? AND ownerId = ?").get(businessId, userId)) {
            return "owner";
        }
        const employee = this.db
            .prepare("SELECT 1 FROM employees WHERE businessId = ? AND userId = ?")
            .get(businessId, userId);
        return employee ? "employee" : null;
    }

    // État de l'usine, production automatique comprise (lecture seule). null si l'entreprise n'existe plus.
    getFactory(businessId, now = Date.now()) {
        if (!this.db.prepare("SELECT 1 FROM businesses WHERE id = ?").get(businessId)) return null;
        const row = this.db.prepare("SELECT * FROM factories WHERE businessId = ?").get(businessId) || {
            crates: 0,
            produced: 0,
            lastTick: now,
            soldDay: "",
            soldToday: 0,
            soldTotal: 0
        };
        const machines = {};
        for (const m of this.db
            .prepare("SELECT type, amount FROM factory_machines WHERE businessId = ? AND amount > 0")
            .all(businessId)) {
            machines[m.type] = m.amount;
        }

        const rates = factoryRates(machines);
        const elapsed = Math.min(FACTORY.OFFLINE_MS, Math.max(0, now - row.lastTick));
        const made = (rates.perSecond * elapsed) / 1000;
        const crates = row.crates + made;
        const produced = row.produced + made;
        const level = factoryLevel(produced);
        const cap = dailyCap(level);
        const soldToday = row.soldDay === dayKey(now) ? row.soldToday : 0;
        const left = Math.max(0, cap - soldToday);
        const sellable = Math.min(Math.floor(crates), Math.floor(left / FACTORY.CRATE_PRICE));
        return {
            machines,
            ...rates,
            crates,
            produced,
            level,
            sale: { cap, soldToday, left, crates: sellable, value: sellable * FACTORY.CRATE_PRICE },
            soldTotal: row.soldTotal
        };
    }

    // Enregistre la production écoulée (à faire avant tout changement)
    #settle(businessId, now) {
        const factory = this.getFactory(businessId, now);
        // MAX : une horloge qui recule ne fait jamais compter deux fois la même période
        this.db
            .prepare(
                `INSERT INTO factories (businessId, crates, produced, lastTick) VALUES (?, ?, ?, ?)
                 ON CONFLICT(businessId) DO UPDATE SET crates = excluded.crates, produced = excluded.produced,
                 lastTick = MAX(lastTick, excluded.lastTick)`
            )
            .run(businessId, factory.crates, factory.produced, now);
        return factory;
    }

    // Clics d'un membre de l'entreprise. Renvoie les caisses fabriquées, ou null s'il n'y travaille pas.
    produce(businessId, userId, clicks, multiplier = 1, now = Date.now()) {
        return this.db.transaction(() => {
            if (!this.getRole(businessId, userId)) return null;
            if (clicks <= 0) return 0;
            const { perClick } = this.#settle(businessId, now);
            const made = clicks * perClick * multiplier;
            this.db
                .prepare("UPDATE factories SET crates = crates + ?, produced = produced + ? WHERE businessId = ?")
                .run(made, made, businessId);
            this.db
                .prepare(
                    `INSERT INTO factory_workers (businessId, userId, clicks, produced, pending) VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT(businessId, userId) DO UPDATE SET clicks = clicks + excluded.clicks,
                     produced = produced + excluded.produced, pending = pending + excluded.pending`
                )
                .run(businessId, userId, clicks, made, made);
            return made;
        })();
    }

    // Patron et employés peuvent acheter. "ok" | "none" (ne travaille pas ici) | "max" | "crates" (pas assez de caisses)
    buyMachine(businessId, userId, type, quantity = 1, now = Date.now()) {
        if (!isMachine(type) || !QUANTITIES.includes(quantity)) throw new Error(`Achat invalide : ${type}`);
        return this.db.transaction(() => {
            if (!this.getRole(businessId, userId)) return "none";
            const { machines, crates } = this.getFactory(businessId, now);
            const cost = machineCost(type, machines[type] || 0, quantity);
            if (cost === null) return "max";
            if (crates < cost) return "crates";
            this.#settle(businessId, now);
            this.db.prepare("UPDATE factories SET crates = crates - ? WHERE businessId = ?").run(cost, businessId);
            this.db
                .prepare(
                    `INSERT INTO factory_machines (businessId, type, amount) VALUES (?, ?, ?)
                     ON CONFLICT(businessId, type) DO UPDATE SET amount = amount + excluded.amount`
                )
                .run(businessId, type, quantity);
            return "ok";
        })();
    }

    // Livre autant de caisses que le plafond du jour le permet. Une part va aux employés (#payWorkers),
    // le reste au coffre. Renvoie { crates, value, vault, payouts }, ou null si ce n'est pas le patron.
    sellCrates(businessId, userId, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.getRole(businessId, userId) !== "owner") return null;
            const { sale } = this.#settle(businessId, now);
            if (sale.crates <= 0) return { crates: 0, value: 0, vault: 0, payouts: [] };
            this.db
                .prepare(
                    `UPDATE factories SET crates = crates - ?, soldDay = ?, soldToday = ?, soldTotal = soldTotal + ?
                     WHERE businessId = ?`
                )
                .run(sale.crates, dayKey(now), sale.soldToday + sale.value, sale.value, businessId);
            const payouts = this.#payWorkers(businessId, sale, now);
            const vault = sale.value - payouts.reduce((sum, p) => sum + p.amount, 0);
            this.db.prepare("UPDATE businesses SET vault = vault + ? WHERE id = ?").run(vault, businessId);
            return { crates: sale.crates, value: sale.value, vault, payouts };
        })();
    }

    // Part des ouvriers : WORKER_SHARE de la vente, au prorata des caisses fabriquées à la presse depuis la
    // dernière livraison. Diviseur = max(caisses en attente, caisses livrées) : on ne touche que la part
    // des caisses livrées qu'on a fabriquée. La part du patron et des anciens employés reste au coffre.
    #payWorkers(businessId, sale, now) {
        const workers = this.db
            .prepare("SELECT userId, pending FROM factory_workers WHERE businessId = ? AND pending > 0")
            .all(businessId);
        const totalPending = workers.reduce((sum, w) => sum + w.pending, 0);
        if (totalPending <= 0) return [];
        const pool = Math.floor(sale.value * FACTORY.WORKER_SHARE);
        const divisor = Math.max(totalPending, sale.crates);
        const payEmployee = this.db.prepare(
            "UPDATE employees SET factoryEarned = factoryEarned + ? WHERE businessId = ? AND userId = ?"
        );
        const log = this.db.prepare(
            "INSERT INTO pay_log (businessId, userId, kind, amount, at) VALUES (?, ?, 'usine', ?, ?)"
        );
        const payouts = [];
        for (const w of workers) {
            if (this.getRole(businessId, w.userId) !== "employee") continue;
            const amount = Math.floor((pool * w.pending) / divisor);
            if (amount <= 0) continue;
            this.users.addMoney(w.userId, amount);
            payEmployee.run(amount, businessId, w.userId);
            log.run(businessId, w.userId, amount, now);
            payouts.push({ userId: w.userId, amount });
        }
        // Caisses en attente consommées par cette livraison (toutes si on a livré au moins autant)
        const used = Math.min(1, sale.crates / totalPending);
        this.db
            .prepare("UPDATE factory_workers SET pending = pending * ? WHERE businessId = ?")
            .run(1 - used, businessId);
        return payouts;
    }

    // Caisses fabriquées par ce joueur depuis la dernière livraison (base de sa part)
    pendingCrates(businessId, userId) {
        const row = this.db
            .prepare("SELECT pending FROM factory_workers WHERE businessId = ? AND userId = ?")
            .get(businessId, userId);
        return row ? row.pending : 0;
    }

    // Meilleurs ouvriers (seulement ceux qui font encore partie de l'entreprise)
    topWorkers(businessId, limit = 5) {
        return this.db
            .prepare(
                `SELECT w.userId, w.clicks, w.produced FROM factory_workers w
                 JOIN businesses b ON b.id = w.businessId
                 WHERE w.businessId = ? AND (w.userId = b.ownerId OR EXISTS (
                     SELECT 1 FROM employees e WHERE e.businessId = w.businessId AND e.userId = w.userId))
                 ORDER BY w.produced DESC LIMIT ?`
            )
            .all(businessId, limit);
    }
}

module.exports = { FactoryRepo, migrateFactory };
