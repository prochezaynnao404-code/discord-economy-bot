const {
    MONUMENT,
    DESIGNS,
    WONDER,
    monumentAt,
    wonderDesign,
    defaultKind,
    voteChoices,
    activeBonus,
    lifetimeBonus,
    lifetimeNeeded
} = require("../monument");

function migrateMonument(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS monument_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            current INTEGER NOT NULL DEFAULT 0,
            raised INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO monument_state (id) VALUES (1);
        CREATE TABLE IF NOT EXISTS monuments_done (
            idx INTEGER PRIMARY KEY,
            completedAt INTEGER NOT NULL,
            topDonor TEXT
        );
        CREATE TABLE IF NOT EXISTS monument_donations (
            idx INTEGER NOT NULL,
            userId TEXT NOT NULL,
            amount INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (idx, userId)
        );
        -- Monument choisi pour chaque rang ; sans ligne : l'ordre d'origine
        CREATE TABLE IF NOT EXISTS monument_plan (
            idx INTEGER PRIMARY KEY,
            kind TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS monument_votes (
            idx INTEGER NOT NULL,
            userId TEXT NOT NULL,
            kind TEXT NOT NULL,
            PRIMARY KEY (idx, userId)
        );
    `);
}

class MonumentRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
        this.settle();
    }

    #state() {
        return this.db.prepare("SELECT current, raised FROM monument_state WHERE id = 1").get();
    }

    // ---------- Choix des monuments ----------

    // Monuments des rangs 0 à last
    #kinds(last) {
        const plan = new Map(
            this.db
                .prepare("SELECT idx, kind FROM monument_plan")
                .all()
                .map((p) => [p.idx, p.kind])
        );
        return Array.from({ length: last + 1 }, (_, i) => plan.get(i) ?? defaultKind(i));
    }

    // Monument de ce rang, avec son vrai nom (monumentAt ne connaît que l'ordre d'origine)
    at(index) {
        const kinds = this.#kinds(index);
        const design =
            DESIGNS.find((d) => d.kind === kinds[index]) ?? wonderDesign(kinds.filter((k) => k === WONDER).length);
        return { ...monumentAt(index), ...design };
    }

    // Vote pour le monument qui suit celui de ce rang : [{ kind, emoji, name, votes }], vide s'il n'y a plus de choix
    #ballot(index) {
        const choices = voteChoices(this.#kinds(index));
        const count = this.db.prepare("SELECT COUNT(*) AS n FROM monument_votes WHERE idx = ? AND kind = ?");
        return choices.map((c) => ({ ...c, votes: count.get(index + 1, c.kind).n }));
    }

    ballot(userId) {
        const { current } = this.#state();
        const mine = this.db
            .prepare("SELECT kind FROM monument_votes WHERE idx = ? AND userId = ?")
            .get(current + 1, userId);
        const choices = this.#ballot(current);
        return choices.length > 1 ? choices.map((c) => ({ ...c, mine: c.kind === mine?.kind })) : [];
    }

    // Ce qu'on sait du prochain monument : null tant que le vote est ouvert
    upcoming() {
        const kinds = this.#kinds(this.#state().current);
        const [first, ...others] = voteChoices(kinds);
        if (others.length) return null;
        return first ?? wonderDesign(kinds.filter((k) => k === WONDER).length + 1);
    }

    // Un vote par habitant, modifiable. rank : chantier en cours vu par le joueur
    // { status: "ok" | "invalid" | "home" | "closed" (ce chantier est fini), design }
    vote(userId, kind, rank = this.#state().current) {
        if (rank !== this.#state().current) return { status: "closed" };
        const design = this.ballot(userId).find((c) => c.kind === kind);
        if (!design) return { status: "invalid" };
        if (!(this.users.getUser(userId).donated > 0)) return { status: "home" };
        this.db
            .prepare(
                `INSERT INTO monument_votes (idx, userId, kind) VALUES (?, ?, ?)
                 ON CONFLICT(idx, userId) DO UPDATE SET kind = excluded.kind`
            )
            .run(this.#state().current + 1, userId, kind);
        return { status: "ok", design };
    }

    // Fin du vote ; à égalité, le premier de la liste l'emporte
    #decideNext(index, now) {
        const choices = this.#ballot(index);
        const winner = choices.reduce((best, c) => (c.votes > best.votes ? c : best), choices[0]);
        this.db
            .prepare("INSERT OR IGNORE INTO monument_plan (idx, kind) VALUES (?, ?)")
            .run(index + 1, winner?.kind ?? WONDER);
        if (winner?.votes) this.users.cityLife.logChoice(`${winner.emoji} ${winner.name}`, winner.votes, now);
    }

    // ---------- Avancement ----------

    completed() {
        return this.db.prepare('SELECT idx AS "index", completedAt, topDonor FROM monuments_done ORDER BY idx').all();
    }

    bonus(now = Date.now()) {
        const bonus = activeBonus(this.completed(), now);
        return { ...bonus, active: bonus.active.map((m) => ({ ...m, ...this.at(m.index) })) };
    }

    // Bonus d'un joueur : celui de tout le serveur (7 jours) et le sien, à vie
    bonusFor(userId, now = Date.now()) {
        const donations = this.db
            .prepare(
                `SELECT d.idx AS "index", d.amount FROM monument_donations d
                 JOIN monuments_done m ON m.idx = d.idx WHERE d.userId = ?`
            )
            .all(userId);
        const lifetime = lifetimeBonus(donations);
        return { lifetime, total: this.bonus(now).total + lifetime };
    }

    // Où en est le joueur pour garder un bonus à vie du chantier en cours : { given, needed }
    lifetimeProgress(userId) {
        const { current } = this.#state();
        const given = this.db
            .prepare("SELECT amount FROM monument_donations WHERE idx = ? AND userId = ?")
            .get(current, userId);
        return { given: given?.amount ?? 0, needed: lifetimeNeeded(current) };
    }

    topDonors(index, limit = 5) {
        return this.db
            .prepare("SELECT userId, amount FROM monument_donations WHERE idx = ? ORDER BY amount DESC, userId LIMIT ?")
            .all(index, limit);
    }

    allTimeDonors(limit = 10) {
        return this.db
            .prepare("SELECT userId, donated AS amount FROM users WHERE donated > 0 ORDER BY donated DESC LIMIT ?")
            .all(limit);
    }

    // Nombre de monuments terminés dont le joueur était le premier donateur
    architectCount(userId) {
        return this.db.prepare("SELECT COUNT(*) AS n FROM monuments_done WHERE topDonor = ?").get(userId).n;
    }

    status(now = Date.now()) {
        const { current, raised } = this.#state();
        return { monument: this.at(current), raised, bonus: this.bonus(now), top: this.topDonors(current) };
    }

    #complete(index, now) {
        const topDonor = this.topDonors(index, 1)[0]?.userId ?? null;
        this.db
            .prepare("INSERT INTO monuments_done (idx, completedAt, topDonor) VALUES (?, ?, ?)")
            .run(index, now, topDonor);
        const built = { ...this.at(index), topDonor };
        this.users.cityLife.logBuilt(`${built.emoji} ${built.name}`, topDonor, now);
        this.#decideNext(index, now);
        return built;
    }

    // Reporte sur le monument suivant cette part (0 à 1) du don de chacun
    #carryOver(index, share) {
        const move = this.db.prepare(
            `INSERT INTO monument_donations (idx, userId, amount) VALUES (?, ?, ?)
             ON CONFLICT(idx, userId) DO UPDATE SET amount = amount + excluded.amount`
        );
        for (const { userId, amount } of this.topDonors(index, -1)) {
            const part = Math.floor(amount * share);
            if (part <= 0) continue;
            move.run(index, userId, -part);
            move.run(index + 1, userId, part);
        }
    }

    // Si un prix a baissé, un chantier peut déjà être payé : il est terminé et le surplus passe au suivant
    settle(now = Date.now()) {
        this.db.transaction(() => {
            const start = this.#state();
            let { current, raised } = start;
            while (raised >= monumentAt(current).goal) {
                const surplus = raised - monumentAt(current).goal;
                this.#carryOver(current, surplus / raised);
                raised = surplus;
                this.#complete(current, now);
                current += 1;
            }
            if (current === start.current) return;
            this.db.prepare("UPDATE monument_state SET current = ?, raised = ? WHERE id = 1").run(current, raised);
        })();
    }

    // { status: "ok" | "min" | "money", given, completed: [{ ...monument, topDonor }] }
    donate(userId, amount, now = Date.now()) {
        if (!Number.isSafeInteger(amount) || amount < MONUMENT.MIN_DONATION) return { status: "min" };
        return this.db.transaction(() => {
            if (!this.users.takeMoney(userId, amount)) return { status: "money" };
            this.db.prepare("UPDATE users SET donated = donated + ? WHERE userId = ?").run(amount, userId);

            this.users.cityLife.logGift(userId, amount, now);
            this.users.cityGoals.record(userId, amount, now);

            let { current, raised } = this.#state();
            let left = amount;
            const completed = [];
            while (left > 0) {
                const monument = monumentAt(current);
                const part = Math.min(left, monument.goal - raised);
                left -= part;
                raised += part;
                this.db
                    .prepare(
                        `INSERT INTO monument_donations (idx, userId, amount) VALUES (?, ?, ?)
                         ON CONFLICT(idx, userId) DO UPDATE SET amount = amount + excluded.amount`
                    )
                    .run(current, userId, part);
                if (raised < monument.goal) break;
                completed.push(this.#complete(current, now));
                current += 1;
                raised = 0;
            }
            this.db.prepare("UPDATE monument_state SET current = ?, raised = ? WHERE id = 1").run(current, raised);
            return { status: "ok", given: amount, completed };
        })();
    }
}

module.exports = { MonumentRepo, migrateMonument };
