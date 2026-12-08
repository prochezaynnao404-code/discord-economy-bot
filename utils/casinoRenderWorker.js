const { parentPort } = require("worker_threads");

const render = require("./casinoRender");

/*
==================================================
ANIMATIONS DU CASINO : FIL SÉPARÉ
Fabriquer un GIF prend du temps (jusqu'à plusieurs secondes sur un petit serveur).
Fait ici, le bot continue de répondre aux autres commandes pendant ce temps.
Message reçu : { id, fn, args } ; réponse : { id, bytes, name, duration } ou { id, error }
==================================================
*/

parentPort.on("message", ({ id, fn, args }) => {
    try {
        const out = render[fn](...args);
        const bytes = out.attachment.attachment; // Buffer du fichier
        parentPort.postMessage({ id, bytes, name: out.name, duration: out.duration });
    } catch (err) {
        parentPort.postMessage({ id, error: String(err?.stack || err) });
    }
});
