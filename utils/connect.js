/*
==================================================
CONNEXION À DISCORD
Réseau de l'hébergeur coupé au démarrage : le bot attend que Discord réponde
au lieu de s'éteindre. On ne rappelle pas client.login() après un échec :
discord.js a alors détruit son client, un nouveau processus est plus sûr.
==================================================
*/
const { setTimeout: sleep } = require("node:timers/promises");
const { Routes } = require("discord.js");

const FIRST_WAIT = 5_000;
const MAX_WAIT = 60_000;
// Le panel ne relance pas un bot qui plante deux fois en moins de 60 s
const CRASH_DELAY = 75_000;

// Erreurs qu'un redémarrage ne règle pas : à corriger dans .env ou sur le portail Discord
const CONFIG_ERRORS = new Set(["Authentication failed", "Used invalid intents", "Used disallowed intents"]);

// Token ou réglage refusé par Discord. Tout le reste est traité comme une coupure :
// les erreurs de réseau n'ont pas toujours de code
function isConfigError(err) {
    return err?.code === "TokenInvalid" || err?.status === 401 || CONFIG_ERRORS.has(err?.message);
}

// Attend que Discord réponde, en espaçant les essais
async function waitForDiscord(client, { wait = sleep, log = console.log } = {}) {
    let delay = FIRST_WAIT;
    for (let tries = 1; ; tries++) {
        try {
            await client.rest.get(Routes.gateway(), { auth: false });
            if (tries > 1) log("✅ Discord répond de nouveau");
            return tries;
        } catch (err) {
            log(`⏳ Discord injoignable (${err.message}). Nouvel essai dans ${delay / 1000} s...`);
        }
        await wait(delay);
        delay = Math.min(MAX_WAIT, delay * 2);
    }
}

// Vrai si le bot est connecté ; faux s'il faut arrêter le processus
async function connect(client, token, { wait = sleep, log = console.log, error = console.error } = {}) {
    await waitForDiscord(client, { wait, log });
    try {
        await client.login(token);
        return true;
    } catch (err) {
        error("❌ Connexion à Discord impossible :", err.message);
        if (!isConfigError(err)) {
            log(`⏳ Problème de réseau : arrêt dans ${CRASH_DELAY / 1000} s, pour que l'hébergeur relance le bot`);
            await wait(CRASH_DELAY);
        }
        return false;
    }
}

module.exports = { connect, waitForDiscord, isConfigError, CRASH_DELAY, MAX_WAIT };
