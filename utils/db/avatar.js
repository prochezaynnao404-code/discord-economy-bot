const { DEFAULT_AVATAR, avatarItem } = require("../avatar");

function migrateAvatar(db) {
    db.exec(`
        -- Article porté pour chaque partie du personnage ; absent : celui de départ
        CREATE TABLE IF NOT EXISTS city_avatars (
            userId TEXT NOT NULL,
            part TEXT NOT NULL,
            item TEXT NOT NULL,
            PRIMARY KEY (userId, part)
        );
        -- Articles achetés, gardés pour toujours
        CREATE TABLE IF NOT EXISTS city_avatar_items (
            userId TEXT NOT NULL,
            part TEXT NOT NULL,
            item TEXT NOT NULL,
            PRIMARY KEY (userId, part, item)
        );
    `);
}

class AvatarRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // { shirt: "bleu", pants: "marine", … }
    get(userId) {
        const rows = this.db.prepare("SELECT part, item FROM city_avatars WHERE userId = ?").all(userId);
        return { ...DEFAULT_AVATAR, ...Object.fromEntries(rows.map((r) => [r.part, r.item])) };
    }

    // Articles achetés : Set de "hat:bonnet"
    owned(userId) {
        const rows = this.db.prepare("SELECT part, item FROM city_avatar_items WHERE userId = ?").all(userId);
        return new Set(rows.map((r) => `${r.part}:${r.item}`));
    }

    // Met un article, en l'achetant s'il le faut
    // { status: "ok" | "invalid" | "money", paid, price }
    choose(userId, part, id) {
        const item = avatarItem(part, id);
        if (!item) return { status: "invalid" };
        return this.db.transaction(() => {
            const paid = item.price > 0 && !this.owned(userId).has(`${part}:${id}`) ? item.price : 0;
            if (paid && !this.users.takeMoney(userId, paid)) return { status: "money", price: paid };
            if (paid) {
                this.db
                    .prepare("INSERT INTO city_avatar_items (userId, part, item) VALUES (?, ?, ?)")
                    .run(userId, part, id);
            }
            this.db
                .prepare(
                    "INSERT INTO city_avatars (userId, part, item) VALUES (?, ?, ?) ON CONFLICT(userId, part) DO UPDATE SET item = excluded.item"
                )
                .run(userId, part, id);
            return { status: "ok", paid };
        })();
    }
}

module.exports = { AvatarRepo, migrateAvatar };
