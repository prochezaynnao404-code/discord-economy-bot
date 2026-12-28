const test = require("node:test");
const assert = require("node:assert");
const express = require("express");

const { Economy } = require("../utils/db");
const web = require("../utils/citySessions");
const { AVATAR_PARTS, avatarStyle } = require("../utils/avatar");
const { EVERY, GONE_AFTER } = require("../utils/cityWalk");
const { mountCityRoutes } = require("../web/cityRoutes");
const { buildCity } = require("../web/city3d/scene");
const { layout, shoreline, PITCH, COLS, LOTS } = require("../web/city3d/plan");
const { createGround } = require("../web/city3d/ground");
const { PIECES, createPeople } = require("../web/city3d/people");
const { Mesh } = require("../web/city3d/mesh");

function setup() {
    const eco = new Economy(":memory:");
    const users = new Map(["a", "b"].map((id) => [id, { username: `joueur-${id}` }]));
    const client = { users: { cache: users, fetch: async () => null }, channels: { fetch: async () => null } };
    const [a, b] = ["a", "b"].map((userId) => web.openCitySession({ client, economy: eco, userId }));
    return { eco, a: a.token, b: b.token };
}

test("promenade : chacun voit les autres, jamais lui-même ni d'identifiant Discord", () => {
    const { eco, a, b } = setup();
    const now = Date.now();
    const go = (token, body, at = now) => web.submitWalk(token, body, at);
    assert.deepStrictEqual(go(a, { x: 1.23456, y: 2, dir: 0 }), { status: "ok", people: [], every: EVERY.alone });
    const seen = go(b, {});
    assert.strictEqual(seen.every, EVERY.watching);
    const [p] = seen.people;
    assert.deepStrictEqual(
        { ...p, id: 0 },
        {
            ...{ id: 0, name: "joueur-a", x: 1.235, y: 2, dir: 0 },
            style: avatarStyle(eco.avatar.get("a"))
        }
    );
    assert.strictEqual(typeof p.id, "number");
    go(a, { x: 1, y: 2, dir: 0, emote: "👋" });
    assert.strictEqual(go(b, {}).people[0].emote, "👋");
    assert.strictEqual(go(b, {}, now + 5_000).people[0].emote, undefined);
    assert.strictEqual(go(b, {}).people[0].id, p.id);
    assert.deepStrictEqual(go(b, {}, now + GONE_AFTER + 1).people, []);
    go(a, { x: 1, y: 2, dir: 0 });
    go(a, { leave: true });
    assert.deepStrictEqual(go(b, {}), { status: "ok", people: [], every: EVERY.empty });
    eco.close();
});

test("promenade : positions et gestes invalides refusés", () => {
    const { eco, a } = setup();
    const bad = [
        { x: "1", y: 0, dir: 0 },
        { x: NaN, y: 0, dir: 0 },
        { x: 1e9, y: 0, dir: 0 },
        { x: 1 },
        { x: null, y: 0, dir: 0 },
        { x: 0, y: 0, dir: 0, emote: "<b>" }
    ];
    for (const body of bad) assert.strictEqual(web.submitWalk(a, body).status, "invalid", JSON.stringify(body));
    assert.strictEqual(web.submitWalk("inconnu", {}).status, "expired");
    eco.close();
});

test("personnage : tenue gratuite, achetée une fois, refusée sans argent", () => {
    const { eco, a } = setup();
    const choose = (part, item) => web.submitAvatar(a, { part, item });
    assert.strictEqual(choose("shirt", "rouge").status, "ok");
    assert.strictEqual(choose("hat", "couronne").status, "refused");
    assert.strictEqual(choose("hat", "constructor").status, "invalid");
    assert.strictEqual(choose("__proto__", "bleu").status, "invalid");
    assert.strictEqual(web.submitAvatar(a, undefined).status, "invalid");
    const { price } = AVATAR_PARTS.hat.items.bonnet;
    eco.addMoney("a", price);
    assert.match(choose("hat", "bonnet").message, /acheté/);
    choose("hat", "aucun");
    assert.strictEqual(choose("hat", "bonnet").status, "ok");
    assert.strictEqual(eco.getUser("a").money, 0);
    const { avatar } = web.cityView(web.getCitySession(a));
    assert.strictEqual(avatar.style.hat, "bonnet");
    assert.strictEqual(avatar.style.shirt, AVATAR_PARTS.shirt.items.rouge.color);
    assert.deepStrictEqual(
        avatar.shop.map((s) => s.items.filter((i) => i.active).length),
        [1, 1, 1, 1, 1]
    );
    eco.close();
});

