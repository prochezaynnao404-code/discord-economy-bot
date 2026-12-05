const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { ELO, RANKS, rankOf, rankLabel } = require("../utils/elo");

const MEDALS = ["🥇", "🥈", "🥉"];

module.exports = {
    data: new SlashCommandBuilder()
        .setName("elo")
        .setDescription("Classement Elo des échecs")
        .addSubcommand((s) =>
            s
                .setName("voir")
                .setDescription("Voir ton Elo (ou celui d'un joueur)")
                .addUserOption((o) => o.setName("joueur").setDescription("Joueur à consulter"))
        )
        .addSubcommand((s) => s.setName("classement").setDescription("Les meilleurs joueurs d'échecs du serveur")),

    async execute(interaction) {
        const chess = interaction.client.economy.chess;

        if (interaction.options.getSubcommand() === "classement") {
            const top = chess.topRatings(10);
            return interaction.reply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle("🏆 Classement Elo — Échecs")
                        .setColor("Gold")
                        .setDescription(
                            top
                                .map(
                                    (r, i) =>
                                        `${MEDALS[i] || `**${i + 1}.**`} <@${r.userId}> — **${r.rating}** ${rankOf(r.rating).emoji} ` +
                                        `· ${r.wins} V / ${r.losses} D / ${r.draws} N`
                                )
                                .join("\n") || "_Aucune partie classée pour l'instant. Lance `/echecs` !_"
                        )
                        .setFooter({
                            text: `Départ à ${ELO.START} · bots : facile ${ELO.BOTS.facile}, normal ${ELO.BOTS.normal}, difficile ${ELO.BOTS.difficile}`
                        })
                ],
                allowedMentions: { parse: [] }
            });
        }

        const user = interaction.options.getUser("joueur") || interaction.user;
        const r = chess.getRating(user.id);
        const position = chess.rankPosition(user.id);
        const next = RANKS.find((k) => k.from > r.rating);
        const rate = r.games ? Math.round((r.wins / r.games) * 100) : 0;
        return interaction.reply({
            embeds: [
                new EmbedBuilder()
                    .setTitle(`♟️ Elo de ${user.username}`)
                    .setColor("Blue")
                    .setThumbnail(user.displayAvatarURL())
                    .setDescription(
                        `**${r.rating}** · ${rankLabel(r.rating)}` +
                            (next
                                ? `\nProchain rang : ${next.emoji} ${next.name} à ${next.from} (encore ${next.from - r.rating})`
                                : "") +
                            (r.games < ELO.NEW_GAMES
                                ? `\n_Placement : ${r.games}/${ELO.NEW_GAMES} parties, l'Elo bouge plus vite._`
                                : "")
                    )
                    .addFields(
                        { name: "🏅 Classement", value: position ? `#${position}` : "Non classé", inline: true },
                        { name: "📈 Record", value: String(r.peak), inline: true },
                        {
                            name: "🎮 Parties",
                            value: `${r.games} · ${r.wins} V / ${r.losses} D / ${r.draws} N (${rate} %)`,
                            inline: true
                        }
                    )
            ]
        });
    }
};
