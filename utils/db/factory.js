const {
    FACTORY,
    PRESTIGE,
    CONTRACTS,
    QUANTITIES,
    isMachine,
    machineCost,
    machineStars,
    factoryRates,
    factoryLevel,
    dailyCap,
    starMultiplier,
    dayKey,
    isContract,
    contractUnlocked,
    contractPeriod,
    makeContract
} = require("../factory");
const { COMPLEX } = require("../complex");
const { researchBonus } = require("../research");
const { POST_EFFECTS } = require("../posts");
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
    addColumns(db, "factories", {
        stars: "INTEGER NOT NULL DEFAULT 0", // délocalisations (prestige)
        boostMult: "REAL NOT NULL DEFAULT 1", // production multipliée jusqu'à boostUntil (commandes)
        boostUntil: "INTEGER NOT NULL DEFAULT 0",
        contractsDone: "INTEGER NOT NULL DEFAULT 0"
    });
    // Commandes spéciales : une ligne par emplacement, remplacée quand la période change
    db.exec(`
        CREATE TABLE IF NOT EXISTS factory_contracts (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            slot TEXT NOT NULL,
            period TEXT NOT NULL,
            client TEXT NOT NULL,
            crates REAL NOT NULL,
            money INTEGER NOT NULL DEFAULT 0,
            potions INTEGER NOT NULL DEFAULT 0,
            boostMult REAL NOT NULL DEFAULT 0,
            boostMs INTEGER NOT NULL DEFAULT 0,
            done INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, slot)
        );
    `);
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
        const business = this.db.prepare("SELECT ownerId FROM businesses WHERE id = ?").get(businessId);
        if (!business) return null;
        const row = this.db.prepare("SELECT * FROM factories WHERE businessId = ?").get(businessId) || {
            crates: 0,
            produced: 0,
            lastTick: now,
            soldDay: "",
            soldToday: 0,
            soldTotal: 0,
            stars: 0,
            boostMult: 1,
            boostUntil: 0,
            contractsDone: 0
        };
        const machines = {};
        for (const m of this.db
            .prepare("SELECT type, amount FROM factory_machines WHERE businessId = ? AND amount > 0")
            .all(businessId)) {
            machines[m.type] = m.amount;
        }

        // Production avec les étoiles ; le boost des commandes ne compte que pendant sa durée
        const base = factoryRates(machines);
        const stars = row.stars;
        // Étoiles × recherche « Automatisation »
        const research = this.users.research.levels(businessId, now);
        const mult = starMultiplier(stars) * researchBonus(research, "usine");
        const engineers = 1 + this.users.business.countPost(businessId, "ingenieur") * POST_EFFECTS.machines;
        const steady = { perSecond: base.perSecond * mult * engineers, perClick: base.perClick * mult };
        const boosted = now < row.boostUntil;
        const boost = boosted ? row.boostMult : 1;
        const elapsed = Math.min(FACTORY.OFFLINE_MS, Math.max(0, now - row.lastTick));
        const from = now - elapsed;
        // Temps « équivalent » entre a et b avec le boost des commandes (×boostMult jusqu'à boostUntil)
        const contractMs = (a, b) =>
            Math.max(0, b - a) + Math.max(0, Math.min(b, row.boostUntil) - a) * (row.boostMult - 1);
        // Boost 🏭 Usine du fondateur (/boost) : +value en plus, cumulé avec celui des commandes
        const ownerWindows = this.users.boosts?.windows(business.ownerId, "usine", from, now) || [];
        const ownerMs = ownerWindows.reduce((s, w) => s + w.value * contractMs(w.start, w.end), 0);
        const made = (steady.perSecond * (contractMs(from, now) + ownerMs)) / 1000;
        const ownerBoost = this.users.boosts?.total(business.ownerId, "usine", now) || 0;
        const crates = row.crates + made;
        const produced = row.produced + made;
        const level = factoryLevel(produced);
        const cap = Math.floor(dailyCap(level, stars) * researchBonus(research, "logistique"));
        const soldToday = row.soldDay === dayKey(now) ? row.soldToday : 0;
        const left = Math.max(0, cap - soldToday);
        const sellable = Math.min(Math.floor(crates), Math.floor(left / FACTORY.CRATE_PRICE));
        return {
            machines,
            perSecond: steady.perSecond * boost * (1 + ownerBoost),
            perClick: steady.perClick * boost * (1 + ownerBoost),
            steady, // production hors boosts temporaires
            crates,
            produced,
            level,
            stars,
            starMultiplier: starMultiplier(stars),
            boost: boosted ? { mult: row.boostMult, until: row.boostUntil } : null,
            ownerBoost, // boost 🏭 Usine donné au fondateur (0.5 = +50 %)
            canDelocalize: level >= FACTORY.LEVEL_MAX && stars < PRESTIGE.MAX_STARS,
            canExpand: level >= FACTORY.LEVEL_MAX && (this.users.complex?.levelOf(businessId) ?? 0) < COMPLEX.MAX_LEVEL,
            contractsDone: row.contractsDone,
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

    settle(businessId, now = Date.now()) {
        return this.#settle(businessId, now);
    }

    // Caisses reçues d'ailleurs (échange, contrat commun) : elles ne comptent pas pour le niveau de l'usine
    addCrates(businessId, crates, now = Date.now()) {
        this.#settle(businessId, now);
        this.db.prepare("UPDATE factories SET crates = crates + ? WHERE businessId = ?").run(crates, businessId);
    }

    // Faux s'il n'y en a pas assez
    takeCrates(businessId, crates, now = Date.now()) {
        if (this.#settle(businessId, now).crates < crates) return false;
        this.db
            .prepare("UPDATE factories SET crates = MAX(0, crates - ?) WHERE businessId = ?")
            .run(crates, businessId);
        return true;
    }

    // Production multipliée pendant un temps. Un boost en cours est prolongé, avec le plus fort des deux.
    grantBoost(businessId, mult, ms, now = Date.now()) {
        const { boost } = this.#settle(businessId, now);
        this.db
            .prepare("UPDATE factories SET boostMult = ?, boostUntil = ? WHERE businessId = ?")
            .run(Math.max(mult, boost?.mult || 1), (boost ? boost.until : now) + ms, businessId);
    }

    // Clics d'un membre de l'entreprise. Renvoie les caisses fabriquées, ou null s'il n'y travaille pas.
    produce(businessId, userId, clicks, multiplier = 1, now = Date.now()) {
        return this.db.transaction(() => {
            if (!this.getRole(businessId, userId)) return null;
            if (clicks <= 0) return 0;
            const { perClick } = this.#settle(businessId, now);
            const worker = this.users.business.getEmployment(userId)?.post === "ouvrier" ? 1 + POST_EFFECTS.clicks : 1;
            const made = clicks * perClick * multiplier * worker;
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

    // Patron et employés peuvent acheter.
    // "ok" | "none" (ne travaille pas ici) | "locked" (étoiles manquantes) | "max" | "crates" (pas assez de caisses)
    buyMachine(businessId, userId, type, quantity = 1, now = Date.now()) {
        if (!isMachine(type) || !QUANTITIES.includes(quantity)) throw new Error(`Achat invalide : ${type}`);
        return this.db.transaction(() => {
            if (!this.getRole(businessId, userId)) return "none";
            const { machines, crates, stars } = this.getFactory(businessId, now);
            if (machineStars(type) > stars) return "locked";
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
    // le reste au coffre. Renvoie { crates, value, vault, payouts }, ou null si ce joueur ne peut pas livrer.
    sellCrates(businessId, userId, now = Date.now()) {
        return this.db.transaction(() => {
            if (!this.users.business.canManage(businessId, userId)) return null;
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
            this.users.league.add(businessId, "livraison", sale.value / sale.cap, now);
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

    /*
    ---------- Niveau max : le choix du patron ----------
    Au niveau max, le patron choisit, et l'usine à clics repart de zéro (caisses, machines, niveau) :
    - délocaliser : une étoile (bonus permanents) ;
    - investir dans le complexe industriel : le construit, ou l'agrandit d'un niveau.
    Le choix revient à chaque fois que l'usine retrouve le niveau max.
    Les caisses pas encore livrées sont perdues, et avec elles la part en attente des employés.
    */

    // Remise à zéro de l'usine à clics (les étoiles et le classement des ouvriers restent)
    #restart(businessId, stars) {
        this.db.prepare("DELETE FROM factory_machines WHERE businessId = ?").run(businessId);
        this.db
            .prepare(
                `UPDATE factories SET crates = ?, produced = 0, stars = ?, boostMult = 1, boostUntil = 0
                 WHERE businessId = ?`
            )
            .run(PRESTIGE.STARTER_CRATES * stars, stars, businessId);
        this.db.prepare("UPDATE factory_workers SET pending = 0 WHERE businessId = ?").run(businessId);
        // Commandes pas encore honorées : recalculées sur la nouvelle production
        this.db.prepare("DELETE FROM factory_contracts WHERE businessId = ? AND done = 0").run(businessId);
        // Les caisses mises de côté ailleurs ne doivent pas revenir dans l'usine neuve
        this.users.trade.forfeitCrates(businessId);
        this.users.alliance.forfeit(businessId);
    }

    // { status: "ok", stars } | { status: "none" (pas le patron) | "level" (niveau insuffisant) | "max" }
    delocalize(businessId, userId, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.getRole(businessId, userId) !== "owner") return { status: "none" };
            const f = this.#settle(businessId, now);
            if (f.stars >= PRESTIGE.MAX_STARS) return { status: "max" };
            if (f.level < FACTORY.LEVEL_MAX) return { status: "level" };
            const stars = f.stars + 1;
            // Le rang des avantages va changer (revenu passif, stockage…) : on fige d'abord le revenu accumulé
            this.users.business.settleBusiness(businessId, now);
            this.#restart(businessId, stars);
            return { status: "ok", stars };
        })();
    }

    // { status: "ok", complexLevel } | { status: "none" | "level" | "max" (complexe au niveau max) }
    expand(businessId, userId, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.getRole(businessId, userId) !== "owner") return { status: "none" };
            const f = this.#settle(businessId, now);
            if (f.level < FACTORY.LEVEL_MAX) return { status: "level" };
            if (this.users.complex.levelOf(businessId) >= COMPLEX.MAX_LEVEL) return { status: "max" };
            // Le rang des avantages va changer : on fige d'abord le revenu passif accumulé
            this.users.business.settleBusiness(businessId, now);
            const complexLevel = this.users.complex.addLevel(businessId, now);
            this.#restart(businessId, f.stars);
            return { status: "ok", complexLevel };
        })();
    }

    /*
    ---------- Commandes spéciales ----------
    */

    // Commandes en cours (créées à la première consultation de la période). [] si l'entreprise n'existe plus.
    getContracts(businessId, now = Date.now()) {
        const f = this.getFactory(businessId, now);
        if (!f) return [];
        return this.db.transaction(() => {
            const rows = new Map(
                this.db
                    .prepare("SELECT * FROM factory_contracts WHERE businessId = ?")
                    .all(businessId)
                    .map((r) => [r.slot, r])
            );
            const insert = this.db.prepare(
                `INSERT INTO factory_contracts (businessId, slot, period, client, crates, money, potions, boostMult, boostMs, done)
                 VALUES (@businessId, @slot, @period, @client, @crates, @money, @potions, @boostMult, @boostMs, 0)
                 ON CONFLICT(businessId, slot) DO UPDATE SET period = excluded.period, client = excluded.client,
                 crates = excluded.crates, money = excluded.money, potions = excluded.potions,
                 boostMult = excluded.boostMult, boostMs = excluded.boostMs, done = 0`
            );
            const list = [];
            for (const slot of Object.keys(CONTRACTS)) {
                let row = rows.get(slot);
                if (!row || row.period !== contractPeriod(slot, now)) {
                    const complexLevel = this.users.complex?.levelOf(businessId) ?? 0;
                    if (!contractUnlocked(slot, f.level, f.stars + complexLevel)) continue;
                    row = {
                        businessId,
                        ...makeContract(slot, { businessId, ...f.steady, level: f.level, stars: f.stars }, now),
                        done: 0
                    };
                    insert.run(row);
                }
                list.push({ ...row, done: Boolean(row.done) });
            }
            return list;
        })();
    }

    // Honorer une commande avec les caisses du stock (patron ou bras droit).
    // { status: "ok", contract } | { status: "none" | "invalid" (commande inconnue) | "done" | "crates" }
    fulfillContract(businessId, userId, slot, now = Date.now()) {
        if (!isContract(slot)) throw new Error(`Commande invalide : ${slot}`);
        return this.db.transaction(() => {
            if (!this.users.business.canManage(businessId, userId)) return { status: "none" };
            const contract = this.getContracts(businessId, now).find((c) => c.slot === slot);
            if (!contract) return { status: "invalid" };
            if (contract.done) return { status: "done" };
            const f = this.#settle(businessId, now);
            if (f.crates < contract.crates) return { status: "crates" };

            this.db
                .prepare(
                    "UPDATE factories SET crates = crates - ?, contractsDone = contractsDone + 1 WHERE businessId = ?"
                )
                .run(contract.crates, businessId);
            this.db
                .prepare("UPDATE factory_contracts SET done = 1 WHERE businessId = ? AND slot = ?")
                .run(businessId, slot);
            if (contract.money) {
                this.db.prepare("UPDATE businesses SET vault = vault + ? WHERE id = ?").run(contract.money, businessId);
            }
            if (contract.potions) {
                const { ownerId } = this.users.business.getBusiness(businessId);
                this.users.addItem(ownerId, "potion_temps", contract.potions);
            }
            if (contract.boostMult) this.grantBoost(businessId, contract.boostMult, contract.boostMs, now);
            this.users.league.add(businessId, "commande", 1, now);
            return { status: "ok", contract: { ...contract, done: true } };
        })();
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
