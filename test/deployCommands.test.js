const test = require("node:test");
const assert = require("node:assert");

const { loadCommandData, commandsHash } = require("../utils/deployCommands");

test("commandes : toutes chargées, dont /boss, /tournoi et /evenements", () => {
    const names = loadCommandData().map((c) => c.name);
    for (const name of ["boss", "tournoi", "evenements", "roue"]) assert.ok(names.includes(name), name);
    assert.strictEqual(new Set(names).size, names.length);
    assert.ok(names.length <= 100, "Discord limite à 100 commandes");
});

test("commandes : l'empreinte change seulement si la liste ou la cible change", () => {
    const cmds = loadCommandData();
    const h = commandsHash(cmds, "app", []);
    assert.strictEqual(commandsHash(loadCommandData(), "app", []), h);
    assert.notStrictEqual(commandsHash(cmds, "app", ["123"]), h);
    assert.notStrictEqual(commandsHash(cmds.slice(1), "app", []), h);
});
