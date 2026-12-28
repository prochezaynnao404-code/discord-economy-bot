const {
    COMPLEX,
    RESOURCES,
    BUILDINGS,
    isBuilding,
    isResource,
    storageOf,
    shippingCap,
    speedOf,
    buildingCost,
    simulate
} = require("../complex");
const { dayKey } = require("../factory");
const { researchBonus } = require("../research");
const { POST_EFFECTS } = require("../posts");

function migrateComplex(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS complexes (
            businessId INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
            level INTEGER NOT NULL DEFAULT 1,
            lastTick INTEGER NOT NULL,
            shipDay TEXT NOT NULL DEFAULT '',
            shippedToday INTEGER NOT NULL DEFAULT 0, -- unités expédiées aujourd'hui
            shippedTotal INTEGER NOT NULL DEFAULT 0, -- $ gagnés depuis la création
            carsShipped INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS complex_buildings (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            type TEXT NOT NULL,
            amount INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, type)
        );
        CREATE TABLE IF NOT EXISTS complex_stock (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            resource TEXT NOT NULL,
            amount REAL NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, resource)
        );
    `);
}

// Complexe industriel d'une entreprise (chaîne de production sans clics).
// `users` fournit takeMoney (l'instance Economy) : mêmes connexion et transactions.
class ComplexRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // Niveau du complexe (0 s'il n'est pas construit)
    levelOf(businessId) {
        return this.db.prepare("SELECT level FROM complexes WHERE businessId = ?").get(businessId)?.level ?? 0;
    }

    // État du complexe, production écoulée comprise (lecture seule). null s'il n'est pas construit.
    getComplex(businessId, now = Date.now()) {
        const row = this.db.prepare("SELECT * FROM complexes WHERE businessId = ?").get(businessId);
        if (!row) return null;
        const buildings = {};
        for (const b of this.db
            .prepare("SELECT type, amount FROM complex_buildings WHERE businessId = ? AND amount > 0")
            .all(businessId)) {
            if (isBuilding(b.type)) buildings[b.type] = b.amount;
        }
        const saved = {};
        for (const s of this.db
            .prepare("SELECT resource, amount FROM complex_stock WHERE businessId = ?")
            .all(businessId)) {
            if (isResource(s.resource)) saved[s.resource] = s.amount;
        }
        const employees = this.db.prepare("SELECT COUNT(*) AS n FROM employees WHERE businessId = ?").get(businessId).n;
        const storage = storageOf(row.level);
        // Recherche : « Chaîne optimisée » (vitesse) et « Export » (expéditions)
        const research = this.users.research.levels(businessId, now);
        const engineers = 1 + this.users.business.countPost(businessId, "ingenieur") * POST_EFFECTS.machines;
        const speed = speedOf(row.level, employees) * researchBonus(research, "chaine") * engineers;
        const elapsed = Math.min(COMPLEX.OFFLINE_MS, Math.max(0, now - row.lastTick)) / 1000;
        const { stock } = simulate({ stock: saved, buildings, storage, speed }, elapsed);
        const cap = Math.floor(shippingCap(row.level) * researchBonus(research, "export"));
        const shippedToday = row.shipDay === dayKey(now) ? row.shippedToday : 0;
        return {
            level: row.level,
            buildings,
            stock,
            storage,
            speed,
            employees,
            shipping: { cap, shippedToday, left: Math.max(0, cap - shippedToday) },
            shippedTotal: row.shippedTotal,
            carsShipped: row.carsShipped
        };
    }

    // Enregistre la production écoulée (à faire avant tout changement)
    #settle(businessId, now) {
        const complex = this.getComplex(businessId, now);
        if (!complex) return null;
        const save = this.db.prepare(
            `INSERT INTO complex_stock (businessId, resource, amount) VALUES (?, ?, ?)
             ON CONFLICT(businessId, resource) DO UPDATE SET amount = excluded.amount`
        );
        for (const [res, amount] of Object.entries(complex.stock)) save.run(businessId, res, amount);
        // MAX : une horloge qui recule ne fait jamais compter deux fois la même période
        this.db.prepare("UPDATE complexes SET lastTick = MAX(lastTick, ?) WHERE businessId = ?").run(now, businessId);
        return complex;
    }

    settle(businessId, now = Date.now()) {
        return this.#settle(businessId, now);
    }

    // Faux s'il n'y a pas de complexe ou pas assez de stock
    takeStock(businessId, resource, units, now = Date.now()) {
        const complex = this.#settle(businessId, now);
        if (!complex || complex.stock[resource] < units) return false;
        this.db
            .prepare("UPDATE complex_stock SET amount = MAX(0, amount - ?) WHERE businessId = ? AND resource = ?")
            .run(units, businessId, resource);
        return true;
    }

    // Ce qui dépasse l'entrepôt est perdu, comme pour la production
    addStock(businessId, resource, units, now = Date.now()) {
        const complex = this.#settle(businessId, now);
        if (!complex) return;
        const have = complex.stock[resource];
        this.db
            .prepare("UPDATE complex_stock SET amount = ? WHERE businessId = ? AND resource = ?")
            .run(Math.max(have, Math.min(complex.storage, have + units)), businessId, resource);
    }

    // Construit le complexe (niveau 1) ou l'agrandit. Renvoie le nouveau niveau, ou null s'il est au maximum.
    // Appelé par FactoryRepo.expand, dans sa transaction.
    addLevel(businessId, now = Date.now()) {
        const current = this.#settle(businessId, now);
        if (!current) {
            this.db
                .prepare("INSERT INTO complexes (businessId, level, lastTick) VALUES (?, 1, ?)")
                .run(businessId, now);
            return 1;
        }
        if (current.level >= COMPLEX.MAX_LEVEL) return null;
        this.db.prepare("UPDATE complexes SET level = level + 1 WHERE businessId = ?").run(businessId);
        return current.level + 1;
    }

    // Le patron construit un atelier : l'argent vient de sa poche, les pièces du stock.
    // "ok" | "none" (pas le patron) | "missing" (pas de complexe) | "locked" (niveau) | "max" | "money" | "parts"
    build(businessId, userId, type, now = Date.now()) {
        if (!isBuilding(type)) throw new Error(`Atelier invalide : ${type}`);
        return this.db.transaction(() => {
            const biz = this.db.prepare("SELECT ownerId FROM businesses WHERE id = ?").get(businessId);
            if (!biz || biz.ownerId !== userId) return "none";
            const complex = this.#settle(businessId, now);
            if (!complex) return "missing";
            if (BUILDINGS[type].level > complex.level) return "locked";
            const cost = buildingCost(type, complex.buildings[type] || 0);
            if (!cost) return "max";
            for (const [res, n] of Object.entries(cost.parts)) if (complex.stock[res] < n) return "parts";
            if (!this.users.takeMoney(userId, cost.money)) return "money";
            const take = this.db.prepare(
                "UPDATE complex_stock SET amount = amount - ? WHERE businessId = ? AND resource = ?"
            );
            for (const [res, n] of Object.entries(cost.parts)) take.run(n, businessId, res);
            this.db
                .prepare(
                    `INSERT INTO complex_buildings (businessId, type, amount) VALUES (?, ?, 1)
                     ON CONFLICT(businessId, type) DO UPDATE SET amount = amount + 1`
                )
                .run(businessId, type);
            return "ok";
        })();
    }

    // Le patron (ou son bras droit) expédie une ressource (ou tout, des produits les plus chers aux moins chers),
    // dans la limite d'unités du jour. L'argent va au coffre.
    // { status: "ok", units, value, lines: [{ resource, units, value }] } | { status: "none" | "missing" }
    ship(businessId, userId, resource = null, now = Date.now()) {
        if (resource !== null && !isResource(resource)) throw new Error(`Ressource invalide : ${resource}`);
        return this.db.transaction(() => {
            if (!this.users.business.canManage(businessId, userId)) return { status: "none" };
            const complex = this.#settle(businessId, now);
            if (!complex) return { status: "missing" };
            const order = resource
                ? [resource]
                : Object.keys(RESOURCES).sort((a, b) => RESOURCES[b].value - RESOURCES[a].value);
            let left = complex.shipping.left;
            const lines = [];
            const take = this.db.prepare(
                "UPDATE complex_stock SET amount = MAX(0, amount - ?) WHERE businessId = ? AND resource = ?"
            );
            for (const res of order) {
                const units = Math.min(left, Math.floor(complex.stock[res]));
                if (units <= 0) continue;
                take.run(units, businessId, res);
                lines.push({ resource: res, units, value: units * RESOURCES[res].value });
                left -= units;
            }
            const units = lines.reduce((sum, l) => sum + l.units, 0);
            const value = lines.reduce((sum, l) => sum + l.value, 0);
            if (units > 0) {
                const cars = lines.find((l) => l.resource === "voiture")?.units || 0;
                this.db
                    .prepare(
                        `UPDATE complexes SET shipDay = ?, shippedToday = ?, shippedTotal = shippedTotal + ?,
                         carsShipped = carsShipped + ? WHERE businessId = ?`
                    )
                    .run(dayKey(now), complex.shipping.shippedToday + units, value, cars, businessId);
                this.db.prepare("UPDATE businesses SET vault = vault + ? WHERE id = ?").run(value, businessId);
                this.users.league.add(businessId, "livraison", units / complex.shipping.cap, now);
            }
            return { status: "ok", units, value, lines };
        })();
    }
}

module.exports = { ComplexRepo, migrateComplex };
