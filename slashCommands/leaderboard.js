const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { money } = require("../utils/helpers");

const TYPES = {
    money: { title: "💵 Argent", format: (u) => money(u.money) },
    bank: { title: "🏦 Banque", format: (u) => money(u.bank) },
    level: { title: "⭐ Niveau", format: (u) => `niveau ${u.level} (${u.xp} XP)` },
    messages: { title: "💬 Messages", format: (u) => `${u.messages.toLocaleString("fr-FR")} messages` },
    voiceTime: {
        title: "🎙️ Vocal",
        format: (u) => `${Math.floor(u.voiceTime / 3600)} h ${Math.floor((u.voiceTime % 3600) / 60)} min`
    },
    pay: {
        title: "💸 Générosité (/pay)",
        format: (u) => `**${money(u.given)}** (donné ${money(u.paySent)}, reçu ${money(u.payReceived)})`,
        rows: (economy) => economy.topPayers(10),
        empty: "Personne n'a encore donné d'argent avec `/pay`. Sois le premier !",
        note: "Ce que chacun a donné avec /pay, moins ce qu'il a reçu."
    }
};

const MEDALS = ["🥇", "🥈", "🥉"];

module.exports = {
    data: new SlashCommandBuilder()
        .setName("leaderboard")
        .setDescription("Classement des joueurs")
        .addStringOption((option) =>
            option
                .setName("type")
                .setDescription("Classement à afficher (argent par défaut)")
                .addChoices(...Object.entries(TYPES).map(([value, t]) => ({ name: t.title, value })))
        ),

    async execute(interaction) {
        const type = interaction.options.getString("type") || "money";
        const { title, format, rows: load, empty = "❌ Aucun joueur.", note } = TYPES[type];
        const { economy } = interaction.client;
        const rows = load ? load(economy) : economy.top(type, 10);

        if (rows.length === 0) {
            return interaction.reply({ content: empty });
        }

        const description = rows
            .map((u, i) => `${MEDALS[i] || `**${i + 1}.**`} <@${u.userId}> — ${format(u)}`)
            .join("\n");

        const embed = new EmbedBuilder()
            .setTitle(`🏆 Classement ${title}`)
            .setColor("Gold")
            .setDescription(description);
        if (note) embed.setFooter({ text: note });
        return interaction.reply({
            embeds: [embed],
            allowedMentions: { parse: [] }
        });
    }
};
