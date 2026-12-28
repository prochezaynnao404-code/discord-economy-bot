const { AttachmentBuilder, ButtonStyle, StringSelectMenuBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money } = require("./helpers");
const { btn } = require("./panelUi");
const { cardSheet } = require("./cardRender");
const { RARITIES, baseOf, rarityOf } = require("./collection");
const { MARKET } = require("./db/cardMarket");
const { NO_PINGS, row, fetchUser, cardView, cardText, quickName, titlesText, followClicks } = require("./cardViews");

/*
==================================================
/cartes vendre et /cartes marche
==================================================
*/

const PER_PAGE = 6;
const taxText = `${MARKET.TAX * 100} %`;
const shortPrice = new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 });

async function sellCard(interaction) {
    const { client, user, options } = interaction;
    const [id, price] = [options.getString("carte"), options.getInteger("prix")];
    const { status } = client.economy.cardMarket.sell(user.id, id, price);
    if (status !== "ok") {
        const content = {
            price: `❌ Le prix va de ${money(MARKET.MIN_PRICE)} à ${money(MARKET.MAX_PRICE)}.`,
            full: `❌ Tu as déjà ${MARKET.MAX_LISTINGS} cartes en vente. Retires-en une avec \`/cartes marche\`.`,
            unique: "❌ Cette carte reste avec toi : elle ne se vend pas.",
            card: "❌ Tu n'as pas cette carte : choisis-la dans la liste."
        }[status];
        return interaction.reply({ content, flags: EPHEMERAL });
    }
    const received = price - Math.floor(price * MARKET.TAX);
    await interaction.deferReply();
    return interaction.editReply({
        content:
            `🏷️ ${user} met en vente ${await cardText(client, id)} pour **${money(price)}**. À voir dans \`/cartes marche\`.\n` +
            `-# La carte a quitté l'album. À la vente, ${user} touchera ${money(received)} (taxe de ${taxText}).`,
        allowedMentions: NO_PINGS
    });
}

// state : { page, missing (seulement celles qui manquent), selected, notice }
async function marketView(client, userId, state) {
    const { cardMarket, collection } = client.economy;
    const bases = collection.basesOf(userId);
    const all = cardMarket.all().filter((l) => !state.missing || !bases.has(baseOf(l.card)));
    const pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
    state.page = Math.min(Math.max(0, state.page), pages - 1);
    const shown = all.slice(state.page * PER_PAGE, (state.page + 1) * PER_PAGE);
    const selected = shown.find((l) => l.id === state.selected);
    const embed = new EmbedBuilder()
        .setTitle("🏪 Marché aux cartes")
        .setColor("Purple")
        .setFooter({
            text: `Page ${state.page + 1}/${pages} · ${all.length} annonce(s) · taxe de ${taxText} pour le vendeur`
        });
    const buttons = [
        btn("market:prev", "Avant", ButtonStyle.Secondary, { emoji: "◀️", disabled: state.page === 0 }),
        btn("market:next", "Après", ButtonStyle.Secondary, { emoji: "▶️", disabled: state.page >= pages - 1 }),
        btn("market:missing", state.missing ? "Tout voir" : "Celles qui me manquent", ButtonStyle.Primary)
    ];
    if (selected) {
        const mine = selected.sellerId === userId;
        const label = mine ? "Retirer ma carte" : `Acheter pour ${money(selected.price)}`;
        const style = mine ? ButtonStyle.Danger : ButtonStyle.Success;
        buttons.push(btn(`market:take:${selected.id}`, label, style));
    }
    const notice = state.notice ? `${state.notice}\n\n` : "";
    if (!shown.length) {
        embed.setDescription(`${notice}Aucune carte en vente ici. Vends les tiennes avec \`/cartes vendre\`.`);
        return { embeds: [embed], files: [], components: [row(...buttons)], allowedMentions: NO_PINGS };
    }
    const lines = await Promise.all(
        shown.map(async (l) => `${await cardText(client, l.card)} · **${money(l.price)}** · <@${l.sellerId}>`)
    );
    embed.setDescription(notice + lines.join("\n")).setImage("attachment://marche.png");
    const views = await Promise.all(
        shown.map(async (l) => ({
            ...(await cardView(client, l.card)),
            tag: { text: `${shortPrice.format(l.price)} $`, color: "#1f8f5f" }
        }))
    );
    const select = new StringSelectMenuBuilder()
        .setCustomId("market:select")
        .setPlaceholder("Choisir une carte")
        .addOptions(
            shown.map((l) => ({
                label: quickName(client, l.card).slice(0, 100),
                description: `${RARITIES[rarityOf(l.card)].name} · ${money(l.price)}${l.sellerId === userId ? " · à toi" : ""}`,
                value: String(l.id),
                default: l.id === state.selected
            }))
        );
    const files = [new AttachmentBuilder(await cardSheet(views), { name: "marche.png" })];
    return { embeds: [embed], files, components: [row(select), row(...buttons)], allowedMentions: NO_PINGS };
}

// Achète, ou reprend sa propre carte ; renvoie le texte à montrer
async function takeListing(client, user, id) {
    const { economy } = client;
    const { cardMarket } = economy;
    if (cardMarket.get(id)?.sellerId === user.id) {
        const { status, card } = cardMarket.withdraw(user.id, id);
        return status === "ok" ? `↩️ ${await cardText(client, card)} est revenue dans ton album.` : GONE;
    }
    const sale = cardMarket.buy(user.id, id);
    if (sale.status === "money") return "❌ Tu n'as pas assez d'argent en poche.";
    if (sale.status !== "ok") return GONE;
    const text = await cardText(client, sale.card);
    const seller = await fetchUser(client, sale.sellerId);
    seller?.send(`🏪 Ta carte ${text} est vendue ! Tu reçois **${money(sale.received)}**.`).catch(() => {});
    return `✅ Tu achètes ${text} pour **${money(sale.price)}**.` + titlesText(economy, user.id);
}
const GONE = "❌ Trop tard, cette carte n'est plus en vente.";

async function showMarket(interaction) {
    const { client, user } = interaction;
    const state = { page: 0, missing: false, selected: null, notice: "" };
    await interaction.deferReply();
    await interaction.editReply(await marketView(client, user.id, state));
    await followClicks(interaction, async (i) => {
        const [, action, id] = i.customId.split(":");
        state.notice = "";
        if (action === "select") state.selected = Number(i.values[0]);
        else {
            state.selected = null;
            if (action === "prev") state.page--;
            if (action === "next") state.page++;
            if (action === "missing") Object.assign(state, { missing: !state.missing, page: 0 });
            if (action === "take") state.notice = await takeListing(client, user, Number(id));
        }
        return marketView(client, user.id, state);
    });
}

module.exports = { sellCard, showMarket, marketView, takeListing };
