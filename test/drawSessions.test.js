process.env.PUBLIC_URL = "https://bot.example.com/";

const test = require("node:test");
const assert = require("node:assert");
const express = require("express");

const { blankPixels, createCanvasState, serialize, replacePixels } = require("../utils/drawing");
const { openSession, getSession, submitPixels, closeSession, webDrawingEnabled } = require("../utils/drawSessions");
const { mountDrawRoutes } = require("../web/drawRoutes");

const red = (i) => blankPixels().slice(0, i) + "4" + blankPixels().slice(i + 1);

function sessionFor(state, extra = {}) {
    const received = [];
    const session = openSession({
        userId: "u1",
        title: "Atelier",
        pixels: () => serialize(state),
        onChange: (p) => {
            received.push(p);
            replacePixels(state, p);
        },
        ...extra
    });
    return { session, received };
}

test("session : lien secret sur l'adresse publique, dessins reçus, expiration", () => {
    assert.ok(webDrawingEnabled());
    const state = createCanvasState();
    const { session, received } = sessionFor(state, { ttl: 1000 });
    assert.match(session.url, /^https:\/\/bot\.example\.com\/dessin\/[\w-]{32}$/);

    const t0 = Date.now();
    assert.strictEqual(submitPixels(session.token, "pas un dessin", t0), "invalid");
    assert.strictEqual(submitPixels(session.token, red(0), t0), "ok");
    assert.strictEqual(serialize(state), red(0));
    assert.strictEqual(state.history.length, 1); // annulable depuis Discord
    assert.strictEqual(submitPixels(session.token, red(0), t0), "ok"); // identique : pas de rappel
    assert.strictEqual(received.length, 1);

    // Chaque envoi prolonge la session ; sans activité, elle expire
    assert.strictEqual(submitPixels(session.token, red(1), t0 + 900), "ok");
    assert.ok(getSession(session.token, t0 + 1800));
    assert.strictEqual(submitPixels(session.token, red(2), t0 + 2000), "expired");
    assert.strictEqual(getSession(session.token), null);
});

test("session fermée ou jeton inconnu : refusés", () => {
    const { session } = sessionFor(createCanvasState());
    closeSession(session);
    assert.strictEqual(submitPixels(session.token, red(0)), "expired");
    assert.strictEqual(submitPixels("inconnu", red(0)), "expired");
    assert.strictEqual(getSession(undefined), null);
    closeSession(null); // sans effet
});

test("routes web : page, état, envoi et erreurs", async (t) => {
    const app = express();
    mountDrawRoutes(app);
    const server = app.listen(0);
    t.after(() => server.close());
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    const state = createCanvasState();
    const { session } = sessionFor(state);
    const api = `${base}/api/dessin/${session.token}`;
    const post = (body, raw = false) =>
        fetch(api, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: raw ? body : JSON.stringify(body)
        });

    const page = await fetch(`${base}/dessin/${session.token}`);
    assert.strictEqual(page.status, 200);
    assert.match(page.headers.get("content-type"), /text\/html/);
    assert.match(await page.text(), /<canvas id="canvas"/);

    const info = await (await fetch(api)).json();
    assert.strictEqual(info.title, "Atelier");
    assert.strictEqual(info.size, 16);
    assert.strictEqual(info.palette.length, 16);
    assert.strictEqual(info.pixels, blankPixels());

    const ok = await post({ pixels: red(5) });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(serialize(state), red(5));

    assert.strictEqual((await post({ pixels: "zz" })).status, 400);
    assert.strictEqual((await post("{pas du json", true)).status, 400);
    assert.strictEqual((await post({ pixels: "0".repeat(10_000) })).status, 400); // trop gros
    assert.strictEqual(serialize(state), red(5)); // rien n'a changé

    assert.strictEqual((await fetch(`${base}/api/dessin/inconnu`)).status, 404);
    closeSession(session);
    assert.strictEqual((await post({ pixels: red(6) })).status, 404);
});
