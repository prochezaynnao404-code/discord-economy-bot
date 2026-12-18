const { SlashCommandBuilder } = require("discord.js");

const { isBotAdmin } = require("../config");
const { EPHEMERAL, money } = require("../utils/helpers");

const FROM_LABELS = { poche: "de la poche", banque: "de la banque", tout: "de la poche puis de la banque" };

module.exports = {
    data: new SlashCommandBuilder()
        .setName("retirer-argent")
        .setDescription("[Propriétaire] Enlever de l'argent à un joueur")
        .setDefaultMemberPermissions(0)
        .addUserOption((o) => o.setName("joueur").setDescription("Joueur").setRequired(true))
        .addIntegerOption((o) =>
            o.setName("montant").setDescription("Montant à enlever (vide = tout l'argent visé)").setMinValue(1)
        )
        .addStringOption((o) =>
            o
                .setName("depuis")
                .setDescription("Où prendre l'argent (par défaut : la poche)")
                .addChoices(
                    { name: "Poche", value: "poche" },
                    { name: "Banque", value: "banque" },
                    { name: "Poche puis banque", value: "tout" }
                )
        ),

    async execute(interaction) {
        if (!isBotAdmin(interaction.user.id)) {
            return interaction.reply({
                content: "❌ Seul le propriétaire du bot peut utiliser cette commande.",
                flags: EPHEMERAL
            });
        }

        const user = interaction.options.getUser("joueur");
        const amount = interaction.options.getInteger("montant"); // null = tout
        const from = interaction.options.getString("depuis") ?? "poche";
        if (user.bot) return interaction.reply({ content: "❌ Les bots n'ont pas de compte.", flags: EPHEMERAL });

        const economy = interaction.client.economy;
        const { pocket, bank } = economy.removeMoney(user.id, amount, from);
        const total = pocket + bank;
        if (total === 0) {
            return interaction.reply({
                content: `ℹ️ ${user.tag} n'a pas d'argent ${FROM_LABELS[from]} : rien n'a été retiré.`,
                flags: EPHEMERAL
            });
        }

        const left = economy.getUser(user.id);
        const detail = from === "tout" ? ` (poche ${money(pocket)}, banque ${money(bank)})` : "";
        const short =
            amount !== null && total < amount
                ? `\n⚠️ Il n'avait que ${money(total)} sur les ${money(amount)} demandés.`
                : "";
        return interaction.reply({
            content:
                `✅ ${money(total)} retirés à ${user.tag} ${FROM_LABELS[from]}${detail}.${short}\n` +
                `Il lui reste ${money(left.money)} en poche et ${money(left.bank)} en banque.`,
            flags: EPHEMERAL
        });
    }
};
