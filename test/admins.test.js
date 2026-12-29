const { test } = require("node:test");
const assert = require("node:assert");

const { OWNER_ID, ADMIN_IDS, isBotAdmin } = require("../config");

test("admins du bot : seul le propriétaire a accès, sauf ajout dans ADMIN_IDS", () => {
    assert.ok(ADMIN_IDS.includes(OWNER_ID));
    assert.ok(isBotAdmin(OWNER_ID));
    if (!process.env.ADMIN_IDS) assert.deepStrictEqual(ADMIN_IDS, [OWNER_ID]);
});

test("admins du bot : un membre quelconque n'a pas accès", () => {
    assert.strictEqual(isBotAdmin("123"), false);
    assert.strictEqual(isBotAdmin(undefined), false);
});
