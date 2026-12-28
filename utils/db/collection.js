const {
    CARDS,
    CARD_BY_ID,
    EVENT_CARDS,
    FAMILIES,
    FAMILY_REWARD,
    PACKS,
    RARITIES,
    SHINY_DUST,
    UNIQUE_CARD,
    baseOf,
    cardOf,
    drawPack,
    isShiny,
    memberCard,
    memberOf,
    rarityOf
} = require("../collection");
const { dayKey } = require("../factory");

function migrateCollection(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS cards (
            userId TEXT NOT NULL,
            card TEXT NOT NULL, -- "chat", "chat*" (brillante) ou "membre:<joueur>"
            amount INTEGER NOT NULL,
            PRIMARY KEY (userId, card)
        );
        CREATE TABLE IF NOT EXISTS card_players (
            userId TEXT PRIMARY KEY,
            dust INTEGER NOT NULL DEFAULT 0,
            freeDay TEXT NOT NULL DEFAULT '' -- jour du dernier paquet gratuit
        );
        -- Cartes trouvées par le joueur lui-même : ni échangées, ni achetées
        CREATE TABLE IF NOT EXISTS card_found (
            userId TEXT NOT NULL,
            card TEXT NOT NULL, -- jamais de version brillante : "chat"
            PRIMARY KEY (userId, card)
        );
        -- Familles complètes déjà récompensées
        CREATE TABLE IF NOT EXISTS card_families (
            userId TEXT NOT NULL,
            family TEXT NOT NULL,
            PRIMARY KEY (userId, family)
        );
        -- Membres d'accord pour avoir leur carte, sur ce serveur
        CREATE TABLE IF NOT EXISTS card_members (
            guildId TEXT NOT NULL,
            userId TEXT NOT NULL,
            PRIMARY KEY (guildId, userId)
        );
        -- Cartes préférées, montrées sur /profil
        CREATE TABLE IF NOT EXISTS card_showcase (
            userId TEXT NOT NULL,
            slot INTEGER NOT NULL,
            card TEXT NOT NULL,
            PRIMARY KEY (userId, slot)
        );
    `);
}

const ALBUM = CARDS.map((c) => c.id);

class CollectionRepo {
    constructor(db, users) {
        this.db = db;
        this.users = users;
    }

    // Map carte -> nombre
    cardsOf(userId) {
        const rows = this.db.prepare("SELECT card, amount FROM cards WHERE userId = ? ORDER BY rowid").all(userId);
        return new Map(rows.map((r) => [r.card, r.amount]));
    }

    // Cartes différentes ; une brillante compte comme la carte normale
    basesOf(userId) {
        return new Set([...this.cardsOf(userId).keys()].map(baseOf));
    }

    // Sur les 30 de l'album : ni membres, ni événements
    countDistinct(userId) {
        return [...this.basesOf(userId)].filter((id) => CARD_BY_ID.has(id)).length;
    }

    // Pour les titres : { shiny, event }
    specials(userId) {
        const bases = this.basesOf(userId);
        return {
            shiny: [...this.cardsOf(userId).keys()].filter(isShiny).length,
            event: EVENT_CARDS.filter((c) => bases.has(c.id)).length
        };
    }

    // Meilleurs collectionneurs : [{ userId, cards, shiny }]
    top(limit = 10) {
        const marks = ALBUM.map(() => "?").join(", ");
        return this.db
            .prepare(
                `SELECT userId,
                        COUNT(DISTINCT CASE WHEN rtrim(card, '*') IN (${marks}) THEN rtrim(card, '*') END) AS cards,
                        SUM(card LIKE '%*') AS shiny
                 FROM cards GROUP BY userId HAVING cards > 0
                 ORDER BY cards DESC, shiny DESC, userId LIMIT ?`
            )
            .all(...ALBUM, limit);
    }

    dust(userId) {
        return this.db.prepare("SELECT dust FROM card_players WHERE userId = ?").get(userId)?.dust ?? 0;
    }

    freeReady(userId, now = Date.now()) {
        const row = this.db.prepare("SELECT freeDay FROM card_players WHERE userId = ?").get(userId);
        return row?.freeDay !== dayKey(now);
    }

    #addDust(userId, amount) {
        this.db
            .prepare(
                "INSERT INTO card_players (userId, dust) VALUES (?, ?) ON CONFLICT(userId) DO UPDATE SET dust = dust + excluded.dust"
            )
            .run(userId, amount);
    }

    #give(userId, card) {
        this.db
            .prepare(
                "INSERT INTO cards (userId, card, amount) VALUES (?, ?, 1) ON CONFLICT(userId, card) DO UPDATE SET amount = amount + 1"
            )
            .run(userId, card);
    }

    // Carte sortie d'un paquet, fabriquée ou attrapée
    #find(userId, card) {
        this.#give(userId, card);
        this.db.prepare("INSERT OR IGNORE INTO card_found (userId, card) VALUES (?, ?)").run(userId, baseOf(card));
    }

    // Faux si le joueur n'a pas la carte
    #take(userId, card) {
        const { changes } = this.db
            .prepare("UPDATE cards SET amount = amount - 1 WHERE userId = ? AND card = ? AND amount > 0")
            .run(userId, card);
        this.db.prepare("DELETE FROM cards WHERE userId = ? AND card = ? AND amount <= 0").run(userId, card);
        return changes === 1;
    }

    // Récompense les familles tout juste complètes ; renvoie leurs identifiants.
    // Seules les cartes trouvées comptent : sinon les mêmes cartes, passées de
    // joueur en joueur, paieraient la prime à chacun
    #rewardFamilies(userId) {
        const rows = this.db.prepare("SELECT card FROM card_found WHERE userId = ?").all(userId);
        const found = new Set(rows.map((r) => r.card));
        const mark = this.db.prepare("INSERT OR IGNORE INTO card_families (userId, family) VALUES (?, ?)");
        return Object.keys(FAMILIES).filter((family) => {
            if (!CARDS.every((c) => c.family !== family || found.has(c.id))) return false;
            if (!mark.run(userId, family).changes) return false;
            this.users.addMoney(userId, FAMILY_REWARD.money);
            this.users.addXp(userId, FAMILY_REWARD.xp);
            return true;
        });
    }

    // Donne une carte trouvée ; { fresh, families }
    grant(userId, card) {
        return this.db.transaction(() => {
            const fresh = !this.cardsOf(userId).has(card);
            this.#find(userId, card);
            return { fresh, families: this.#rewardFamilies(userId) };
        })();
    }

    // Donne une carte achetée ou rendue : elle ne compte pas comme trouvée
    add(userId, card) {
        this.#give(userId, card);
    }

    // Retire un exemplaire ; faux si le joueur ne l'a pas
    remove(userId, card) {
        return this.#take(userId, card);
    }

    // { status: "ok", cards: [{ id, fresh }], families } | { status: "money" | "wait" }
    open(userId, pack, guildId, now = Date.now(), random = Math.random) {
        if (!Object.hasOwn(PACKS, pack)) throw new Error(`Paquet invalide : ${pack}`);
        return this.db.transaction(() => {
            const { price } = PACKS[pack];
            if (!price) {
                if (!this.freeReady(userId, now)) return { status: "wait" };
                this.db
                    .prepare(
                        "INSERT INTO card_players (userId, freeDay) VALUES (?, ?) ON CONFLICT(userId) DO UPDATE SET freeDay = excluded.freeDay"
                    )
                    .run(userId, dayKey(now));
            } else if (!this.users.takeMoney(userId, price)) return { status: "money" };
            const known = new Set(this.cardsOf(userId).keys());
            const cards = drawPack(pack, this.members(guildId), random, now).map((id) => {
                const fresh = !known.has(id);
                known.add(id);
                this.#find(userId, id);
                return { id, fresh };
            });
            return { status: "ok", cards, families: this.#rewardFamilies(userId) };
        })();
    }

    // Doubles à recycler : { count, dust }
    duplicates(userId) {
        let [count, dust] = [0, 0];
        for (const [id, amount] of this.cardsOf(userId)) {
            count += amount - 1;
            dust += (amount - 1) * RARITIES[rarityOf(id)].dust * (isShiny(id) ? SHINY_DUST : 1);
        }
        return { count, dust };
    }

    // Garde un exemplaire de chaque carte
    recycle(userId) {
        return this.db.transaction(() => {
            const found = this.duplicates(userId);
            if (!found.count) return found;
            this.db.prepare("UPDATE cards SET amount = 1 WHERE userId = ?").run(userId);
            this.#addDust(userId, found.dust);
            return found;
        })();
    }

    // { status: "ok", families } | { status: "invalid" | "owned" | "dust", needed }
    craft(userId, id) {
        const card = CARD_BY_ID.get(id);
        if (!card) return { status: "invalid" };
        const needed = RARITIES[card.rarity].craft;
        return this.db.transaction(() => {
            if (this.basesOf(userId).has(id)) return { status: "owned" };
            const { changes } = this.db
                .prepare("UPDATE card_players SET dust = dust - ? WHERE userId = ? AND dust >= ?")
                .run(needed, userId, needed);
            if (!changes) return { status: "dust", needed };
            this.#find(userId, id);
            return { status: "ok", families: this.#rewardFamilies(userId) };
        })();
    }

    // Échange une carte contre une autre.
    // { status: "ok" | "same" | "unique" | "mine" | "theirs" }
    swap(userId, otherId, mine, theirs) {
        if (userId === otherId || mine === theirs) return { status: "same" };
        if ([mine, theirs].includes(UNIQUE_CARD)) return { status: "unique" };
        return this.db.transaction(() => {
            if (!this.cardsOf(userId).has(mine)) return { status: "mine" };
            if (!this.cardsOf(otherId).has(theirs)) return { status: "theirs" };
            this.#take(userId, mine);
            this.#take(otherId, theirs);
            this.#give(userId, theirs);
            this.#give(otherId, mine);
            return { status: "ok" };
        })();
    }

    // ---------- Vitrine ----------

    setShowcase(userId, cards) {
        this.db.transaction(() => {
            this.db.prepare("DELETE FROM card_showcase WHERE userId = ?").run(userId);
            const add = this.db.prepare("INSERT INTO card_showcase (userId, slot, card) VALUES (?, ?, ?)");
            cards.forEach((card, slot) => add.run(userId, slot, card));
        })();
    }

    // Seulement les cartes que le joueur a encore
    showcase(userId) {
        const owned = this.cardsOf(userId);
        const rows = this.db.prepare("SELECT card FROM card_showcase WHERE userId = ? ORDER BY slot").all(userId);
        return rows.map((r) => r.card).filter((id) => owned.has(id));
    }

    // ---------- Cartes de membres ----------

    members(guildId) {
        if (!guildId) return [];
        const rows = this.db.prepare("SELECT userId FROM card_members WHERE guildId = ?").all(guildId);
        return rows.map((r) => r.userId);
    }

    addMember(guildId, userId) {
        this.db.prepare("INSERT OR IGNORE INTO card_members (guildId, userId) VALUES (?, ?)").run(guildId, userId);
    }

    // Partout, ou seulement sur le serveur qu'il vient de quitter
    removeMember(userId, guildId = null) {
        this.db
            .prepare("DELETE FROM card_members WHERE userId = ? AND (? IS NULL OR guildId = ?)")
            .run(userId, guildId, guildId);
    }

    // Le bot a quitté ce serveur
    removeGuild(guildId) {
        this.db.prepare("DELETE FROM card_members WHERE guildId = ?").run(guildId);
    }

    // Une carte de membre ne se montre que s'il est toujours d'accord, quelque part
    isShown(cardId) {
        const userId = memberOf(cardId);
        if (!userId) return Boolean(cardOf(cardId));
        return Boolean(this.db.prepare("SELECT 1 FROM card_members WHERE userId = ? LIMIT 1").get(userId));
    }

    // Combien de joueurs ont la carte de ce membre
    ownersOf(userId) {
        return this.db.prepare("SELECT COUNT(*) AS n FROM cards WHERE card = ?").get(memberCard(userId)).n;
    }
}

module.exports = { CollectionRepo, migrateCollection };
