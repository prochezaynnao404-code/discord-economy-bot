const { SlashCommandBuilder } = require("discord.js");

const { EPHEMERAL } = require("../utils/helpers");
const { abyssView, answer } = require("../utils/abyssPanel");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("abime")
        .setDescription("…")
        .addStringOption((o) => o.setName("reponse").setDescription("Parle").setMaxLength(80)),

    async execute(interaction) {
        const value = interaction.options.getString("reponse");
        if (value) return answer(interaction, value);
        await interaction.deferReply({ flags: EPHEMERAL });
        return interaction.editReply(await abyssView(interaction.client.economy, interaction.user.id));
    }
};
