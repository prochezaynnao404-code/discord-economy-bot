const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    AttachmentBuilder,
    ComponentType
} = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const { BACKGROUNDS, COLORS, STYLE } = require("../utils/cosmetics");
const { levelColor } = require("../utils/levels");
const { renderThemePreview } = require("../utils/profileRender");
const { ensureColorRole } = require("../utils/styleRoles");

const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const priceOf = (kind, ref) => (kind === "background" ? BACKGROUNDS[ref].price : STYLE.COLOR_PRICE);
const itemOf = (kind, ref) => (kind === "background" ? BACKGROUNDS[ref] : COLORS[ref]);

// pending : objet choisi mais pas encore acheté (aperçu + bouton d'achat)
async function panel(economy, user, guildId, pending = null, notice = "") {
    const userId = user.id;
    const style = economy.cosmetics.getStyle(userId);
    const ownedBg = new Set(economy.cosmetics.owned(userId, "background"));
    const ownedColors = new Set(economy.cosmetics.owned(userId, "color"));
    const wallet = economy.getUser(userId).money;
    const rental = guildId ? economy.cosmetics.getRental(guildId, userId) : null;

    const bgLine = ([id, b]) =>
        `${b.emoji} **${b.name}** — ${ownedBg.has(id) ? (style.backgroundId === id ? "✅ porté" : "✓ possédé") : b.auction ? "🔨 enchères" : money(b.price)}`;
    const embed = new EmbedBuilder()
        .setTitle("🎨 Personnalise ton profil")
        .setColor(style.color?.hex ?? "Blurple")
        .setDescription(
            (notice ? `${notice}\n\n` : "") +
                "Fonds et couleurs s'achètent une fois et se gardent pour toujours. L'argent dépensé est **détruit**.\n" +
                "Choisis dans les menus : ce que tu possèdes s'équipe tout de suite, le reste s'affiche en aperçu."
        )
        .addFields(
            {
                name: "🖼️ Fonds de carte",
                value: Object.entries(BACKGROUNDS)
                    .filter(([id, b]) => !b.auction || ownedBg.has(id))
                    .map(bgLine)
                    .join("\n")
            },
            {
                name: `🌈 Couleurs (${money(STYLE.COLOR_PRICE)} chacune)`,
                value: Object.entries(COLORS)
                    .map(
                        ([id, c]) =>
                            `${c.emoji} ${c.name}${ownedColors.has(id) ? (style.colorId === id ? " ✅" : " ✓") : ""}`
                    )
                    .join("  ·  ")
            },
            {
                name: "🏷️ Rôle coloré",
                value: rental
                    ? `${COLORS[rental.color].emoji} **${COLORS[rental.color].name}** jusqu'à ${ts(rental.expiresAt)}`
                    : `Aucun — \`/style role\` (${money(STYLE.ROLE_WEEK_PRICE)} / semaine)`
            }
        )
        .setFooter({ text: `Portefeuille : ${money(wallet)}` });

    // Aperçu : l'objet en attente, sinon le style porté
    const theme = pending?.kind === "background" ? BACKGROUNDS[pending.ref] : style.background;
    const accent =
        pending?.kind === "color"
            ? COLORS[pending.ref].hex
            : (style.color?.hex ?? levelColor(economy.getUser(userId).level));
    const label = pending ? `Aperçu : ${itemOf(pending.kind, pending.ref).name}` : user.username;
    const png = await renderThemePreview(theme, accent, label);
    embed.setImage("attachment://style.png");

    const bgMenu = new StringSelectMenuBuilder()
        .setCustomId("style:background")
        .setPlaceholder("🖼️ Choisir un fond…")
        .addOptions([
            { label: "Fond par défaut (avatar flouté)", value: "none", emoji: "🚫" },
            ...Object.entries(BACKGROUNDS)
                .filter(([id, b]) => !b.auction || ownedBg.has(id))
                .map(([id, b]) => ({
                    label: b.name,
                    description: ownedBg.has(id) ? "Possédé" : money(b.price),
                    value: id,
                    emoji: b.emoji,
                    default: pending ? pending.kind === "background" && pending.ref === id : style.backgroundId === id
                }))
        ]);
    const colorMenu = new StringSelectMenuBuilder()
        .setCustomId("style:color")
        .setPlaceholder("🌈 Choisir une couleur…")
        .addOptions([
            { label: "Couleur du niveau", value: "none", emoji: "🚫" },
            ...Object.entries(COLORS).map(([id, c]) => ({
                label: c.name,
                description: ownedColors.has(id) ? "Possédée" : money(STYLE.COLOR_PRICE),
                value: id,
                emoji: c.emoji,
                default: pending ? pending.kind === "color" && pending.ref === id : style.colorId === id
            }))
        ]);
    const rows = [new ActionRowBuilder().addComponents(bgMenu), new ActionRowBuilder().addComponents(colorMenu)];
    if (pending) {
        const price = priceOf(pending.kind, pending.ref);
        rows.push(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId("style:buy")
                    .setLabel(`Acheter — ${money(price)}`)
                    .setEmoji("🛒")
                    .setStyle(ButtonStyle.Success)
                    .setDisabled(price > wallet),
                new ButtonBuilder().setCustomId("style:cancel").setLabel("Annuler").setStyle(ButtonStyle.Secondary)
            )
        );
    }
    return { embeds: [embed], components: rows, files: [new AttachmentBuilder(png, { name: "style.png" })] };
}

