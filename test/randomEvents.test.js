const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const ev = require("../utils/randomEvents");

test("événements : l'anagramme garde les mêmes lettres et change l'ordre", () => {
    for (const word of ev.WORDS) {
        const s = ev.scramble(word);
        assert.notStrictEqual(s, word);
        assert.strictEqual([...s].sort().join(""), [...word].sort().join(""));
    }
});

test("événements : réponse sans accents ni majuscules", () => {
    assert.strictEqual(ev.normalize("  Trésor "), ev.normalize("TRESOR"));
    assert.strictEqual(ev.normalize("château"), ev.normalize("CHATEAU"));
});

test("événements : calcul mental juste et entier", () => {
    for (let i = 0; i < 500; i++) {
        const { text, answer } = ev.makeCalc();
        const js = text.replace("×", "*").replace("÷", "/");
        assert.strictEqual(Function(`return ${js}`)(), answer);
        assert.ok(Number.isInteger(answer) && answer > 0);
    }
});

test("événements : probabilités du coffre", () => {
    assert.strictEqual(ev.chestOutcome(0.05), "piege");
    assert.strictEqual(ev.chestOutcome(0.2), "jackpot");
    assert.strictEqual(ev.chestOutcome(0.9), "coffre");
});

test("événements : serveur actif seulement avec 2 personnes récentes", () => {
    const now = 10_000_000;
    assert.strictEqual(
        ev.isActive(
            [
                { userId: "a", at: now },
                { userId: "a", at: now }
            ],
            now
        ),
        false
    );
    assert.strictEqual(
        ev.isActive(
            [
                { userId: "a", at: now },
                { userId: "b", at: now - 1000 }
            ],
            now
        ),
        true
    );
    assert.strictEqual(
        ev.isActive(
            [
                { userId: "a", at: now },
                { userId: "b", at: now - ev.CONFIG.ACTIVITY_WINDOW - 1 }
            ],
            now
        ),
        false
    );
});

test("événements : délai entre deux événements dans les bornes", () => {
    assert.strictEqual(
        ev.nextDelay(() => 0),
        ev.CONFIG.DELAY_MIN
    );
    assert.strictEqual(
        ev.nextDelay(() => 1),
        ev.CONFIG.DELAY_MAX
    );
});

test("événements : gain, piège plafonné au solde et compteur de victoires", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(eco.rewardEvent("u", 5_000), 5_000);
    assert.strictEqual(eco.rewardEvent("u", -8_000), -5_000);
    const u = eco.getUser("u");
    assert.strictEqual(u.money, 0);
    assert.strictEqual(u.eventWins, 2);
    eco.setSetting("events.channel.g", "123");
    assert.strictEqual(ev.getEventChannel(eco, "g"), "123");
    ev.setEventChannel(eco, "g", null);
    assert.strictEqual(ev.getEventChannel(eco, "g"), null);
    eco.close();
});
