const { Events } = require("discord.js");

/*
==================================================
PRÊTS DE LA BANQUE
- Un seul prêt à la fois, montant maximum selon le niveau
- Intérêts fixes à l'emprunt ; à rembourser avant l'échéance
- Les intérêts remboursés sont détruits (l'argent prêté, lui, revient à la banque)
- Échéance dépassée : pénalité unique, puis saisie automatique de la poche
  puis de la banque (toutes les minutes) jusqu'à remboursement complet
==================================================
*/

const DAY = 24 * 60 * 60 * 1000;

const LOAN = {
    RATE: 0.1, // +10 % d'intérêts
    TERM: 7 * DAY,
    PENALTY: 0.1, // +10 % de la dette restante en cas de retard
    MIN: 1_000,
    PER_LEVEL: 20_000, // montant maximum : 20 000 $ par niveau
    MAX: 1_000_000
};

const maxLoan = (level) => Math.min(LOAN.MAX, Math.max(LOAN.MIN, level * LOAN.PER_LEVEL));
const loanDebt = (amount) => amount + Math.ceil(amount * LOAN.RATE);

async function runLoanCollection(client, economy, now = Date.now()) {
    const events = economy.loans.collectOverdue(now);
    for (const e of events) {
        const lines = [];
        if (e.penalty) {
            lines.push(
                `⚠️ Ton prêt a dépassé son échéance : pénalité de **${e.penalty.toLocaleString("fr-FR")} $**. ` +
                    "La banque saisit maintenant ton argent jusqu'au remboursement complet."
            );
        }
        if (e.cleared)
            lines.push("✅ Ta dette est entièrement remboursée grâce aux saisies. La banque te refait confiance.");
        if (!lines.length) continue;
        const user = await client.users.fetch(e.userId).catch(() => null);
        await user?.send(lines.join("\n")).catch(() => {});
    }
    return events;
}

function startLoanCollector(client, economy) {
    let running = false;
    const check = async () => {
        if (running) return;
        running = true;
        try {
            await runLoanCollection(client, economy);
        } catch (err) {
            console.error("❌ Erreur saisies des prêts :", err);
        } finally {
            running = false;
        }
    };
    client.once(Events.ClientReady, check);
    setInterval(() => client.isReady() && check(), 60 * 1000).unref();
}

module.exports = { LOAN, maxLoan, loanDebt, runLoanCollection, startLoanCollector };
