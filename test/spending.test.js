const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { AUCTION, LOTS, TROPHY, lotInfo, minimumBid, auctionDue } = require("../utils/auction");
const { MONUMENTS, MONUMENT, monumentAt, activeBonus, lifetimeBonus } = require("../utils/monument");
const { BACKGROUNDS, STYLE } = require("../utils/cosmetics");
const { TITLE_BY_ID, syncTitles } = require("../utils/titles");
const { renderThemePreview, renderProfile } = require("../utils/profileRender");

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 16, 12); // mercredi 16 décembre 2026, 13 h à Paris

// ---------- Monument ----------

test("monument : les dons avancent le chantier, le surplus passe au suivant", () => {
    const eco = new Economy(":memory:");
    const first = MONUMENTS[0].goal;
    eco.addMoney("a", first + 1000);
    assert.strictEqual(eco.monument.donate("a", 10).status, "min");
    assert.strictEqual(eco.monument.donate("b", 5000).status, "money");

    const r = eco.monument.donate("a", first + 1000, T0);
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(r.completed.length, 1);
    assert.strictEqual(r.completed[0].topDonor, "a");
    const s = eco.monument.status(T0);
    assert.strictEqual(s.monument.index, 1);
    assert.strictEqual(s.raised, 1000);
    assert.strictEqual(eco.getUser("a").money, 0); // argent détruit
    assert.strictEqual(eco.getUser("a").donated, first + 1000);
    assert.strictEqual(eco.monument.architectCount("a"), 1);
});

test("monument : bonus de 7 jours, cumulé et plafonné", () => {
    const now = T0;
    assert.strictEqual(activeBonus([], now).total, 0);
    const b = activeBonus(
        [
            { index: 0, completedAt: now - DAY },
            { index: 1, completedAt: now - 2 * DAY },
            { index: 2, completedAt: now - 8 * DAY } // expiré
        ],
        now
    );
    assert.strictEqual(b.total, MONUMENTS[0].bonus + MONUMENTS[1].bonus);
    assert.strictEqual(b.until, now - DAY + MONUMENT.BONUS_DURATION);
    const many = Array.from({ length: 10 }, (_, i) => ({ index: i, completedAt: now }));
    assert.strictEqual(activeBonus(many, now).total, MONUMENT.BONUS_MAX);
    // Après la liste : des Merveilles de plus en plus chères
    const w1 = monumentAt(MONUMENTS.length);
    assert.ok(w1.goal > MONUMENTS.at(-1).goal);
    assert.ok(monumentAt(MONUMENTS.length + 1).goal > w1.goal);
});

test("monument : un prix qui baisse termine le chantier déjà payé, sans perdre le surplus", () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", 1_000);
    eco.monument.donate("a", 1_000, T0);
    // Comme si l'ancien prix avait été plus élevé
    eco.db.prepare("UPDATE monument_state SET raised = ?").run(MONUMENTS[0].goal + 5_000);
    eco.db.prepare("UPDATE monument_donations SET amount = ?").run(MONUMENTS[0].goal + 5_000);
    eco.monument.settle(T0);
    eco.monument.settle(T0);
    const s = eco.monument.status(T0);
    assert.strictEqual(s.monument.index, 1);
    assert.strictEqual(s.raised, 5_000);
    assert.strictEqual(eco.monument.completed()[0].topDonor, "a");
    // Le surplus reste au nom du donateur (à l'arrondi près)
    const carried = eco.monument.topDonors(1)[0];
    assert.strictEqual(carried.userId, "a");
    assert.ok(Math.abs(carried.amount - 5_000) <= 1);
    assert.ok(eco.monument.topDonors(0)[0].amount >= MONUMENTS[0].goal);
    eco.close();
});

test("monument : bonus à vie pour ceux qui ont vraiment participé", () => {
    const eco = new Economy(":memory:");
    const give = (id, amount) => {
        eco.addMoney(id, amount);
        eco.monument.donate(id, amount, T0);
    };
    const goal = MONUMENTS[0].goal;
    const needed = goal * MONUMENT.LIFETIME_SHARE;
    give("petit", needed - 1);
    give("juste", needed);
    assert.strictEqual(eco.monument.bonusFor("juste", T0).lifetime, 0); // pas encore terminé
    assert.deepStrictEqual(eco.monument.lifetimeProgress("petit"), { given: needed - 1, needed });
    give("gros", goal);
    const later = T0 + 30 * DAY; // le bonus de 7 jours est passé
    assert.strictEqual(eco.monument.bonusFor("petit", later).total, 0);
    assert.strictEqual(eco.monument.bonusFor("juste", later).total, MONUMENT.LIFETIME_STEP);
    assert.strictEqual(eco.monument.bonusFor("juste", T0).total, MONUMENTS[0].bonus + MONUMENT.LIFETIME_STEP);
    const all = Array.from({ length: 30 }, (_, index) => ({ index, amount: Number.MAX_SAFE_INTEGER }));
    assert.strictEqual(lifetimeBonus(all), MONUMENT.LIFETIME_MAX);
    eco.close();
});

