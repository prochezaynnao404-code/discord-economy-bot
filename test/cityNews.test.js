const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { MONUMENTS } = require("../utils/monument");
const { WEEK_GOAL, nextTarget, addDays, weekEnd } = require("../utils/cityGoals");
const { festivalAt } = require("../utils/festivals");
const { setEventChannel } = require("../utils/randomEvents");
const { syncTitles } = require("../utils/titles");
const { photoCity, openCitySession, cityView } = require("../utils/citySessions");
const { takePhoto } = require("../utils/cityPhoto");
const { announceAlmost, announceGoal, announcePhoto, announceFestivals } = require("../utils/cityNews");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Mercredi 15 avril 2026, midi à Paris (semaine du lundi 13)
const WED = Date.UTC(2026, 3, 15, 10);
const M = 1_000_000;

function setup({ canAttach = true, foundedAt = Date.UTC(2024, 5, 1) } = {}) {
    const eco = new Economy(":memory:");
    const sent = [];
    const guild = { id: "g", createdTimestamp: foundedAt, members: { me: {} }, channels: { cache: new Map() } };
    const channel = {
        guild,
        isTextBased: () => true,
        permissionsFor: () => ({ has: (p) => Array.isArray(p) || canAttach }),
        send: async (payload) => sent.push(payload)
    };
    guild.channels.cache.set("c", channel);
    const client = { guilds: { cache: new Map([["g", guild]]) }, users: { cache: new Map(), fetch: async () => null } };
    setEventChannel(eco, "g", "c");
    return { eco, sent, client, guild, channel };
}
const give = (eco, id, amount, now = WED) => {
    eco.addMoney(id, amount);
    assert.strictEqual(eco.monument.donate(id, amount, now).status, "ok");
};
const textOf = (payload) => JSON.stringify(payload.embeds[0].toJSON());

// ---------- Objectif de la semaine ----------

test("objectif : monte après une réussite, baisse après un échec, dans les limites", () => {
    assert.strictEqual(nextTarget(), WEEK_GOAL.START);
    assert.strictEqual(nextTarget({ target: 100 * M, raised: 100 * M }), 125 * M);
    assert.strictEqual(nextTarget({ target: 100 * M, raised: 99 * M }), 80 * M);
    assert.strictEqual(nextTarget({ target: WEEK_GOAL.MAX, raised: 1e12 }), WEEK_GOAL.MAX);
    assert.strictEqual(nextTarget({ target: WEEK_GOAL.MIN, raised: 0 }), WEEK_GOAL.MIN);
    // Une semaine réussie fait toujours monter l'objectif, même au minimum
    assert.ok(nextTarget({ target: WEEK_GOAL.MIN, raised: WEEK_GOAL.MIN }) > WEEK_GOAL.MIN);
    assert.ok(WEEK_GOAL.REWARD.money <= WEEK_GOAL.MEMBER_MIN, "donner pour la prime ne doit rien rapporter");
});

test("semaine : se termine le lundi à 0 h, heure de Paris", () => {
    assert.strictEqual(addDays("2026-12-31", 1), "2027-01-01");
    assert.strictEqual(weekEnd("2026-04-13"), Date.UTC(2026, 3, 19, 22)); // été
    assert.strictEqual(weekEnd("2026-10-19"), Date.UTC(2026, 9, 25, 23)); // passage à l'heure d'hiver
});

