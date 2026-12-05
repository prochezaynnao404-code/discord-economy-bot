const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { ITEMS, itemLabel } = require("../utils/items");

module.exports = {
    data: new SlashCommandBuilder().setName("inventory").setDescription("Voir ton inventaire"),

    async execute(interaction) {
        const items = interaction.client.economy.getInventory(interaction.user.id);
        const text =
            items.length === 0
                ? "📦 Inventaire vide."
                : items
                      .map(
                          (i) =>
                              `• ${itemLabel(i.item)} ×${i.amount}` +
                              (ITEMS[i.item] ? `\n└ _${ITEMS[i.item].description}_` : "")
                      )
                      .join("\n") + "\n\n🛒 Revends tes objets aux autres joueurs avec `/marche vendre`.";

        return interaction.reply({
            embeds: [new EmbedBuilder().setTitle("🎒 Inventaire").setColor("Purple").setDescription(text)]
        });
    }
};
