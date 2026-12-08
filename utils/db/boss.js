/*
==================================================
BOSS DE SERVEUR : stockage
- Un seul boss actif par serveur
- Dégâts cumulés par joueur et par boss
- Équipement (améliorations) et endurance : par joueur, gardés d'un boss à l'autre
- Matériaux : dans l'inventaire (revendables sur /marche)
- Les récompenses sont versées une seule fois à la fin (victoire ou fuite)
==================================================
*/

const { UPGRADES, MATERIALS, staminaNow } = require("../bossRules");

function migrateBoss(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS bosses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            guildId TEXT NOT NULL,
            channelId TEXT NOT NULL,
            messageId TEXT,
            bossKey TEXT NOT NULL,
            maxHp INTEGER NOT NULL,
            hp INTEGER NOT NULL,
            reward INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'actif',
            killerId TEXT,
            spawnedBy TEXT NOT NULL,
            createdAt INTEGER NOT NULL,
            endsAt INTEGER NOT NULL,
            finishedAt INTEGER,
            paid INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_bosses_guild ON bosses(guildId, status);
        CREATE TABLE IF NOT EXISTS boss_hits (
            bossId INTEGER NOT NULL,
            userId TEXT NOT NULL,
            damage INTEGER NOT NULL DEFAULT 0,
            hits INTEGER NOT NULL DEFAULT 0,
            lastHit INTEGER NOT NULL DEFAULT 0,
            reward INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (bossId, userId)
        );
        CREATE TABLE IF NOT EXISTS boss_gear (
            userId TEXT PRIMARY KEY,
            arme INTEGER NOT NULL DEFAULT 0,
            precision INTEGER NOT NULL DEFAULT 0,
            endurance INTEGER NOT NULL DEFAULT 0,
            mercenaires INTEGER NOT NULL DEFAULT 0,
            stamina INTEGER,
            staminaAt INTEGER NOT NULL DEFAULT 0
        );
    `);
}

class BossRepo {
    constructor(db, economy) {
        this.db = db;
        this.economy = economy;
    }

    get(id) {
        return this.db.prepare("SELECT * FROM bosses WHERE id = ?").get(id) || null;
    }

    activeInGuild(guildId) {
        return (
            this.db
                .prepare("SELECT * FROM bosses WHERE guildId = ? AND status = 'actif' ORDER BY id DESC LIMIT 1")
                .get(guildId) || null
        );
    }

    active() {
        return this.db.prepare("SELECT * FROM bosses WHERE status = 'actif'").all();
    }

    // Boss actifs dont le temps est écoulé
    expired(now = Date.now()) {
        return this.db.prepare("SELECT * FROM bosses WHERE status = 'actif' AND endsAt <= ?").all(now);
    }

    // Combats finis (victoire ou fuite) dont les récompenses n'ont pas encore été versées
    unpaid() {
        return this.db.prepare("SELECT * FROM bosses WHERE status IN ('vaincu', 'enfui') AND paid = 0").all();
    }

    // { ok, id } | { ok: false, error: "active" }
    spawn({ guildId, channelId, bossKey, hp, reward, spawnedBy, duration }, now = Date.now()) {
        return this.db.transaction(() => {
            if (this.activeInGuild(guildId)) return { ok: false, error: "active" };
            const { lastInsertRowid } = this.db
                .prepare(
                    `INSERT INTO bosses (guildId, channelId, bossKey, maxHp, hp, reward, spawnedBy, createdAt, endsAt)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(guildId, channelId, bossKey, hp, hp, reward, spawnedBy, now, now + duration);
            return { ok: true, id: Number(lastInsertRowid) };
        })();
    }

    setMessage(id, messageId) {
        this.db.prepare("UPDATE bosses SET messageId = ? WHERE id = ?").run(messageId, id);
    }

    getHit(bossId, userId) {
        return this.db.prepare("SELECT * FROM boss_hits WHERE bossId = ? AND userId = ?").get(bossId, userId) || null;
    }

    hits(bossId) {
        return this.db.prepare("SELECT * FROM boss_hits WHERE bossId = ? ORDER BY damage DESC, hits ASC").all(bossId);
    }

    // Joueurs qui ont cliqué depuis `since` (pour les mercenaires)
    recentFighters(bossId, since) {
        return this.db.prepare("SELECT userId FROM boss_hits WHERE bossId = ? AND lastHit >= ?").all(bossId, since);
    }

    // Inflige des dégâts. click = true : coup à la main (compte le coup et la dernière activité).
    // { status: "over" } ou { status: "ok", dealt, hp, killed }
    addDamage(bossId, userId, damage, now = Date.now(), { click = true } = {}) {
        return this.db.transaction(() => {
            const boss = this.get(bossId);
            if (!boss || boss.status !== "actif" || boss.endsAt <= now) return { status: "over" };
            const dealt = Math.max(0, Math.min(boss.hp, damage));
            const hp = boss.hp - dealt;
            this.db
                .prepare(
                    `INSERT INTO boss_hits (bossId, userId, damage, hits, lastHit) VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT(bossId, userId) DO UPDATE SET damage = damage + excluded.damage,
                     hits = hits + excluded.hits, lastHit = MAX(lastHit, excluded.lastHit)`
                )
                .run(bossId, userId, dealt, click ? 1 : 0, click ? now : 0);
            this.economy.ensureUser(userId);
            this.db.prepare("UPDATE users SET bossDamage = bossDamage + ? WHERE userId = ?").run(dealt, userId);
            this.db.prepare("UPDATE bosses SET hp = ? WHERE id = ?").run(hp, bossId);
            const killed = hp === 0;
            if (killed) {
                this.db
                    .prepare("UPDATE bosses SET status = 'vaincu', killerId = ?, finishedAt = ? WHERE id = ?")
                    .run(userId, now, bossId);
                this.db.prepare("UPDATE users SET bossKills = bossKills + 1 WHERE userId = ?").run(userId);
            }
            return { status: "ok", dealt, hp, killed };
        })();
    }

    // ---------- Équipement et endurance ----------

    getGear(userId, now = Date.now()) {
        const row = this.db.prepare("SELECT * FROM boss_gear WHERE userId = ?").get(userId) || {
            userId,
            arme: 0,
            precision: 0,
            endurance: 0,
            mercenaires: 0,
            stamina: null,
            staminaAt: now
        };
        const max = UPGRADES.endurance.effect(row.endurance);
        return { ...row, maxStamina: max, ...staminaNow(row.stamina ?? max, row.staminaAt, max, now) };
    }

    #saveGear(g) {
        this.db
            .prepare(
                `INSERT INTO boss_gear (userId, arme, precision, endurance, mercenaires, stamina, staminaAt)
                 VALUES (@userId, @arme, @precision, @endurance, @mercenaires, @stamina, @staminaAt)
                 ON CONFLICT(userId) DO UPDATE SET arme = excluded.arme, precision = excluded.precision,
                 endurance = excluded.endurance, mercenaires = excluded.mercenaires,
                 stamina = excluded.stamina, staminaAt = excluded.staminaAt`
            )
            .run({
                userId: g.userId,
                arme: g.arme,
                precision: g.precision,
                endurance: g.endurance,
                mercenaires: g.mercenaires,
                stamina: g.stamina,
                staminaAt: g.staminaAt
            });
    }

    // Un clic : dépense 1 d'endurance, inflige les dégâts, donne le butin.
    // { status: "tired", gear } | { status: "over" } | { status: "ok", dealt, hp, killed, gear }
    click(bossId, userId, damage, loot = {}, now = Date.now()) {
        return this.db.transaction(() => {
            const gear = this.getGear(userId, now);
            if (gear.stamina < 1) return { status: "tired", gear };
            const result = this.addDamage(bossId, userId, damage, now);
            if (result.status !== "ok") return result;
            gear.stamina -= 1;
            this.#saveGear(gear);
            this.giveMaterials(userId, loot);
            return { ...result, gear };
        })();
    }

    // "ok" | "max" | "money" | "materials"
    upgrade(userId, key, now = Date.now()) {
        const up = UPGRADES[key];
        if (!up) throw new Error(`Amélioration invalide : ${key}`);
        return this.db.transaction(() => {
            const gear = this.getGear(userId, now);
            const level = gear[key];
            if (level >= up.max) return "max";
            const cost = up.cost(level + 1);
            if (this.economy.getUser(userId).money < cost.money) return "money";
            for (const [mat, n] of Object.entries(cost.materials)) {
                if (n > 0 && this.economy.itemCount(userId, MATERIALS[mat].item) < n) return "materials";
            }
            if (!this.economy.takeMoney(userId, cost.money)) return "money";
            for (const [mat, n] of Object.entries(cost.materials)) {
                if (n > 0) this.economy.takeItem(userId, MATERIALS[mat].item, n);
            }
            gear[key] = level + 1;
            // Plus d'endurance max : la barre gagne aussi ces points tout de suite
            if (key === "endurance") gear.stamina += UPGRADES.endurance.effect(level + 1) - gear.maxStamina;
            this.#saveGear(gear);
            return "ok";
        })();
    }

    materials(userId) {
        return Object.fromEntries(
            Object.entries(MATERIALS).map(([key, m]) => [key, this.economy.itemCount(userId, m.item)])
        );
    }

    giveMaterials(userId, loot) {
        for (const [mat, n] of Object.entries(loot)) {
            if (n > 0) this.economy.addItem(userId, MATERIALS[mat].item, n);
        }
    }

    // ---------- Fin du combat ----------

    // Clôt un boss encore actif (fuite ou annulation) ; false si déjà clos
    close(bossId, status, now = Date.now()) {
        const r = this.db
            .prepare("UPDATE bosses SET status = ?, finishedAt = ? WHERE id = ? AND status = 'actif'")
            .run(status, now, bossId);
        return r.changes === 1;
    }

    // Verse argent { userId: montant } et matériaux { userId: { fer, cristal, ame } } une seule fois
    payRewards(bossId, rewards, materials = {}) {
        return this.db.transaction(() => {
            const r = this.db.prepare("UPDATE bosses SET paid = 1 WHERE id = ? AND paid = 0").run(bossId);
            if (r.changes !== 1) return false;
            const save = this.db.prepare("UPDATE boss_hits SET reward = ? WHERE bossId = ? AND userId = ?");
            for (const [userId, amount] of Object.entries(rewards)) {
                if (amount <= 0) continue;
                this.economy.addMoney(userId, amount);
                save.run(amount, bossId, userId);
            }
            for (const [userId, loot] of Object.entries(materials)) this.giveMaterials(userId, loot);
            return true;
        })();
    }
}

module.exports = { BossRepo, migrateBoss };
