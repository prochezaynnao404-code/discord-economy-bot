const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const { LOAN, maxLoan, loanDebt } = require("../utils/loans");

test("prêt : plafond selon le niveau, intérêts, remboursement", () => {
    const eco = new Economy(":memory:");
    const max = maxLoan(eco.getUser("a").level);
    assert.strictEqual(eco.loans.borrow("a", max + 1, 0).status, "max");
    assert.strictEqual(eco.loans.borrow("a", 10, 0).status, "invalid");
    const r = eco.loans.borrow("a", 10_000, 0);
    assert.strictEqual(r.status, "ok");
    assert.strictEqual(r.loan.debt, loanDebt(10_000));
    assert.strictEqual(loanDebt(10_000), 10_000 + 10_000 * LOAN.RATE);
    assert.strictEqual(eco.getUser("a").money, 10_000);
    assert.strictEqual(eco.loans.borrow("a", 1000, 0).status, "active");

    const part = eco.loans.repay("a", 4000);
    assert.deepStrictEqual(part, { status: "ok", paid: 4000, debt: loanDebt(10_000) - 4000, cleared: false });
    // Pas assez en poche : on rembourse ce qu'on a
    const rest = eco.loans.repay("a");
    assert.strictEqual(rest.paid, 6000);
    assert.strictEqual(rest.cleared, false);
    assert.strictEqual(eco.loans.repay("a").status, "money");
    eco.addMoney("a", 5000);
    assert.strictEqual(eco.loans.repay("a").cleared, true);
    assert.strictEqual(eco.getUser("a").money, 5000 - (loanDebt(10_000) - 10_000));
    assert.strictEqual(eco.loans.getLoan("a"), null);
    assert.strictEqual(eco.loans.repay("a").status, "none");
});

test("prêt en retard : pénalité une fois, puis saisie de la poche et de la banque", () => {
    const eco = new Economy(":memory:");
    eco.loans.borrow("a", 10_000, 0);
    eco.removeMoney("a", null, "tout"); // il a tout dépensé
    assert.deepStrictEqual(eco.loans.collectOverdue(LOAN.TERM - 1), []);

    const debt = loanDebt(10_000);
    const penalty = Math.ceil(debt * LOAN.PENALTY);
    let [e] = eco.loans.collectOverdue(LOAN.TERM);
    assert.deepStrictEqual(e, { userId: "a", penalty, seized: 0, debt: debt + penalty, cleared: false });
    // Pas de seconde pénalité
    assert.deepStrictEqual(eco.loans.collectOverdue(LOAN.TERM + 1), []);

    eco.addMoney("a", 3000);
    eco.addMoney("a", 2000);
    eco.deposit("a", 2000);
    [e] = eco.loans.collectOverdue(LOAN.TERM + 2);
    assert.strictEqual(e.seized, 5000);
    assert.strictEqual(eco.getUser("a").money + eco.getUser("a").bank, 0);
    assert.strictEqual(eco.loans.getLoan("a").seized, 5000);

    eco.addMoney("a", 1_000_000);
    [e] = eco.loans.collectOverdue(LOAN.TERM + 3);
    assert.strictEqual(e.cleared, true);
    assert.strictEqual(eco.getUser("a").money, 1_000_000 - (debt + penalty - 5000));
});
