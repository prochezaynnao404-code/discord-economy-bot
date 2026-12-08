const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const boss = require("../utils/boss");
const web = require("../utils/bossSessions");

const fakeClient = { users: { cache: new Map(), fetch: async () => null }, channels: { fetch: async () => null } };

function setup(hp = 1_000_000) {
    const eco = new Economy(":memory:");
    const { id } = eco.boss.spawn(
        {
            guildId: "g",
            channelId: "c",
            bossKey: "dragon",
            hp,
            reward: 10_000,
            spawnedBy: "admin",
            duration: 60 * 60 * 1000
        },
        Date.now()
    );
    return { eco, id };
}

test("arène : limite de clics (réserve puis cadence)", () => {
    const t0 = 1_000_000;
    assert.strictEqual(boss.takeClicks("lim", 100, t0), boss.CONFIG.CLICK_BURST);
    assert.strictEqual(boss.takeClicks("lim", 100, t0), 0);
    assert.strictEqual(boss.takeClicks("lim", 100, t0 + 1000), boss.CONFIG.CLICK_RATE);
});

test("arène : un paquet de clics inflige les dégâts et coûte l'endurance", () => {
    const { eco, id } = setup();
    const now = Date.now();
    const r = boss.strikeMany(eco, id, "p1", 10, now);
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(r.accepted, 10);
    assert.ok(r.dealt >= 10 * 10 - r.misses * 10);
    assert.strictEqual(eco.boss.getGear("p1", now).stamina, 90);
    assert.strictEqual(eco.boss.getHit(id, "p1").hits, 10);
    eco.close();
});

test("arène : session, état et actions de la page", async () => {
    const { eco, id } = setup(50);
    const session = web.openBossSession({ client: fakeClient, economy: eco, userId: "p1", guildId: "g" });
    assert.strictEqual(web.openBossSession({ client: fakeClient, economy: eco, userId: "p1", guildId: "g" }), session);
    assert.ok(session.url.endsWith(`/arene/${session.token}`));

    const view = web.bossView(session);
    assert.strictEqual(view.fight.hp, 50);
    assert.strictEqual(view.stamina.value, 100);
    assert.strictEqual(view.stats.perClick, 10);
    assert.strictEqual(view.upgrades.length, 4);
    assert.strictEqual(view.upgrades[0].affordable, false);

    assert.strictEqual((await web.submitBossAction("inconnu", { type: "click", clicks: 1 })).status, "expired");
    assert.strictEqual((await web.submitBossAction(session.token, { type: "click", clicks: 0 })).status, "invalid");
    assert.strictEqual((await web.submitBossAction(session.token, { type: "click", clicks: 999 })).status, "invalid");
    assert.strictEqual((await web.submitBossAction(session.token, { type: "hack" })).status, "invalid");

    // 50 PV : quelques clics suffisent à le tuer (les dégâts au-delà sont ignorés)
    const r = await web.submitBossAction(session.token, { type: "click", clicks: 10 });
    assert.strictEqual(r.status, "ok");
    assert.ok(r.hit.killed);
    assert.strictEqual(eco.boss.get(id).status, "vaincu");
    assert.strictEqual(eco.boss.get(id).paid, 1); // récompenses versées tout de suite
    assert.strictEqual(eco.getUser("p1").money, 10_000);
    assert.strictEqual(web.bossView(session).fight, null);

    const again = await web.submitBossAction(session.token, { type: "click", clicks: 1 });
    assert.strictEqual(again.status, "refused");

    // Amélioration depuis la page
    const up = await web.submitBossAction(session.token, { type: "upgrade", key: "arme" });
    assert.strictEqual(up.status, "ok");
    assert.strictEqual(web.bossView(session).stats.perClick, 12);
    assert.strictEqual(
        (await web.submitBossAction(session.token, { type: "upgrade", key: "__proto__" })).status,
        "invalid"
    );
    eco.close();
});
