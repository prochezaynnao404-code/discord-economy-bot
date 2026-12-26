/*
==================================================
VIE DE LA VILLE : LIVRE D'OR
Chaque habitant peut laisser un petit mot sur sa maison, lu par tout le
serveur. Pas de lien, et un admin peut effacer un mot.
==================================================
*/

const WORD_MAX = 120;
const LINK =
    /https?:|www\.|discord(?:app)?\.(?:gg|com)|\b[a-z0-9-]+\.(?:com|net|org|fr|gg|io|xyz|ru|me|co|link|shop)\b/i;

// { status: "ok" | "invalid" | "long" | "link", text }
function cleanWord(raw) {
    if (typeof raw !== "string") return { status: "invalid" };
    // Sans caractères invisibles (sauf celui qui assemble les emojis) ni accents empilés à l'infini
    const text = raw
        .normalize("NFC")
        .replace(/[\p{Cc}\p{Z}]+/gu, " ")
        .replace(/(?!\u{200d})\p{Cf}/gu, "")
        .replace(/(\p{M}{2})\p{M}+/gu, "$1")
        .trim();
    if ([...text].length > WORD_MAX) return { status: "long" };
    if (LINK.test(text)) return { status: "link" };
    return { status: "ok", text };
}

module.exports = { WORD_MAX, cleanWord };