async function rentRole(interaction) {
    const economy = interaction.client.economy;
    const guild = interaction.guild;
    if (!guild) return interaction.reply({ content: "❌ Seulement sur un serveur.", flags: EPHEMERAL });
    const colorId = interaction.options.getString("couleur");
    const weeks = interaction.options.getInteger("semaines") ?? 1;
    const userId = interaction.user.id;

    await interaction.deferReply({ flags: EPHEMERAL });
    const { role, error } = await ensureColorRole(guild, economy, colorId).catch(() => ({ error: "perm" }));
    if (error) {
        return interaction.editReply(
            error === "perm"
                ? "❌ Le bot n'a pas la permission **Gérer les rôles** : demande à un admin."
                : "❌ Le rôle du bot est trop bas pour que la couleur s'affiche : demande à un admin de le remonter."
        );
    }

    const result = economy.cosmetics.rentRole(guild.id, userId, colorId, role.id, weeks);
    if (result.status === "money") {
        return interaction.editReply(`❌ Il te faut **${money(weeks * STYLE.ROLE_WEEK_PRICE)}** en poche.`);
    }
    if (result.status === "max") {
        return interaction.editReply(`❌ Tu peux réserver au plus **${STYLE.ROLE_MAX_WEEKS} semaines** d'avance.`);
    }

    const member = await guild.members.fetch(userId).catch(() => null);
    const added = member
        ? await member.roles.add(role, "Rôle coloré loué avec /style").then(
              () => true,
              () => false
          )
        : false;
    if (!added) {
        economy.cosmetics.refundRole(guild.id, userId, weeks, result.previous);
        return interaction.editReply("❌ Impossible de te donner le rôle : tu as été remboursé.");
    }
    if (result.previous && result.previous.roleId !== role.id) {
        await member.roles.remove(result.previous.roleId, "Changement de couleur").catch(() => {});
    }
    const color = COLORS[colorId];
    return interaction.editReply(
        `${color.emoji} Tu as le rôle **${color.name}** jusqu'à ${ts(result.rental.expiresAt)} ` +
            `(${money(weeks * STYLE.ROLE_WEEK_PRICE)} dépensés).`
    );
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("style")
        .setDescription("Personnalise ton profil : fonds de carte, couleurs, rôle coloré")
        .addSubcommand((s) => s.setName("boutique").setDescription("Acheter et équiper fonds et couleurs de profil"))
        .addSubcommand((s) =>
            s
                .setName("role")
                .setDescription(`Louer un rôle coloré (${STYLE.ROLE_WEEK_PRICE.toLocaleString("fr-FR")} $ par semaine)`)
                .addStringOption((o) =>
                    o
                        .setName("couleur")
                        .setDescription("La couleur du rôle (en changer garde le temps restant)")
                        .setRequired(true)
                        .addChoices(
                            Object.entries(COLORS).map(([id, c]) => ({ name: `${c.emoji} ${c.name}`, value: id }))
                        )
                )
                .addIntegerOption((o) =>
                    o
                        .setName("semaines")
                        .setDescription("Nombre de semaines à payer (1 par défaut)")
                        .setMinValue(1)
                        .setMaxValue(STYLE.ROLE_MAX_WEEKS)
                )
        ),

    async execute(interaction) {
        if (interaction.options.getSubcommand() === "role") return rentRole(interaction);

        const economy = interaction.client.economy;
        const user = interaction.user;
        const guildId = interaction.guildId;
        await interaction.deferReply({ flags: EPHEMERAL });
        const message = await interaction.editReply(await panel(economy, user, guildId));

        let pending = null;
        const collector = message.createMessageComponentCollector({
            filter: (i) => i.user.id === user.id && i.customId.startsWith("style:"),
            time: 5 * 60 * 1000
        });
        collector.on("collect", async (i) => {
            try {
                let notice = "";
                if (i.componentType === ComponentType.StringSelect) {
                    const kind = i.customId === "style:background" ? "background" : "color";
                    const ref = i.values[0] === "none" ? null : i.values[0];
                    if (ref === null || economy.cosmetics.owns(user.id, kind, ref)) {
                        economy.cosmetics.equip(user.id, kind, ref);
                        pending = null;
                        notice = ref ? `✅ ${itemOf(kind, ref).name} équipé.` : "✅ Style par défaut remis.";
                    } else {
                        pending = { kind, ref };
                    }
                } else if (i.customId === "style:buy" && pending) {
                    const status = economy.cosmetics.buy(user.id, pending.kind, pending.ref);
                    const item = itemOf(pending.kind, pending.ref);
                    if (status === "ok" || status === "owned") {
                        economy.cosmetics.equip(user.id, pending.kind, pending.ref);
                        notice = `🎉 ${item.emoji} **${item.name}** acheté et équipé !`;
                        pending = null;
                    } else {
                        notice = `❌ Il te faut ${money(priceOf(pending.kind, pending.ref))} en poche.`;
                    }
                } else {
                    pending = null;
                }
                await i.update({ ...(await panel(economy, user, guildId, pending, notice)), attachments: [] });
            } catch (err) {
                console.error("❌ /style :", err);
            }
        });
        collector.on("end", () => interaction.editReply({ components: [] }).catch(() => {}));
    }
};
