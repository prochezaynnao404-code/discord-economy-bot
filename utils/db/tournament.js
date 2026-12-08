/*
==================================================
TOURNOIS : stockage
- Les mises sont prélevées à l'inscription et gardées dans la cagnotte
- Le bonus de l'organisateur est prélevé à la création
- Annulation : tout le monde est remboursé
==================================================
*/

function migrateTournaments(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS tournaments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            guildId TEXT NOT NULL,
            channelId TEXT NOT NULL,
            messageId TEXT,
            game TEXT NOT NULL,
            fee INTEGER NOT NULL DEFAULT 0,
            bonus INTEGER NOT NULL DEFAULT 0,
            size INTEGER NOT NULL,
            organizerId TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'inscriptions',
            bracket TEXT,
            winnerId TEXT,
            createdAt INTEGER NOT NULL,
            finishedAt INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_tournaments_guild ON tournaments(guildId, status);
        CREATE TABLE IF NOT EXISTS tournament_players (
            tournamentId INTEGER NOT NULL,
            userId TEXT NOT NULL,
            joinedAt INTEGER NOT NULL,
            prize INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (tournamentId, userId)
        );
    `);
}

const ACTIVE = "('inscriptions', 'en_cours')";

function parse(row) {
    if (!row) return null;
    return { ...row, bracket: row.bracket ? JSON.parse(row.bracket) : null };
}

class TournamentRepo {
    constructor(db, economy) {
        this.db = db;
        this.economy = economy;
    }

    get(id) {
        return parse(this.db.prepare("SELECT * FROM tournaments WHERE id = ?").get(id));
    }

    // Tournoi en inscriptions ou en cours sur ce serveur (un seul à la fois)
    activeInGuild(guildId) {
        return parse(
            this.db
                .prepare(`SELECT * FROM tournaments WHERE guildId = ? AND status IN ${ACTIVE} ORDER BY id DESC LIMIT 1`)
                .get(guildId)
        );
    }

    running() {
        return this.db.prepare("SELECT * FROM tournaments WHERE status = 'en_cours'").all().map(parse);
    }

    players(id) {
        return this.db
            .prepare("SELECT userId, prize FROM tournament_players WHERE tournamentId = ? ORDER BY joinedAt")
            .all(id);
    }

    // Renvoie { ok, id } ou { ok: false, error: "active" | "money" }
    create({ guildId, channelId, game, fee, bonus, size, organizerId }, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.activeInGuild(guildId)) return { ok: false, error: "active" };
            if (bonus > 0 && !this.economy.takeMoney(organizerId, bonus)) return { ok: false, error: "money" };
            const { lastInsertRowid } = this.db
                .prepare(
                    `INSERT INTO tournaments (guildId, channelId, game, fee, bonus, size, organizerId, createdAt)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(guildId, channelId, game, fee, bonus, size, organizerId, now);
            return { ok: true, id: Number(lastInsertRowid) };
        })();
    }

    setMessage(id, messageId) {
        this.db.prepare("UPDATE tournaments SET messageId = ? WHERE id = ?").run(messageId, id);
    }

    // "ok" | "closed" | "full" | "already" | "money"
    join(id, userId, now = Date.now()) {
        return this.db.transaction(() => {
            const t = this.get(id);
            if (!t || t.status !== "inscriptions") return "closed";
            if (
                this.db
                    .prepare("SELECT 1 FROM tournament_players WHERE tournamentId = ? AND userId = ?")
                    .get(id, userId)
            )
                return "already";
            if (this.players(id).length >= t.size) return "full";
            if (t.fee > 0 && !this.economy.takeMoney(userId, t.fee)) return "money";
            this.db
                .prepare("INSERT INTO tournament_players (tournamentId, userId, joinedAt) VALUES (?, ?, ?)")
                .run(id, userId, now);
            return "ok";
        })();
    }

    // Désinscription (remboursée) : "ok" | "closed" | "absent"
    leave(id, userId) {
        return this.db.transaction(() => {
            const t = this.get(id);
            if (!t || t.status !== "inscriptions") return "closed";
            const r = this.db
                .prepare("DELETE FROM tournament_players WHERE tournamentId = ? AND userId = ?")
                .run(id, userId);
            if (r.changes !== 1) return "absent";
            if (t.fee > 0) this.economy.addMoney(userId, t.fee);
            return "ok";
        })();
    }

    // Passe en cours avec le tableau donné ; false si déjà lancé/annulé
    start(id, bracket) {
        const r = this.db
            .prepare("UPDATE tournaments SET status = 'en_cours', bracket = ? WHERE id = ? AND status = 'inscriptions'")
            .run(JSON.stringify(bracket), id);
        return r.changes === 1;
    }

    saveBracket(id, bracket) {
        this.db
            .prepare("UPDATE tournaments SET bracket = ? WHERE id = ? AND status = 'en_cours'")
            .run(JSON.stringify(bracket), id);
    }

    // Verse les gains (prizes : { userId: montant }) et clôt le tournoi ; false si déjà clos
    finish(id, bracket, winnerId, prizes, now = Date.now()) {
        return this.db.transaction(() => {
            const r = this.db
                .prepare(
                    `UPDATE tournaments SET status = 'termine', bracket = ?, winnerId = ?, finishedAt = ?
                     WHERE id = ? AND status = 'en_cours'`
                )
                .run(JSON.stringify(bracket), winnerId, now, id);
            if (r.changes !== 1) return false;
            const setPrize = this.db.prepare(
                "UPDATE tournament_players SET prize = ? WHERE tournamentId = ? AND userId = ?"
            );
            for (const [userId, amount] of Object.entries(prizes)) {
                if (amount <= 0) continue;
                this.economy.addMoney(userId, amount);
                setPrize.run(amount, id, userId);
            }
            return true;
        })();
    }

    // Rembourse mises et bonus ; false si le tournoi n'est plus actif
    cancel(id, now = Date.now()) {
        return this.db.transaction(() => {
            const t = this.get(id);
            const r = this.db
                .prepare(
                    `UPDATE tournaments SET status = 'annule', finishedAt = ? WHERE id = ? AND status IN ${ACTIVE}`
                )
                .run(now, id);
            if (r.changes !== 1) return false;
            if (t.fee > 0) for (const p of this.players(id)) this.economy.addMoney(p.userId, t.fee);
            if (t.bonus > 0) this.economy.addMoney(t.organizerId, t.bonus);
            return true;
        })();
    }

    winsOf(userId) {
        return this.db
            .prepare("SELECT COUNT(*) AS n FROM tournaments WHERE status = 'termine' AND winnerId = ?")
            .get(userId).n;
    }

    // Palmarès : victoires et gains cumulés
    topChampions(limit = 10) {
        return this.db
            .prepare(
                `SELECT p.userId, SUM(p.prize) AS earned,
                        SUM(CASE WHEN t.winnerId = p.userId THEN 1 ELSE 0 END) AS wins,
                        COUNT(*) AS played
                 FROM tournament_players p JOIN tournaments t ON t.id = p.tournamentId
                 WHERE t.status = 'termine'
                 GROUP BY p.userId
                 HAVING wins > 0 OR earned > 0
                 ORDER BY wins DESC, earned DESC
                 LIMIT ?`
            )
            .all(limit);
    }
}

module.exports = { TournamentRepo, migrateTournaments };
