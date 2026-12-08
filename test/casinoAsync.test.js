const test = require("node:test");
const assert = require("node:assert");

const c = require("../utils/casino");
const sync = require("../utils/casinoRender");
const render = require("../utils/casinoRenderAsync");
const { Economy } = require("../utils/db");

test.after(() => render.closeRenderWorker());

test("casino : les animations faites dans le fil séparé sont identiques", async () => {
    const a = await render.wheelAnimation(c.WHEEL_SEGMENTS, 3);
    const b = sync.wheelAnimation(c.WHEEL_SEGMENTS, 3);
    assert.strictEqual(a.name, b.name);
    assert.strictEqual(a.duration, b.duration);
    assert.ok(a.attachment.attachment.equals(b.attachment.attachment));
});

test("casino : le bot reste réactif pendant qu'une animation se prépare", async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    await Promise.all([render.wheelAnimation(c.WHEEL_SEGMENTS, 1), render.coinAnimation("pile")]);
    clearInterval(timer);
    assert.ok(ticks > 5, `la boucle d'événements a été bloquée (${ticks} ticks)`);
});

test("casino : plusieurs animations en parallèle (blackjack, course)", async () => {
    const game = {
        bet: 100,
        player: [
            { rank: "A", suit: "♠" },
            { rank: "K", suit: "♥" }
        ],
        dealer: [
            { rank: "9", suit: "♦" },
            { rank: "7", suit: "♣" }
        ]
    };
    const race = c.planRace();
    const [deal, horses] = await Promise.all([
        render.dealAnimation(
            game,
            [{ hand: "player", index: 0 }],
            { dealerLabel: "?", playerLabel: "21" },
            { hideHole: true }
        ),
        render.raceAnimation(c.HORSES, race.frames, c.RACE_LENGTH, 0)
    ]);
    assert.ok(deal.attachment.attachment.length > 0 && deal.duration > 0);
    assert.ok(horses.attachment.attachment.length > 0);
});

function fakeInteraction(economy, { deferFails = false } = {}) {
    return {
        client: { economy },
        user: { id: "joueur" },
        replies: [],
        async reply(p) {
            this.replies.push(p);
        },
        async deferReply() {
            if (deferFails) throw Object.assign(new Error("Unknown interaction"), { code: 10062 });
        }
    };
}

test("casino : la mise est rendue si Discord refuse la réponse", async () => {
    const eco = new Economy(":memory:");
    eco.addMoney("joueur", 1_000);
    await assert.rejects(() => c.placeBet(fakeInteraction(eco, { deferFails: true }), 400, { defer: true }), /Unknown/);
    assert.strictEqual(eco.getUser("joueur").money, 1_000);

    assert.strictEqual(await c.placeBet(fakeInteraction(eco), 400, { defer: true }), true);
    assert.strictEqual(eco.getUser("joueur").money, 600);

    const poor = fakeInteraction(eco);
    assert.strictEqual(await c.placeBet(poor, 5_000), false);
    assert.strictEqual(eco.getUser("joueur").money, 600);
    assert.match(poor.replies[0].content, /Pas assez/);
    eco.close();
});
