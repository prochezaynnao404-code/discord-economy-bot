const { FACTORY } = require("../factory");
const { CRATE, TRADE, isGood, priceRange, tradeTax } = require("../trade");

function migrateTrade(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS trade_offers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            good TEXT NOT NULL,
            units INTEGER NOT NULL,
            price INTEGER NOT NULL, -- pour tout le lot
            createdAt INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_trade_offers_created ON trade_offers(createdAt);
    `);
}

class TradeRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    #take(businessId, good, units, now) {
        return good === CRATE
            ? this.users.factory.takeCrates(businessId, units, now)
            : this.users.complex.takeStock(businessId, good, units, now);
    }

    #put(businessId, good, units, now) {
        if (good === CRATE) this.users.factory.addCrates(businessId, units, now);
        else this.users.complex.addStock(businessId, good, units, now);
    }

    #remove(offer, now) {
        this.db.prepare("DELETE FROM trade_offers WHERE id = ?").run(offer.id);
        this.#put(offer.businessId, offer.good, offer.units, now);
    }

    #get(id) {
        return this.db.prepare("SELECT * FROM trade_offers WHERE id = ?").get(id);
    }

    // L'usine repart de zéro : ses caisses en vente disparaissent avec les autres
    forfeitCrates(businessId) {
        this.db.prepare("DELETE FROM trade_offers WHERE businessId = ? AND good = ?").run(businessId, CRATE);
    }

    // Une usine ne peut pas acheter plus de caisses qu'elle n'en livre en un jour
    #hasRoom(businessId, { good, units }, now) {
        if (good === CRATE) {
            const { crates, sale } = this.users.factory.getFactory(businessId, now);
            return crates + units <= sale.cap / FACTORY.CRATE_PRICE;
        }
        const { stock, storage } = this.users.complex.getComplex(businessId, now);
        return stock[good] + units <= storage;
    }

    // Rend au vendeur les lots restés trop longtemps en vente
    expire(now = Date.now()) {
        return this.db.transaction(() => {
            const old = this.db.prepare("SELECT * FROM trade_offers WHERE createdAt <= ?").all(now - TRADE.TTL);
            old.forEach((offer) => this.#remove(offer, now));
            return old.length;
        })();
    }

    // Lots en vente, les plus récents d'abord
    offers(now = Date.now(), limit = 50) {
        this.expire(now);
        return this.db
            .prepare(
                `SELECT o.*, b.name, b.ownerId FROM trade_offers o JOIN businesses b ON b.id = o.businessId
                 ORDER BY o.createdAt DESC, o.id DESC LIMIT ?`
            )
            .all(limit);
    }

    // Lots d'une entreprise
    offersOf(businessId, now = Date.now()) {
        this.expire(now);
        return this.db
            .prepare("SELECT * FROM trade_offers WHERE businessId = ? ORDER BY createdAt DESC, id DESC")
            .all(businessId);
    }

    // { status: "ok" | "none" | "invalid" | "price" | "full" | "stock", range? }
    sell(businessId, userId, good, units, price, now = Date.now()) {
        const { MIN_UNITS, MAX_UNITS } = TRADE;
        if (!isGood(good) || !Number.isInteger(units) || units < MIN_UNITS || units > MAX_UNITS) {
            return { status: "invalid" };
        }
        const range = priceRange(good, units);
        if (!Number.isSafeInteger(price) || price < range.min || price > range.max) return { status: "price", range };
        return this.db.transaction(() => {
            if (!this.users.business.canManage(businessId, userId)) return { status: "none" };
            if (this.offersOf(businessId, now).length >= TRADE.MAX_OFFERS) return { status: "full" };
            if (!this.#take(businessId, good, units, now)) return { status: "stock" };
            this.db
                .prepare("INSERT INTO trade_offers (businessId, good, units, price, createdAt) VALUES (?, ?, ?, ?, ?)")
                .run(businessId, good, units, price, now);
            return { status: "ok" };
        })();
    }

    // "ok" | "none" (pas son lot) | "gone"
    cancel(businessId, userId, id, now = Date.now()) {
        return this.db.transaction(() => {
            const offer = this.#get(id);
            if (!offer) return "gone";
            if (offer.businessId !== businessId || !this.users.business.canManage(businessId, userId)) return "none";
            this.#remove(offer, now);
            return "ok";
        })();
    }

    // Achat par un patron, payé de sa poche.
    // { status: "ok", offer, received } | { status: "none" | "gone" | "own" | "missing" | "space" | "money", offer? }
    buy(userId, id, now = Date.now()) {
        return this.db.transaction(() => {
            const biz = this.users.business.getBusinessByOwner(userId);
            if (!biz) return { status: "none" };
            this.expire(now);
            const offer = this.#get(id);
            if (!offer) return { status: "gone" };
            if (offer.businessId === biz.id) return { status: "own" };
            if (offer.good !== CRATE && !this.users.complex.getComplex(biz.id, now)) return { status: "missing" };
            if (!this.#hasRoom(biz.id, offer, now)) return { status: "space", offer };
            if (!this.users.takeMoney(userId, offer.price)) return { status: "money", offer };
            this.db.prepare("DELETE FROM trade_offers WHERE id = ?").run(id);
            this.#put(biz.id, offer.good, offer.units, now);
            const received = offer.price - tradeTax(offer.price);
            this.users.business.moveCash(offer.businessId, received, now);
            return {
                status: "ok",
                offer,
                received,
                seller: this.users.business.getBusiness(offer.businessId),
                buyer: biz
            };
        })();
    }
}

module.exports = { TradeRepo, migrateTrade };