test("objectif réussi : chaque participant reçoit la même prime, une seule fois", () => {
    const { eco } = setup();
    give(eco, "riche", WEEK_GOAL.START);
    give(eco, "petit", WEEK_GOAL.MEMBER_MIN);
    give(eco, "trop-peu", WEEK_GOAL.MEMBER_MIN - 1);
    const goal = eco.cityGoals.current(WED);
    assert.ok(goal.reached);
    assert.strictEqual(eco.getUser("petit").money, 0); // rien avant la fin

    const monday = goal.endsAt + 1;
    for (let i = 0; i < 3; i++) eco.cityGoals.current(monday);
    assert.strictEqual(eco.getUser("riche").money, WEEK_GOAL.REWARD.money);
    assert.strictEqual(eco.getUser("petit").money, WEEK_GOAL.REWARD.money);
    assert.strictEqual(eco.getUser("trop-peu").money, 0);
    const last = eco.cityGoals.previous(monday);
    assert.deepStrictEqual([last.members, last.reached], [2, true]);
    assert.strictEqual(eco.cityGoals.current(monday).raised, 0);
    assert.ok(eco.cityGoals.current(monday).target > WEEK_GOAL.START);
    eco.close();
});

test("objectif raté : aucune prime ; le premier don du lundi clôt bien la semaine d'avant", () => {
    const { eco } = setup();
    give(eco, "a", M);
    const { endsAt, target } = eco.cityGoals.current(WED);
    give(eco, "b", 5_000, endsAt + 1);
    assert.strictEqual(eco.getUser("a").money, 0);
    assert.deepStrictEqual(eco.cityGoals.previous(endsAt + 1), { target, raised: M, members: 1, reached: false });
    assert.strictEqual(eco.cityGoals.current(endsAt + 1).raised, 5_000);
    assert.deepStrictEqual(eco.cityGoals.top(endsAt + 1), [{ userId: "b", amount: 5_000 }]);
    eco.close();
});

test("objectif : le journal de la ville note la réussite une seule fois", () => {
    const { eco } = setup();
    give(eco, "a", WEEK_GOAL.START);
    give(eco, "a", 5_000);
    const lines = eco.cityLife.journal().filter((n) => n.type === "objectif");
    assert.deepStrictEqual(
        lines.map((n) => n.amount),
        [WEEK_GOAL.START]
    );
    eco.close();
});

// ---------- Séries ----------

test("série : un don par jour la prolonge, un jour manqué la casse, le record et le titre restent", () => {
    const { eco } = setup();
    for (let d = 0; d < 3; d++) {
        give(eco, "a", 1_000, WED + d * DAY);
        give(eco, "a", 1_000, WED + d * DAY + HOUR); // deux dons le même jour comptent pour un
    }
    const last = WED + 2 * DAY;
    assert.deepStrictEqual(eco.cityGoals.streak("a", last), { current: 3, best: 3, today: true });
    assert.deepStrictEqual(eco.cityGoals.streak("a", last + DAY), { current: 3, best: 3, today: false });
    assert.strictEqual(eco.cityGoals.streaks(last + DAY).get("a"), 3);
    assert.ok(syncTitles(eco, "a").some((t) => t.id === "bonvoisin"));

    assert.strictEqual(eco.cityGoals.streak("a", last + 2 * DAY).current, 0);
    assert.strictEqual(eco.cityGoals.streaks(last + 2 * DAY).has("a"), false);
    give(eco, "a", 1_000, last + 2 * DAY);
    assert.deepStrictEqual(eco.cityGoals.streak("a", last + 2 * DAY), { current: 1, best: 3, today: true });
    eco.close();
});

test("ville : la page montre l'objectif, la série du joueur et celle des habitants réguliers", () => {
    const { eco, client } = setup();
    for (let d = 0; d < 3; d++) give(eco, "a", 1_000, WED + d * DAY);
    give(eco, "b", 1_000, WED + 2 * DAY);
    const view = cityView(openCitySession({ client, economy: eco, userId: "a" }), WED + 2 * DAY);
    assert.deepStrictEqual([view.week.raised, view.week.mine], [4_000, 3_000]);
    assert.strictEqual(view.streak.current, 3);
    assert.deepStrictEqual(
        view.residents.map((r) => r.streak),
        [3, undefined]
    );
    eco.close();
});

// ---------- Fêtes ----------

