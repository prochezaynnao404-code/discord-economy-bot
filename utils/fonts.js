const path = require("path");
const { GlobalFonts } = require("@napi-rs/canvas");

/*
==================================================
POLICES DES IMAGES ET PSEUDOS « STYLÉS »
Poppins ne contient que l'alphabet latin courant : les pseudos écrits avec des
lettres Unicode décoratives (𝓙𝓸𝓱𝓷, 𝐉𝐨𝐡𝐧, Ｊｏｈｎ, Ⓙⓞⓗⓝ, ᴊᴏʜɴ…) s'affichaient en carrés.
- plainText() ramène ces lettres à l'alphabet normal
- FONT() ajoute DejaVu en secours (grec, cyrillique, symboles…)
==================================================
*/

if (!GlobalFonts.has("Poppins")) {
    GlobalFonts.registerFromPath(path.join(__dirname, "../assets/fonts/Poppins-Bold.ttf"), "Poppins");
}
if (!GlobalFonts.has("DejaVuBold")) {
    GlobalFonts.registerFromPath(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"), "DejaVuBold");
}

for (const [name, file] of [
    ["CarteTitre", "DejaVuSerifCondensed-Bold.ttf"],
    ["CarteTexte", "DejaVuSerifCondensed-Italic.ttf"]
]) {
    if (!GlobalFonts.has(name)) GlobalFonts.registerFromPath(require.resolve(`dejavu-fonts-ttf/ttf/${file}`), name);
}
// Cartes à collectionner : titres et phrases
const TITLE_FONT = (size) => `${size}px CarteTitre, DejaVuBold`;
const TEXT_FONT = (size) => `${size}px CarteTexte, DejaVuBold`;

// Police d'une taille donnée, avec secours pour les caractères absents de Poppins
const FONT = (size) => `${size}px Poppins, DejaVuBold`;

// Petites capitales et lettres sans équivalent dans la normalisation Unicode
const LOOKALIKES = {
    ᴀ: "A",
    ʙ: "B",
    ᴄ: "C",
    ᴅ: "D",
    ᴇ: "E",
    ꜰ: "F",
    ɢ: "G",
    ʜ: "H",
    ɪ: "I",
    ᴊ: "J",
    ᴋ: "K",
    ʟ: "L",
    ᴍ: "M",
    ɴ: "N",
    ᴏ: "O",
    ᴘ: "P",
    ǫ: "Q",
    ʀ: "R",
    ꜱ: "S",
    ᴛ: "T",
    ᴜ: "U",
    ᴠ: "V",
    ᴡ: "W",
    ʏ: "Y",
    ᴢ: "Z"
};
const LOOKALIKE_RE = new RegExp(`[${Object.keys(LOOKALIKES).join("")}]`, "gu");

// Lettres carrées et carrées noires (🄰 🅰) : NFKC ne gère que les premières
const SQUARED = /[\u{1F130}-\u{1F149}\u{1F170}-\u{1F189}]/gu;
const squaredLetter = (ch) => {
    const cp = ch.codePointAt(0);
    const base = cp >= 0x1f170 ? 0x1f170 : 0x1f130;
    return String.fromCharCode(65 + cp - base);
};

function plainText(text) {
    if (!text) return "";
    return (
        String(text)
            // 𝓙 → J, Ｊ → J, Ⓙ → J, ﬁ → fi… (et recompose les accents : e + ́ → é)
            .normalize("NFKC")
            .replace(SQUARED, squaredLetter)
            .replace(LOOKALIKE_RE, (ch) => LOOKALIKES[ch])
            // Accents décoratifs restés seuls (texte barré J̶o̶h̶n̶, souligné…)
            .replace(/[\u0300-\u036f\u0489\u20d0-\u20ff]/g, "")
            // Caractères invisibles
            .replace(/[\u200b-\u200f\u2060-\u2064\ufeff]/g, "")
            .replace(/\s+/g, " ")
            .trim()
    );
}

module.exports = { FONT, TITLE_FONT, TEXT_FONT, plainText };
