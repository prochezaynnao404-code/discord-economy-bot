const test = require("node:test");
const assert = require("node:assert");

const { connect, waitForDiscord, isConfigError, CRASH_DELAY, MAX_WAIT } = require("../utils/connect");
const { startAuctions } = require("../utils/auction");

const cut = () => Object.assign(new Error("socket disconnected"), { code: "ECONNRESET" });

function setup({ failures = 0, loginError = null } = {}) {
    const [waits, logins] = [[], []];
    let left = failures;
    const client = {
        rest: {
            get: async () => {
                if (left-- > 0) throw cut();
                return { url: "wss://gateway.discord.gg" };
            }
        },
        login: async (token) => {
            logins.push(token);
            if (loginError) throw loginError;
        }
    };
    const options = { wait: async (ms) => waits.push(ms), log: () => {}, error: () => {} };
    return { client, options, waits, logins };
}

test("connexion : immédiate quand Discord répond", async () => {
    const { client, options, waits, logins } = setup();
    assert.equal(await connect(client, "t", options), true);
    assert.deepEqual(waits, []);
    assert.deepEqual(logins, ["t"]);
});

test("connexion : attend la fin d'une coupure, sans se connecter avant", async () => {
    const { client, options, waits, logins } = setup({ failures: 3 });
    assert.equal(await connect(client, "t", options), true);
    assert.deepEqual(waits, [5000, 10000, 20000]);
    assert.equal(logins.length, 1);
});

test("connexion : l'attente entre deux essais est plafonnée", async () => {
    const { client, options, waits } = setup({ failures: 10 });
    assert.equal(await waitForDiscord(client, options), 11);
    assert.equal(Math.max(...waits), MAX_WAIT);
});

test("connexion : coupure pendant la connexion, arrêt retardé pour être relancé", async () => {
    const { client, options, waits, logins } = setup({ loginError: cut() });
    assert.equal(await connect(client, "t", options), false);
    assert.deepEqual(waits, [CRASH_DELAY]);
    assert.equal(logins.length, 1);
});

test("connexion : mauvais token, arrêt immédiat", async () => {
    const { client, options, waits } = setup({
        loginError: Object.assign(new Error("An invalid token was provided."), { code: "TokenInvalid" })
    });
    assert.equal(await connect(client, "t", options), false);
    assert.deepEqual(waits, []);
});

test("connexion : distingue un mauvais réglage d'une coupure", () => {
    assert.equal(isConfigError({ code: "TokenInvalid" }), true);
    assert.equal(isConfigError(new Error("Used disallowed intents")), true);
    assert.equal(isConfigError(cut()), false);
    // Erreurs du websocket sans code
    assert.equal(isConfigError(new Error("Opening handshake has timed out")), false);
    assert.equal(isConfigError(new Error("Unexpected server response: 503")), false);
});

test("tâches programmées : rien ne part tant que le bot est hors ligne", (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    let [ready, runs] = [false, 0];
    const client = { once: () => {}, isReady: () => ready };
    const economy = { auction: { settleDue: () => (runs++, []) } };
    startAuctions(client, economy);
    t.mock.timers.tick(5 * 60 * 1000);
    assert.equal(runs, 0);
    ready = true;
    t.mock.timers.tick(60 * 1000);
    assert.equal(runs, 1);
});
