const path = require("path");
const { Worker } = require("worker_threads");
const { AttachmentBuilder } = require("discord.js");

const sync = require("./casinoRender");

/*
==================================================
ANIMATIONS DU CASINO SANS BLOQUER LE BOT
Mêmes fonctions que utils/casinoRender.js, mais les GIF (lourds) sont
fabriqués dans un fil séparé et renvoyés par une promesse :
    const gif = await render.wheelAnimation(segments, final);
Les images fixes (PNG, très rapides) restent faites directement.
Si le fil plante ou ne répond pas, on dessine ici (plus lent mais sûr).
==================================================
*/

const ANIMATIONS = [
    "slotAnimation",
    "rouletteAnimation",
    "coinAnimation",
    "wheelAnimation",
    "raceAnimation",
    "dealAnimation"
];
const TIMEOUT = 30 * 1000;
const IDLE = 2 * 60 * 1000; // fil arrêté après 2 min sans animation (libère la mémoire)

let worker = null;
let idleTimer = null;
let seq = 0;
const pending = new Map(); // id -> { resolve, reject, timer }

function failAll(err) {
    for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(err);
    }
    pending.clear();
}

function getWorker() {
    if (worker) return worker;
    worker = new Worker(path.join(__dirname, "casinoRenderWorker.js"));
    worker.unref(); // n'empêche pas le bot (ou les tests) de s'arrêter
    worker.on("message", ({ id, error, bytes, name, duration }) => {
        const p = pending.get(id);
        if (!p) return;
        pending.delete(id);
        clearTimeout(p.timer);
        if (error) p.reject(new Error(error));
        else p.resolve({ bytes, name, duration });
        if (!pending.size) {
            clearTimeout(idleTimer);
            idleTimer = setTimeout(closeRenderWorker, IDLE);
            idleTimer.unref();
        }
    });
    const current = worker;
    const reset = (err) => {
        if (worker === current) worker = null;
        failAll(err instanceof Error ? err : new Error(`fil d'animation arrêté (${err})`));
    };
    worker.on("error", reset);
    worker.on("exit", reset);
    return worker;
}

// Arrête le fil (il sera relancé à la prochaine animation)
async function closeRenderWorker() {
    clearTimeout(idleTimer);
    const w = worker;
    worker = null;
    if (w) await w.terminate();
}

function runInWorker(fn, args) {
    return new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error("fil d'animation trop lent"));
        }, TIMEOUT);
        pending.set(id, { resolve, reject, timer });
        clearTimeout(idleTimer);
        try {
            getWorker().postMessage({ id, fn, args });
        } catch (err) {
            pending.delete(id);
            clearTimeout(timer);
            reject(err);
        }
    });
}

async function renderAsync(fn, args) {
    try {
        const { bytes, name, duration } = await runInWorker(fn, args);
        return { attachment: new AttachmentBuilder(Buffer.from(bytes), { name }), name, duration };
    } catch (err) {
        console.warn(`⚠️ Animation ${fn} dessinée sans fil séparé :`, err.message);
        return sync[fn](...args);
    }
}

const animations = Object.fromEntries(ANIMATIONS.map((fn) => [fn, (...args) => renderAsync(fn, args)]));

module.exports = { ...sync, ...animations, renderAsync, closeRenderWorker };
