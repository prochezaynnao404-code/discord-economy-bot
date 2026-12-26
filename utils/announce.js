const { getEventChannel, canPost } = require("./randomEvents");

/*
==================================================
ANNONCES UNIQUES
Postées dans le salon des événements (/evenements salon) de chaque serveur.
Ce qui a déjà été annoncé est noté dans les réglages : rien n'est posté deux
fois, même après un redémarrage. Un échec est retenté au passage suivant.
==================================================
*/

/**
 * key : nom de l'annonce ; value : édition (année, semaine, rang…)
 * makePayload(channel) : message à envoyer, ou promesse
 */
async function announceIn(guild, economy, key, value, makePayload) {
    const setting = `${key}.${guild.id}`;
    if (economy.getSetting(setting) === String(value)) return false;
    const channel = guild.channels.cache.get(getEventChannel(economy, guild.id) || "");
    if (!canPost(channel)) return false;
    try {
        await channel.send(await makePayload(channel));
        economy.setSetting(setting, String(value));
        return true;
    } catch (err) {
        console.error(`❌ Annonce ${key} (${guild.id}) :`, err.message);
        return false;
    }
}

async function announceOnce(client, economy, key, value, makePayload) {
    for (const guild of client.guilds.cache.values()) {
        await announceIn(guild, economy, key, value, (channel) => makePayload(guild, channel));
    }
}

module.exports = { announceIn, announceOnce };
