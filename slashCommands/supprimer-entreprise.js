const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");

const { isBotAdmin } = require("../config");
const { EPHEMERAL, money } = require("../utils/helpers");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("supprimer-entreprise")
        .setDescription("[Propriétaire] Supprimer l'entreprise d'un joueur")
        .setDefaultMemberPermissions(0)
        .addUserOption((o) => o.setName("patron").setDescription("Joueur qui dirige l'entreprise").setRequired(true)),

    async execute(interaction) {
        if (!isBotAdmin(interaction.user.id)) {
            return interaction.reply({
                content: "❌ Seul le propriétaire du bot peut utiliser cette commande.",
                flags: EPHEMERAL
            });
        }

        const economy = interaction.client.economy;
        const owner = interaction.options.getUser("patron");
        const biz = economy.business.getBusinessByOwner(owner.id);
        if (!biz) {
            return interaction.reply({ content: `ℹ️ ${owner.tag} n'a pas d'entreprise.`, flags: EPHEMERAL });
        }

        const { employees, stats, collectable } = economy.business.getBusinessView(biz.id);
        const res = await interaction.reply({
            content:
                `⚠️ Supprimer **${biz.name}** (patron : ${owner.tag}) ?\n` +
                `👥 ${employees.length} employé(s) · 🤖 ${stats.botCount} robot(s) · ` +
                `💰 ${money(collectable)} en attente (perdus) · ${money(biz.totalEarned)} gagnés au total\n` +
                `Les employés sont licenciés ; robots, améliorations et statistiques sont effacés. **Irréversible.**`,
            components: [
                new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId("biz_delete:confirm")
                        .setLabel("Supprimer")
                        .setEmoji("🗑️")
                        .setStyle(ButtonStyle.Danger),
                    new ButtonBuilder()
                        .setCustomId("biz_delete:cancel")
                        .setLabel("Annuler")
                        .setStyle(ButtonStyle.Secondary)
                )
            ],
            flags: EPHEMERAL,
            withResponse: true
        });

        const click = await res.resource.message
            .awaitMessageComponent({ filter: (b) => b.user.id === interaction.user.id, time: 60 * 1000 })
            .catch(() => null);
        if (!click || click.customId === "biz_delete:cancel") {
            const content = click ? "↩️ Suppression annulée." : "⌛ Pas de réponse : suppression annulée.";
            return (
                click ? click.update({ content, components: [] }) : interaction.editReply({ content, components: [] })
            ).catch(() => {});
        }

        // L'entreprise a pu changer pendant la confirmation : on supprime celle du patron à cet instant
        const deleted = economy.business.deleteBusiness(owner.id);
        return click
            .update({
                content: deleted
                    ? `🗑️ **${deleted.biz.name}** (patron : ${owner.tag}) a été supprimée : ` +
                      `${deleted.employees} employé(s) libéré(s), ${deleted.bots} robot(s) effacé(s).`
                    : `ℹ️ ${owner.tag} n'a plus d'entreprise.`,
                components: []
            })
            .catch(() => {});
    }
};
