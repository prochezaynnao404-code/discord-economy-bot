const { RINGS, isRing, divorceFee } = require("../marriage");

function migrateMarriage(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS marriages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            a TEXT NOT NULL UNIQUE,
            b TEXT NOT NULL UNIQUE,
            ring TEXT NOT NULL,
            marriedAt INTEGER NOT NULL,
            joint INTEGER NOT NULL DEFAULT 0
        );
    `);
}

class MarriageRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // Mariage du joueur, avec partner = l'autre marié (ou null)
    get(userId) {
        const row = this.db.prepare("SELECT * FROM marriages WHERE a = ? OR b = ?").get(userId, userId);
        return row ? { ...row, partner: row.a === userId ? row.b : row.a } : null;
    }

    // "ok" | "self" | "married" (l'un des deux l'est déjà) | "money" | "ring"
    marry(proposerId, partnerId, ring, now = Date.now()) {
        if (!isRing(ring)) return "ring";
        if (proposerId === partnerId) return "self";
        return this.db.transaction(() => {
            if (this.get(proposerId) || this.get(partnerId)) return "married";
            if (!this.users.takeMoney(proposerId, RINGS[ring].price)) return "money";
            this.users.ensureUser(partnerId);
            this.db
                .prepare("INSERT INTO marriages (a, b, ring, marriedAt) VALUES (?, ?, ?, ?)")
                .run(proposerId, partnerId, ring, now);
            return "ok";
        })();
    }

    // { status: "ok" | "single" | "money", joint }
    deposit(userId, amount) {
        return this.db.transaction(() => {
            const m = this.get(userId);
            if (!m) return { status: "single" };
            if (!this.users.takeMoney(userId, amount)) return { status: "money" };
            this.db.prepare("UPDATE marriages SET joint = joint + ? WHERE id = ?").run(amount, m.id);
            return { status: "ok", joint: m.joint + amount };
        })();
    }

    // amount null = tout. { status: "ok" | "single" | "empty", amount, joint }
    withdraw(userId, amount = null) {
        return this.db.transaction(() => {
            const m = this.get(userId);
            if (!m) return { status: "single" };
            const taken = Math.min(m.joint, amount ?? m.joint);
            if (taken <= 0) return { status: "empty" };
            this.db.prepare("UPDATE marriages SET joint = joint - ? WHERE id = ?").run(taken, m.id);
            this.users.addMoney(userId, taken);
            return { status: "ok", amount: taken, joint: m.joint - taken };
        })();
    }

    // { status: "ok" | "single" | "money", fee, share, partner }
    divorce(userId) {
        return this.db.transaction(() => {
            const m = this.get(userId);
            if (!m) return { status: "single" };
            const fee = divorceFee(m.ring);
            if (!this.users.takeMoney(userId, fee)) return { status: "money", fee };
            const share = Math.floor(m.joint / 2);
            const bank = this.db.prepare("UPDATE users SET bank = bank + ? WHERE userId = ?");
            bank.run(m.joint - share, userId);
            bank.run(share, m.partner);
            this.db.prepare("DELETE FROM marriages WHERE id = ?").run(m.id);
            return { status: "ok", fee, share, partner: m.partner };
        })();
    }

    // Impôt hebdomadaire des comptes joints ; taxOf(solde) -> montant. Renvoie [{ a, b, amount, joint }]
    collectJointTax(taxOf) {
        return this.db.transaction(() => {
            const paid = [];
            for (const m of this.db.prepare("SELECT * FROM marriages WHERE joint > 0").all()) {
                const amount = Math.min(m.joint, taxOf(m.joint));
                if (amount <= 0) continue;
                this.db.prepare("UPDATE marriages SET joint = joint - ? WHERE id = ?").run(amount, m.id);
                paid.push({ a: m.a, b: m.b, amount, joint: m.joint });
            }
            return paid;
        })();
    }

    // Jours de mariage en cours (0 si célibataire)
    marriedDays(userId, now = Date.now()) {
        const m = this.get(userId);
        return m ? Math.floor((now - m.marriedAt) / 86_400_000) : 0;
    }
}

module.exports = { MarriageRepo, migrateMarriage };
