const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL } = require("../utils/helpers");
const { EFFECTS } = require("../utils/db/boosts");
const { boostLine, EXPLAIN } = require("./boost");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("mesboosts")
        .setDescription("Voir tes boosts actifs (argent, XP, dégâts, chance, usine)")
        .addUserOption((o) => o.setName("membre").setDescription("Voir les boosts d'un autre membre")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const user = interaction.options.getUser("membre") || interaction.user;
        const now = Date.now();
        const boosts = economy.boosts.active(user.id, now);
        const totals = Object.keys(EFFECTS)
            .map((effect) => [effect, economy.boosts.total(user.id, effect, now)])
            .filter(([, v]) => v > 0);

        const embed = new EmbedBuilder()
            .setColor("Gold")
            .setTitle(`🚀 Boosts de ${user.globalName || user.username}`)
            .setThumbnail(user.displayAvatarURL({ extension: "png", size: 128 }));
        if (!boosts.length) {
            embed.setDescription("Aucun boost actif pour le moment.");
        } else {
            embed.setDescription(boosts.map((b) => boostLine(b, now)).join("\n"));
            embed.addFields({
                name: "Total",
                value: totals
                    .map(([e, v]) => `${EFFECTS[e].emoji} **+${Math.round(v * 100)} %** ${EXPLAIN[e]}`)
                    .join("\n")
            });
        }
        return interaction.reply({ embeds: [embed], flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }
};
