require("dotenv").config();

const fs = require("fs");
const path = require("path");
const express = require("express");
const { Client, Collection, GatewayIntentBits, Events } = require("discord.js");

const config = require("./config");
const { Economy } = require("./utils/db");
const { EPHEMERAL, randInt } = require("./utils/helpers");
const { startAntiNuke } = require("./security/antiNuke");
const { startWealthTax } = require("./utils/tax");
const { startEmployeeOfMonth, startPayroll } = require("./utils/business");
const { startBusinessWeek } = require("./utils/businessWeek");
const { startLoanCollector } = require("./utils/loans");
const { startAuctions } = require("./utils/auction");
const { startRoleRentals } = require("./utils/styleRoles");
const { startWelcome } = require("./utils/welcome");
const { startRandomEvents } = require("./utils/randomEvents");
const { startNewYear } = require("./utils/newYearParty");
const { startCity } = require("./utils/cityPanel");
const { startCityNews } = require("./utils/cityNews");
const { startTournaments } = require("./utils/tournament");
const { startBoss } = require("./utils/boss");
const { remember, startEnigma, whisper } = require("./utils/enigmaPanel");
const abyss = require("./utils/abyssPanel");
const { applyBonus } = require("./utils/levels");
const { announceLevelUp } = require("./utils/levelRender");
const { setBrand } = require("./utils/theme");
const { mountDrawRoutes } = require("./web/drawRoutes");
const { mountChessRoutes } = require("./web/chessRoutes");
const { mountFactoryRoutes } = require("./web/factoryRoutes");
const { mountBossRoutes } = require("./web/bossRoutes");
const { mountCityRoutes } = require("./web/cityRoutes");
const { syncCommandsOnStartup } = require("./utils/deployCommands");
const { connect } = require("./utils/connect");

const ECO = config.ECONOMY;

console.log("🚀 Démarrage du bot...");

// =========================
// SERVEUR WEB (health check de l'hébergeur)
// =========================

const app = express();
app.get("/", (req, res) => res.status(200).send("Bot Discord OK"));
// Page de dessin à la main (/dessin/<lien>), ouverte depuis /dessin
mountDrawRoutes(app);
// Échiquier web (/echecs/<lien>), ouvert depuis /echecs
mountChessRoutes(app);
// Usine des entreprises (/usine/<lien>), ouverte depuis /entreprise usine
mountFactoryRoutes(app);
// Arène du boss de serveur (/arene/<lien>), ouverte depuis /boss combattre
mountBossRoutes(app);
// Ville des monuments (/ville/<lien>), ouverte depuis /monument ville
mountCityRoutes(app);
// PORT (Render…) ou SERVER_PORT (panels Pterodactyl : port ouvert sur internet).
// Certains hébergeurs mettent 0 quand aucun port n'est attribué : on l'ignore.
const ASSIGNED_PORT = [process.env.PORT, process.env.SERVER_PORT].map(Number).find((p) => Number.isInteger(p) && p > 0);
const PORT = ASSIGNED_PORT || 10000;
app.listen(PORT, "0.0.0.0", () => {
    console.log(`🌐 Serveur web sur le port ${PORT}`);
    if (!ASSIGNED_PORT && process.env.PUBLIC_URL) {
        console.log(
            "⚠️ Aucun port attribué par l'hébergeur : le dessin à la main (PUBLIC_URL) ne sera pas joignable. " +
                "Ajoute un port au serveur (onglet Network / Réseau) ou retire PUBLIC_URL."
        );
    }
});

// =========================
// CLIENT
// =========================

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        // Nécessaire pour les mini-jeux où il faut retaper un mot (/work, /rob)
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMembers,
        // Nécessaire pour recevoir les entrées d'audit log en temps réel (anti-nuke)
        GatewayIntentBits.GuildModeration,
        // Anti-nuke : savoir qui a invité chaque membre, et recréer les emojis supprimés
        GatewayIntentBits.GuildInvites,
        GatewayIntentBits.GuildExpressions
    ]
});

// =========================
// BASE DE DONNÉES
// =========================

const economy = new Economy(config.DB_PATH);
client.economy = economy;
console.log(`🗄️ Base de données : ${path.resolve(config.DB_PATH)}`);

// =========================
// COMMANDES
// =========================

client.commands = new Collection();

for (const file of fs.readdirSync(path.join(__dirname, "slashCommands")).filter((f) => f.endsWith(".js"))) {
    const command = require(`./slashCommands/${file}`);
    if (!command.data || !command.execute) {
        console.warn(`❌ Commande invalide : ${file}`);
        continue;
    }
    client.commands.set(command.data.name, command);
}
console.log(`✅ ${client.commands.size} commandes chargées`);

// =========================
// SÉCURITÉ
// =========================

startAntiNuke(client, economy);

// =========================
// IMPÔT SUR LA FORTUNE (chaque dimanche à 21 h)
// =========================

startWealthTax(client, economy);

