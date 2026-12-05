const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const wl = require("../utils/welcome");

test("arrivées/départs : réglages par serveur et message par défaut", () => {
    const eco = new Economy(":memory:");
    let c = wl.getConfig(eco, "g1", "arrivee");
    assert.strictEqual(c.channelId, null);
    assert.strictEqual(c.message, wl.KINDS.arrivee.defaultMessage);
    assert.strictEqual(c.image, true);

    wl.setConfig(eco, "g1", "arrivee", { channelId: "c1", message: "Salut {nom}", image: false });
    c = wl.getConfig(eco, "g1", "arrivee");
    assert.deepStrictEqual(c, { channelId: "c1", message: "Salut {nom}", customMessage: true, image: false });
    assert.strictEqual(wl.getConfig(eco, "g2", "arrivee").channelId, null);
    assert.strictEqual(wl.getConfig(eco, "g1", "depart").channelId, null);

    // null = on garde, "" = message par défaut
    wl.setConfig(eco, "g1", "arrivee", { channelId: "c2", message: null, image: null });
    assert.strictEqual(wl.getConfig(eco, "g1", "arrivee").message, "Salut {nom}");
    wl.setConfig(eco, "g1", "arrivee", { message: "" });
    assert.strictEqual(wl.getConfig(eco, "g1", "arrivee").message, wl.KINDS.arrivee.defaultMessage);
    wl.setConfig(eco, "g1", "arrivee", { channelId: "" });
    assert.strictEqual(wl.getConfig(eco, "g1", "arrivee").channelId, null);

    wl.setAutoRole(eco, "g1", "r1");
    assert.strictEqual(wl.getAutoRole(eco, "g1"), "r1");
    wl.setAutoRole(eco, "g1", null);
    assert.strictEqual(wl.getAutoRole(eco, "g1"), null);
});

test("arrivées/départs : variables du message", () => {
    const text = wl.formatMessage("{membre} / {NOM} sur {serveur}\\n{nombre} · {rang}", {
        mention: "<@1>",
        name: "Bob",
        guildName: "Club",
        count: 1
    });
    assert.strictEqual(text, "<@1> / Bob sur Club\n1 · 1er");
    assert.match(wl.formatMessage("{rang}", { mention: "", name: "", guildName: "", count: 42 }), /^42e$/);
});

test("arrivées/départs : carte image", async () => {
    for (const kind of ["arrivee", "depart"]) {
        const card = await wl.welcomeCard({ kind, name: "𝓙𝓸𝓱𝓷", avatarURL: null, guildName: "Club", count: 12 });
        assert.strictEqual(card.name, `${kind}.png`);
        assert.ok(card.attachment.length > 1000);
    }
});
