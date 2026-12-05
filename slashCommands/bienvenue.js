const { SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL } = require("../utils/helpers");
const wl = require("../utils/welcome");

const VARIABLES =
    "`{membre}` mention (arrivée) ou pseudo en gras (départ) · `{nom}` pseudo · `{serveur}` nom du serveur · " +
    "`{nombre}` nombre de membres · `{rang}` « 42e » · `\\n` retour à la ligne";

const typeOption = (o) =>
    o
        .setName("type")
        .setDescription("Arrivées ou départs")
        .setRequired(true)
        .addChoices({ name: "Arrivées", value: "arrivee" }, { name: "Départs", value: "depart" });

function configSubcommand(s, kind) {
    return s
        .setName(kind)
        .setDescription(`Régler les messages ${kind === "arrivee" ? "d'arrivée" : "de départ"}`)
        .addChannelOption((o) =>
            o
                .setName("salon")
                .setDescription("Salon où envoyer les messages")
                .setRequired(true)
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
        .addStringOption((o) =>
            o
                .setName("message")
                .setDescription("Texte ({membre}, {nom}, {serveur}, {nombre}, {rang}) · « defaut » pour réinitialiser")
                .setMaxLength(wl.MESSAGE_MAX)
        )
        .addBooleanOption((o) => o.setName("image").setDescription("Joindre une carte illustrée (oui par défaut)"));
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("bienvenue")
        .setDescription("Messages d'arrivée et de départ des membres")
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setDMPermission(false)
        .addSubcommand((s) => configSubcommand(s, "arrivee"))
        .addSubcommand((s) => configSubcommand(s, "depart"))
        .addSubcommand((s) =>
            s
                .setName("desactiver")
                .setDescription("Couper les messages d'arrivée ou de départ")
                .addStringOption(typeOption)
        )
        .addSubcommand((s) =>
            s
                .setName("role")
                .setDescription("Rôle donné automatiquement aux nouveaux membres")
                .addRoleOption((o) => o.setName("role").setDescription("Vide = plus de rôle automatique"))
        )
        .addSubcommand((s) =>
            s.setName("test").setDescription("Voir le message avec ton profil").addStringOption(typeOption)
        )
        .addSubcommand((s) => s.setName("voir").setDescription("Réglages actuels")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const guild = interaction.guild;
        if (!guild) return interaction.reply({ content: "❌ À utiliser sur un serveur.", flags: EPHEMERAL });
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            return interaction.reply({ content: "❌ Il faut la permission **Gérer le serveur**.", flags: EPHEMERAL });
        }
        const sub = interaction.options.getSubcommand();

        if (sub === "arrivee" || sub === "depart") {
            const channel = interaction.options.getChannel("salon");
            if (!wl.greetingChannel(guild, channel.id)) {
                return interaction.reply({
                    content: `❌ Je ne peux pas envoyer de messages avec images dans ${channel}.`,
                    flags: EPHEMERAL
                });
            }
            const raw = interaction.options.getString("message");
            const message = raw === null ? null : /^d[ée]faut$/i.test(raw.trim()) ? "" : raw;
            wl.setConfig(economy, guild.id, sub, {
                channelId: channel.id,
                message,
                image: interaction.options.getBoolean("image")
            });
            const config = wl.getConfig(economy, guild.id, sub);
            const info = wl.KINDS[sub];
            await interaction.reply({
                content: `✅ ${info.emoji} ${info.label} : messages dans ${channel}${config.image ? " avec image" : ""}. Aperçu :`,
                flags: EPHEMERAL
            });
            return interaction.followUp({
                ...(await wl.buildGreeting(economy, interaction.member, sub)),
                flags: EPHEMERAL
            });
        }

        if (sub === "desactiver") {
            const kind = interaction.options.getString("type");
            wl.setConfig(economy, guild.id, kind, { channelId: "" });
            return interaction.reply({ content: `🔕 ${wl.KINDS[kind].label} : messages coupés.`, flags: EPHEMERAL });
        }

        if (sub === "role") {
            const role = interaction.options.getRole("role");
            if (!role) {
                wl.setAutoRole(economy, guild.id, null);
                return interaction.reply({ content: "✅ Plus de rôle automatique à l'arrivée.", flags: EPHEMERAL });
            }
            const full = guild.roles.cache.get(role.id);
            if (role.id === guild.id || role.managed) {
                return interaction.reply({ content: "❌ Ce rôle ne peut pas être donné.", flags: EPHEMERAL });
            }
            if (!full?.editable) {
                return interaction.reply({
                    content: `❌ Je ne peux pas donner ${role} : il faut la permission **Gérer les rôles** et que mon rôle soit placé au-dessus.`,
                    flags: EPHEMERAL,
                    allowedMentions: { parse: [] }
                });
            }
            if (
                full.permissions.has(PermissionFlagsBits.Administrator) ||
                full.permissions.has(PermissionFlagsBits.ManageGuild)
            ) {
                return interaction.reply({
                    content: "❌ Par sécurité, pas de rôle avec des permissions d'administration.",
                    flags: EPHEMERAL
                });
            }
            wl.setAutoRole(economy, guild.id, role.id);
            return interaction.reply({
                content: `✅ Les nouveaux membres recevront ${role}.`,
                flags: EPHEMERAL,
                allowedMentions: { parse: [] }
            });
        }

        if (sub === "test") {
            const kind = interaction.options.getString("type");
            await interaction.deferReply({ flags: EPHEMERAL });
            return interaction.editReply(await wl.buildGreeting(economy, interaction.member, kind));
        }

        // voir
        const fields = Object.entries(wl.KINDS).map(([kind, info]) => {
            const c = wl.getConfig(economy, guild.id, kind);
            const channel = c.channelId ? guild.channels.cache.get(c.channelId) : null;
            const status = !c.channelId
                ? "🔕 Désactivé"
                : channel
                  ? `${channel}${wl.greetingChannel(guild, c.channelId) ? "" : " ⚠️ (je ne peux pas y écrire)"}`
                  : "⚠️ Salon supprimé";
            return {
                name: `${info.emoji} ${info.label}`,
                value:
                    `Salon : ${status}\nImage : ${c.image ? "oui" : "non"}\n` +
                    `Message${c.customMessage ? "" : " (par défaut)"} :\n> ${c.message.slice(0, 900)}`
            };
        });
        const roleId = wl.getAutoRole(economy, guild.id);
        fields.push({ name: "🎭 Rôle automatique", value: roleId ? `<@&${roleId}>` : "Aucun" });
        fields.push({ name: "🔤 Variables", value: VARIABLES });
        return interaction.reply({
            embeds: [new EmbedBuilder().setTitle("👋 Arrivées et départs").setColor("Green").addFields(fields)],
            flags: EPHEMERAL,
            allowedMentions: { parse: [] }
        });
    }
};