// =========================
// ENTREPRISES : EMPLOYÉ DU MOIS (au changement de mois)
// =========================

startEmployeeOfMonth(client, economy);

// =========================
// ENTREPRISES : SALAIRES (chaque jour à minuit)
// =========================

startPayroll(client, economy);

// =========================
// ENTREPRISES : FIN DE SEMAINE (prix, contrats communs, échanges expirés)
// =========================

startBusinessWeek(client, economy);

// =========================
// PRÊTS : SAISIES EN CAS DE RETARD (toutes les minutes)
// =========================

startLoanCollector(client, economy);

// =========================
// ENCHÈRES (fin le dimanche à 20 h) ET RÔLES COLORÉS LOUÉS (toutes les minutes)
// =========================

startAuctions(client, economy);
startRoleRentals(client, economy);

// =========================
// ARRIVÉES ET DÉPARTS (messages, image, rôle automatique)
// =========================

startWelcome(client, economy);

// =========================
// ÉVÉNEMENTS ALÉATOIRES (camion de billets, coffre mystère…)
// =========================

startRandomEvents(client, economy);

// =========================
// NOUVEL AN (annonce de minuit + bouton Trinquer)
// =========================

startNewYear(client, economy);

// =========================
// VILLE DES MONUMENTS (bouton « Visiter la ville », objectif, photo du dimanche, fêtes)
// =========================

startCity(client, economy);
startCityNews(client, economy);

// =========================
// TOURNOIS (boutons d'inscription + résultats des parties)
// =========================

startTournaments(client, economy);

// =========================
// BOSS DE SERVEUR (bouton Frapper + fuite au bout de 24 h)
// =========================

startBoss(client, economy);

// =========================
// L'ÉNIGME (message d'appel, dalle, murmures après les commandes)
// =========================

startEnigma(client, economy);
abyss.startAbyss(client, economy);

// =========================
// TEMPS VOCAL (une seule source de vérité)
// =========================

const voiceSessions = new Map(); // userId -> début de la période non comptabilisée

function flushVoice(userId, now = Date.now()) {
    const start = voiceSessions.get(userId);
    if (!start) return;
    economy.addVoiceTime(userId, Math.floor((now - start) / 1000));
    voiceSessions.set(userId, now);
}

function flushAllVoice() {
    const now = Date.now();
    for (const userId of voiceSessions.keys()) flushVoice(userId, now);
}

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;

    if (!oldState.channelId && newState.channelId) {
        voiceSessions.set(member.id, Date.now());
    } else if (oldState.channelId && !newState.channelId) {
        flushVoice(member.id);
        voiceSessions.delete(member.id);
    }
});

setInterval(flushAllVoice, 60 * 1000);

// =========================
// GAINS VOCAUX
// =========================

// Seuls les membres réellement actifs gagnent de l'argent :
// pas en AFK, pas en sourdine (casque), et au moins 2 humains dans le salon.
function isActiveInVoice(state) {
    if (!state.channel || !state.member || state.member.user.bot) return false;
    if (state.channelId === state.guild.afkChannelId) return false;
    if (state.selfDeaf || state.serverDeaf) return false;
    const humans = state.channel.members.filter((m) => !m.user.bot && !m.voice.selfDeaf && !m.voice.serverDeaf);
    return humans.size >= 2;
}

setInterval(() => {
    const rewarded = new Set();
    for (const guild of client.guilds.cache.values()) {
        for (const state of guild.voiceStates.cache.values()) {
            if (rewarded.has(state.id) || !isActiveInVoice(state)) continue;
            rewarded.add(state.id);
            try {
                const { level } = economy.getUser(state.id);
                economy.addMoney(
                    state.id,
                    economy.bar.drinkBoost(state.id, "gains", applyBonus(randInt(...ECO.VOICE_GAIN), level))
                );
                const up = economy.addXp(state.id, economy.bar.drinkBoost(state.id, "xp", randInt(...ECO.VOICE_XP)));
                if (up.leveledUp) {
                    // Annonce dans le salon configuré, sinon dans le chat du salon vocal
                    announceLevelUp({
                        economy,
                        guild,
                        user: state.member.user,
                        level: up.level,
                        previous: up.previous,
                        fallback: state.channel
                    }).catch((err) => console.error("❌ Annonce de niveau :", err.message));
                }
                economy.progressQuest(state.id, "vocal", ECO.VOICE_TICK / 60000);
            } catch (err) {
                console.error("❌ Erreur gain vocal :", err);
            }
        }
    }
}, ECO.VOICE_TICK);

// =========================
// READY
// =========================

client.once(Events.ClientReady, () => {
    console.log(`✅ Connecté : ${client.user.tag}`);

    // Nouvelles commandes (ex. /boss) : enregistrées auprès de Discord sans avoir à lancer « npm run deploy »
    syncCommandsOnStartup(client, economy).catch((err) =>
        console.error("❌ Enregistrement des commandes slash :", err.message)
    );
    setBrand(client.user); // signature du bot en pied de page des embeds

    // Reprendre le comptage des membres déjà en vocal au démarrage
    const now = Date.now();
    for (const guild of client.guilds.cache.values()) {
        for (const state of guild.voiceStates.cache.values()) {
            if (state.channelId && state.member && !state.member.user.bot) voiceSessions.set(state.id, now);
        }
    }
});

