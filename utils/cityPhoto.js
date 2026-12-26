const path = require("path");
const { Worker } = require("worker_threads");

/*
==================================================
PHOTO DE LA VILLE SANS BLOQUER LE BOT
Le dessin (utils/cityPhotoRender.js) prend quelques secondes : il est fait dans
un fil séparé, arrêté dès que l'image est prête.
==================================================
*/

const TIMEOUT = 2 * 60 * 1000;

// city : { state, season, caption } ; renvoie l'image JPEG (Buffer)
function takePhoto(city) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(path.join(__dirname, "cityPhotoWorker.js"), { workerData: city });
        const timer = setTimeout(() => finish(reject, new Error("dessin trop long")), TIMEOUT);
        const finish = (settle, value) => {
            clearTimeout(timer);
            settle(value);
            worker.terminate();
        };
        worker.once("message", (image) => finish(resolve, Buffer.from(image)));
        worker.once("error", (err) => finish(reject, err));
        worker.once("exit", (code) => finish(reject, new Error(`fil arrêté (${code})`)));
    });
}

module.exports = { takePhoto };
