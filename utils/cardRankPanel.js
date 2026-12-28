const { AttachmentBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL } = require("./helpers");
const { cardSheet } = require("./cardRender");
const { CARDS } = require("./collection");
const { NO_PINGS, cardView } = require("./cardViews");

/*
==================================================
/cartes classement et /cartes vitrine
==================================================
*/

const MEDALS = ["🥇", "🥈", "🥉"];
const SLOTS = ["carte1", "carte2", "carte3"];

function showRanking(interaction) {
    const rows = interaction.client.economy.collection.top(10);
    if (!rows.length) {
        return interaction.reply({ content: "Personne n'a encore de carte. Ouvre un paquet avec `/cartes ouvrir` !" });
    }
    const lines = rows.map(({ userId, cards, shiny }, i) => {
        const extra = shiny ? ` · ✨ ${shiny} brillante${shiny > 1 ? "s" : ""}` : "";
        return `${MEDALS[i] ?? `**${i + 1}.**`} <@${userId}> — **${cards}/${CARDS.length}** cartes${extra}`;
    });
    const embed = new EmbedBuilder()
        .setTitle("🏆 Meilleurs collectionneurs")
        .setColor("Gold")
        .setDescription(lines.join("\n"))
        .setFooter({ text: "En cas d'égalité, les cartes brillantes départagent." });
    return interaction.reply({ embeds: [embed], allowedMentions: NO_PINGS });
}

async function setShowcase(interaction) {
    const { client, user, options } = interaction;
    const { collection } = client.economy;
    const cards = [...new Set(SLOTS.map((slot) => options.getString(slot)).filter(Boolean))];
    if (!cards.length) {
        collection.setShowcase(user.id, []);
        return interaction.reply({ content: "🖼️ Ta vitrine est vide maintenant.", flags: EPHEMERAL });
    }
    const owned = collection.cardsOf(user.id);
    if (!cards.every((id) => owned.has(id))) {
        return interaction.reply({ content: "❌ Choisis tes cartes dans la liste.", flags: EPHEMERAL });
    }
    collection.setShowcase(user.id, cards);
    await interaction.deferReply();
    const views = await showcaseViews(client, user.id);
    return interaction.editReply({
        content: `🖼️ ${user} a une nouvelle vitrine ! Elle est aussi sur son \`/profil\`.`,
        files: [new AttachmentBuilder(await cardSheet(views), { name: "vitrine.png" })],
        allowedMentions: NO_PINGS
    });
}

const showcaseViews = (client, userId) =>
    Promise.all(client.economy.collection.showcase(userId).map((id) => cardView(client, id)));

module.exports = { SLOTS, showRanking, setShowcase, showcaseViews };