// =========================
// NOUVEAU MEMBRE
// =========================

client.on(Events.GuildMemberAdd, (member) => {
    if (member.user.bot) return;
    economy.ensureUser(member.id, Date.now());
});

// =========================
// MESSAGES : ARGENT + XP
// =========================

const lastMessageReward = new Map(); // userId -> timestamp (argent)
const lastMessageXp = new Map(); // userId -> timestamp (XP, cooldown plus long contre le spam)

client.on(Events.MessageCreate, (message) => {
    if (message.author.bot || !message.guild) return;

    const userId = message.author.id;
    const now = Date.now();
    if (now - (lastMessageReward.get(userId) || 0) < ECO.MESSAGE_COOLDOWN) return;
    lastMessageReward.set(userId, now);

    try {
        const { level } = economy.getUser(userId);
        economy.recordMessage(
            userId,
            economy.bar.drinkBoost(userId, "gains", applyBonus(randInt(...ECO.MESSAGE_GAIN), level))
        );

        if (now - (lastMessageXp.get(userId) || 0) >= ECO.MESSAGE_XP_COOLDOWN) {
            lastMessageXp.set(userId, now);
            const up = economy.addXp(userId, economy.bar.drinkBoost(userId, "xp", randInt(...ECO.MESSAGE_XP)));
            if (up.leveledUp) {
                announceLevelUp({
                    economy,
                    guild: message.guild,
                    user: message.author,
                    level: up.level,
                    previous: up.previous,
                    fallback: message.channel
                }).catch((err) => console.error("❌ Annonce de niveau :", err.message));
            }
        }

        if (economy.progressQuest(userId, "messages")) {
            message.channel
                .send(`🎯 ${message.author} a terminé sa quête messages ! Utilise \`/quests\` pour la récompense.`)
                .catch(() => {});
        }
    } catch (err) {
        console.error("❌ Erreur messageCreate :", err);
    }
});

// Nettoyage des cooldowns de messages expirés
setInterval(
    () => {
        const now = Date.now();
        for (const [userId, time] of lastMessageReward) {
            if (now - time > ECO.MESSAGE_COOLDOWN) lastMessageReward.delete(userId);
        }
        for (const [userId, time] of lastMessageXp) {
            if (now - time > ECO.MESSAGE_XP_COOLDOWN) lastMessageXp.delete(userId);
        }
    },
    5 * 60 * 1000
);

// =========================
// COMMANDES SLASH
// =========================

client.on(Events.InteractionCreate, async (interaction) => {
    // Suggestions pendant la saisie d'une option
    if (interaction.isAutocomplete()) {
        try {
            await client.commands.get(interaction.commandName)?.autocomplete?.(interaction);
        } catch (err) {
            console.error(`❌ Suggestions /${interaction.commandName} :`, err.message);
        }
        return;
    }
    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);
    if (!command) return;

    try {
        const last = remember(interaction);
        const noted = abyss.before(interaction);
        await command.execute(interaction);
        whisper(interaction, last).catch((err) => console.error("❌ Énigme (murmure) :", err.message));
        abyss.after(interaction, noted).catch((err) => console.error("❌ Abîme (murmure) :", err.message));
    } catch (error) {
        console.error(`❌ Erreur /${interaction.commandName} :`, error);
        const payload = { content: "❌ Une erreur est survenue.", flags: EPHEMERAL };
        try {
            if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
            else await interaction.reply(payload);
        } catch {
            // L'interaction a expiré : rien à faire
        }
    }
});

// =========================
// SAUVEGARDES SQLITE
// =========================

setInterval(async () => {
    try {
        const file = await economy.backup(config.BACKUP_DIR, config.BACKUP_KEEP);
        console.log(`✅ Backup : ${path.basename(file)}`);
    } catch (err) {
        console.error("❌ Erreur backup :", err);
    }
}, config.BACKUP_INTERVAL);

// =========================
// ERREURS & ARRÊT PROPRE
// =========================

process.on("unhandledRejection", (err) => console.error("❌ Promesse rejetée non gérée :", err));

client.on(Events.Error, (err) => console.error("❌ Erreur client Discord :", err));

let shuttingDown = false;
function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`🛑 ${signal} reçu, arrêt...`);
    try {
        flushAllVoice();
        economy.close();
    } catch (err) {
        console.error(err);
    }
    client.destroy().finally(() => process.exit(0));
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

// =========================
// CONNEXION
// =========================

if (!process.env.TOKEN) {
    console.error("❌ Variable TOKEN manquante dans .env");
    process.exit(1);
}

connect(client, process.env.TOKEN).then((connected) => {
    if (!connected) process.exit(1);
});
