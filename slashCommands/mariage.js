const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const { RINGS, MARRIAGE, divorceFee } = require("../utils/marriage");
const { syncTitles, newTitlesText } = require("../utils/titles");

const NO_PINGS = { parse: [] };
const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

function buttons(prefix, yes, no, disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${prefix}:yes`)
            .setLabel(yes)
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled),
        new ButtonBuilder().setCustomId(`${prefix}:no`).setLabel(no).setStyle(ButtonStyle.Danger).setDisabled(disabled)
    );
}

async function propose(interaction) {
    const economy = interaction.client.economy;
    const proposer = interaction.user;
    const target = interaction.options.getUser("joueur");
    const ringId = interaction.options.getString("bague");
    const ring = RINGS[ringId];

    if (target.bot) return interaction.reply({ content: "❌ Les bots ne se marient pas.", flags: EPHEMERAL });
    if (target.id === proposer.id)
        return interaction.reply({ content: "❌ Tu ne peux pas t'épouser toi-même.", flags: EPHEMERAL });
    if (economy.marriage.get(proposer.id))
        return interaction.reply({ content: "❌ Tu es déjà marié·e.", flags: EPHEMERAL });
    if (economy.marriage.get(target.id)) {
        return interaction.reply({
            content: `❌ ${target} est déjà marié·e.`,
            flags: EPHEMERAL,
            allowedMentions: NO_PINGS
        });
    }
    if (economy.getUser(proposer.id).money < ring.price) {
        return interaction.reply({
            content: `❌ La ${ring.name} coûte **${money(ring.price)}** : il te les faut en poche.`,
            flags: EPHEMERAL
        });
    }

    const embed = new EmbedBuilder()
        .setTitle(`${ring.emoji} Demande en mariage`)
        .setColor("LuminousVividPink")
        .setDescription(
            `${proposer} pose un genou à terre devant ${target} et lui tend une **${ring.name}** (${money(ring.price)}) !\n\n` +
                `${target}, acceptes-tu ? Réponse ${ts(Date.now() + MARRIAGE.PROPOSAL_TIME)}.`
        );
    const response = await interaction.reply({
        content: `${target}`,
        embeds: [embed],
        components: [buttons("mariage", "Oui !", "Non")],
        allowedMentions: { users: [target.id] },
        withResponse: true
    });
    const message = response.resource.message;

    const click = await message
        .awaitMessageComponent({
            componentType: ComponentType.Button,
            // La personne demandée répond ; celle qui demande peut retirer sa demande
            filter: (b) => b.user.id === target.id || (b.user.id === proposer.id && b.customId === "mariage:no"),
            time: MARRIAGE.PROPOSAL_TIME
        })
        .catch(() => null);

    const close = (text, color = "Grey") =>
        (click ? click.update.bind(click) : interaction.editReply.bind(interaction))({
            content: "",
            embeds: [new EmbedBuilder().setTitle(embed.data.title).setColor(color).setDescription(text)],
            components: [buttons("mariage", "Oui !", "Non", true)],
            allowedMentions: NO_PINGS
        });

    if (!click) return close(`⏰ ${target} n'a pas répondu à temps. La bague retourne dans sa boîte.`);
    if (click.customId === "mariage:no") {
        return close(
            click.user.id === proposer.id
                ? `💔 ${proposer} a retiré sa demande.`
                : `💔 ${target} a dit non. La bague retourne dans sa boîte, rien n'a été payé.`
        );
    }

    const status = economy.marriage.marry(proposer.id, target.id, ringId);
    if (status !== "ok") {
        return close(
            {
                married: "❌ L'un de vous deux s'est marié entre-temps.",
                money: `❌ ${proposer} n'a plus les ${money(ring.price)} pour la bague. Le mariage est annulé.`
            }[status] || "❌ Mariage impossible.",
            "Red"
        );
    }
    const titles = [...syncTitles(economy, proposer.id), ...syncTitles(economy, target.id)];
    await close(
        `🎉💒 **${proposer} et ${target} sont mariés !** ${ring.emoji}\n\n` +
            "Vous partagez maintenant un **compte joint** : `/mariage deposer` et `/mariage retirer`.",
        "Gold"
    );
    if (titles.length) {
        await interaction
            .followUp({ content: newTitlesText([...new Map(titles.map((t) => [t.id, t])).values()]) })
            .catch(() => {});
    }
}

async function showMarriage(interaction) {
    const economy = interaction.client.economy;
    const user = interaction.options.getUser("joueur") || interaction.user;
    const m = economy.marriage.get(user.id);
    if (!m) {
        return interaction.reply({
            content:
                user.id === interaction.user.id
                    ? "💔 Tu n'es pas marié·e. `/mariage demander` pour faire ta demande !"
                    : `💔 ${user} n'est pas marié·e.`,
            allowedMentions: NO_PINGS
        });
    }
    const ring = RINGS[m.ring];
    const days = economy.marriage.marriedDays(user.id);
    const embed = new EmbedBuilder()
        .setTitle(`${ring.emoji} Mariage`)
        .setColor("LuminousVividPink")
        .setDescription(`<@${m.a}> 💞 <@${m.b}>`)
        .addFields(
            { name: "💍 Bague", value: `${ring.name}\n${money(ring.price)}`, inline: true },
            { name: "📅 Mariés", value: `${ts(m.marriedAt, "D")}\n${days} jour${days > 1 ? "s" : ""}`, inline: true },
            { name: "🏦 Compte joint", value: money(m.joint), inline: true }
        )
        .setFooter({
            text: `Le compte joint est soumis à l'impôt sur la fortune. Divorcer coûte ${money(divorceFee(m.ring))} à celui qui le demande.`
        });
    return interaction.reply({ embeds: [embed], allowedMentions: NO_PINGS });
}

