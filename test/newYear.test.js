const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { migrateNewYear } = require("../utils/db/newYear");
const {
    NEW_YEAR,
    CONFETTI,
    SHOP,
    RESOLUTIONS,
    RESOLUTION_REWARD,
    TOMBOLA,
    drawTombola,
    GIFTS,
    newYearState,
    canToast,
    giftReward,
    toastMoney
} = require("../utils/newYear");
const {
    payResolutions,
    warnMissingChannel,
    announceMidnight,
    announceCountdown,
    finishTombola,
    toastReply
} = require("../utils/newYearParty");
const { BOSSES } = require("../utils/bossRules");
const { syncTitles } = require("../utils/titles");
const ev = require("../utils/randomEvents");

const PLAIN = { roll: 0.99 };
const MIDNIGHT = Date.UTC(2026, 11, 31, 23); // 1er janvier 2027, 0 h à Paris

test("état de la fête selon la date (heure de Paris)", () => {
    const before = newYearState(Date.UTC(2026, 11, 26, 12));
    assert.strictEqual(before.phase, "avant");
    assert.strictEqual(before.edition, 2027);
    assert.strictEqual(newYearState(before.startsAt - 1).phase, "avant");
    assert.strictEqual(newYearState(before.startsAt).day, 1);

    const eve = newYearState(MIDNIGHT - 1);
    assert.deepStrictEqual([eve.edition, eve.day, eve.midnightAt], [2027, 1, MIDNIGHT]);
    const first = newYearState(MIDNIGHT);
    assert.deepStrictEqual([first.edition, first.day], [2027, 2]);

    assert.strictEqual(newYearState(first.endsAt - 1).day, NEW_YEAR.DAYS);
    const after = newYearState(first.endsAt);
    assert.deepStrictEqual([after.phase, after.edition], ["avant", 2028]);
    assert.strictEqual(GIFTS.length, NEW_YEAR.DAYS);
});

test("étrennes : bonus de niveau et grand millésime", () => {
    assert.strictEqual(giftReward(1, { multiplier: 1.5, ...PLAIN }).money, GIFTS[0].money * 1.5);
    const vintage = giftReward(1, { roll: 0 });
    assert.strictEqual(vintage.money, GIFTS[0].money * NEW_YEAR.VINTAGE_MULTIPLIER);
    assert.throws(() => giftReward(0));
    assert.throws(() => giftReward(8));
});

test("étrennes : une fois par jour, bonus et titres à 7/7", () => {
    const eco = new Economy(":memory:");
    assert.ok(eco.newYear.openGift("a", 2027, 1, PLAIN).ok);
    assert.strictEqual(eco.newYear.openGift("a", 2027, 1, PLAIN).ok, false);
    assert.strictEqual(eco.getUser("a").money, GIFTS[0].money);

    let last;
    for (let day = 2; day <= 7; day++) last = eco.newYear.openGift("a", 2027, day, PLAIN);
    assert.ok(last.full);
    assert.strictEqual(last.money, GIFTS[6].money + NEW_YEAR.FULL_BONUS);
    const ids = syncTitles(eco, "a").map((t) => t.id);
    assert.ok(ids.includes("fetard") && ids.includes("grandmillesime"));
    assert.strictEqual(eco.newYear.top(2027)[0].gifts, 7);
    assert.strictEqual(eco.newYear.openGift("a", 2028, 1, PLAIN).ok, true);

    for (let day = 2; day <= 7; day++) last = eco.newYear.openGift("b", 2027, day, PLAIN);
    assert.strictEqual(last.full, false);
    eco.close();
});

test("toast : le 1er janvier seulement, une fois par personne", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(canToast(2027, MIDNIGHT - 1), false);
    assert.match(toastReply(eco, "a", 2027, MIDNIGHT - 1), /1er janvier/);
    assert.match(toastReply(eco, "a", 2026, MIDNIGHT), /1er janvier/);
    assert.strictEqual(eco.getUser("a").money, 0);
    assert.match(toastReply(eco, "a", 2027, MIDNIGHT), /Santé/);
    assert.match(toastReply(eco, "a", 2027, MIDNIGHT), /déjà trinqué/);
    assert.strictEqual(eco.getUser("a").money, toastMoney(2027));
    assert.ok(eco.hasTitle("a", "minuit"));
    eco.close();
});

test("annonce de minuit : une fois par serveur, réessayée après un échec", async () => {
    const eco = new Economy(":memory:");
    const sent = [];
    let broken = true;
    const guild = { id: "g", members: { me: {} }, channels: { cache: new Map() } };
    guild.channels.cache.set("c", {
        guild,
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async (payload) => {
            if (broken) throw new Error("Discord indisponible");
            sent.push(payload);
        }
    });
    const client = { guilds: { cache: new Map([["g", guild]]) } };

    broken = false;
    await announceMidnight(client, eco, MIDNIGHT); // pas de salon configuré
    ev.setEventChannel(eco, "g", "c");
    await announceMidnight(client, eco, MIDNIGHT - 1); // trop tôt
    assert.strictEqual(sent.length, 0);

    broken = true;
    await announceMidnight(client, eco, MIDNIGHT);
    broken = false;
    await announceMidnight(client, eco, MIDNIGHT + 60_000);
    await announceMidnight(client, eco, MIDNIGHT + 120_000);
    assert.strictEqual(sent.length, 1);
    assert.match(sent[0].content, /@here/);
    eco.close();
});

