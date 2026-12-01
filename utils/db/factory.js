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
}

// Usine d'une entreprise : caisses, machines, livraisons et classement des ouvriers
class FactoryRepo {
    constructor(db) {
        this.db = db;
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
                    `INSERT INTO factory_workers (businessId, userId, clicks, produced) VALUES (?, ?, ?, ?)
                     ON CONFLICT(businessId, userId) DO UPDATE SET clicks = clicks + excluded.clicks,
                     produced = produced + excluded.produced`
                )
                .run(businessId, userId, clicks, made);
            return made;
        })();
    }

    // "ok" | "none" (pas le patron) | "max" | "crates" (pas assez de caisses)
    buyMachine(businessId, userId, type, quantity = 1, now = Date.now()) {
        if (!isMachine(type) || !QUANTITIES.includes(quantity)) throw new Error(`Achat invalide : ${type}`);
        return this.db.transaction(() => {
            if (this.getRole(businessId, userId) !== "owner") return "none";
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

    // Livre autant de caisses que le plafond du jour le permet ; l'argent va au coffre de l'entreprise.
    // Renvoie { crates, value }, ou null si ce n'est pas le patron.
    sellCrates(businessId, userId, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.getRole(businessId, userId) !== "owner") return null;
            const { sale } = this.#settle(businessId, now);
            if (sale.crates <= 0) return { crates: 0, value: 0 };
            this.db
                .prepare(
                    `UPDATE factories SET crates = crates - ?, soldDay = ?, soldToday = ?, soldTotal = soldTotal + ?
                     WHERE businessId = ?`
                )
                .run(sale.crates, dayKey(now), sale.soldToday + sale.value, sale.value, businessId);
            this.db.prepare("UPDATE businesses SET vault = vault + ? WHERE id = ?").run(sale.value, businessId);
            return { crates: sale.crates, value: sale.value };
        })();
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