async function divorce(interaction) {
    const economy = interaction.client.economy;
    const userId = interaction.user.id;
    const m = economy.marriage.get(userId);
    if (!m) return interaction.reply({ content: "❌ Tu n'es pas marié·e.", flags: EPHEMERAL });
    const fee = divorceFee(m.ring);
    const response = await interaction.reply({
        content:
            `💔 Divorcer de <@${m.partner}> te coûte **${money(fee)}** (le prix de la bague). ` +
            `Le compte joint (${money(m.joint)}) sera partagé en deux, versé en banque. Tu confirmes ?`,
        components: [buttons("divorce", "Divorcer", "Annuler")],
        flags: EPHEMERAL,
        allowedMentions: NO_PINGS,
        withResponse: true
    });
    const click = await response.resource.message
        .awaitMessageComponent({ componentType: ComponentType.Button, time: 60_000 })
        .catch(() => null);
    if (!click || click.customId === "divorce:no") {
        return (click ? click.update.bind(click) : interaction.editReply.bind(interaction))({
            content: "Divorce annulé.",
            components: []
        });
    }
    const result = economy.marriage.divorce(userId);
    if (result.status !== "ok") {
        return click.update({
            content:
                result.status === "money"
                    ? `❌ Il te faut **${money(result.fee)}** en poche.`
                    : "❌ Tu n'es plus marié·e.",
            components: []
        });
    }
    await click.update({ content: "✅ Divorce prononcé.", components: [] });
    const partner = await interaction.client.users.fetch(result.partner).catch(() => null);
    await partner
        ?.send(`💔 <@${userId}> a demandé le divorce. Ta part du compte joint (${money(result.share)}) est en banque.`)
        .catch(() => {});
    return interaction.followUp({
        content: `💔 <@${userId}> et <@${result.partner}> ont divorcé. Le compte joint a été partagé.`,
        allowedMentions: NO_PINGS
    });
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("mariage")
        .setDescription("Se marier, partager un compte joint… ou divorcer")
        .addSubcommand((s) =>
            s
                .setName("demander")
                .setDescription("Faire ta demande en mariage (la bague n'est payée que si c'est oui)")
                .addUserOption((o) => o.setName("joueur").setDescription("La personne à épouser").setRequired(true))
                .addStringOption((o) =>
                    o
                        .setName("bague")
                        .setDescription("La bague offerte")
                        .setRequired(true)
                        .addChoices(
                            Object.entries(RINGS).map(([id, r]) => ({
                                name: `${r.emoji} ${r.name} (${r.price.toLocaleString("fr-FR")} $)`,
                                value: id
                            }))
                        )
                )
        )
        .addSubcommand((s) =>
            s
                .setName("voir")
                .setDescription("Voir un mariage et son compte joint")
                .addUserOption((o) => o.setName("joueur").setDescription("Le joueur"))
        )
        .addSubcommand((s) =>
            s
                .setName("deposer")
                .setDescription("Déposer de l'argent de ta poche sur le compte joint")
                .addIntegerOption((o) =>
                    o.setName("montant").setDescription("Montant").setRequired(true).setMinValue(1)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("retirer")
                .setDescription("Retirer de l'argent du compte joint vers ta poche")
                .addIntegerOption((o) => o.setName("montant").setDescription("Montant (vide = tout)").setMinValue(1))
        )
        .addSubcommand((s) => s.setName("divorcer").setDescription("Divorcer (coûte le prix de la bague)")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const sub = interaction.options.getSubcommand();
        if (sub === "demander") return propose(interaction);
        if (sub === "voir") return showMarriage(interaction);
        if (sub === "divorcer") return divorce(interaction);

        const userId = interaction.user.id;
        const amount = interaction.options.getInteger("montant");
        const result =
            sub === "deposer" ? economy.marriage.deposit(userId, amount) : economy.marriage.withdraw(userId, amount);
        if (result.status !== "ok") {
            const errors = {
                single: "❌ Tu n'es pas marié·e.",
                money: `❌ Il te faut ${money(amount)} en poche.`,
                empty: "❌ Le compte joint est vide."
            };
            return interaction.reply({ content: errors[result.status], flags: EPHEMERAL });
        }
        await interaction.reply({
            content:
                sub === "deposer"
                    ? `🏦 ${interaction.user} dépose **${money(amount)}** sur le compte joint (solde : ${money(result.joint)}).`
                    : `🏦 ${interaction.user} retire **${money(result.amount)}** du compte joint (solde : ${money(result.joint)}).`,
            allowedMentions: NO_PINGS
        });
        // Le conjoint est prévenu des retraits
        if (sub === "retirer") {
            const partner = await interaction.client.users
                .fetch(economy.marriage.get(userId).partner)
                .catch(() => null);
            await partner
                ?.send(
                    `🏦 <@${userId}> a retiré **${money(result.amount)}** du compte joint (solde : ${money(result.joint)}).`
                )
                .catch(() => {});
        }
    }
};
