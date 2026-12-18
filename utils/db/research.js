const { BRANCHES, isBranch, researchCost, researchDuration } = require("../research");

function migrateResearch(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS business_research (
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            branch TEXT NOT NULL,
            level INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (businessId, branch)
        );
        CREATE TABLE IF NOT EXISTS research_active (
            businessId INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
            branch TEXT NOT NULL,
            endsAt INTEGER NOT NULL
        );
    `);
}

class ResearchRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users; // Economy : argent, entreprise, complexe
    }

    // Termine la recherche en cours si son temps est écoulé
    #finish(businessId, now) {
        const active = this.db.prepare("SELECT * FROM research_active WHERE businessId = ?").get(businessId);
        if (!active || active.endsAt > now) return active || null;
        this.db.transaction(() => {
            this.db
                .prepare(
                    `INSERT INTO business_research (businessId, branch, level) VALUES (?, ?, 1)
                     ON CONFLICT(businessId, branch) DO UPDATE SET level = level + 1`
                )
                .run(businessId, active.branch);
            this.db.prepare("DELETE FROM research_active WHERE businessId = ?").run(businessId);
        })();
        return null;
    }

    // { gestion: 2, … } (branches terminées)
    levels(businessId, now = Date.now()) {
        this.#finish(businessId, now);
        const levels = Object.fromEntries(Object.keys(BRANCHES).map((b) => [b, 0]));
        for (const r of this.db
            .prepare("SELECT branch, level FROM business_research WHERE businessId = ?")
            .all(businessId)) {
            if (isBranch(r.branch)) levels[r.branch] = r.level;
        }
        return levels;
    }

    view(businessId, now = Date.now()) {
        const levels = this.levels(businessId, now);
        const active = this.#finish(businessId, now);
        return {
            levels,
            active: active ? { branch: active.branch, endsAt: active.endsAt, level: levels[active.branch] + 1 } : null
        };
    }

    // { status: "ok" | "none" | "busy" | "max" | "locked" | "money", cost, endsAt }
    start(userId, branch, now = Date.now()) {
        if (!isBranch(branch)) throw new Error(`Branche inconnue : ${branch}`);
        return this.db.transaction(() => {
            const biz = this.users.business.getBusinessByOwner(userId);
            if (!biz) return { status: "none" };
            const { levels, active } = this.view(biz.id, now);
            if (active) return { status: "busy", active };
            const level = levels[branch];
            const cost = researchCost(branch, level);
            if (cost === null) return { status: "max" };
            if (BRANCHES[branch].complex && !this.users.complex.levelOf(biz.id)) return { status: "locked" };
            if (!this.users.takeMoney(userId, cost)) return { status: "money", cost };

            const endsAt = now + researchDuration(level);
            this.db
                .prepare("INSERT INTO research_active (businessId, branch, endsAt) VALUES (?, ?, ?)")
                .run(biz.id, branch, endsAt);
            return { status: "ok", cost, endsAt, level: level + 1 };
        })();
    }
}

module.exports = { ResearchRepo, migrateResearch };
