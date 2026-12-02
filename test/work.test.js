const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const {
    WORK,
    GRADES,
    gradeFor,
    normalize,
    scramble,
    makeChallenge,
    checkAnswer,
    isFast,
    workPay,
    careerBar
} = require("../utils/work");

test("gradeFor : paliers et prochain grade", () => {
    assert.strictEqual(gradeFor(0).name, "Stagiaire");
    assert.strictEqual(gradeFor(9).name, "Stagiaire");
    assert.strictEqual(gradeFor(10).name, "Employé");
    assert.strictEqual(gradeFor(10).next.name, "Confirmé");
    const top = gradeFor(10_000);
    assert.strictEqual(top.index, GRADES.length - 1);
    assert.strictEqual(top.next, null);
});

test("les grades sont triés et les bonus croissants", () => {
    for (let i = 1; i < GRADES.length; i++) {
        assert.ok(GRADES[i].shifts > GRADES[i - 1].shifts);
        assert.ok(GRADES[i].bonus > GRADES[i - 1].bonus);
    }
});

test("normalize et checkAnswer ignorent accents, casse et espaces", () => {
    assert.strictEqual(normalize(" Dictée "), "DICTEE");
    const c = { kind: "copy", answer: "ENQUETE", time: 12_000 };
    assert.ok(checkAnswer(c, "enquête"));
    assert.ok(!checkAnswer(c, "enquet"));
});

test("scramble mélange sans rendre le mot identique", () => {
    for (let i = 0; i < 50; i++) {
        const mixed = scramble("CUISINE");
        assert.notStrictEqual(mixed, "CUISINE");
        assert.deepStrictEqual([...mixed].sort(), [..."CUISINE"].sort());
    }
});

test("makeChallenge : la bonne réponse est toujours proposée au calcul", () => {
    for (let i = 0; i < 300; i++) {
        const c = makeChallenge();
        assert.ok(["copy", "anagram", "math"].includes(c.kind));
        assert.ok(c.time > 0 && c.answer);
        if (c.kind === "math") {
            assert.strictEqual(c.choices.length, 4);
            assert.strictEqual(new Set(c.choices).size, 4);
            assert.ok(c.choices.includes(c.answer));
            const [a, op, b] = c.prompt.match(/\*\*(.+)\*\*/)[1].split(" ");
            const expected = op === "+" ? +a + +b : op === "-" ? a - b : a * b;
            assert.strictEqual(String(expected), c.answer);
        }
    }
});

test("isFast et workPay", () => {
    const c = { time: 10_000 };
    assert.ok(isFast(c, 10_000 * WORK.FAST_RATIO));
    assert.ok(!isFast(c, 10_000 * WORK.FAST_RATIO + 1));
    assert.ok(!isFast(c, Infinity));
    assert.strictEqual(workPay(1000), 1000);
    assert.strictEqual(workPay(1000, { businessBonus: 0.2, gradeBonus: 0.3, fast: true }), 1700);
});

test("careerBar affiche la progression et le grade max", () => {
    assert.match(careerBar(5), /5\/10 → .* Employé/);
    assert.match(careerBar(1000), /grade maximum/);
});

test("recordWork verse le salaire et compte les services", () => {
    const eco = new Economy(":memory:");
    assert.strictEqual(eco.recordWork("a", 500), 1);
    assert.strictEqual(eco.recordWork("a", 300), 2);
    const u = eco.getUser("a");
    assert.strictEqual(u.money, 800);
    assert.strictEqual(u.workShifts, 2);
    assert.strictEqual(u.workEarned, 800);
});

test("shortenCooldown réduit l'attente sans jamais l'allonger", () => {
    const eco = new Economy(":memory:");
    const hour = 3_600_000;
    assert.strictEqual(eco.tryCooldown("a", "lastWork", hour, 10 * hour), 0);
    eco.shortenCooldown("a", "lastWork", hour, 15 * 60_000, 10 * hour);
    assert.strictEqual(eco.tryCooldown("a", "lastWork", hour, 10 * hour), 15 * 60_000);
    // Demander plus d'attente qu'il n'en reste ne change rien
    eco.shortenCooldown("a", "lastWork", hour, 2 * hour, 10 * hour);
    assert.strictEqual(eco.tryCooldown("a", "lastWork", hour, 10 * hour), 15 * 60_000);
    assert.throws(() => eco.shortenCooldown("a", "money", hour, 0));
});
