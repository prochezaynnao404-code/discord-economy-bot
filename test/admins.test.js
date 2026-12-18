const { test } = require("node:test");
const assert = require("node:assert");

const { OWNER_ID, ADMIN_IDS, isBotAdmin } = require("../config");

test("admins du bot : le propriétaire et les admins ajoutés ont accès", () => {
    assert.ok(ADMIN_IDS.includes(OWNER_ID));
    assert.ok(isBotAdmin(OWNER_ID));
    assert.ok(isBotAdmin("1058823504532869160"));
});

test("admins du bot : un membre quelconque n'a pas accès", () => {
    assert.strictEqual(isBotAdmin("123"), false);
    assert.strictEqual(isBotAdmin(undefined), false);
});
