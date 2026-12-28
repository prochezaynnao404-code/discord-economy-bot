const { SlashCommandBuilder } = require("discord.js");

const { EPHEMERAL } = require("../utils/helpers");
const { answer, enigmaView } = require("../utils/enigmaPanel");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("enigme")
        .setDescription("…")
        .addStringOption((o) => o.setName("reponse").setDescription("Le mot qui ouvre la porte").setMaxLength(80)),

    async execute(interaction) {
        const value = interaction.options.getString("reponse");
        if (value) return answer(interaction, value);
        return interaction.reply({ ...enigmaView(interaction.client.economy, interaction.user.id), flags: EPHEMERAL });
    }
};
