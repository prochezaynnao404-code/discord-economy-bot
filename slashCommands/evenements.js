const { SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const ev = require("../utils/randomEvents");
const mentions = require("../utils/mentions");

const range = ([a, b]) => `${money(a)} à ${money(b)}`;
const minutes = (ms) => ms / 60000;

module.exports = {
    data: new SlashCommandBuilder()
        .setName("evenements")
        .setDescription("Événements aléatoires (camion de billets, coffre mystère…)")
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setDMPermission(false)
        .addSubcommand((s) =>
            s
                .setName("salon")
                .setDescription("Activer les événements dans un salon")
                .addChannelOption((o) =>
                    o
                        .setName("salon")
                        .setDescription("Salon où les événements apparaissent")
                        .setRequired(true)
                        .addChannelTypes(ChannelType.GuildText)
                )
        )
        .addSubcommand((s) => s.setName("desactiver").setDescription("Couper les événements aléatoires"))
        .addSubcommand((s) =>
            s
                .setName("mention")
                .setDescription("Prévenir tout le monde quand un événement apparaît")
                .addStringOption((o) =>
                    o
                        .setName("mode")
                        .setDescription("@here, @everyone ou aucune mention")
                        .setRequired(true)
                        .addChoices(...mentions.CHOICES)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("lancer")
                .setDescription("Lancer un événement tout de suite dans ce salon")
                .addStringOption((o) =>
                    o
                        .setName("type")
                        .setDescription("Type d'événement (au hasard par défaut)")
                        .addChoices(...Object.entries(ev.TYPES).map(([value, name]) => ({ name, value })))
                )
                .addIntegerOption((o) =>
                    o
                        .setName("nombre")
                        .setDescription(
                            `Combien d'événements en même temps (1 par défaut, ${ev.CONFIG.MAX_RUNNING} max)`
                        )
                        .setMinValue(1)
                        .setMaxValue(ev.CONFIG.MAX_RUNNING)
                )
        )
        .addSubcommand((s) => s.setName("voir").setDescription("Réglages et gains possibles")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const guild = interaction.guild;
        const fail = (content) => interaction.reply({ content: `❌ ${content}`, flags: EPHEMERAL });
        if (!guild) return fail("À utiliser sur un serveur.");
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            return fail("Il faut la permission **Gérer le serveur**.");
        }
        const sub = interaction.options.getSubcommand();

        if (sub === "salon") {
            const channel = interaction.options.getChannel("salon");
            if (!ev.canPost(channel)) return fail(`Je ne peux pas envoyer de messages (avec embeds) dans ${channel}.`);
            ev.setEventChannel(economy, guild.id, channel.id);
            return interaction.reply({
                content:
                    `✅ Les événements aléatoires apparaîtront dans ${channel}, environ toutes les ` +
                    `${minutes(ev.CONFIG.DELAY_MIN)} à ${minutes(ev.CONFIG.DELAY_MAX)} min quand le serveur est actif.`,
                flags: EPHEMERAL
            });
        }

        if (sub === "mention") {
            const mode = interaction.options.getString("mode");
            mentions.setPing(economy, "events", guild.id, mode);
            const channel =
                guild.channels.cache.get(ev.getEventChannel(economy, guild.id) || "") || interaction.channel;
            return interaction.reply({
                content:
                    `✅ Mention des événements : **${mentions.MODES[mode].label}**.` +
                    mentions.missingPermissionWarning(mode, channel),
                flags: EPHEMERAL
            });
        }

        if (sub === "desactiver") {
            ev.setEventChannel(economy, guild.id, null);
            return interaction.reply({ content: "✅ Événements aléatoires désactivés.", flags: EPHEMERAL });
        }

        if (sub === "lancer") {
            if (!ev.canPost(interaction.channel)) return fail("Je ne peux pas poster d'événement dans ce salon.");
            const type = interaction.options.getString("type");
            const free = ev.CONFIG.MAX_RUNNING - ev.runningCount(guild.id);
            if (free <= 0) {
                return fail(
                    `Il y a déjà ${ev.CONFIG.MAX_RUNNING} événements en cours sur ce serveur, attends qu'ils se terminent.`
                );
            }
            const wanted = interaction.options.getInteger("nombre") || 1;
            const count = Math.min(wanted, free);
            const types = type ? Array(count).fill(type) : ev.randomTypes(count);
            await interaction.reply({
                content:
                    `🎲 C'est parti pour **${count}** événement${count > 1 ? "s" : ""} !` +
                    (count < wanted ? ` (maximum ${ev.CONFIG.MAX_RUNNING} en même temps)` : ""),
                flags: EPHEMERAL
            });
            await Promise.all(
                types.map((t) =>
                    ev.launchEvent(economy, interaction.channel, t).catch((err) => console.error("❌ Événement :", err))
                )
            );
            return;
        }

        const channelId = ev.getEventChannel(economy, guild.id);
        const R = ev.CONFIG.REWARDS;
        return interaction.reply({
            embeds: [
                new EmbedBuilder()
                    .setTitle("🎲 Événements aléatoires")
                    .setColor("Blue")
                    .setDescription(
                        (channelId ? `✅ Activés dans <#${channelId}>` : "❌ Désactivés (`/evenements salon`)") +
                            `\nFréquence : toutes les ${minutes(ev.CONFIG.DELAY_MIN)} à ${minutes(ev.CONFIG.DELAY_MAX)} min, ` +
                            `seulement si au moins ${ev.CONFIG.ACTIVITY_USERS} personnes ont parlé dans les ` +
                            `${minutes(ev.CONFIG.ACTIVITY_WINDOW)} dernières minutes.` +
                            `\nMention : **${mentions.MODES[mentions.getPing(economy, "events", guild.id)].label}** (\`/evenements mention\`)`
                    )
                    .addFields(
                        { name: ev.TYPES.camion, value: `Premier clic : ${range(R.camion)}` },
                        {
                            name: ev.TYPES.pluie,
                            value: `Chaque clic : ${range(R.pluie)} (${ev.CONFIG.RAIN_MAX} places)`
                        },
                        {
                            name: ev.TYPES.artifice,
                            value: `Chaque clic : ${range(R.artifice)} (${ev.CONFIG.RAIN_MAX} places) · du 31 décembre au 6 janvier`
                        },
                        { name: ev.TYPES.carte, value: "Premier clic : une carte de collection (`/cartes album`)" },
                        { name: ev.TYPES.anagramme, value: `Première bonne réponse : ${range(R.anagramme)}` },
                        { name: ev.TYPES.calcul, value: `Première bonne réponse : ${range(R.calcul)}` },
                        {
                            name: ev.TYPES.coffre,
                            value: `Premier clic : ${range(R.coffre)} · 15 % jackpot ${range(R.jackpot)} · 10 % piège (−${range(R.piege)})`
                        }
                    )
            ],
            flags: EPHEMERAL
        });
    }
};
