process.env.PUBLIC_URL = "https://bot.example.com/";

const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { Chess } = require("chess.js");

const { webView, webPlay } = require("../utils/games/chessWeb");
const {
    openChessSession,
    getChessSession,
    submitMove,
    submitAction,
    expireChessSession,
    webChessEnabled
} = require("../utils/chessSessions");
const { mountChessRoutes } = require("../web/chessRoutes");

const players = [
    { id: "a", name: "Alice", isBot: false },
    { id: "b", name: "Bob", isBot: false }
];
const newState = (fen) => ({ chess: new Chess(fen), whiteIndex: 0, turn: 0, result: null, lastMove: null });

test("vue : couleur, coups possibles seulement à son tour", () => {
    const state = newState();
    const white = webView(state, 0, players);
    assert.strictEqual(white.color, "w");
    assert.ok(white.yourTurn);
    assert.strictEqual(white.moves.length, 20);
    assert.strictEqual(white.white, "Alice");

    const black = webView(state, 1, players);
    assert.strictEqual(black.color, "b");
    assert.ok(!black.yourTurn);
    assert.deepStrictEqual(black.moves, []);
    assert.match(black.status, /Alice/);
});

test("coup : refusé hors tour ou illégal, appliqué sinon", () => {
    const state = newState();
    assert.match(webPlay(state, 1, { from: "e7", to: "e5" }).error, /pas ton tour/);
    assert.match(webPlay(state, 0, { from: "e2", to: "e5" }).error, /impossible/);
    const { move } = webPlay(state, 0, { from: "e2", to: "e4" });
    assert.strictEqual(move.san, "e4");
    state.result = { winner: 0, reason: "test" };
    assert.match(webPlay(state, 0, { from: "d2", to: "d4" }).error, /terminée/);
});

test("promotion : pièce demandée, sinon refus", () => {
    const state = newState("8/P6k/8/8/8/8/8/K7 w - - 0 1");
    const view = webView(state, 0, players);
    assert.deepStrictEqual(
        view.moves
            .filter((m) => m.from === "a7")
            .map((m) => m.promotion)
            .sort(),
        ["b", "n", "q", "r"]
    );
    assert.match(webPlay(state, 0, { from: "a7", to: "a8" }).error, /promotion/);
    assert.strictEqual(webPlay(state, 0, { from: "a7", to: "a8", promotion: "n" }).move.san, "a8=N");
});

test("échec : case du roi signalée", () => {
    const state = newState("4k3/8/8/8/8/8/8/4R1K1 b - - 0 1");
    state.turn = 1;
    assert.strictEqual(webView(state, 1, players).check, "e8");
});

test("session : lien secret, coups validés, expiration", () => {
    assert.ok(webChessEnabled());
    const played = [];
    const session = openChessSession({
        userId: "a",
        view: () => ({ ok: 1 }),
        play: (m) => (m.from === "a1" ? { error: "non" } : (played.push(m), { ok: true }))
    });
    assert.match(session.url, /^https:\/\/bot\.example\.com\/echecs\/[\w-]{32}$/);
    assert.strictEqual(submitMove(session.token, { from: "z9", to: "e4" }).status, "invalid");
    assert.strictEqual(submitMove(session.token, { from: "e2", to: "e4", promotion: "k" }).status, "invalid");
    assert.deepStrictEqual(submitMove(session.token, { from: "a1", to: "a2" }), { status: "refused", error: "non" });
    assert.strictEqual(submitMove(session.token, { from: "e2", to: "e4" }).status, "ok");
    assert.deepStrictEqual(played, [{ from: "e2", to: "e4", promotion: undefined }]);
    assert.strictEqual(submitMove("inconnu", { from: "e2", to: "e4" }).status, "expired");

    expireChessSession(session, 0);
    assert.strictEqual(getChessSession(session.token), null);
});

test("routes web : page, police, état, coup et erreurs", async (t) => {
    const app = express();
    mountChessRoutes(app);
    const server = app.listen(0);
    t.after(() => server.close());
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    const state = newState();
    const session = openChessSession({
        userId: "a",
        view: () => webView(state, 0, players),
        play: (m) => {
            const r = webPlay(state, 0, m);
            if (r.error) return r;
            state.turn = 1;
            return { ok: true };
        }
    });
    const api = `${base}/api/echecs/${session.token}`;
    const post = (body, raw = false) =>
        fetch(api, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: raw ? body : JSON.stringify(body)
        });

    const page = await fetch(`${base}/echecs/${session.token}`);
    assert.strictEqual(page.status, 200);
    assert.match(await page.text(), /id="board"/);
    assert.strictEqual((await fetch(`${base}/echecs-pieces.ttf`)).status, 200);

    const info = await (await fetch(api)).json();
    assert.strictEqual(info.moves.length, 20);

    const ok = await post({ from: "e2", to: "e4" });
    assert.strictEqual(ok.status, 200);
    const after = await ok.json();
    assert.strictEqual(after.yourTurn, false);
    assert.deepStrictEqual(after.history, ["e4"]);

    assert.strictEqual((await post({ from: "d2", to: "d4" })).status, 409);
    assert.strictEqual((await post({ from: "x" })).status, 400);
    assert.strictEqual((await post("{pas du json", true)).status, 400);
    assert.strictEqual((await fetch(`${base}/api/echecs/inconnu`)).status, 404);
});

test("spectateur : rien à jouer, côté blancs, nulle annoncée", () => {
    const state = newState();
    state.drawOffer = 1;
    const view = webView(state, null, players);
    assert.ok(view.spectator);
    assert.strictEqual(view.color, "w");
    assert.ok(!view.yourTurn && !view.canDraw);
    assert.deepStrictEqual(view.moves, []);
    assert.match(view.notice, /Bob propose la nulle/);
    assert.match(webPlay(state, null, { from: "e2", to: "e4" }).error, /regardes/);
    // Le joueur à qui on propose la nulle peut l'accepter
    assert.ok(webView(state, 0, players).drawOffered);
    assert.ok(!webView(state, 1, players).drawOffered);
});

test("actions : abandon et nulle transmis, refusés au spectateur", async () => {
    const acts = [];
    const player = openChessSession({
        view: () => ({}),
        play: () => ({ ok: true }),
        act: async (a) => (acts.push(a), { ok: true })
    });
    const viewer = openChessSession({ view: () => ({}), play: () => ({ error: "non" }) });
    assert.strictEqual((await submitAction(player.token, { action: "resign" })).status, "ok");
    assert.strictEqual((await submitAction(player.token, { action: "draw" })).status, "ok");
    assert.strictEqual((await submitAction(player.token, { action: "pirater" })).status, "invalid");
    assert.strictEqual((await submitAction(viewer.token, { action: "resign" })).status, "refused");
    assert.strictEqual((await submitAction("inconnu", { action: "resign" })).status, "expired");
    assert.deepStrictEqual(acts, ["resign", "draw"]);
});
