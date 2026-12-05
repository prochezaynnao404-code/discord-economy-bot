const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const { LOAN, maxLoan, loanDebt } = require("../utils/loans");

const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;
const pct = (x) => `${Math.round(x * 100)} %`;

function loanEmbed(loan, max, now = Date.now()) {
    const embed = new EmbedBuilder().setTitle("🏦 Prêt bancaire");
    if (!loan) {
        return embed
            .setColor("Blurple")
            .setDescription(
                `Tu n'as aucun prêt en cours. Tu peux emprunter jusqu'à **${money(max)}** (${money(LOAN.PER_LEVEL)} par niveau).\n\n` +
                    `• Intérêts : **${pct(LOAN.RATE)}**, à rembourser sous **${LOAN.TERM / 86_400_000} jours**\n` +
                    `• En retard : pénalité de ${pct(LOAN.PENALTY)}, puis la banque **saisit ta poche et ton compte** ` +
                    "jusqu'au remboursement complet\n\n`/pret emprunter` pour commencer."
            );
    }
    const late = loan.dueAt <= now;
    return embed
        .setColor(late ? "Red" : "Gold")
        .setDescription(
            `**Reste à rembourser : ${money(loan.debt)}**\n` +
                `Emprunté : ${money(loan.principal)} ${ts(loan.takenAt)} · déjà remboursé : ${money(loan.repaid)}\n` +
                (late
                    ? `⚠️ **En retard** depuis ${ts(loan.dueAt)} : tout ce que tu gagnes est saisi` +
                      (loan.seized ? ` (${money(loan.seized)} saisis pour l'instant)` : "") +
                      "."
                    : `⏳ Échéance ${ts(loan.dueAt, "F")} (${ts(loan.dueAt)})`) +
                "\n\nRembourse avec `/pret rembourser` (depuis ta poche)."
        );
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("pret")
        .setDescription("Emprunter à la banque, avec intérêts")
        .addSubcommand((s) => s.setName("voir").setDescription("Voir ton prêt et combien tu peux emprunter"))
        .addSubcommand((s) =>
            s
                .setName("emprunter")
                .setDescription(
                    `Emprunter (+${pct(LOAN.RATE)} d'intérêts, ${LOAN.TERM / 86_400_000} jours pour rembourser)`
                )
                .addIntegerOption((o) =>
                    o
                        .setName("montant")
                        .setDescription("Montant à emprunter")
                        .setRequired(true)
                        .setMinValue(LOAN.MIN)
                        .setMaxValue(LOAN.MAX)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("rembourser")
                .setDescription("Rembourser ton prêt depuis ta poche")
                .addIntegerOption((o) =>
                    o.setName("montant").setDescription("Montant (vide = le plus possible)").setMinValue(1)
                )
        ),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const userId = interaction.user.id;
        const sub = interaction.options.getSubcommand();
        const max = maxLoan(economy.getUser(userId).level);

        if (sub === "voir") {
            return interaction.reply({ embeds: [loanEmbed(economy.loans.getLoan(userId), max)], flags: EPHEMERAL });
        }

        if (sub === "emprunter") {
            const amount = interaction.options.getInteger("montant");
            const result = economy.loans.borrow(userId, amount);
            const errors = {
                active: "❌ Tu as déjà un prêt en cours : rembourse-le d'abord (`/pret voir`).",
                invalid: `❌ Montant minimum : ${money(LOAN.MIN)}.`,
                max: `❌ À ton niveau, tu peux emprunter au maximum **${money(result.max)}**.`
            };
            if (errors[result.status]) return interaction.reply({ content: errors[result.status], flags: EPHEMERAL });
            return interaction.reply({
                content:
                    `🏦 La banque te prête **${money(amount)}**. Tu devras rembourser **${money(loanDebt(amount))}** ` +
                    `avant ${ts(result.loan.dueAt, "F")}.\n⚠️ Passé ce délai : pénalité et saisie automatique de ton argent.`,
                flags: EPHEMERAL
            });
        }

        if (sub === "rembourser") {
            const result = economy.loans.repay(userId, interaction.options.getInteger("montant"));
            if (result.status === "none") {
                return interaction.reply({ content: "✅ Tu n'as aucun prêt à rembourser.", flags: EPHEMERAL });
            }
            if (result.status === "money") {
                return interaction.reply({ content: "❌ Tu n'as pas d'argent en poche.", flags: EPHEMERAL });
            }
            return interaction.reply({
                content: result.cleared
                    ? `✅ **${money(result.paid)}** remboursés : ton prêt est soldé !`
                    : `💸 **${money(result.paid)}** remboursés. Reste : **${money(result.debt)}**.`,
                flags: EPHEMERAL
            });
        }
    }
};
