// Calcule le coup du bot hors du fil principal : le bot reste réactif pendant la réflexion
const { parentPort, workerData } = require("node:worker_threads");
const { Chess } = require("chess.js");
const { bestMove } = require("./chessAi");

const chess = new Chess();
for (const san of workerData.history) chess.move(san);
const move = bestMove(chess, workerData.depth);
parentPort.postMessage(move ? move.san : null);
