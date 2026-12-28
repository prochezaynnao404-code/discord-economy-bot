const path = require("path");
const { Worker } = require("node:worker_threads");

const { cardOf } = require("./collection");

/*
==================================================
CARTES À COLLECTIONNER : ANIMATIONS
cardGif(carte) donne le GIF de la carte, dessiné par cardGifWorker.js ; les
derniers sont gardés en mémoire.
openingGif(paquet, cartes) donne { gif, duration } : l'ouverture d'un paquet.
Une seule animation est dessinée à la fois.
==================================================
*/

const CARD = path.join(__dirname, "cardGifWorker.js");
const OPENING = path.join(__dirname, "cardOpeningWorker.js");
const KEPT = 12;
const TIMEOUT = 60_000;
const PATIENCE = 8000;

const cache = new Map(); // identifiant -> GIF ; seulement les cartes dessinées, pas les membres
let queue = Promise.resolve();

function render(file, workerData) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(file, { workerData });
        const timer = setTimeout(() => {
            reject(new Error("animation trop longue"));
            worker.terminate();
        }, TIMEOUT);
        worker.once("message", resolve);
        worker.once("error", reject);
        worker.once("exit", () => {
            clearTimeout(timer);
            reject(new Error("animation interrompue")); // sans effet si le GIF est déjà arrivé
        });
    });
}

// À la suite des autres ; abandonnée si l'attente est trop longue, pour ne pas bloquer les suivantes
function enqueue(file, data) {
    const asked = Date.now();
    const work = queue.then(() => {
        if (Date.now() - asked > PATIENCE) throw new Error("trop d'animations en attente");
        return render(file, data);
    });
    queue = work.catch(() => {});
    return work;
}

async function openingGif(pack, cards) {
    const { gif, duration } = await enqueue(OPENING, { pack, cards });
    return { gif: Buffer.from(gif), duration };
}

function cardGif(card) {
    if (cache.has(card.id)) return cache.get(card.id);
    const work = enqueue(CARD, card).then((gif) => Buffer.from(gif));
    if (!cardOf(card.id)) return work;
    cache.set(card.id, work);
    work.catch(() => cache.delete(card.id));
    if (cache.size > KEPT) cache.delete(cache.keys().next().value);
    return work;
}

module.exports = { cardGif, openingGif };