test("monument : titres des donateurs", () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", MONUMENTS[0].goal);
    eco.monument.donate("a", MONUMENTS[0].goal, T0);
    const ids = syncTitles(eco, "a").map((t) => t.id);
    assert.ok(ids.includes("mecene"));
    assert.ok(ids.includes("architecte"));
});

// ---------- Enchères ----------

test("enchères : fin le dimanche à 20 h (Paris) et mise minimale", () => {
    const due = auctionDue(T0);
    const d = new Date(due);
    assert.strictEqual(d.getUTCDay(), 0);
    assert.strictEqual(d.getUTCHours(), 19); // 20 h à Paris en hiver
    assert.ok(due > T0 && due - T0 < 7 * DAY);
    assert.strictEqual(minimumBid(0), AUCTION.START_PRICE);
    assert.strictEqual(minimumBid(1_000_000), 1_100_000); // +100 000 minimum
    assert.strictEqual(minimumBid(10_000_000), 10_500_000); // +5 %
});

test("enchères : surenchère, remboursement en banque, règlement du lot", () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", 5_000_000);
    eco.addMoney("b", 5_000_000);
    const auction = eco.auction.current(T0);
    assert.strictEqual(auction.lot, LOTS[0].id);

    assert.strictEqual(eco.auction.bid("a", 500_000, T0).status, "low");
    assert.strictEqual(eco.auction.bid("a", 1_000_000, T0).status, "ok");
    assert.strictEqual(eco.auction.bid("a", 2_000_000, T0).status, "top");
    assert.strictEqual(eco.auction.bid("b", 1_050_000, T0).status, "low");
    const r = eco.auction.bid("b", 1_100_000, T0);
    assert.strictEqual(r.status, "ok");
    assert.deepStrictEqual(r.refunded, { userId: "a", amount: 1_000_000 });
    assert.strictEqual(eco.getUser("a").money, 4_000_000);
    assert.strictEqual(eco.getUser("a").bank, 1_000_000);
    assert.strictEqual(eco.getUser("b").money, 3_900_000);
    assert.strictEqual(eco.auction.bid("c", 9_000_000, T0).status, "money");

    // Pas encore fini
    assert.deepStrictEqual(eco.auction.settleDue(T0), []);
    const settled = eco.auction.settleDue(auction.endsAt);
    assert.deepStrictEqual(settled, [{ id: auction.id, lot: LOTS[0].id, winner: "b", price: 1_100_000 }]);
    assert.ok(eco.hasTitle("b", LOTS[0].ref));
    assert.strictEqual(eco.getUser("b").auctionsWon, 1);
    assert.ok(syncTitles(eco, "b").some((t) => t.id === "adjuge"));

    // Semaine suivante : lot suivant
    const next = eco.auction.current(auction.endsAt + 1000);
    assert.strictEqual(next.lot, LOTS[1].id);
    assert.ok(next.dueAt > auction.dueAt);
});

test("enchères : une mise de dernière minute prolonge, un lot invendu revient", () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", 5_000_000);
    const auction = eco.auction.current(T0);
    const late = auction.endsAt - 60 * 1000;
    const r = eco.auction.bid("a", 1_000_000, late);
    assert.strictEqual(r.auction.endsAt, late + AUCTION.SNIPE_WINDOW);
    assert.strictEqual(eco.auction.current(auction.endsAt + 1000).id, auction.id); // toujours ouverte

    // Une enchère sans mise : le même lot est remis en vente
    const eco2 = new Economy(":memory:");
    const a2 = eco2.auction.current(T0);
    assert.strictEqual(eco2.auction.current(a2.endsAt), null); // terminée, pas encore réglée
    assert.deepStrictEqual(eco2.auction.settleDue(a2.endsAt)[0].winner, null);
    assert.strictEqual(eco2.auction.current(a2.endsAt + 1000).lot, a2.lot);
});