test("fêtes : dates, une seule à la fois", () => {
    const at = (y, m, d, h = 12) => festivalAt(Date.UTC(y, m - 1, d, h))?.id;
    assert.strictEqual(at(2026, 10, 24), undefined);
    assert.strictEqual(at(2026, 10, 25), "halloween");
    assert.strictEqual(at(2026, 10, 31, 22), "halloween");
    assert.strictEqual(at(2026, 10, 31, 23), undefined); // 0 h à Paris
    assert.strictEqual(at(2027, 2, 14), "valentin");
    assert.strictEqual(at(2027, 1, 1), "nouvelan");
    assert.strictEqual(at(2026, 7, 14), undefined);
});

test("anniversaire du serveur : 3 jours, à partir de la première année", () => {
    const founded = Date.UTC(2024, 11, 30, 12);
    const on = (y, m, d) => festivalAt(Date.UTC(y, m - 1, d, 12), founded);
    assert.strictEqual(on(2024, 12, 30), null);
    assert.match(on(2025, 12, 30).text, /1 an /);
    assert.strictEqual(on(2026, 12, 30).id, "anniversaire");
    assert.strictEqual(on(2027, 1, 1).id, "nouvelan"); // le Nouvel An passe devant
    // Né un 29 février : fêté le 1er mars les années normales
    const leap = Date.UTC(2024, 1, 29, 12);
    assert.strictEqual(festivalAt(Date.UTC(2026, 1, 28, 12), leap), null);
    assert.strictEqual(festivalAt(Date.UTC(2026, 2, 1, 12), leap).id, "anniversaire");
});

test("ville : l'anniversaire est celui du serveur d'où vient le lien", () => {
    const { eco, client } = setup({ foundedAt: Date.UTC(2024, 3, 15, 12) });
    const view = (guildId) => cityView({ client, economy: eco, userId: "a", guildId }, WED);
    assert.strictEqual(view("g").party.id, "anniversaire");
    assert.strictEqual(view(null).party, null);
    eco.close();
});

// ---------- Annonces ----------

test("presque fini : une annonce à 90 %, une seule, puis de nouveau pour le monument suivant", async () => {
    const { eco, client, sent } = setup();
    const [first, second] = MONUMENTS;
    give(eco, "a", first.goal * 0.89);
    await announceAlmost(client, eco, WED);
    assert.strictEqual(sent.length, 0);
    give(eco, "a", first.goal * 0.02);
    await announceAlmost(client, eco, WED);
    await announceAlmost(client, eco, WED);
    assert.strictEqual(sent.length, 1);
    assert.match(textOf(sent[0]), /91 %/);
    give(eco, "a", first.goal * 0.09 + second.goal * 0.95);
    await announceAlmost(client, eco, WED);
    assert.strictEqual(sent.length, 2);
    eco.close();
});

test("annonce : un échec d'envoi est retenté, sans salon rien ne part", async () => {
    const { eco, client, channel, sent } = setup();
    give(eco, "a", MONUMENTS[0].goal * 0.95);
    const { send } = channel;
    const { error } = console;
    console.error = () => {};
    channel.send = async () => Promise.reject(new Error("panne"));
    await announceAlmost(client, eco, WED);
    console.error = error;
    channel.send = send;
    await announceAlmost(client, eco, WED);
    assert.strictEqual(sent.length, 1);
    setEventChannel(eco, "g", null);
    await announceGoal(client, eco, WED);
    assert.strictEqual(sent.length, 1);
    eco.close();
});

test("lundi : résultat et nouvel objectif à 10 h, une seule fois", async () => {
    const { eco, client, sent } = setup();
    give(eco, "a", WEEK_GOAL.START);
    const midnight = eco.cityGoals.current(WED).endsAt;
    await announceGoal(client, eco, midnight + 9 * HOUR);
    assert.strictEqual(sent.length, 0);
    assert.strictEqual(eco.getUser("a").money, WEEK_GOAL.REWARD.money); // prime déjà versée
    await announceGoal(client, eco, midnight + 10 * HOUR);
    await announceGoal(client, eco, midnight + 11 * HOUR);
    assert.strictEqual(sent.length, 1);
    assert.match(textOf(sent[0]), /Objectif réussi la semaine dernière/);
    assert.deepStrictEqual(sent[0].allowedMentions, { parse: [] });
    eco.close();
});

