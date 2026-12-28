const crypto = require("node:crypto");

/*
==================================================
CHIFFREMENT DE L'ABÎME (AES-256-GCM)
Un paquet modifié, ou ouvert avec une autre clé, est refusé.
==================================================
*/

const [IV, TAG] = [12, 16];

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

module.exports = { normalizeAnswer, seal, unseal };
