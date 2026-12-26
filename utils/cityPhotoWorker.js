const { parentPort, workerData } = require("worker_threads");

const { renderPhoto } = require("./cityPhotoRender");

// Fil séparé lancé par utils/cityPhoto.js : reçoit la ville, renvoie l'image JPEG
renderPhoto(workerData).then((image) => parentPort.postMessage(image));
