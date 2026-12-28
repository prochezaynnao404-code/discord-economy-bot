const { parentPort, workerData } = require("node:worker_threads");
const { createCanvas } = require("@napi-rs/canvas");

const { loadAvatar } = require("./cardRender");
const { STAGE, SHAKE, TORN, DEALT, prepareOpening, drawOpening } = require("./cardOpening");
const { makeGif } = require("./gif");

/*
==================================================
CARTES À COLLECTIONNER : GIF DE L'OUVERTURE
Lancé dans un fil à part par cardAnimation.js : { pack, cards }.
==================================================
*/

const STEP = 50; // ms entre deux images

async function renderOpening({ pack, cards }) {
    const avatars = await Promise.all(cards.map((c) => loadAvatar(c.avatar)));
    const scene = await prepareOpening(pack, cards, avatars);
    const canvas = createCanvas(STAGE.w, STAGE.h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const count = Math.ceil(scene.end / STEP);
    const gif = makeGif({
        ...{ width: STAGE.w, height: STAGE.h, loop: false },
        delays: Array(count).fill(STEP),
        samples: [SHAKE - 100, TORN - 50, DEALT, scene.end].map((ms) => Math.min(count - 1, Math.floor(ms / STEP))),
        draw: (i) => {
            drawOpening(ctx, scene, i * STEP);
            return new Uint8Array(ctx.getImageData(0, 0, STAGE.w, STAGE.h).data);
        }
    });
    return { gif, duration: count * STEP };
}

renderOpening(workerData).then((result) => parentPort.postMessage(result));
