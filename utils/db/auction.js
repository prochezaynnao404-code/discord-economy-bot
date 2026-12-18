const { AUCTION, minimumBid, nextLot, auctionDue } = require("../auction");

function migrateAuction(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS auctions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            lot TEXT NOT NULL,
            dueAt INTEGER NOT NULL UNIQUE,
            endsAt INTEGER NOT NULL,
            topBidder TEXT,
            topBid INTEGER NOT NULL DEFAULT 0,
            bids INTEGER NOT NULL DEFAULT 0,
            settled INTEGER NOT NULL DEFAULT 0
        );
    `);
}

class AuctionRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users; // Economy : argent, titres, objets
    }

    #open() {
        return this.db.prepare("SELECT * FROM auctions WHERE settled = 0 ORDER BY dueAt LIMIT 1").get() || null;
    }

    #wonLots() {
        return this.db
            .prepare("SELECT lot FROM auctions WHERE settled = 1 AND topBidder IS NOT NULL")
            .all()
            .map((r) => r.lot);
    }

    // Enchère en cours (créée au besoin). Ne règle pas les enchères terminées : voir settleDue.
    current(now = Date.now()) {
        return this.db.transaction(() => {
            const open = this.#open();
            if (open && open.endsAt > now) return open;
            if (open) return null; // terminée, en attente de règlement
            const dueAt = auctionDue(now);
            this.db
                .prepare("INSERT OR IGNORE INTO auctions (lot, dueAt, endsAt) VALUES (?, ?, ?)")
                .run(nextLot(this.#wonLots()).id, dueAt, dueAt);
            return this.#open();
        })();
    }

    // Règle les enchères terminées ; renvoie [{ id, lot, winner, price }]
    settleDue(now = Date.now()) {
        return this.db.transaction(() => {
            const due = this.db.prepare("SELECT * FROM auctions WHERE settled = 0 AND endsAt <= ?").all(now);
            for (const a of due) {
                this.db.prepare("UPDATE auctions SET settled = 1 WHERE id = ?").run(a.id);
                if (!a.topBidder) continue;
                const [kind, ref] = a.lot.split(":");
                if (kind === "titre") this.users.unlockTitles(a.topBidder, [ref], now);
                if (kind === "fond") this.users.cosmetics.grant(a.topBidder, "background", ref, now);
                this.db.prepare("UPDATE users SET auctionsWon = auctionsWon + 1 WHERE userId = ?").run(a.topBidder);
            }
            return due.map((a) => ({ id: a.id, lot: a.lot, winner: a.topBidder, price: a.topBid }));
        })();
    }

    // { status: "ok" | "closed" | "low" | "money" | "top", auction, min, refunded: { userId, amount } | null }
    bid(userId, amount, now = Date.now()) {
        return this.db.transaction(() => {
            const auction = this.current(now);
            if (!auction) return { status: "closed" };
            const min = minimumBid(auction.topBid);
            if (auction.topBidder === userId) return { status: "top", auction, min };
            if (!Number.isSafeInteger(amount) || amount < min) return { status: "low", auction, min };
            if (!this.users.takeMoney(userId, amount)) return { status: "money", auction, min };

            let refunded = null;
            if (auction.topBidder) {
                this.users.ensureUser(auction.topBidder);
                this.db
                    .prepare("UPDATE users SET bank = bank + ? WHERE userId = ?")
                    .run(auction.topBid, auction.topBidder);
                refunded = { userId: auction.topBidder, amount: auction.topBid };
            }
            // Anti-dernière seconde : la fin recule de 5 minutes
            const endsAt = Math.max(auction.endsAt, now + AUCTION.SNIPE_WINDOW);
            this.db
                .prepare("UPDATE auctions SET topBidder = ?, topBid = ?, bids = bids + 1, endsAt = ? WHERE id = ?")
                .run(userId, amount, endsAt, auction.id);
            return {
                status: "ok",
                auction: this.db.prepare("SELECT * FROM auctions WHERE id = ?").get(auction.id),
                refunded
            };
        })();
    }

    // Dernières enchères adjugées
    history(limit = 5) {
        return this.db
            .prepare("SELECT * FROM auctions WHERE settled = 1 AND topBidder IS NOT NULL ORDER BY dueAt DESC LIMIT ?")
            .all(limit);
    }
}

module.exports = { AuctionRepo, migrateAuction };