test("enchères : fond exclusif accordé, trophée quand tout est parti", () => {
    const eco = new Economy(":memory:");
    let now = T0;
    eco.addMoney("a", 1_000_000_000);
    for (const lot of [...LOTS, TROPHY]) {
        const a = eco.auction.current(now);
        assert.strictEqual(a.lot, lot.id);
        eco.auction.bid("a", AUCTION.START_PRICE, now);
        eco.auction.settleDue(a.endsAt);
        now = a.endsAt + 1000;
    }
    assert.strictEqual(eco.auction.current(now).lot, TROPHY.id); // trophée à chaque fois
    assert.ok(eco.cosmetics.owns("a", "background", "cosmos"));
    assert.strictEqual(eco.getUser("a").auctionsWon, LOTS.length + 1);
    for (const lot of LOTS) {
        assert.ok(lotInfo(lot.id).name);
        if (lot.kind === "title") assert.ok(TITLE_BY_ID[lot.ref].auction, lot.ref);
        else assert.ok(BACKGROUNDS[lot.ref].auction, lot.ref);
    }
});

// ---------- Personnalisation ----------

test("style : acheter, équiper ; les fonds d'enchères ne s'achètent pas", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(eco.cosmetics.buy("a", "background", "nuit"), "money");
    eco.addMoney("a", BACKGROUNDS.nuit.price + STYLE.COLOR_PRICE);
    assert.strictEqual(eco.cosmetics.equip("a", "background", "nuit"), false);
    assert.strictEqual(eco.cosmetics.buy("a", "background", "nuit"), "ok");
    assert.strictEqual(eco.cosmetics.buy("a", "background", "nuit"), "owned");
    assert.strictEqual(eco.cosmetics.buy("a", "background", "cosmos"), "unknown");
    assert.strictEqual(eco.cosmetics.buy("a", "color", "rubis"), "ok");
    assert.strictEqual(eco.getUser("a").money, 0);
    assert.ok(eco.cosmetics.equip("a", "background", "nuit"));
    assert.ok(eco.cosmetics.equip("a", "color", "rubis"));
    const style = eco.cosmetics.getStyle("a");
    assert.strictEqual(style.background.name, "Nuit étoilée");
    assert.strictEqual(style.color.name, "Rubis");
    assert.ok(eco.cosmetics.equip("a", "background", null));
    assert.strictEqual(eco.cosmetics.getStyle("a").background, null);
});

test("style : location de rôle (prolongation, plafond, remboursement, échéance)", () => {
    const eco = new Economy(":memory:");
    eco.addMoney("a", 10 * STYLE.ROLE_WEEK_PRICE);
    assert.strictEqual(eco.cosmetics.rentRole("g", "a", "rubis", "r1", 5, T0).status, "max");
    const r = eco.cosmetics.rentRole("g", "a", "rubis", "r1", 2, T0);
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(r.rental.expiresAt, T0 + 2 * STYLE.ROLE_WEEK);
    // Changer de couleur ajoute du temps au temps restant
    const r2 = eco.cosmetics.rentRole("g", "a", "saphir", "r2", 1, T0 + DAY);
    assert.strictEqual(r2.rental.expiresAt, T0 + 3 * STYLE.ROLE_WEEK);
    assert.strictEqual(r2.previous.roleId, "r1");
    assert.strictEqual(eco.cosmetics.rentRole("g", "a", "saphir", "r2", 2, T0 + DAY).status, "max");
    // Échec côté Discord : remboursé et location précédente rétablie
    eco.cosmetics.refundRole("g", "a", 1, r2.previous);
    assert.strictEqual(eco.cosmetics.getRental("g", "a").roleId, "r1");
    assert.strictEqual(eco.getUser("a").money, 8 * STYLE.ROLE_WEEK_PRICE);
    assert.strictEqual(eco.cosmetics.expiredRentals(T0 + 2 * STYLE.ROLE_WEEK).length, 1);
    eco.cosmetics.endRental("g", "a");
    assert.strictEqual(eco.cosmetics.getRental("g", "a"), null);
});

test("rendus : aperçu de fond et profil avec un fond acheté", async () => {
    for (const theme of [null, ...Object.values(BACKGROUNDS)]) {
        const png = await renderThemePreview(theme, "#e0115f", "Test");
        assert.ok(png.length > 1000);
    }
    const png = await renderProfile({
        username: "test",
        displayName: "Test",
        avatarUrl: null,
        accent: "#2f6fed",
        theme: BACKGROUNDS.diamant,
        level: 3,
        xp: 10,
        xpMax: 100,
        rank: 1,
        money: 1,
        bank: 2,
        messages: 3,
        voiceSeconds: 4,
        dailyStreak: 1,
        dailyMax: 10,
        joinedAt: null,
        memberDays: 1,
        badges: [],
        title: null,
        business: null
    });
    assert.ok(png.length > 1000);
});