function fakeClient(sent) {
    const guild = { id: "g", members: { me: {} }, channels: { cache: new Map() } };
    guild.channels.cache.set("c", {
        guild,
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async (payload) => sent.push(payload)
    });
    return { guilds: { cache: new Map([["g", guild]]) } };
}

test("salon manquant : le propriétaire est prévenu une fois, dans les 5 jours", async () => {
    const eco = new Economy(":memory:");
    const dms = [];
    const client = fakeClient([]);
    const guild = client.guilds.cache.get("g");
    guild.name = "Mon serveur";
    guild.fetchOwner = async () => ({ send: async (text) => dms.push(text) });
    const { startsAt } = newYearState(Date.UTC(2026, 11, 1));

    await warnMissingChannel(client, eco, Date.UTC(2026, 11, 1)); // trop tôt
    await warnMissingChannel(client, eco, MIDNIGHT); // trop tard
    assert.strictEqual(dms.length, 0);
    ev.setEventChannel(eco, "g", "c");
    await warnMissingChannel(client, eco, startsAt - 1); // salon réglé
    assert.strictEqual(dms.length, 0);
    ev.setEventChannel(eco, "g", null);
    await warnMissingChannel(client, eco, startsAt - 1);
    await warnMissingChannel(client, eco, startsAt + 1);
    assert.strictEqual(dms.length, 1);
    assert.match(dms[0], /evenements salon/);
    eco.close();
});

test("compte à rebours : une fois, dans les 10 dernières minutes", async () => {
    const eco = new Economy(":memory:");
    ev.setEventChannel(eco, "g", "c");
    const sent = [];
    const client = fakeClient(sent);
    await announceCountdown(client, eco, MIDNIGHT - NEW_YEAR.COUNTDOWN - 1);
    assert.strictEqual(sent.length, 0);
    await announceCountdown(client, eco, MIDNIGHT - 60_000);
    await announceCountdown(client, eco, MIDNIGHT - 30_000);
    await announceCountdown(client, eco, MIDNIGHT);
    assert.strictEqual(sent.length, 1);
    eco.close();
});

test("confettis : gagnés, dépensés, jamais à découvert, propres à l'édition", () => {
    const eco = new Economy(":memory:");
    const now = 1_000;
    assert.strictEqual(eco.newYear.buy("a", 2027, "surprise", now).status, "confetti");
    eco.newYear.openGift("a", 2027, 1, PLAIN);
    eco.newYear.toast("a", 2027);
    assert.strictEqual(eco.newYear.confetti("a", 2027), CONFETTI.gift + CONFETTI.toast);
    assert.strictEqual(eco.newYear.confetti("a", 2028), 0);

    const before = eco.getUser("a").money;
    const bag = eco.newYear.buy("a", 2027, "surprise", now);
    assert.strictEqual(eco.getUser("a").money, before + bag.money);
    assert.strictEqual(eco.newYear.confetti("a", 2027), CONFETTI.gift + CONFETTI.toast - SHOP.surprise.price);

    eco.newYear.addConfetti("a", 2027, 200);
    assert.strictEqual(eco.newYear.buy("a", 2027, "xp", now).status, "ok");
    assert.strictEqual(eco.boosts.total("a", "xp", now), 0.5);
    const left = eco.newYear.confetti("a", 2027);
    assert.strictEqual(eco.newYear.buy("a", 2027, "xp", now).status, "boost"); // rien n'est débité
    assert.strictEqual(eco.newYear.confetti("a", 2027), left);
    eco.close();
});

test("résolutions : une à la fois, comptées depuis le choix, payées une fois", () => {
    const eco = new Economy(":memory:");
    for (let i = 0; i < 200; i++) eco.recordMessage("a", 0);
    assert.strictEqual(eco.newYear.takeResolution("a", 2027, "bavard"), "ok");
    assert.strictEqual(eco.newYear.takeResolution("a", 2027, "vocal"), "active");
    assert.strictEqual(eco.newYear.resolutions("a", 2027)[0].current, 0);
    assert.strictEqual(eco.newYear.claimResolution("a", 2027), null);

    for (let i = 0; i < RESOLUTIONS.bavard.goal; i++) eco.recordMessage("a", 0);
    assert.strictEqual(eco.newYear.claimResolution("a", 2027).key, "bavard");
    assert.strictEqual(eco.newYear.claimResolution("a", 2027), null);
    assert.strictEqual(eco.getUser("a").money, RESOLUTION_REWARD.money);
    assert.strictEqual(eco.newYear.takeResolution("a", 2027, "bavard"), "taken");

    assert.strictEqual(eco.newYear.takeResolution("a", 2027, "vocal"), "ok");
    eco.addVoiceTime("a", RESOLUTIONS.vocal.goal * 60);
    assert.strictEqual(eco.newYear.claimResolution("a", 2027).key, "vocal");
    eco.close();
});

