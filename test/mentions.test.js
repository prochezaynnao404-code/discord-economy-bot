const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const mentions = require("../utils/mentions");

test("mentions : @here par défaut, réglable par serveur et par type", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(mentions.getPing(eco, "boss", "g1"), "here");
    mentions.setPing(eco, "boss", "g1", "everyone");
    mentions.setPing(eco, "events", "g1", "aucun");
    assert.strictEqual(mentions.getPing(eco, "boss", "g1"), "everyone");
    assert.strictEqual(mentions.getPing(eco, "events", "g1"), "aucun");
    assert.strictEqual(mentions.getPing(eco, "boss", "g2"), "here");
    assert.throws(() => mentions.setPing(eco, "boss", "g1", "role"));
});

test("mentions : contenu et mentions autorisées", () => {
    assert.deepStrictEqual(mentions.pingPayload("here", "Boss !"), {
        content: "@here Boss !",
        allowedMentions: { parse: ["everyone"] }
    });
    assert.deepStrictEqual(mentions.pingPayload("everyone"), {
        content: "@everyone",
        allowedMentions: { parse: ["everyone"] }
    });
    assert.deepStrictEqual(mentions.pingPayload("aucun", "Boss !"), {
        content: "Boss !",
        allowedMentions: { parse: [] }
    });
});
