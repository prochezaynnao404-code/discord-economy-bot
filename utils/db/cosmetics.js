const { addColumns } = require("./columns");
const { BACKGROUNDS, COLORS, STYLE, isBackground, isColor } = require("../cosmetics");

function migrateCosmetics(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS user_cosmetics (
            userId TEXT NOT NULL,
            kind TEXT NOT NULL,
            ref TEXT NOT NULL,
            acquiredAt INTEGER NOT NULL,
            PRIMARY KEY (userId, kind, ref)
        );
        CREATE TABLE IF NOT EXISTS role_rentals (
            guildId TEXT NOT NULL,
            userId TEXT NOT NULL,
            color TEXT NOT NULL,
            roleId TEXT NOT NULL,
            expiresAt INTEGER NOT NULL,
            PRIMARY KEY (guildId, userId)
        );
    `);
    addColumns(db, "users", { profileBackground: "TEXT", profileColor: "TEXT" });
}

class CosmeticsRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    owns(userId, kind, ref) {
        return !!this.db
            .prepare("SELECT 1 FROM user_cosmetics WHERE userId = ? AND kind = ? AND ref = ?")
            .get(userId, kind, ref);
    }

    owned(userId, kind) {
        return this.db
            .prepare("SELECT ref FROM user_cosmetics WHERE userId = ? AND kind = ? ORDER BY acquiredAt")
            .all(userId, kind)
            .map((r) => r.ref);
    }

    grant(userId, kind, ref, now = Date.now()) {
        return (
            this.db
                .prepare("INSERT OR IGNORE INTO user_cosmetics (userId, kind, ref, acquiredAt) VALUES (?, ?, ?, ?)")
                .run(userId, kind, ref, now).changes === 1
        );
    }

    // "ok" | "owned" | "money" | "unknown" (un fond d'enchères ne s'achète pas)
    buy(userId, kind, ref, now = Date.now()) {
        const price =
            kind === "background" && isBackground(ref) && !BACKGROUNDS[ref].auction
                ? BACKGROUNDS[ref].price
                : kind === "color" && isColor(ref)
                  ? STYLE.COLOR_PRICE
                  : null;
        if (!price) return "unknown";
        return this.db.transaction(() => {
            if (this.owns(userId, kind, ref)) return "owned";
            if (!this.users.takeMoney(userId, price)) return "money";
            this.grant(userId, kind, ref, now);
            return "ok";
        })();
    }

    // ref null : revenir au style par défaut. Refuse ce qui n'est pas possédé.
    equip(userId, kind, ref) {
        const column = { background: "profileBackground", color: "profileColor" }[kind];
        if (!column) return false;
        if (ref !== null && !this.owns(userId, kind, ref)) return false;
        this.users.ensureUser(userId);
        this.db.prepare(`UPDATE users SET ${column} = ? WHERE userId = ?`).run(ref, userId);
        return true;
    }

    // Style porté : { background, color } (objets complets ou null)
    getStyle(userId) {
        const user = this.users.getUser(userId);
        return {
            background: (user.profileBackground && BACKGROUNDS[user.profileBackground]) || null,
            backgroundId: user.profileBackground || null,
            color: (user.profileColor && COLORS[user.profileColor]) || null,
            colorId: user.profileColor || null
        };
    }

    // ---------- Rôle coloré loué ----------

    getRental(guildId, userId) {
        return (
            this.db.prepare("SELECT * FROM role_rentals WHERE guildId = ? AND userId = ?").get(guildId, userId) || null
        );
    }

    // Paie et enregistre (ou prolonge) la location. Changer de couleur garde le temps restant.
    // { status: "ok" | "money" | "max", rental, previous }
    rentRole(guildId, userId, color, roleId, weeks, now = Date.now()) {
        return this.db.transaction(() => {
            const previous = this.getRental(guildId, userId);
            const start = previous && previous.expiresAt > now ? previous.expiresAt : now;
            const expiresAt = start + weeks * STYLE.ROLE_WEEK;
            if (expiresAt - now > STYLE.ROLE_MAX_WEEKS * STYLE.ROLE_WEEK) return { status: "max", previous };
            if (!this.users.takeMoney(userId, weeks * STYLE.ROLE_WEEK_PRICE)) return { status: "money", previous };
            this.db
                .prepare(
                    `INSERT INTO role_rentals (guildId, userId, color, roleId, expiresAt) VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT(guildId, userId) DO UPDATE SET color = excluded.color, roleId = excluded.roleId,
                     expiresAt = excluded.expiresAt`
                )
                .run(guildId, userId, color, roleId, expiresAt);
            return { status: "ok", rental: this.getRental(guildId, userId), previous };
        })();
    }

    refundRole(guildId, userId, weeks, previous) {
        this.db.transaction(() => {
            this.users.addMoney(userId, weeks * STYLE.ROLE_WEEK_PRICE);
            if (previous) {
                this.db
                    .prepare(
                        "UPDATE role_rentals SET color = ?, roleId = ?, expiresAt = ? WHERE guildId = ? AND userId = ?"
                    )
                    .run(previous.color, previous.roleId, previous.expiresAt, guildId, userId);
            } else {
                this.db.prepare("DELETE FROM role_rentals WHERE guildId = ? AND userId = ?").run(guildId, userId);
            }
        })();
    }

    expiredRentals(now = Date.now()) {
        return this.db.prepare("SELECT * FROM role_rentals WHERE expiresAt <= ?").all(now);
    }

    endRental(guildId, userId) {
        this.db.prepare("DELETE FROM role_rentals WHERE guildId = ? AND userId = ?").run(guildId, userId);
    }
}

module.exports = { CosmeticsRepo, migrateCosmetics };
