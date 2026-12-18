const { SlashCommandBuilder, AttachmentBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const { AUCTION, CHANNEL_KEY, lotInfo, minimumBid, settleAuctions } = require("../utils/auction");
const { BACKGROUNDS } = require("../utils/cosmetics");
const { renderThemePreview } = require("../utils/profileRender");
const { TITLE_BY_ID, RARITIES } = require("../utils/titles");

const NO_PINGS = { parse: [] };
const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

// Embed de l'enchère en cours (+ aperçu du fond s'il s'agit d'un fond)
async function auctionView(economy, auction) {
    const lot = lotInfo(auction.lot);
    const embed = new EmbedBuilder()
        .setTitle(`🔨 Enchère de la semaine : ${lot.emoji} ${lot.name}`)
        .setColor("Gold")
        .setDescription(
            `${lot.detail}. L'argent du gagnant est **détruit**.\n\n` +
                (auction.topBidder
                    ? `💰 Meilleure offre : **${money(auction.topBid)}** par <@${auction.topBidder}> (${auction.bids} mise${auction.bids > 1 ? "s" : ""})\n`
                    : `💰 Aucune mise : prix de départ **${money(AUCTION.START_PRICE)}**\n`) +
                `📈 Mise minimale : **${money(minimumBid(auction.topBid))}**\n` +
                `⏰ Fin ${ts(auction.endsAt)} (${ts(auction.endsAt, "f")})`
        )
        .setFooter({
            text: "La mise est retirée de ta poche ; si quelqu'un te dépasse, tu es remboursé en banque. Une mise dans les 5 dernières minutes prolonge l'enchère."
        });

    const files = [];
    if (lot.kind === "background") {
        const theme = BACKGROUNDS[lot.ref];
        files.push(
            new AttachmentBuilder(await renderThemePreview(theme, theme.colors[2], theme.name), { name: "lot.png" })
        );
        embed.setImage("attachment://lot.png");
    } else if (lot.kind === "title") {
        embed.setColor(RARITIES[TITLE_BY_ID[lot.ref].rarity].color);
    }
    return { embeds: [embed], files };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("encheres")
        .setDescription("L'enchère de la semaine : un lot unique, le plus offrant l'emporte")
        .addSubcommand((s) => s.setName("voir").setDescription("Le lot de la semaine et la meilleure offre"))
        .addSubcommand((s) =>
            s
                .setName("miser")
                .setDescription("Faire une offre (retirée de ta poche, remboursée en banque si on te dépasse)")
                .addIntegerOption((o) =>
                    o
                        .setName("montant")
                        .setDescription("Ton offre (par défaut : la mise minimale)")
                        .setMinValue(AUCTION.START_PRICE)
                )
        )
        .addSubcommand((s) => s.setName("historique").setDescription("Les derniers lots adjugés")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const sub = interaction.options.getSubcommand();
        if (interaction.channelId) economy.setSetting(CHANNEL_KEY, interaction.channelId);

        // Une enchère terminée est réglée (et annoncée) avant tout
        await settleAuctions(interaction.client, economy);

        if (sub === "historique") {
            const rows = economy.auction.history(10);
            const embed = new EmbedBuilder()
                .setTitle("🔨 Derniers lots adjugés")
                .setColor("Gold")
                .setDescription(
                    rows.length
                        ? rows
                              .map((r) => {
                                  const lot = lotInfo(r.lot);
                                  return `${lot.emoji} **${lot.name}** — <@${r.topBidder}> pour ${money(r.topBid)} (${ts(r.endsAt, "d")})`;
                              })
                              .join("\n")
                        : "_Aucune enchère n'a encore été remportée._"
                );
            return interaction.reply({ embeds: [embed], allowedMentions: NO_PINGS });
        }

        const auction = economy.auction.current();
        if (!auction) {
            return interaction.reply({
                content: "⏳ L'enchère se termine, réessaie dans un instant.",
                flags: EPHEMERAL
            });
        }

        if (sub === "voir") {
            await interaction.deferReply();
            return interaction.editReply({ ...(await auctionView(economy, auction)), allowedMentions: NO_PINGS });
        }

        // miser
        const amount = interaction.options.getInteger("montant") ?? minimumBid(auction.topBid);
        const result = economy.auction.bid(interaction.user.id, amount);
        const errors = {
            closed: "⏳ L'enchère se termine, réessaie dans un instant.",
            top: "✅ Tu as déjà la meilleure offre.",
            low: `❌ La mise minimale est de **${money(result.min)}**.`,
            money: `❌ Il te faut **${money(amount)}** en poche (\`/bank retirer\` pour sortir de l'argent de la banque).`
        };
        if (result.status !== "ok") return interaction.reply({ content: errors[result.status], flags: EPHEMERAL });

        if (result.refunded) {
            const lot = lotInfo(result.auction.lot);
            const outbid = await interaction.client.users.fetch(result.refunded.userId).catch(() => null);
            await outbid
                ?.send(
                    `🔨 Ton offre sur ${lot.emoji} **${lot.name}** a été dépassée (${money(result.auction.topBid)}). ` +
                        `Tes **${money(result.refunded.amount)}** sont revenus en banque. \`/encheres miser\` pour surenchérir.`
                )
                .catch(() => {});
        }

        await interaction.deferReply();
        const extended = result.auction.endsAt > auction.endsAt;
        return interaction.editReply({
            content:
                `🔨 ${interaction.user} prend la tête avec **${money(amount)}** !` +
                (extended
                    ? `\n⏰ Mise de dernière minute : l'enchère est prolongée jusqu'à ${ts(result.auction.endsAt, "T")}.`
                    : ""),
            ...(await auctionView(economy, result.auction)),
            allowedMentions: NO_PINGS
        });
    }
};
