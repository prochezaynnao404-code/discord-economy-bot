const { LOAN, maxLoan, loanDebt } = require("../loans");

function migrateLoans(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS loans (
            userId TEXT PRIMARY KEY,
            principal INTEGER NOT NULL, -- montant prêté
            debt INTEGER NOT NULL, -- reste à rembourser (intérêts et pénalité compris)
            repaid INTEGER NOT NULL DEFAULT 0,
            takenAt INTEGER NOT NULL,
            dueAt INTEGER NOT NULL,
            penalized INTEGER NOT NULL DEFAULT 0,
            seized INTEGER NOT NULL DEFAULT 0 -- montant saisi après l'échéance
        );
    `);
}

// Prêts de la banque. `users` fournit getUser, addMoney et takeUpTo (l'instance Economy).
class LoanRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    getLoan(userId) {
        return this.db.prepare("SELECT * FROM loans WHERE userId = ?").get(userId) || null;
    }

    // { status: "ok" | "active" | "invalid" | "max", loan, max }
    borrow(userId, amount, now = Date.now()) {
        return this.db.transaction(() => {
            const max = maxLoan(this.users.getUser(userId).level);
            if (this.getLoan(userId)) return { status: "active", max };
            if (!Number.isInteger(amount) || amount < LOAN.MIN) return { status: "invalid", max };
            if (amount > max) return { status: "max", max };
            this.db
                .prepare("INSERT INTO loans (userId, principal, debt, takenAt, dueAt) VALUES (?, ?, ?, ?, ?)")
                .run(userId, amount, loanDebt(amount), now, now + LOAN.TERM);
            this.users.addMoney(userId, amount);
            return { status: "ok", loan: this.getLoan(userId), max };
        })();
    }

    // Rembourse depuis la poche (amount null = le maximum possible).
    // { status: "ok" | "none" | "money", paid, debt (reste), cleared }
    repay(userId, amount = null) {
        return this.db.transaction(() => {
            const loan = this.getLoan(userId);
            if (!loan) return { status: "none" };
            const wanted = Math.min(loan.debt, amount ?? loan.debt);
            const paid = this.users.takeUpTo(userId, wanted);
            if (paid <= 0) return { status: "money", paid: 0, debt: loan.debt };
            return { status: "ok", ...this.#pay(loan, paid, 0) };
        })();
    }

    #pay(loan, paid, seized) {
        const debt = loan.debt - paid;
        if (debt <= 0) {
            this.db.prepare("DELETE FROM loans WHERE userId = ?").run(loan.userId);
            return { paid, debt: 0, cleared: true };
        }
        this.db
            .prepare("UPDATE loans SET debt = ?, repaid = repaid + ?, seized = seized + ? WHERE userId = ?")
            .run(debt, paid, seized, loan.userId);
        return { paid, debt, cleared: false };
    }

    // Prêts en retard : pénalité (une fois) puis saisie de la poche puis de la banque.
    // Renvoie [{ userId, penalty, seized, debt, cleared }] pour les prêts qui ont bougé.
    collectOverdue(now = Date.now()) {
        return this.db.transaction(() => {
            const events = [];
            for (let loan of this.db.prepare("SELECT * FROM loans WHERE dueAt <= ?").all(now)) {
                let penalty = 0;
                if (!loan.penalized) {
                    penalty = Math.ceil(loan.debt * LOAN.PENALTY);
                    this.db
                        .prepare("UPDATE loans SET debt = debt + ?, penalized = 1 WHERE userId = ?")
                        .run(penalty, loan.userId);
                    loan = this.getLoan(loan.userId);
                }
                const user = this.users.getUser(loan.userId);
                const fromPocket = Math.min(user.money, loan.debt);
                const fromBank = Math.min(user.bank, loan.debt - fromPocket);
                const seized = fromPocket + fromBank;
                if (seized > 0) {
                    this.db
                        .prepare("UPDATE users SET money = money - ?, bank = bank - ? WHERE userId = ?")
                        .run(fromPocket, fromBank, loan.userId);
                }
                const result = seized > 0 ? this.#pay(loan, seized, seized) : { debt: loan.debt, cleared: false };
                if (penalty || seized) events.push({ userId: loan.userId, penalty, seized, ...result });
            }
            return events;
        })();
    }
}

module.exports = { LoanRepo, migrateLoans };
