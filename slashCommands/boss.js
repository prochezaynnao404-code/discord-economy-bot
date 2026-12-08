const { SlashCommandBuilder, PermissionFlagsBits } = require("discord.js");

const { EPHEMERAL, money, pick } = require("../utils/helpers");
const bs = require("../utils/boss");
const mentions = require("../utils/mentions");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("boss")
        .setDescription("Boss de serveur : tout le monde clique dessus pendant 24 h")
        .setDMPermission(false)
        .addSubcommand((s) =>
            s
                .setName("invoquer")
                .setDescription("Faire apparaître un boss dans ce salon (admin)")
                .addStringOption((o) =>
                    o
                        .setName("difficulte")
                        .setDescription("Points de vie et cagnotte (normal par défaut)")
                        .addChoices(
                            ...Object.entries(bs.DIFFICULTIES).map(([value, d]) => ({
                                name: `${d.label} — ${d.hp.toLocaleString("fr-FR")} PV, ${money(d.reward)}`,
                                value
                            }))
                        )
                )
                .addStringOption((o) =>
                    o
                        .setName("boss")
                        .setDescription("Quel boss (au hasard par défaut)")
                        .addChoices(
                            ...Object.entries(bs.BOSSES).map(([value, b]) => ({ name: `${b.emoji} ${b.name}`, value }))
                        )
                )
                .addIntegerOption((o) =>
                    o
                        .setName("pv")
                        .setDescription("Points de vie personnalisés")
                        .setMinValue(1_000)
                        .setMaxValue(bs.CONFIG.MAX_HP)
                )
                .addIntegerOption((o) =>
                    o
                        .setName("cagnotte")
                        .setDescription("Cagnotte personnalisée à partager")
                        .setMinValue(0)
                        .setMaxValue(bs.CONFIG.MAX_REWARD)
                )
                .addIntegerOption((o) =>
                    o.setName("duree").setDescription("Durée en heures (24 par défaut)").setMinValue(1).setMaxValue(72)
                )
        )
        .addSubcommand((s) =>
            s.setName("combattre").setDescription("Frapper le boss et améliorer ton équipement (même sans boss)")
        )
        .addSubcommand((s) => s.setName("voir").setDescription("Afficher le boss et le classement des dégâts"))
        .addSubcommand((s) => s.setName("retirer").setDescription("Faire disparaître le boss sans récompense (admin)"))
        .addSubcommand((s) =>
            s
                .setName("mention")
                .setDescription("Prévenir tout le monde quand un boss apparaît (admin)")
                .addStringOption((o) =>
                    o
                        .setName("mode")
                        .setDescription("@here, @everyone ou aucune mention")
                        .setRequired(true)
                        .addChoices(...mentions.CHOICES)
                )
        ),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const guild = interaction.guild;
        const sub = interaction.options.getSubcommand();
        const fail = (content) => interaction.reply({ content: `❌ ${content}`, flags: EPHEMERAL });
        if (!guild) return fail("À utiliser sur un serveur.");
        const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);

        if (sub === "combattre") return bs.openPanel(interaction, economy);

        if (sub === "mention") {
            if (!isAdmin) return fail("Il faut la permission **Gérer le serveur**.");
            const mode = interaction.options.getString("mode");
            mentions.setPing(economy, "boss", guild.id, mode);
            return interaction.reply({
                content:
                    `✅ Mention à l'apparition d'un boss : **${mentions.MODES[mode].label}**.` +
                    mentions.missingPermissionWarning(mode, interaction.channel),
                flags: EPHEMERAL
            });
        }

        if (sub === "invoquer") {
            if (!isAdmin) return fail("Il faut la permission **Gérer le serveur** pour invoquer un boss.");
            const diff = bs.DIFFICULTIES[interaction.options.getString("difficulte") || "normal"];
            const hours = interaction.options.getInteger("duree");
            const r = economy.boss.spawn({
                guildId: guild.id,
                channelId: interaction.channelId,
                bossKey: interaction.options.getString("boss") || pick(Object.keys(bs.BOSSES)),
                hp: interaction.options.getInteger("pv") || diff.hp,
                reward: interaction.options.getInteger("cagnotte") ?? diff.reward,
                spawnedBy: interaction.user.id,
                duration: hours ? hours * 3_600_000 : bs.CONFIG.DURATION
            });
            if (!r.ok) return fail("Un boss est déjà en vie sur ce serveur (`/boss voir`).");
            let message;
            try {
                message = (
                    await interaction.reply({
                        ...bs.bossPayload(economy, r.id),
                        ...mentions.pingPayload(
                            mentions.getPing(economy, "boss", guild.id),
                            "⚠️ **Un boss vient d'apparaître !**"
                        ),
                        withResponse: true
                    })
                ).resource.message;
            } catch (err) {
                economy.boss.close(r.id, "annule");
                throw err;
            }
            economy.boss.setMessage(r.id, message.id);
            return;
        }

        const boss = economy.boss.activeInGuild(guild.id);
        if (!boss) return fail("Aucun boss en vie. Un admin peut en invoquer un avec `/boss invoquer`.");

        if (sub === "voir") return interaction.reply(bs.bossPayload(economy, boss.id));

        if (sub === "retirer") {
            if (!isAdmin) return fail("Il faut la permission **Gérer le serveur**.");
            economy.boss.close(boss.id, "annule");
            await bs.refresh(interaction.client, economy, boss.id);
            return interaction.reply({ content: "✅ Boss retiré, aucune récompense versée.", flags: EPHEMERAL });
        }
    }
};
