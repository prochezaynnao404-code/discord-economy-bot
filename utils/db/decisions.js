const { HOUR, decisionFor, amountOf, cashNeeded, drawOutcome } = require("../decisions");
const { dayKey } = require("../factory");
const { addDays } = require("../cityGoals");

const KEPT_DAYS = 30;

function migrateDecisions(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS business_decisions (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            day TEXT NOT NULL,
            userId TEXT NOT NULL,
            choice INTEGER NOT NULL,
            result TEXT NOT NULL,
            amount INTEGER NOT NULL, -- gain ou perte, prix du choix compris
            PRIMARY KEY (businessId, day)
        );
    `);
}

class DecisionRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // { decision, choices: [{ label, cost, worst, best, boost, needed }], cash, done } ou null
    today(businessId, now = Date.now()) {
        const view = this.users.business.getBusinessView(businessId, now);
        if (!view) return null;
        const day = dayKey(now);
        const decision = decisionFor(businessId, day);
        const { hourly } = view.stats;
        const done = this.db
            .prepare("SELECT userId, choice, result, amount FROM business_decisions WHERE businessId = ? AND day = ?")
            .get(businessId, day);
        return {
            decision,
            cash: view.collectable,
            choices: decision.choices.map((c) => {
                const gains = c.outcomes.map((o) => amountOf(o.hours, hourly));
                return {
                    label: c.label,
                    cost: amountOf(c.cost, hourly),
                    ...{ worst: Math.min(...gains), best: Math.max(...gains) },
                    boost: c.outcomes.find((o) => o.boost)?.boost ?? null,
                    needed: cashNeeded(c, hourly)
                };
            }),
            done: done ?? null
        };
    }

    // { status: "ok", text, amount, boost } | { status: "none" | "done" | "stale" (jour passé) | "cash", needed? }
    choose(businessId, userId, decisionId, index, now = Date.now(), random = Math.random) {
        return this.db.transaction(() => {
            if (!this.users.business.canManage(businessId, userId)) return { status: "none" };
            const { decision, choices, cash, done } = this.today(businessId, now);
            if (done) return { status: "done" };
            const choice = decision.choices[index];
            if (decision.id !== decisionId || !choice) return { status: "stale" };
            const { cost, needed } = choices[index];
            if (cash < needed) return { status: "cash", needed };

            const { hourly } = this.users.business.getBusinessView(businessId, now).stats;
            const outcome = drawOutcome(choice, random());
            const amount = amountOf(outcome.hours, hourly) - cost;
            this.users.business.moveCash(businessId, amount, now);
            const { boost } = outcome;
            if (boost) this.users.factory.grantBoost(businessId, boost.mult, boost.hours * HOUR, now);
            const day = dayKey(now);
            this.db
                .prepare(
                    "INSERT INTO business_decisions (businessId, day, userId, choice, result, amount) VALUES (?, ?, ?, ?, ?, ?)"
                )
                .run(businessId, day, userId, index, outcome.text, amount);
            this.db.prepare("DELETE FROM business_decisions WHERE day < ?").run(addDays(day, -KEPT_DAYS));
            this.users.league.add(businessId, "decision", 1, now);
            return { status: "ok", text: outcome.text, amount, boost };
        })();
    }
}

module.exports = { DecisionRepo, migrateDecisions };
