const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const { MARKET, listingLabel, plainLabel, marketTax } = require("../utils/market");

const NO_PINGS = { parse: [] };
const PAGE_SIZE = 15;
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

const listingLine = (l) =>
    `\`#${l.id}\` ${listingLabel(l.kind, l.ref)} — **${money(l.price)}** · <@${l.sellerId}> ${ts(l.createdAt)}`;

// "title:baron" -> ["title", "baron"]
function parseObject(value) {
    const [kind, ...rest] = String(value || "").split(":");
    return [kind, rest.join(":")];
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("marche")
        .setDescription("Le marché entre joueurs : titres (boutique, enchères) et objets")
        .addSubcommand((s) =>
            s
                .setName("voir")
                .setDescription("Voir les annonces en cours")
                .addIntegerOption((o) => o.setName("page").setDescription("Numéro de page").setMinValue(1))
        )
        .addSubcommand((s) =>
            s
                .setName("vendre")
                .setDescription(`Mettre en vente un titre ou un objet (taxe de ${MARKET.TAX * 100} % à la vente)`)
                .addStringOption((o) =>
                    o.setName("objet").setDescription("Ce que tu vends").setRequired(true).setAutocomplete(true)
                )
                .addIntegerOption((o) =>
                    o
                        .setName("prix")
                        .setDescription("Prix demandé")
                        .setRequired(true)
                        .setMinValue(MARKET.MIN_PRICE)
                        .setMaxValue(MARKET.MAX_PRICE)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("acheter")
                .setDescription("Acheter une annonce")
                .addIntegerOption((o) =>
                    o.setName("annonce").setDescription("Numéro de l'annonce").setRequired(true).setAutocomplete(true)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("retirer")
                .setDescription("Retirer une de tes annonces (l'objet te revient)")
                .addIntegerOption((o) =>
                    o.setName("annonce").setDescription("Numéro de l'annonce").setRequired(true).setAutocomplete(true)
                )
        )
        .addSubcommand((s) => s.setName("mes-annonces").setDescription("Voir tes annonces en cours")),

    async autocomplete(interaction) {
        const market = interaction.client.economy.market;
        const userId = interaction.user.id;
        const sub = interaction.options.getSubcommand();
        const query = String(interaction.options.getFocused()).toLowerCase();

        if (sub === "vendre") {
            return interaction.respond(
                market
                    .sellables(userId)
                    .map((s) => ({
                        name: `${plainLabel(s.kind, s.ref)}${s.amount > 1 ? ` (×${s.amount})` : ""}`,
                        value: `${s.kind}:${s.ref}`
                    }))
                    .filter((c) => c.name.toLowerCase().includes(query))
                    .slice(0, 25)
            );
        }
        const listings = sub === "retirer" ? market.listingsOf(userId) : market.listings({ limit: 100 });
        return interaction.respond(
            listings
                .filter((l) => sub === "retirer" || l.sellerId !== userId)
                .map((l) => ({
                    name: `#${l.id} · ${plainLabel(l.kind, l.ref)} · ${l.price.toLocaleString("fr-FR")} $`.slice(
                        0,
                        100
                    ),
                    value: l.id
                }))
                .filter((c) => c.name.toLowerCase().includes(query))
                .slice(0, 25)
        );
    },

    async execute(interaction) {
        const economy = interaction.client.economy;
        const market = economy.market;
        const userId = interaction.user.id;
        const sub = interaction.options.getSubcommand();
        const fail = (content) => interaction.reply({ content, flags: EPHEMERAL, allowedMentions: NO_PINGS });

        if (sub === "voir") {
            const total = market.countListings();
            const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
            const page = Math.min(interaction.options.getInteger("page") || 1, pages);
            const listings = market.listings({ limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
            const sales = market.recentSales(3);
            const embed = new EmbedBuilder()
                .setTitle("🛒 Marché")
                .setColor("Orange")
                .setDescription(
                    (listings.map(listingLine).join("\n") || "_Aucune annonce pour l'instant._") +
                        "\n\nAchète avec `/marche acheter`, vends avec `/marche vendre`. " +
                        `Taxe de ${MARKET.TAX * 100} % détruite à chaque vente.`
                )
                .setFooter({ text: `Page ${page} / ${pages} · ${total} annonce(s)` });
            if (sales.length) {
                embed.addFields({
                    name: "🧾 Dernières ventes",
                    value: sales
                        .map((s) => `${listingLabel(s.kind, s.ref)} — ${money(s.price)} ${ts(s.soldAt)}`)
                        .join("\n")
                });
            }
            return interaction.reply({ embeds: [embed], allowedMentions: NO_PINGS });
        }

        if (sub === "mes-annonces") {
            const mine = market.listingsOf(userId);
            return interaction.reply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle(`🛒 Tes annonces (${mine.length}/${MARKET.MAX_LISTINGS})`)
                        .setColor("Orange")
                        .setDescription(
                            mine.map(listingLine).join("\n") ||
                                "_Aucune annonce. Mets un titre (boutique, enchères) ou un objet en vente avec `/marche vendre`._"
                        )
                ],
                flags: EPHEMERAL,
                allowedMentions: NO_PINGS
            });
        }

        if (sub === "vendre") {
            const [kind, ref] = parseObject(interaction.options.getString("objet"));
            const price = interaction.options.getInteger("prix");
            const result = market.createListing(userId, kind, ref, price);
            const errors = {
                invalid:
                    "❌ Ça ne se vend pas : seuls les titres de la boutique ou des enchères et les objets de l'inventaire s'échangent.",
                price: `❌ Prix entre ${money(MARKET.MIN_PRICE)} et ${money(MARKET.MAX_PRICE)}.`,
                max: `❌ Tu as déjà ${MARKET.MAX_LISTINGS} annonces : retires-en une d'abord.`,
                notowned: "❌ Tu ne possèdes pas (ou plus) cet objet."
            };
            if (errors[result.status]) return fail(errors[result.status]);
            const tax = marketTax(price);
            return interaction.reply({
                content:
                    `🛒 Annonce \`#${result.id}\` : ${listingLabel(kind, ref)} en vente pour **${money(price)}**.\n` +
                    `Tu toucheras **${money(price - tax)}** (taxe ${money(tax)}). L'objet est mis de côté : ` +
                    "`/marche retirer` pour le récupérer.",
                allowedMentions: NO_PINGS
            });
        }

        if (sub === "acheter") {
            const result = market.buy(userId, interaction.options.getInteger("annonce"));
            const l = result.listing;
            const errors = {
                gone: "❌ Cette annonce n'existe plus (déjà vendue ou retirée).",
                self: "❌ C'est ta propre annonce : utilise `/marche retirer`.",
                owned: "❌ Tu possèdes déjà ce titre.",
                money: l && `❌ Il te faut ${money(l.price)} en poche.`
            };
            if (errors[result.status]) return fail(errors[result.status]);
            const seller = await interaction.client.users.fetch(l.sellerId).catch(() => null);
            seller
                ?.send(
                    `🛒 Ton annonce \`#${l.id}\` (${listingLabel(l.kind, l.ref)}) a été achetée par ${interaction.user.username} : ` +
                        `**${money(l.price - result.tax)}** reçus (taxe ${money(result.tax)}).`
                )
                .catch(() => {});
            return interaction.reply({
                content:
                    `✅ ${interaction.user} achète ${listingLabel(l.kind, l.ref)} à <@${l.sellerId}> pour **${money(l.price)}** !` +
                    (l.kind === "title" ? "\nÉquipe-le avec `/titres`." : "\nIl est dans ton `/inventory`."),
                allowedMentions: NO_PINGS
            });
        }

        if (sub === "retirer") {
            const result = market.cancel(userId, interaction.options.getInteger("annonce"));
            if (result.status === "gone") return fail("❌ Cette annonce n'existe plus.");
            if (result.status === "notyours") return fail("❌ Ce n'est pas ton annonce.");
            return interaction.reply({
                content: `↩️ Annonce \`#${result.listing.id}\` retirée : ${listingLabel(result.listing.kind, result.listing.ref)} te revient.`,
                flags: EPHEMERAL
            });
        }
    }
};
