const { cleanWord } = require("../cityLife");

const GIFT_MERGE = 60 * 60 * 1000; // les dons rapprochés d'un joueur font une seule ligne
const JOURNAL_KEPT = 200;

function migrateCityLife(db) {
    db.exec(`
        -- Livre d'or : un mot par maison
        CREATE TABLE IF NOT EXISTS city_words (
            userId TEXT PRIMARY KEY,
            text TEXT NOT NULL,
            at INTEGER NOT NULL
        );
        -- Journal : type = don | construit | choix | style | mot | objectif
        CREATE TABLE IF NOT EXISTS city_journal (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            at INTEGER NOT NULL,
            type TEXT NOT NULL,
            userId TEXT,
            amount INTEGER NOT NULL DEFAULT 0,
            text TEXT NOT NULL DEFAULT ''
        );
    `);
}

class CityLifeRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // ---------- Journal ----------

    #add(type, { userId = null, amount = 0, text = "" }, now) {
        this.db
            .prepare("INSERT INTO city_journal (at, type, userId, amount, text) VALUES (?, ?, ?, ?, ?)")
            .run(now, type, userId, amount, text);
        this.db
            .prepare("DELETE FROM city_journal WHERE id <= (SELECT MAX(id) FROM city_journal) - ?")
            .run(JOURNAL_KEPT);
    }

    logGift(userId, amount, now = Date.now()) {
        this.db.transaction(() => {
            const recent = this.db
                .prepare("SELECT id, amount FROM city_journal WHERE type = 'don' AND userId = ? AND at > ? LIMIT 1")
                .get(userId, now - GIFT_MERGE);
            if (recent) this.db.prepare("DELETE FROM city_journal WHERE id = ?").run(recent.id);
            this.#add("don", { userId, amount: amount + (recent?.amount ?? 0) }, now);
        })();
    }

    logBuilt(name, topDonor, now = Date.now()) {
        this.#add("construit", { userId: topDonor, text: name }, now);
    }

    logChoice(name, votes, now = Date.now()) {
        this.#add("choix", { amount: votes, text: name }, now);
    }

    logGoal(target, now = Date.now()) {
        this.#add("objectif", { amount: target }, now);
    }

    logStyle(userId, now = Date.now()) {
        this.#replace("style", userId, now);
    }

    // Une seule ligne de ce type par joueur : la plus récente
    #replace(type, userId, now) {
        this.db.prepare("DELETE FROM city_journal WHERE type = ? AND userId = ?").run(type, userId);
        this.#add(type, { userId }, now);
    }

    journal(limit = 12) {
        return this.db
            .prepare("SELECT at, type, userId, amount, text FROM city_journal ORDER BY id DESC LIMIT ?")
            .all(limit);
    }

    // ---------- Livre d'or ----------

    words() {
        return new Map(
            this.db
                .prepare("SELECT userId, text FROM city_words")
                .all()
                .map((w) => [w.userId, w.text])
        );
    }

    // Un texte vide efface le mot. { status: "ok" | "invalid" | "home" | "long" | "link", removed? }
    setWord(userId, raw, now = Date.now()) {
        const { status, text } = cleanWord(raw);
        if (status !== "ok") return { status };
        if (!(this.users.getUser(userId).donated > 0)) return { status: "home" };
        if (!text) return { status: "ok", removed: this.removeWord(userId) };
        this.db.transaction(() => {
            this.db
                .prepare(
                    `INSERT INTO city_words (userId, text, at) VALUES (?, ?, ?)
                     ON CONFLICT(userId) DO UPDATE SET text = excluded.text, at = excluded.at`
                )
                .run(userId, text, now);
            this.#replace("mot", userId, now);
        })();
        return { status: "ok" };
    }

    // true s'il y avait un mot
    removeWord(userId) {
        return this.db.transaction(() => {
            this.db.prepare("DELETE FROM city_journal WHERE type = 'mot' AND userId = ?").run(userId);
            return this.db.prepare("DELETE FROM city_words WHERE userId = ?").run(userId).changes > 0;
        })();
    }
}

module.exports = { CityLifeRepo, migrateCityLife };
