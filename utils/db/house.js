const { HOUSE_PARTS, houseItem } = require("../house");

function migrateHouse(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS city_houses (
            userId TEXT PRIMARY KEY,
            wall TEXT NOT NULL DEFAULT 'origine',
            roof TEXT NOT NULL DEFAULT 'origine',
            garden TEXT NOT NULL DEFAULT 'origine'
        );
        -- Styles achetés, gardés pour toujours ; item : "wall:rose"
        CREATE TABLE IF NOT EXISTS city_house_items (
            userId TEXT NOT NULL,
            item TEXT NOT NULL,
            PRIMARY KEY (userId, item)
        );
    `);
}

class HouseRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    get(userId) {
        const row = this.db.prepare("SELECT wall, roof, garden FROM city_houses WHERE userId = ?").get(userId);
        return row || { wall: "origine", roof: "origine", garden: "origine" };
    }

    all() {
        return new Map(
            this.db
                .prepare("SELECT * FROM city_houses")
                .all()
                .map((h) => [h.userId, h])
        );
    }

    owned(userId) {
        const rows = this.db.prepare("SELECT item FROM city_house_items WHERE userId = ?").all(userId);
        return new Set(rows.map((r) => r.item));
    }

    // Choisit un style, en l'achetant s'il le faut
    // { status: "ok" | "invalid" | "home" (pas encore de maison) | "money", paid, price }
    choose(userId, part, id) {
        const item = houseItem(part, id);
        if (!item) return { status: "invalid" };
        return this.db.transaction(() => {
            if (!(this.users.getUser(userId).donated > 0)) return { status: "home" };
            const key = `${part}:${id}`;
            const paid = item.price > 0 && !this.owned(userId).has(key) ? item.price : 0;
            if (paid && !this.users.takeMoney(userId, paid)) return { status: "money", price: paid };
            if (paid) this.db.prepare("INSERT INTO city_house_items (userId, item) VALUES (?, ?)").run(userId, key);
            const house = { ...this.get(userId), [part]: id };
            this.db
                .prepare(
                    `INSERT INTO city_houses (userId, wall, roof, garden) VALUES (?, ?, ?, ?)
                     ON CONFLICT(userId) DO UPDATE SET wall = excluded.wall, roof = excluded.roof, garden = excluded.garden`
                )
                .run(userId, ...Object.keys(HOUSE_PARTS).map((p) => house[p]));
            this.users.cityLife.logStyle(userId);
            return { status: "ok", paid, price: item.price };
        })();
    }
}

module.exports = { HouseRepo, migrateHouse };