test("dimanche 18 h : photo et plus gros dons, une seule fois ; sans image si elle échoue", async () => {
    const { eco, client, sent } = setup();
    give(eco, "a", 30_000);
    const sunday = eco.cityGoals.current(WED).endsAt - 6 * HOUR;
    let shots = 0;
    const shoot = async () => Buffer.from([++shots]);
    await announcePhoto(client, eco, sunday - 1, shoot);
    assert.strictEqual(sent.length, 0);
    await announcePhoto(client, eco, sunday, shoot);
    await announcePhoto(client, eco, sunday + HOUR, shoot);
    assert.deepStrictEqual([sent.length, shots, sent[0].files.length], [1, 1, 1]);
    assert.match(textOf(sent[0]), /<@a>/);
    eco.close();

    const other = setup();
    const { error } = console;
    console.error = () => {};
    await announcePhoto(other.client, other.eco, sunday, async () => Promise.reject(new Error("panne")));
    console.error = error;
    assert.deepStrictEqual([other.sent.length, other.sent[0].files], [1, undefined]);
    other.eco.close();
});

test("photo : un envoi refusé est retenté sans redessiner l'image", async () => {
    const { eco, client, channel, sent } = setup();
    const sunday = eco.cityGoals.current(WED).endsAt - 6 * HOUR;
    let shots = 0;
    const shoot = async () => Buffer.from([++shots]);
    const { send } = channel;
    const { error } = console;
    console.error = () => {};
    channel.send = async () => Promise.reject(new Error("panne"));
    for (let i = 0; i < 3; i++) await announcePhoto(client, eco, sunday + i * 60_000, shoot);
    console.error = error;
    channel.send = send;
    await announcePhoto(client, eco, sunday + HOUR, shoot);
    assert.deepStrictEqual([shots, sent.length, sent[0].files.length], [1, 1, 1]);
    eco.close();
});

test("photo : pas d'image dessinée sans la permission d'en envoyer", async () => {
    const { eco, client, sent } = setup({ canAttach: false });
    await announcePhoto(client, eco, eco.cityGoals.current(WED).endsAt - HOUR, () => assert.fail("inutile"));
    assert.strictEqual(sent.length, 1);
    eco.close();
});

test("fête : annoncée une fois le premier jour à 10 h, le Nouvel An a déjà la sienne", async () => {
    const { eco, client, sent } = setup();
    await announceFestivals(client, eco, Date.UTC(2026, 9, 25, 8)); // 9 h à Paris
    assert.strictEqual(sent.length, 0);
    await announceFestivals(client, eco, Date.UTC(2026, 9, 25, 10));
    await announceFestivals(client, eco, Date.UTC(2026, 9, 26, 10));
    await announceFestivals(client, eco, Date.UTC(2027, 0, 1, 12));
    assert.strictEqual(sent.length, 1);
    await announceFestivals(client, eco, Date.UTC(2027, 9, 25, 10)); // l'année suivante
    assert.strictEqual(sent.length, 2);
    eco.close();
});

test("photo : rien de personnel n'est transmis, et l'image est un vrai JPEG", async () => {
    const { eco } = setup();
    give(eco, "123456789", 2 * M);
    const city = photoCity(eco, { id: "halloween", text: "" }, WED);
    assert.ok(!JSON.stringify(city).includes("123456789"));
    const image = await takePhoto(city);
    assert.deepStrictEqual([...image.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    assert.ok(image.length > 50_000 && image.length < 5 * M);
    eco.close();
});
