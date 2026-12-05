const { MARKET, isTradable, isTradableTitle, marketTax } = require("../market");

function migrateMarket(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS market_listings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sellerId TEXT NOT NULL,
            kind TEXT NOT NULL, -- "title" | "item"
            ref TEXT NOT NULL,
            price INTEGER NOT NULL,
            createdAt INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_market_seller ON market_listings(sellerId);
        CREATE TABLE IF NOT EXISTS market_sales (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sellerId TEXT NOT NULL,
            buyerId TEXT NOT NULL,
            kind TEXT NOT NULL,
            ref TEXT NOT NULL,
            price INTEGER NOT NULL,
            tax INTEGER NOT NULL,
            soldAt INTEGER NOT NULL
        );
    `);
}

// Annonces du marché. `users` fournit l'argent, l'inventaire et les titres (l'instance Economy).
class MarketRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // Ce que le joueur peut mettre en vente : [{ kind, ref, amount }]
    sellables(userId) {
        const titles = this.users
            .getUnlockedTitles(userId)
            .filter((t) => isTradableTitle(t.titleId))
            .map((t) => ({ kind: "title", ref: t.titleId, amount: 1 }));
        const items = this.users
            .getInventory(userId)
            .filter((i) => isTradable("item", i.item))
            .map((i) => ({ kind: "item", ref: i.item, amount: i.amount }));
        return [...titles, ...items];
    }

    getListing(id) {
        return this.db.prepare("SELECT * FROM market_listings WHERE id = ?").get(id) || null;
    }

    listings({ limit = 15, offset = 0 } = {}) {
        return this.db
            .prepare("SELECT * FROM market_listings ORDER BY createdAt DESC, id DESC LIMIT ? OFFSET ?")
            .all(limit, offset);
    }

    countListings() {
        return this.db.prepare("SELECT COUNT(*) AS n FROM market_listings").get().n;
    }

    listingsOf(sellerId) {
        return this.db
            .prepare("SELECT * FROM market_listings WHERE sellerId = ? ORDER BY createdAt DESC")
            .all(sellerId);
    }

    // Met en vente : l'objet quitte le vendeur. { status: "ok" | "invalid" | "price" | "max" | "notowned", id }
    createListing(sellerId, kind, ref, price, now = Date.now()) {
        if (!isTradable(kind, ref)) return { status: "invalid" };
        if (!Number.isInteger(price) || price < MARKET.MIN_PRICE || price > MARKET.MAX_PRICE) {
            return { status: "price" };
        }
        return this.db.transaction(() => {
            if (this.listingsOf(sellerId).length >= MARKET.MAX_LISTINGS) return { status: "max" };
            const taken = kind === "title" ? this.users.removeTitle(sellerId, ref) : this.users.takeItem(sellerId, ref);
            if (!taken) return { status: "notowned" };
            const { lastInsertRowid } = this.db
                .prepare("INSERT INTO market_listings (sellerId, kind, ref, price, createdAt) VALUES (?, ?, ?, ?, ?)")
                .run(sellerId, kind, ref, price, now);
            return { status: "ok", id: Number(lastInsertRowid) };
        })();
    }

    #give(userId, kind, ref, now) {
        if (kind === "title") this.users.unlockTitles(userId, [ref], now);
        else this.users.addItem(userId, ref);
    }

    // Achat : le prix est payé, la taxe détruite, le reste versé au vendeur.
    // { status: "ok" | "gone" | "self" | "owned" | "money", listing, tax }
    buy(buyerId, id, now = Date.now()) {
        return this.db.transaction(() => {
            const listing = this.getListing(id);
            if (!listing) return { status: "gone" };
            if (listing.sellerId === buyerId) return { status: "self", listing };
            if (listing.kind === "title" && this.users.hasTitle(buyerId, listing.ref)) {
                return { status: "owned", listing };
            }
            if (!this.users.takeMoney(buyerId, listing.price)) return { status: "money", listing };
            const tax = marketTax(listing.price);
            this.users.addMoney(listing.sellerId, listing.price - tax);
            this.#give(buyerId, listing.kind, listing.ref, now);
            this.db.prepare("DELETE FROM market_listings WHERE id = ?").run(id);
            this.db
                .prepare(
                    `INSERT INTO market_sales (sellerId, buyerId, kind, ref, price, tax, soldAt)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`
                )
                .run(listing.sellerId, buyerId, listing.kind, listing.ref, listing.price, tax, now);
            return { status: "ok", listing, tax };
        })();
    }

    // Retire une annonce : l'objet revient au vendeur. { status: "ok" | "gone" | "notyours", listing }
    cancel(sellerId, id, now = Date.now()) {
        return this.db.transaction(() => {
            const listing = this.getListing(id);
            if (!listing) return { status: "gone" };
            if (listing.sellerId !== sellerId) return { status: "notyours", listing };
            this.db.prepare("DELETE FROM market_listings WHERE id = ?").run(id);
            this.#give(sellerId, listing.kind, listing.ref, now);
            return { status: "ok", listing };
        })();
    }

    recentSales(limit = 5) {
        return this.db.prepare("SELECT * FROM market_sales ORDER BY soldAt DESC, id DESC LIMIT ?").all(limit);
    }
}

module.exports = { MarketRepo, migrateMarket };
