const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const vm = require("node:vm");

const { seal, unseal } = require("./enigma");

/*
==================================================
L'ABÎME (deuxième énigme) : PAQUET CHIFFRÉ
Le code du bot est public : les textes ET les mécanismes des portes sont donc
dans data/abime.bin, chiffré avec la clé ABIME_KEY du .env de l'hébergeur.
Contenu : { config, modules: { nom: source } }. Seul le propriétaire de la clé
peut fabriquer un paquet accepté (AES-GCM) : un fichier modifié est refusé.
Sans la clé, /abime reste fermé et le reste du bot marche normalement.
Le module « main » exporte (config) => règles, voir abyssPanel.js.
==================================================
*/

const PACK_FILE = path.join(__dirname, "..", "data", "abime.bin");
const KEY_BYTES = 32;

// Clé de 32 octets écrite en base64url ; null si elle est absente ou mal copiée
function parseKey(text) {
    const key = Buffer.from(String(text ?? "").trim(), "base64url");
    return key.length === KEY_BYTES ? key : null;
}

const sealPack = (key, pack) => seal(key, Buffer.from(JSON.stringify(pack)));

// Charge les modules du paquet ; require("#nom") mène à un autre module du paquet
function compile(modules) {
    const loaded = new Map();
    const load = (name) => {
        if (loaded.has(name)) return loaded.get(name).exports;
        if (!Object.hasOwn(modules, name)) throw new Error(`module ${name} absent`);
        const filename = path.join(__dirname, `abime-${name}.js`);
        const outside = createRequire(filename);
        const module = { exports: {} };
        loaded.set(name, module);
        const run = vm.compileFunction(modules[name], ["module", "exports", "require"], { filename });
        run(module, module.exports, (id) => (id.startsWith("#") ? load(id.slice(1)) : outside(id)));
        return module.exports;
    };
    return load("main");
}

// Règles de l'énigme, ou null si la clé n'ouvre pas le paquet
function openPack(key, text) {
    const raw = unseal(key, text);
    if (!raw) return null;
    const { config, modules } = JSON.parse(raw.toString());
    return compile(modules)(config);
}

let rules;
function getRules() {
    if (rules !== undefined) return rules;
    rules = null;
    if (!process.env.ABIME_KEY) return rules;
    try {
        const key = parseKey(process.env.ABIME_KEY);
        rules = key && openPack(key, fs.readFileSync(PACK_FILE, "utf8"));
        if (!rules) console.error("❌ Abîme : ABIME_KEY n'ouvre pas data/abime.bin (clé mal copiée ?)");
    } catch (err) {
        console.error("❌ Abîme :", err.message);
    }
    return rules;
}

module.exports = { parseKey, sealPack, openPack, getRules, newKey: () => crypto.randomBytes(KEY_BYTES) };
