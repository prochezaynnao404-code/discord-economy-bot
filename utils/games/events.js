const { EventEmitter } = require("events");

/*
==================================================
ÉVÉNEMENTS DES MINI-JEUX
Émis à chaque fin de partie enregistrée (recordResult) :
"result" -> { game, vsBot, players: [userId, userId], winnerId | null }
Les tournois s'y abonnent pour faire avancer le tableau.
==================================================
*/

const gameEvents = new EventEmitter();
gameEvents.setMaxListeners(20);

module.exports = { gameEvents };
