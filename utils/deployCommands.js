const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { REST, Routes } = require("discord.js");

/*
==================================================
ENREGISTREMENT DES COMMANDES SLASH AUPRÈS DE DISCORD
- Utilisé par « npm run deploy » et automatiquement au démarrage du bot
  (pratique sur les panels où on ne peut pas lancer de commande)
- Avec GUILD_ID : sur ces serveurs (instantané) et les commandes globales sont vidées
- Sans GUILD_ID : en global (peut prendre jusqu'à ~1 h pour apparaître)
==================================================
*/

const DIR = path.join(__dirname, "..", "slashCommands");

function loadCommandData() {
    return fs
        .readdirSync(DIR)
        .filter((file) => file.endsWith(".js"))
        .sort()
        .map((file) => require(path.join(DIR, file)).data.toJSON());
}

function guildIdsFromEnv() {
    return (process.env.GUILD_ID || "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
}

// Empreinte de la liste des commandes et de la cible : on ne renvoie que si quelque chose a changé
function commandsHash(commands, clientId, guildIds) {
    return crypto.createHash("sha1").update(JSON.stringify({ commands, clientId, guildIds })).digest("hex");
}

async function deployCommands({
    token,
    clientId,
    guildIds = guildIdsFromEnv(),
    commands = loadCommandData(),
    log = console.log
}) {
    const rest = new REST({ version: "10" }).setToken(token);
    if (guildIds.length === 0) {
        await rest.put(Routes.applicationCommands(clientId), { body: commands });
        log(`✅ ${commands.length} commandes enregistrées en global (jusqu'à ~1 h pour apparaître)`);
        return;
    }
    for (const guildId of guildIds) {
        await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commands });
        log(`✅ ${commands.length} commandes enregistrées sur le serveur ${guildId}`);
    }
    // Pas de doublons avec d'anciennes commandes globales
    await rest.put(Routes.applicationCommands(clientId), { body: [] });
}

// Au démarrage : enregistre les commandes si elles ont changé depuis la dernière fois
async function syncCommandsOnStartup(client, economy) {
    if (process.env.AUTO_DEPLOY === "false") return;
    const commands = loadCommandData();
    const guildIds = guildIdsFromEnv();
    const hash = commandsHash(commands, client.user.id, guildIds);
    if (economy.getSetting("commands.hash") === hash) return;
    await deployCommands({ token: process.env.TOKEN, clientId: client.user.id, guildIds, commands });
    economy.setSetting("commands.hash", hash);
}

module.exports = { loadCommandData, guildIdsFromEnv, commandsHash, deployCommands, syncCommandsOnStartup };
