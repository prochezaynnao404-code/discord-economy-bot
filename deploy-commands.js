require("dotenv").config({ quiet: true });

const { loadCommandData, deployCommands } = require("./utils/deployCommands");

// Enregistrement manuel des commandes (le bot le fait aussi tout seul au démarrage)
const commands = loadCommandData();
console.log("Commandes :", commands.map((c) => c.name).join(", "));

deployCommands({ token: process.env.TOKEN, clientId: process.env.CLIENT_ID, commands }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
