const { ActionRowBuilder, ButtonBuilder, ButtonStyle, Events } = require("discord.js");

const { EPHEMERAL } = require("./helpers");
const { webCityEnabled, openCitySession } = require("./citySessions");

/*
==================================================
VILLE DES MONUMENTS : ACCÈS DEPUIS DISCORD
Le lien de la ville est personnel (il permet de verser son argent) : les
messages publics ont donc un bouton qui l'envoie à celui qui clique, en privé.
==================================================
*/

const CITY_BUTTON = "monument:ville";

// Rangée à ajouter aux messages publics ; vide si le bot n'a pas d'adresse web
function cityRow() {
    if (!webCityEnabled()) return [];
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(CITY_BUTTON)
                .setLabel("Visiter la ville")
                .setEmoji("🏙️")
                .setStyle(ButtonStyle.Primary)
        )
    ];
}

function sendCityLink(interaction, economy) {
    if (!webCityEnabled()) {
        return interaction.reply({
            content: "❌ La ville a besoin d'une adresse web : elle n'est pas configurée sur ce bot (PUBLIC_URL).",
            flags: EPHEMERAL
        });
    }
    const { url } = openCitySession({
        client: interaction.client,
        economy,
        userId: interaction.user.id,
        channelId: interaction.channelId,
        guildId: interaction.guildId
    });
    return interaction.reply({
        content:
            "🏙️ **La ville du serveur** : chaque monument terminé s'y dresse, et chaque donateur y a sa maison.\n" +
            "Ce lien est personnel, il permet de verser ton argent : ne le partage pas.",
        components: [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel("Ouvrir la ville").setEmoji("🏙️")
            )
        ],
        flags: EPHEMERAL
    });
}

function startCity(client, economy) {
    client.on(Events.InteractionCreate, async (interaction) => {
        if (!interaction.isButton() || interaction.customId !== CITY_BUTTON) return;
        try {
            await sendCityLink(interaction, economy);
        } catch (err) {
            console.error("❌ Ville (bouton) :", err);
            interaction.reply({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
        }
    });
}

module.exports = { CITY_BUTTON, cityRow, sendCityLink, startCity };
