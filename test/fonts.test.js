const test = require("node:test");
const assert = require("node:assert");

const { plainText } = require("../utils/fonts");

test("pseudos stylés : ramenés à l'alphabet normal", () => {
    const cases = {
        "𝓙𝓸𝓱𝓷 𝓓𝓸𝓮": "John Doe", // cursive
        "𝐉𝐨𝐡𝐧": "John", // gras mathématique
        "𝔍𝔬𝔥𝔫": "John", // gothique
        "𝙹𝚘𝚑𝚗": "John", // machine à écrire
        Ｊｏｈｎ: "John", // pleine largeur
        "Ⓙⓞⓗⓝ": "John", // entourées
        "🅹🅾🅷🅽": "JOHN", // carrés noirs
        "🄹🄾🄷🄽": "JOHN", // carrés
        "ᴊᴏʜɴ ᴅᴏᴇ": "JOHN DOE", // petites capitales
        J̶o̶h̶n̶: "John", // barré
        "J\u200bo\u200bhn": "John" // caractères invisibles
    };
    for (const [input, expected] of Object.entries(cases)) assert.strictEqual(plainText(input), expected, input);
});

test("pseudos normaux : inchangés (accents, emojis, autres alphabets)", () => {
    for (const name of ["Élodie", "Zoé_92", "Ἀλέξης", "Дмитрий", "李华", "Bob 🐸", "Ça va ?"]) {
        assert.strictEqual(plainText(name), name.normalize("NFC"), name);
    }
    assert.strictEqual(plainText("é"), "é"); // accent séparé : recomposé, pas supprimé
    assert.strictEqual(plainText(""), "");
    assert.strictEqual(plainText(null), "");
});
