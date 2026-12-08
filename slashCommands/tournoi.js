const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const tn = require("../utils/tournament");

const MEDALS = ["🥇", "🥈", "🥉"];

module.exports = {
    data: new SlashCommandBuilder()
        .setName("tournoi")
        .setDescription("Tournois à élimination directe avec cagnotte")
        .setDMPermission(false)
        .addSubcommand((s) =>
            s
                .setName("creer")
                .setDescription("Organiser un tournoi")
                .addStringOption((o) =>
                    o
                        .setName("jeu")
                        .setDescription("Jeu du tournoi")
                        .setRequired(true)
                        .addChoices(...Object.entries(tn.GAMES).map(([value, g]) => ({ name: g.label, value })))
                )
                .addIntegerOption((o) =>
                    o
                        .setName("mise")
                        .setDescription("Mise d'inscription (va dans la cagnotte, 0 = gratuit)")
                        .setRequired(true)
                        .setMinValue(0)
                        .setMaxValue(tn.MAX_FEE)
                )
                .addIntegerOption((o) =>
                    o
                        .setName("places")
                        .setDescription("Nombre de places (8 par défaut)")
                        .addChoices(...tn.SIZES.map((n) => ({ name: `${n} joueurs`, value: n })))
                )
                .addIntegerOption((o) =>
                    o
                        .setName("bonus")
                        .setDescription("Argent que tu ajoutes à la cagnotte (prélevé maintenant)")
                        .setMinValue(0)
                        .setMaxValue(tn.MAX_BONUS)
                )
        )
        .addSubcommand((s) => s.setName("voir").setDescription("Afficher le tournoi en cours et son tableau"))
        .addSubcommand((s) => s.setName("lancer").setDescription("Clore les inscriptions et lancer le tournoi"))
        .addSubcommand((s) =>
            s
                .setName("forfait")
                .setDescription("Déclarer forfait (ou éliminer un joueur absent, pour l'organisateur)")
                .addUserOption((o) => o.setName("joueur").setDescription("Joueur à éliminer (vide = toi)"))
        )
        .addSubcommand((s) => s.setName("annuler").setDescription("Annuler le tournoi et rembourser tout le monde"))
        .addSubcommand((s) => s.setName("palmares").setDescription("Les meilleurs joueurs de tournoi")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const repo = economy.tournaments;
        const guild = interaction.guild;
        const sub = interaction.options.getSubcommand();
        const fail = (content) => interaction.reply({ content: `❌ ${content}`, flags: EPHEMERAL });
        if (!guild) return fail("À utiliser sur un serveur.");

        if (sub === "palmares") {
            const rows = repo.topChampions(10);
            return interaction.reply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle("🏆 Palmarès des tournois")
                        .setColor("Gold")
                        .setDescription(
                            rows
                                .map(
                                    (r, i) =>
                                        `${MEDALS[i] || `**${i + 1}.**`} <@${r.userId}> — **${r.wins}** victoire${r.wins > 1 ? "s" : ""} · ${money(r.earned)} gagnés · ${r.played} tournoi${r.played > 1 ? "s" : ""}`
                                )
                                .join("\n") || "_Aucun tournoi terminé pour l'instant. Lance `/tournoi creer` !_"
                        )
                ],
                allowedMentions: { parse: [] }
            });
        }

        if (sub === "creer") {
            const game = interaction.options.getString("jeu");
            const fee = interaction.options.getInteger("mise");
            const size = interaction.options.getInteger("places") || 8;
            const bonus = interaction.options.getInteger("bonus") || 0;
            const r = repo.create({
                guildId: guild.id,
                channelId: interaction.channelId,
                game,
                fee,
                bonus,
                size,
                organizerId: interaction.user.id
            });
            if (!r.ok) {
                return fail(
                    r.error === "active"
                        ? "Un tournoi est déjà en cours sur ce serveur (`/tournoi voir`)."
                        : `Tu n'as pas ${money(bonus)} en poche pour le bonus.`
                );
            }
            let message;
            try {
                message = (await interaction.reply({ ...tn.tournamentPayload(economy, r.id), withResponse: true }))
                    .resource.message;
            } catch (err) {
                repo.cancel(r.id); // le message n'a pas pu être posté : on rembourse le bonus
                throw err;
            }
            repo.setMessage(r.id, message.id);
            return;
        }

        const t = repo.activeInGuild(guild.id);
        if (!t) return fail("Aucun tournoi en cours. Crée-en un avec `/tournoi creer`.");

        if (sub === "voir") {
            return interaction.reply(tn.tournamentPayload(economy, t.id));
        }

        if (sub === "lancer") {
            await interaction.deferReply({ flags: EPHEMERAL });
            const error = await tn.startTournament(
                interaction.client,
                economy,
                t.id,
                interaction.user.id,
                interaction.memberPermissions
            );
            return interaction.editReply(error ? `❌ ${error}` : "✅ Tournoi lancé !");
        }

        if (sub === "forfait") {
            const target = interaction.options.getUser("joueur") || interaction.user;
            if (
                target.id !== interaction.user.id &&
                !tn.canManage(t, interaction.user.id, interaction.memberPermissions)
            ) {
                return fail("Seul l'organisateur (ou un admin) peut éliminer un autre joueur.");
            }
            await interaction.deferReply({ flags: EPHEMERAL });
            const error = await tn.forfeit(interaction.client, economy, t, target.id);
            return interaction.editReply(
                error
                    ? `❌ ${error}`
                    : t.status === "inscriptions"
                      ? `✅ ${target.username} est désinscrit et remboursé.`
                      : `✅ Forfait de ${target.username} enregistré.`
            );
        }

        if (sub === "annuler") {
            if (!tn.canManage(t, interaction.user.id, interaction.memberPermissions)) {
                return fail("Seul l'organisateur (ou un admin) peut annuler le tournoi.");
            }
            await interaction.deferReply({ flags: EPHEMERAL });
            const ok = await tn.cancelTournament(interaction.client, economy, t);
            return interaction.editReply(ok ? "✅ Tournoi annulé, tout le monde est remboursé." : "❌ Déjà terminé.");
        }
    }
};
