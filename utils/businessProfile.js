const { execFile } = require("child_process");
const path = require("path");

/*
==================================================
PROFIL PUBLIC D'UNE ENTREPRISE
- Nom, slogan, description, secteur, couleur et logo, modifiables par le fondateur
- Sans logo importé, un logo est créé automatiquement (utils/businessRender.js)
- Un logo importé est recadré et réencodé en PNG avant d'être enregistré :
  le fichier d'origine n'est jamais conservé ni renvoyé
==================================================
*/

const LIMITS = { name: 40, slogan: 80, description: 300 };
const ICON_SIZE = 256;
const ICON_MAX_BYTES = 4 * 1024 * 1024;
const ICON_MAX_SIDE = 4096;
const ICON_WORKER = path.join(__dirname, "iconWorker.js");

const SECTORS = {
    technologie: { emoji: "💻", name: "Technologie" },
    industrie: { emoji: "🏭", name: "Industrie" },
    commerce: { emoji: "🛒", name: "Commerce" },
    restauration: { emoji: "🍽️", name: "Restauration" },
    finance: { emoji: "💹", name: "Finance" },
    immobilier: { emoji: "🏠", name: "Immobilier" },
    transport: { emoji: "🚚", name: "Transport" },
    divertissement: { emoji: "🎮", name: "Divertissement" },
    sante: { emoji: "🩺", name: "Santé" },
    energie: { emoji: "⚡", name: "Énergie" },
    agriculture: { emoji: "🌾", name: "Agriculture" },
    mode: { emoji: "👗", name: "Art et mode" }
};

const PALETTE = [
    { name: "Bleu", hex: "#5b8def" },
    { name: "Violet", hex: "#a77bf3" },
    { name: "Rose", hex: "#ec6aa8" },
    { name: "Rouge", hex: "#f2545b" },
    { name: "Orange", hex: "#f79a4b" },
    { name: "Or", hex: "#f7c948" },
    { name: "Vert", hex: "#43c59e" },
    { name: "Turquoise", hex: "#2ec4b6" },
    { name: "Indigo", hex: "#7c83fd" },
    { name: "Gris", hex: "#8a94a6" }
];

// Couleur choisie, sinon une couleur automatique qui ne change jamais pour une même entreprise
const businessColor = (biz) => biz.color || PALETTE[biz.id % PALETTE.length].hex;

// Même couleur pour un embed (nombre attendu par Discord)
const embedColor = (biz) => parseInt(businessColor(biz).slice(1), 16);

// "Bleu", "#5B8DEF", "5b8def" ou "#58f" -> "#5b8def" ; null si ce n'est pas une couleur
function parseColor(input) {
    const value = input.trim().toLowerCase();
    const named = PALETTE.find((c) => c.name.toLowerCase() === value);
    if (named) return named.hex;
    const hex = value.replace(/^#/, "");
    if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
    if (/^[0-9a-f]{3}$/.test(hex)) return `#${[...hex].map((c) => c + c).join("")}`;
    return null;
}

// Texte sur une seule ligne, sans caractères de contrôle ni invisibles
// (sauf les liants Join_Control, utilisés par les emojis composés)
const cleanText = (text) =>
    text
        .replace(/(?:(?!\p{Join_Control})[\p{Cc}\p{Cf}])+/gu, " ")
        .replace(/\s+/g, " ")
        .trim();

// Reconnaît le format d'après le contenu (pas le nom du fichier) : PNG, JPEG, GIF ou WebP.
// Tout le reste est refusé, en particulier le SVG.
function imageFormat(buffer) {
    if (buffer.length < 12) return null;
    if (buffer.readUInt32BE(0) === 0x89504e47) return "png";
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
    if (buffer.toString("latin1", 0, 4) === "GIF8") return "gif";
    if (buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return "webp";
    return null;
}

// Décode l'image dans un processus séparé (voir iconWorker.js). null si illisible, trop longue ou plantage.
function convertIcon(buffer) {
    return new Promise((resolve) => {
        const child = execFile(
            process.execPath,
            [ICON_WORKER, String(ICON_SIZE)],
            {
                encoding: "buffer",
                timeout: 10_000,
                killSignal: "SIGKILL",
                maxBuffer: 2 * 1024 * 1024,
                windowsHide: true,
                // Ni le token ni les autres secrets du bot
                env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
            },
            (err, stdout) => resolve(!err && imageFormat(stdout) === "png" ? stdout : null)
        );
        child.on("error", () => resolve(null));
        // Le processus peut s'arrêter avant d'avoir tout lu
        child.stdin.on("error", () => {});
        child.stdin.end(buffer);
    });
}

// Image reçue -> logo carré en PNG, ou null si illisible.
// Une conversion à la fois : plusieurs imports en même temps ne saturent pas l'hébergeur.
let conversions = Promise.resolve();
function normalizeIcon(buffer) {
    if (!imageFormat(buffer)) return Promise.resolve(null);
    const result = conversions.then(() => convertIcon(buffer));
    conversions = result.catch(() => {});
    return result;
}

// Pièce jointe Discord -> { icon } ou { error } (message à afficher)
async function importIcon(attachment) {
    const unreadable = { error: "❌ Image illisible. Envoie un fichier **PNG, JPG, WebP ou GIF**." };
    if (attachment.size > ICON_MAX_BYTES) {
        return { error: `❌ Image trop lourde : ${ICON_MAX_BYTES / 1024 / 1024} Mo maximum.` };
    }
    // Discord ne donne pas de dimensions si le fichier n'est pas une image.
    // Elles sont vérifiées avant de décoder : un petit fichier peut cacher une image gigantesque.
    if (!attachment.width || !attachment.height) return unreadable;
    if (Math.max(attachment.width, attachment.height) > ICON_MAX_SIDE) {
        return { error: `❌ Image trop grande : ${ICON_MAX_SIDE} × ${ICON_MAX_SIDE} pixels maximum.` };
    }
    try {
        const res = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const icon = await normalizeIcon(Buffer.from(await res.arrayBuffer()));
        return icon ? { icon } : unreadable;
    } catch (err) {
        console.error("❌ Import du logo :", err.message);
        return { error: "❌ Impossible de récupérer l'image. Réessaie dans un instant." };
    }
}

module.exports = {
    LIMITS,
    ICON_SIZE,
    ICON_MAX_BYTES,
    ICON_MAX_SIDE,
    SECTORS,
    PALETTE,
    businessColor,
    embedColor,
    parseColor,
    cleanText,
    normalizeIcon,
    importIcon
};
