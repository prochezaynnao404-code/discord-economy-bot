const { DRINKS, TIME_POTION, POTION_TARGETS, IVRESSE, currentIvresse } = require("../bar");

function migrateBar(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS drink_effects (
            userId TEXT NOT NULL,
            effect TEXT NOT NULL,
            value REAL NOT NULL,
            expiresAt INTEGER NOT NULL,
            drink TEXT NOT NULL,
            PRIMARY KEY (userId, effect)
        );
    `);
}

// Boissons, effets actifs et ivresse.
// Les colonnes ivresse/ivresseAt/drinks/drinksOffered restent dans users (lues par getUser et les titres).
// `users` fournit findUser, getUser et takeMoney (l'instance Economy) : mêmes connexion et transactions.
class BarRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    getIvresse(userId, now = Date.now()) {
        const user = this.users.findUser(userId);
        return user ? currentIvresse(user.ivresse, user.ivresseAt, now) : 0;
    }

    getDrinkEffects(userId, now = Date.now()) {
        return this.db
            .prepare("SELECT * FROM drink_effects WHERE userId = ? AND expiresAt > ? ORDER BY effect")
            .all(userId, now);
    }

    // Applique les bonus actifs à un montant (type : "gains", "xp" ou "degats") :
    // boisson du bar + boosts donnés par le propriétaire (/boost)
    drinkBoost(userId, type, amount, now = Date.now()) {
        const row = this.db
            .prepare("SELECT value FROM drink_effects WHERE userId = ? AND effect = ? AND expiresAt > ?")
            .get(userId, type, now);
        const bonus = (row?.value || 0) + (this.users.boosts?.total(userId, type, now) || 0);
        return bonus ? Math.floor((amount * (100 + Math.round(bonus * 100))) / 100) : amount;
    }

    // buyerId paie, targetId boit (identiques si on commande pour soi)
    // status : "ok" | "money" | "drunk"
    buyDrink(buyerId, targetId, key, now = Date.now()) {
        const drink = DRINKS[key];
        if (!drink) throw new Error(`Boisson invalide : ${key}`);
        return this.db.transaction(() => {
            const target = this.users.getUser(targetId);
            const before = currentIvresse(target.ivresse, target.ivresseAt, now);
            if (drink.ivresse > 0 && before >= IVRESSE.MAX) return { status: "drunk", ivresse: before };
            if (!this.users.takeMoney(buyerId, drink.price)) return { status: "money" };

            const find = this.db.prepare(
                "SELECT * FROM drink_effects WHERE userId = ? AND effect = ? AND expiresAt > ?"
            );
            const save = this.db.prepare(
                `INSERT INTO drink_effects (userId, effect, value, expiresAt, drink) VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(userId, effect) DO UPDATE SET value = excluded.value,
                 expiresAt = excluded.expiresAt, drink = excluded.drink`
            );
            const effects = [];
            for (const [effect, value] of Object.entries(drink.effects)) {
                const active = find.get(targetId, effect, now);
                const expiresAt = now + drink.duration;
                if (active && active.value > value) {
                    // Un effet plus fort est déjà actif : on le garde
                    effects.push({ effect, value: active.value, expiresAt: active.expiresAt, kept: active.drink });
                    continue;
                }
                const finalExpiry =
                    active && active.value === value ? Math.max(active.expiresAt, expiresAt) : expiresAt;
                save.run(targetId, effect, value, finalExpiry, key);
                effects.push({ effect, value, expiresAt: finalExpiry, kept: null });
            }

            const ivresse = Math.max(0, before + drink.ivresse);
            this.db
                .prepare("UPDATE users SET ivresse = ?, ivresseAt = ?, drinks = drinks + 1 WHERE userId = ?")
                .run(ivresse, now, targetId);
            if (buyerId !== targetId) {
                this.db.prepare("UPDATE users SET drinksOffered = drinksOffered + 1 WHERE userId = ?").run(buyerId);
            }
            return { status: "ok", effects, ivresse, before };
        })();
    }

    // Potion du temps à emporter : rangée dans l'inventaire (revendable sur /marche). "ok" | "money"
    buyTimePotion(userId) {
        return this.db.transaction(() => {
            if (!this.users.takeMoney(userId, TIME_POTION.price)) return "money";
            this.users.addItem(userId, TIME_POTION.item);
            return "ok";
        })();
    }

    // Potion du temps : l'attente de la commande `key` est effacée. Une potion de l'inventaire est bue
    // en priorité, sinon elle est payée (seulement s'il y a une attente).
    // status : "ok" | "ready" | "money" ; fromInventory : potion prise dans l'inventaire
    drinkTimePotion(userId, key, now = Date.now()) {
        const target = POTION_TARGETS[key];
        if (!target) throw new Error(`Commande invalide : ${key}`);
        return this.db.transaction(() => {
            const user = this.users.getUser(userId);
            const remaining = user[target.column] + target.cooldown - now;
            if (remaining <= 0) return { status: "ready" };
            const fromInventory = this.users.takeItem(userId, TIME_POTION.item);
            if (!fromInventory && !this.users.takeMoney(userId, TIME_POTION.price)) return { status: "money" };
            // Dernier usage reculé d'un cooldown complet : disponible tout de suite (la série du daily est gardée)
            this.db
                .prepare(`UPDATE users SET ${target.column} = ?, drinks = drinks + 1 WHERE userId = ?`)
                .run(now - target.cooldown, userId);
            return { status: "ok", saved: remaining, fromInventory };
        })();
    }

    topDrinkers(limit = 10) {
        return this.db
            .prepare("SELECT userId, drinks, drinksOffered FROM users WHERE drinks > 0 ORDER BY drinks DESC LIMIT ?")
            .all(limit);
    }
}

module.exports = { BarRepo, migrateBar };
