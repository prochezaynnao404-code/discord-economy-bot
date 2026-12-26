/*
==================================================
MAISONS DE LA VILLE : PERSONNALISATION
Chaque donateur a une maison en ville. Il peut en changer les murs, le toit
et le jardin ; l'argent est détruit. Un style acheté l'est pour toujours :
on peut y revenir gratuitement. Le style d'origine est gratuit.
==================================================
*/

const K = 1_000;
const M = 1_000_000;

const HOUSE_PARTS = {
    wall: {
        name: "Murs",
        items: {
            origine: { name: "D'origine", price: 0 },
            rose: { name: "Rose", price: 500 * K, color: "#f0a8b8" },
            ciel: { name: "Bleu ciel", price: 500 * K, color: "#9cc7e8" },
            menthe: { name: "Menthe", price: 500 * K, color: "#a9dcc0" },
            lavande: { name: "Lavande", price: 500 * K, color: "#c5b3ea" },
            soleil: { name: "Soleil", price: 500 * K, color: "#f6cf6b" },
            marbre: { name: "Marbre", price: 5 * M, color: "#f7f5f0" },
            nuit: { name: "Bleu nuit", price: 5 * M, color: "#4a5b82" }
        }
    },
    roof: {
        name: "Toit",
        items: {
            origine: { name: "D'origine", price: 0 },
            rouge: { name: "Rouge", price: 250 * K, color: "#d0453a" },
            bleu: { name: "Bleu", price: 250 * K, color: "#3e6fb0" },
            vert: { name: "Vert", price: 250 * K, color: "#3f8f5f" },
            violet: { name: "Violet", price: 250 * K, color: "#7a56ad" },
            ardoise: { name: "Ardoise", price: 2 * M, color: "#4a5160" },
            or: { name: "Or", price: 25 * M, color: "#efbf35" }
        }
    },
    garden: {
        name: "Jardin",
        items: {
            origine: { name: "Aucun", price: 0 },
            fleurs: { name: "Fleurs", price: 500 * K },
            sapins: { name: "Sapins", price: 1 * M },
            lanternes: { name: "Lanternes", price: 3 * M },
            fontaine: { name: "Fontaine", price: 10 * M }
        }
    }
};

// null si la partie ou le style n'existe pas (la demande vient d'une page web)
function houseItem(part, id) {
    if (typeof part !== "string" || typeof id !== "string") return null;
    if (!Object.hasOwn(HOUSE_PARTS, part) || !Object.hasOwn(HOUSE_PARTS[part].items, id)) return null;
    return HOUSE_PARTS[part].items[id];
}

// Ce que la page dessine : { wall: "#…", roof: "#…", garden: "fleurs" }, sans ce qui est d'origine
function houseStyle(house) {
    const style = {};
    for (const part of Object.keys(HOUSE_PARTS)) {
        const id = house?.[part];
        const item = houseItem(part, id);
        if (item && id !== "origine") style[part] = item.color ?? id;
    }
    return style;
}

module.exports = { HOUSE_PARTS, houseItem, houseStyle };
