const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");

/*
==================================================
L'ÉNIGME : ÉTAPES CHIFFRÉES
Le code est public : chaque étape est donc chiffrée avec la réponse de la
précédente. Lire ce dépôt ne permet pas de sauter une étape.
data/enigme.json : { first: étape 1, locks: [serrures] }
Une étape : { text, found?, hints?, files?, whispers?, shards?, herald? }
- whispers : [{ path: [commandes], text, files? }], murmure donné à celui qui
  utilise ces commandes à la suite
- shards : morceaux, un différent pour chaque personne qui regarde
==================================================
*/

const PACK_FILE = path.join(__dirname, "..", "data", "enigme.json");
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const [KEY, IV, TAG] = [32, 12, 16];
const scrypt = promisify(crypto.scrypt);

// « Le Château ! » -> "LECHATEAU"
const normalizeAnswer = (value) =>
    String(value)
        .replace(/œ/gi, "oe")
        .normalize("NFD")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");

function seal(key, data) {
    const iv = crypto.randomBytes(IV);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

// null si la clé n'est pas la bonne
function unseal(key, text) {
    const raw = Buffer.from(text, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV), { authTagLength: TAG });
    decipher.setAuthTag(raw.subarray(IV, IV + TAG));
    try {
        return Buffer.concat([decipher.update(raw.subarray(IV + TAG)), decipher.final()]);
    } catch {
        return null;
    }
}

const answerKey = (answer, salt) => scrypt(normalizeAnswer(answer), Buffer.from(salt, "base64"), KEY, SCRYPT);

// Ferme une étape ; answers : toutes les façons acceptées d'écrire la réponse
async function sealLock(answers, stage) {
    const salt = crypto.randomBytes(16).toString("base64");
    const key = crypto.randomBytes(KEY);
    const wraps = await Promise.all(answers.map(async (a) => seal(await answerKey(a, salt), key)));
    return { salt, wraps, body: seal(key, Buffer.from(JSON.stringify(stage))) };
}

// Clé de l'étape suivante, ou null si la réponse est fausse
async function tryLock(lock, answer) {
    const wrapKey = await answerKey(answer, lock.salt);
    return lock.wraps.map((wrap) => unseal(wrapKey, wrap)).find(Boolean) ?? null;
}

function openLock(lock, key) {
    const stage = unseal(key, lock.body);
    if (!stage) throw new Error("Énigme : clé enregistrée invalide");
    return JSON.parse(stage.toString());
}

let pack;
function loadPack() {
    pack ??= JSON.parse(fs.readFileSync(PACK_FILE, "utf8"));
    return pack;
}

module.exports = { normalizeAnswer, seal, unseal, sealLock, tryLock, openLock, loadPack };
