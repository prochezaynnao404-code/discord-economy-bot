const { ALLIANCE, projectName, memberShare, effortOf, totalEffort, crateRoom } = require("../alliance");
const { weekKey } = require("../factory");

const DONE_MARGIN = 1e-6; // arrondis des nombres à virgule

function migrateAlliance(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS alliances (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            week TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'open' -- "open" | "done" | "failed"
        );
        CREATE TABLE IF NOT EXISTS alliance_members (
            allianceId INTEGER NOT NULL REFERENCES alliances(id) ON DELETE CASCADE,
            businessId INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
            week TEXT NOT NULL,
            goal REAL NOT NULL,
            reward INTEGER NOT NULL,
            delivered REAL NOT NULL DEFAULT 0,
            refund REAL NOT NULL DEFAULT 0, -- caisses à rendre si le contrat échoue
            PRIMARY KEY (allianceId, businessId),
            UNIQUE (businessId, week)
        );
    `);
}

class AllianceRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    #members(id) {
        return this.db
            .prepare(
                `SELECT m.*, b.name, b.ownerId FROM alliance_members m JOIN businesses b ON b.id = m.businessId
                 WHERE m.allianceId = ? ORDER BY m.rowid`
            )
            .all(id)
            .map((m) => ({ ...m, effort: effortOf(m) }));
    }

    #view({ id, week, state }) {
        const members = this.#members(id);
        const progress = members.length ? totalEffort(members) / members.length : 0;
        return {
            id,
            week,
            state,
            name: projectName(id),
            members,
            progress,
            started: members.some((m) => m.delivered > 0)
        };
    }

    #add(id, businessId, now) {
        const { goal, reward } = memberShare(this.users.factory.getFactory(businessId, now));
        this.db
            .prepare("INSERT INTO alliance_members (allianceId, businessId, week, goal, reward) VALUES (?, ?, ?, ?, ?)")
            .run(id, businessId, weekKey(now), goal, reward);
    }

    // Contrat de la semaine de cette entreprise, ou null
    current(businessId, now = Date.now()) {
        const row = this.db
            .prepare(
                `SELECT a.* FROM alliances a JOIN alliance_members m ON m.allianceId = a.id
                 WHERE m.businessId = ? AND m.week = ?`
            )
            .get(businessId, weekKey(now));
        return row ? this.#view(row) : null;
    }

    // Contrats que l'on peut encore rejoindre
    joinable(now = Date.now()) {
        return this.db
            .prepare("SELECT * FROM alliances WHERE week = ? AND state = 'open' ORDER BY id")
            .all(weekKey(now))
            .map((row) => this.#view(row))
            .filter((a) => a.members.length && a.members.length < ALLIANCE.MAX && !a.started);
    }

    // "ok" | "none" | "already"
    open(businessId, userId, now = Date.now()) {
        return this.db.transaction(() => {
            if (!this.users.business.canManage(businessId, userId)) return "none";
            if (this.current(businessId, now)) return "already";
            const { lastInsertRowid } = this.db.prepare("INSERT INTO alliances (week) VALUES (?)").run(weekKey(now));
            this.#add(lastInsertRowid, businessId, now);
            return "ok";
        })();
    }

    // "ok" | "none" | "already" | "gone" (complet, commencé ou fini)
    join(businessId, userId, id, now = Date.now()) {
        return this.db.transaction(() => {
            if (!this.users.business.canManage(businessId, userId)) return "none";
            if (this.current(businessId, now)) return "already";
            if (!this.joinable(now).some((a) => a.id === id)) return "gone";
            this.#add(id, businessId, now);
            return "ok";
        })();
    }

    // Possible tant que personne n'a livré. "ok" | "none" | "started"
    leave(businessId, userId, now = Date.now()) {
        return this.db.transaction(() => {
            const mine = this.current(businessId, now);
            if (!mine || !this.users.business.canManage(businessId, userId)) return "none";
            if (mine.started) return "started";
            this.db
                .prepare("DELETE FROM alliance_members WHERE allianceId = ? AND businessId = ?")
                .run(mine.id, businessId);
            if (mine.members.length === 1) this.db.prepare("DELETE FROM alliances WHERE id = ?").run(mine.id);
            return "ok";
        })();
    }

    #complete({ id, members }, now) {
        this.db.prepare("UPDATE alliances SET state = 'done' WHERE id = ?").run(id);
        return members.map((m) => {
            const amount = Math.round(m.reward * m.effort);
            if (amount > 0) this.users.business.moveCash(m.businessId, amount, now);
            this.users.league.add(m.businessId, "contrat", Math.min(1, m.effort), now);
            return { businessId: m.businessId, name: m.name, ownerId: m.ownerId, amount };
        });
    }

    // Livre une part du stock de caisses (share entre 0 et 1).
    // { status: "ok", crates, payouts (null si pas fini) } | { status: "none" | "alone" | "done" | "full" | "crates" }
    deliver(businessId, userId, share = 1, now = Date.now()) {
        return this.db.transaction(() => {
            const mine = this.current(businessId, now);
            if (!mine || !this.users.business.canManage(businessId, userId)) return { status: "none" };
            if (mine.state !== "open") return { status: "done" };
            if (mine.members.length < ALLIANCE.MIN) return { status: "alone" };
            const me = mine.members.find((m) => m.businessId === businessId);
            const room = crateRoom(mine.members, me);
            if (room <= 0) return { status: "full" };
            const crates = Math.min(room, this.users.factory.getFactory(businessId, now).crates * share);
            if (crates <= 0 || !this.users.factory.takeCrates(businessId, crates, now)) return { status: "crates" };
            this.db
                .prepare(
                    `UPDATE alliance_members SET delivered = delivered + ?, refund = refund + ?
                     WHERE allianceId = ? AND businessId = ?`
                )
                .run(crates, crates, mine.id, businessId);
            const after = this.current(businessId, now);
            const payouts = this.#finished(after.members) ? this.#complete(after, now) : null;
            return { status: "ok", crates, name: mine.name, payouts };
        })();
    }

    // L'usine repart de zéro : ses caisses déjà livrées ne lui seront plus rendues
    forfeit(businessId) {
        this.db.prepare("UPDATE alliance_members SET refund = 0 WHERE businessId = ?").run(businessId);
    }

    #finished(members) {
        return members.length >= ALLIANCE.MIN && totalEffort(members) >= members.length - DONE_MARGIN;
    }

    // Un associé dont l'entreprise disparaît peut suffire à finir le contrat des autres
    #completeReady(now) {
        for (const { id } of this.db.prepare("SELECT id FROM alliances WHERE state = 'open'").all()) {
            const members = this.#members(id);
            if (this.#finished(members)) this.#complete({ id, members }, now);
        }
    }

    // Contrats des semaines passées pas terminés : les caisses retournent aux usines
    closeOld(now = Date.now()) {
        return this.db.transaction(() => {
            this.#completeReady(now);
            const old = this.db.prepare("SELECT * FROM alliances WHERE state = 'open' AND week < ?").all(weekKey(now));
            for (const { id } of old) {
                for (const m of this.#members(id)) {
                    if (m.refund > 0) this.users.factory.addCrates(m.businessId, m.refund, now);
                }
                this.db.prepare("UPDATE alliances SET state = 'failed' WHERE id = ?").run(id);
            }
            return old.length;
        })();
    }
}

module.exports = { AllianceRepo, migrateAlliance };
