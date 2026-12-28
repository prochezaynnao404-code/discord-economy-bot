const { ActionRowBuilder, AttachmentBuilder } = require("discord.js");

const { EPHEMERAL, money } = require("./helpers");
const { cardGif } = require("./cardAnimation");
const { cardSheet } = require("./cardRender");
const { syncTitles, newTitlesText } = require("./titles");
const { FAMILIES, FAMILY_REWARD, RARITIES, cardOf, memberOf, rarityOf } = require("./collection");

/*
==================================================
/cartes : ce que partagent l'album, les paquets, le marché et les combats
==================================================
*/

const NO_PINGS = { parse: [] };
const IDLE = 5 * 60 * 1000;
const HIDDEN = "Carte retirée";
const row = (...components) => new ActionRowBuilder().addComponents(components);

const fetchUser = (client, id) => client.users.fetch(id).catch(() => null);

// Ce que dessine cardSheet ; le nom et la photo d'un membre qui a changé d'avis ne sont pas montrés
async function cardView(client, id) {
    const card = cardOf(id);
    if (card) return { ...card };
    const rarity = rarityOf(id);
    if (!client.economy.collection.isShown(id)) return { id, rarity, name: HIDDEN };
    const user = await fetchUser(client, memberOf(id));
    return {
        ...{ id, rarity, name: user?.globalName || user?.username || "Membre" },
        avatar: user?.displayAvatarURL({ extension: "png", forceStatic: true, size: 256 })
    };
}

const fullName = (card) => (card.shiny ? `${card.name} brillante` : card.name);

async function cardText(client, id) {
    const card = await cardView(client, id);
    const mark = card.shiny ? " ✨" : "";
    return `${RARITIES[card.rarity].emoji} ${card.emoji ?? "👤"} **${card.name}**${mark}`;
}

// Nom pour une liste : les pseudos viennent de la mémoire du bot, pas le temps de les demander à Discord
function quickName(client, id) {
    const card = cardOf(id);
    if (card) return `${card.emoji} ${fullName(card)}${card.shiny ? " ✨" : ""}`;
    const member = client.economy.collection.isShown(id) && client.users.cache.get(memberOf(id));
    return `👤 ${member ? member.globalName || member.username : HIDDEN}`;
}

// Carte animée, ou image fixe si l'animation échoue
async function showcase(card, name) {
    try {
        return new AttachmentBuilder(await cardGif(card), { name: `${name}.gif` });
    } catch (err) {
        console.error("❌ Carte animée :", err.message);
        return new AttachmentBuilder(await cardSheet([card]), { name: `${name}.png` });
    }
}

function familiesText(families) {
    return families
        .map(
            (f) =>
                `\n🎉 Famille **${FAMILIES[f].name}** complète : ${money(FAMILY_REWARD.money)} et ${FAMILY_REWARD.xp} XP !`
        )
        .join("");
}

const titlesText = (economy, userId) => {
    const text = newTitlesText(syncTitles(economy, userId));
    return text && `\n${text}`;
};

// Suit les clics du joueur sur sa réponse ; onClick renvoie le nouveau message
async function followClicks(interaction, onClick) {
    const message = await interaction.fetchReply();
    const collector = message.createMessageComponentCollector({ idle: IDLE });
    let busy = false;
    let last = interaction; // dernier clic du joueur, pour retirer les boutons à la fin
    collector.on("collect", async (i) => {
        if (i.user.id !== interaction.user.id) {
            return i.reply({ content: "❌ Utilise ta propre commande `/cartes`.", flags: EPHEMERAL }).catch(() => {});
        }
        last = i;
        if (busy) return i.deferUpdate().catch(() => {}); // une ouverture à la fois
        busy = true;
        try {
            await i.deferUpdate();
            // Répond au clic : la commande, elle, ne peut plus être modifiée après 15 minutes
            await i.editReply({ attachments: [], ...(await onClick(i)) });
        } catch (err) {
            console.error("❌ Cartes :", err);
            i.followUp({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
        } finally {
            busy = false;
        }
    });
    collector.on("end", () => last.editReply({ components: [] }).catch(() => {}));
}

module.exports = {
    NO_PINGS,
    row,
    fetchUser,
    cardView,
    cardText,
    fullName,
    quickName,
    showcase,
    familiesText,
    titlesText,
    followClicks
};