test("résolutions : payées automatiquement, même tenues juste avant la fin", async () => {
    const eco = new Economy(":memory:");
    const dms = [];
    const client = {
        users: {
            fetch: async (id) => ({
                send: async (text) => {
                    if (id === "ferme") throw new Error("MP fermés");
                    dms.push([id, text]);
                }
            })
        }
    };
    const { endsAt } = newYearState(MIDNIGHT);
    const work = (id) => {
        for (let i = 0; i < RESOLUTIONS.bosseur.goal; i++) eco.recordWork(id, 0);
    };
    for (const id of ["a", "ferme", "tard"]) eco.newYear.takeResolution(id, 2027, "bosseur");

    await payResolutions(client, eco, MIDNIGHT);
    assert.strictEqual(dms.length, 0);
    work("a");
    work("ferme");
    await payResolutions(client, eco, MIDNIGHT);
    await payResolutions(client, eco, MIDNIGHT + 60_000);
    assert.strictEqual(eco.getUser("a").money, RESOLUTION_REWARD.money);
    assert.strictEqual(eco.getUser("ferme").money, RESOLUTION_REWARD.money);
    assert.deepStrictEqual(
        dms.map(([id]) => id),
        ["a"]
    );

    work("tard");
    await payResolutions(client, eco, endsAt);
    assert.strictEqual(eco.getUser("tard").money, RESOLUTION_REWARD.money);

    // Édition close : plus rien n'est payé ensuite
    eco.newYear.takeResolution("b", 2027, "bosseur");
    work("b");
    await payResolutions(client, eco, endsAt + 60_000);
    assert.strictEqual(eco.getUser("b").money, 0);
    eco.close();
});

test("tombola : achat limité, tirage pondéré, payé et annoncé une seule fois", async () => {
    const entries = [
        { userId: "a", tickets: 1 },
        { userId: "b", tickets: 3 }
    ];
    assert.deepStrictEqual(
        [0, 0.24, 0.25, 0.99].map((roll) => drawTombola(entries, roll)),
        ["a", "a", "b", "b"]
    );

    const eco = new Economy(":memory:");
    const sent = [];
    const client = fakeClient(sent);
    ev.setEventChannel(eco, "g", "c");
    assert.strictEqual(eco.newYear.buyTickets("a", 2027, 1), "money");
    eco.addMoney("a", 10 * TOMBOLA.PRICE);
    assert.strictEqual(eco.newYear.buyTickets("a", 2027, 10), "ok");
    assert.strictEqual(eco.newYear.buyTickets("a", 2027, TOMBOLA.MAX_TICKETS), "max");
    assert.strictEqual(eco.getUser("a").money, 0);

    const { endsAt } = newYearState(MIDNIGHT);
    await finishTombola(client, eco, endsAt - 1);
    assert.strictEqual(eco.newYear.getDraw(2027), null);
    await finishTombola(client, eco, endsAt);
    await finishTombola(client, eco, endsAt + 60_000);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(eco.getUser("a").money, TOMBOLA.BASE_POT + 10 * TOMBOLA.PRICE);
    assert.ok(syncTitles(eco, "a").some((t) => t.id === "veinard"));
    eco.close();
});

test("titres de Noël : gardés par ceux qui ont ouvert assez de cases", () => {
    const eco = new Economy(":memory:");
    const insert = eco.db.prepare(
        "INSERT INTO advent_doors (userId, year, day, money, xp, openedAt) VALUES ('a', 2026, ?, 0, 0, 0)"
    );
    for (let day = 1; day <= 12; day++) insert.run(day);
    const ids = syncTitles(eco, "a").map((t) => t.id);
    assert.ok(ids.includes("lutin") && !ids.includes("perenoel"));
    assert.ok(eco.equipTitle("a", "lutin"));
    eco.close();
});

test("feu d'artifice : tiré au hasard seulement pendant la fête", () => {
    assert.ok(ev.availableTypes(MIDNIGHT).includes("artifice"));
    assert.ok(!ev.availableTypes(Date.UTC(2027, 5, 1)).includes("artifice"));
    assert.ok(ev.TYPES.artifice);
});

test("migration : un ancien boss de Noël encore en vie est remplacé", () => {
    const eco = new Economy(":memory:");
    const { id } = eco.boss.spawn({
        guildId: "g",
        channelId: "c",
        bossKey: "pere_noel",
        hp: 100,
        reward: 0,
        spawnedBy: "a",
        duration: 1000
    });
    migrateNewYear(eco.db);
    assert.ok(BOSSES[eco.boss.get(id).bossKey]);
    eco.close();
});