test("personnage : chaque chapeau a son dessin", () => {
    for (const id of Object.keys(AVATAR_PARTS.hat.items)) {
        if (id !== "aucun") assert.ok(Object.hasOwn(PIECES, "hat" + id), id);
    }
    for (const draw of Object.values(PIECES)) {
        const m = new Mesh();
        draw(m);
        assert.ok(m.finish().index.length > 0);
    }
});

// Ville avec des bâtiments partout
function town() {
    const kinds = ["fontaine", "stade", "tour", "jardins", "statue", "spatioport"];
    const state = {
        monuments: kinds.map((kind, index) => ({
            ...{ kind: undefined, index, goal: 100, raised: 100, name: kind },
            state: index < 5 ? "done" : "planned"
        })),
        residents: Array.from({ length: 20 }, () => ({ tier: 2 })),
        firms: Array.from({ length: 6 }, () => ({ tier: 3, color: null })),
        party: null
    };
    const data = { state, ...layout(state), PITCH, COLS, LOTS, shoreline, season: "ete" };
    return { data, plots: buildCity(data).plots };
}

test("marche : on contourne les bâtiments et on ne quitte jamais l'île", () => {
    const { data, plots } = town();
    const ground = createGround(data, plots);
    const walls = plots.filter((p) => !p.open);
    assert.ok(walls.length < plots.length); // un terrain vide se traverse
    const inWall = (x, y) => walls.some((p) => x > p.x && x < p.x + p.s && y > p.y && y < p.y + p.s);
    const starts = plots.map((p) => ground.nearest(p.x + p.s / 2, p.y + p.s + 0.1));
    const people = createPeople();
    for (let i = 0; i < starts.length; i++) {
        const target = starts[(i * 7 + 3) % starts.length];
        people.enter(starts[i], avatarStyle({}));
        people.goTo(ground, target);
        for (let k = 0; k < 2500; k++) {
            people.update(ground, 0, 0.03);
            assert.ok(!inWall(people.me.x, people.me.y));
        }
        const left = Math.hypot(people.me.x - target[0], people.me.y - target[1]);
        assert.ok(left < 0.05, `trajet ${i} : il reste ${left}`);
    }
    // Clavier tout droit vers la mer : arrêté au rivage
    people.steer(0, 1);
    for (let k = 0; k < 2000; k++) people.update(ground, 1, 0.05);
    assert.ok(ground.free(people.me.x, people.me.y));
});

test("promeneurs : le clavier suit la caméra, les autres avancent en douceur", () => {
    const { data, plots } = town();
    const ground = createGround(data, plots);
    const people = createPeople();
    const at = ground.nearest(3.5, 1.5);
    people.enter(at, avatarStyle({ hat: "bonnet" }));
    people.steer(0, 1); // la caméra est au nord (+y) : avancer va vers −y
    const { items } = people.update(ground, Math.PI / 2, 0.05);
    assert.ok(people.me.y < at[1] && Math.abs(people.me.x - at[0]) < 1e-6);
    assert.deepStrictEqual([items.avatarLeg.length, items.hatbonnet.length], [2, 1]);

    const other = (x) => [{ id: 7, x, y: 1.5, dir: 0, style: avatarStyle({}) }];
    people.setOthers(other(3.5));
    people.setOthers(other(3.9));
    const { heads } = people.update(ground, 0, 0.05);
    const { at: head } = heads.find((h) => h.id === 7);
    assert.ok(head[0] > 3.5 && head[0] < 3.7);
    people.setOthers([]);
    assert.strictEqual(people.update(ground, 0, 0.05).heads.length, 1);
});

test("routes : promenade et tenue", async () => {
    const { eco, a } = setup();
    const app = express();
    mountCityRoutes(app);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const post = (token, path, body) =>
        fetch(`http://127.0.0.1:${server.address().port}/api/ville/${token}/${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
    try {
        const res = await post(a, "promenade", { x: 1, y: 1, dir: 0 });
        assert.deepStrictEqual(await res.json(), { people: [], every: EVERY.alone });
        assert.strictEqual((await post(a, "promenade", { x: "a" })).status, 400);
        assert.strictEqual((await post("inconnu", "promenade", {})).status, 404);
        const dressed = await (await post(a, "tenue", { part: "shirt", item: "vert" })).json();
        assert.strictEqual(dressed.state.avatar.style.shirt, AVATAR_PARTS.shirt.items.vert.color);
    } finally {
        server.close();
        eco.close();
    }
});
