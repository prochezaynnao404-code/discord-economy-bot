const { UNIQUE_CARD, rarityOf } = require("../collection");

/*
Marché aux cartes : la carte mise en vente quitte l'album de son propriétaire,
elle revient s'il la retire. Une taxe est détruite à chaque vente.
*/

const MARKET = { TAX: 0.05, MAX_LISTINGS: 10, MIN_PRICE: 1_000, MAX_PRICE: 1_000_000_000 };

function migrateCardMarket(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS card_listings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sellerId TEXT NOT NULL,
            card TEXT NOT NULL,
            price INTEGER NOT NULL,
            createdAt INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_card_listings_seller ON card_listings(sellerId);
    `);
}

class CardMarketRepo {
    constructor(db, users, collection) {
        this.db = db;
        this.users = users;
        this.collection = collection;
    }

    // Toutes les annonces, les moins chères d'abord
    all() {
        return this.db.prepare("SELECT * FROM card_listings ORDER BY price, id").all();
    }

    get(id) {
        return this.db.prepare("SELECT * FROM card_listings WHERE id = ?").get(id);
    }

    countOf(sellerId) {
        return this.db.prepare("SELECT COUNT(*) AS n FROM card_listings WHERE sellerId = ?").get(sellerId).n;
    }

    // { status: "ok" | "price" | "unique" | "full" | "card" }
    sell(sellerId, card, price, now = Date.now()) {
        const { MIN_PRICE, MAX_PRICE, MAX_LISTINGS } = MARKET;
        if (!Number.isInteger(price) || price < MIN_PRICE || price > MAX_PRICE) return { status: "price" };
        if (card === UNIQUE_CARD) return { status: "unique" };
        return this.db.transaction(() => {
            if (this.countOf(sellerId) >= MAX_LISTINGS) return { status: "full" };
            if (!rarityOf(card) || !this.collection.remove(sellerId, card)) return { status: "card" };
            this.db
                .prepare("INSERT INTO card_listings (sellerId, card, price, createdAt) VALUES (?, ?, ?, ?)")
                .run(sellerId, card, price, now);
            return { status: "ok" };
        })();
    }

    // Reprend sa carte. { status: "ok", card } | { status: "gone" }
    withdraw(sellerId, id) {
        return this.db.transaction(() => {
            const listing = this.get(id);
            if (listing?.sellerId !== sellerId) return { status: "gone" };
            this.db.prepare("DELETE FROM card_listings WHERE id = ?").run(id);
            this.collection.add(sellerId, listing.card);
            return { status: "ok", card: listing.card };
        })();
    }

    // { status: "ok", card, price, sellerId, received } | { status: "gone" | "own" | "money" }
    buy(buyerId, id) {
        return this.db.transaction(() => {
            const listing = this.get(id);
            if (!listing) return { status: "gone" };
            const { sellerId, card, price } = listing;
            if (sellerId === buyerId) return { status: "own" };
            if (!this.users.takeMoney(buyerId, price)) return { status: "money" };
            this.db.prepare("DELETE FROM card_listings WHERE id = ?").run(id);
            const received = price - Math.floor(price * MARKET.TAX);
            this.users.addMoney(sellerId, received);
            this.collection.add(buyerId, card);
            return { status: "ok", card, price, sellerId, received };
        })();
    }
}

module.exports = { MARKET, CardMarketRepo, migrateCardMarket };
