/*
==================================================
PERSONNAGE DE LA VILLE : TENUES
Chacun a un petit personnage pour se promener dans la ville 3D. Les couleurs
simples sont gratuites ; l'argent des autres articles est détruit. Un article
acheté l'est pour toujours. Le premier article de chaque partie est celui
de départ.
==================================================
*/

const K = 1_000;
const M = 1_000_000;

const AVATAR_PARTS = {
    shirt: {
        name: "Haut",
        items: {
            bleu: { name: "Bleu", price: 0, color: "#3f86c9" },
            rouge: { name: "Rouge", price: 0, color: "#e2574c" },
            vert: { name: "Vert", price: 0, color: "#4fa583" },
            jaune: { name: "Jaune", price: 0, color: "#f3b53f" },
            blanc: { name: "Blanc", price: 0, color: "#f4f1ea" },
            violet: { name: "Violet", price: 250 * K, color: "#7d62bd" },
            rose: { name: "Rose", price: 250 * K, color: "#f08cae" },
            noir: { name: "Noir", price: 250 * K, color: "#2b2f3a" },
            or: { name: "Doré", price: 10 * M, color: "#efbf35" }
        }
    },
    pants: {
        name: "Bas",
        items: {
            marine: { name: "Marine", price: 0, color: "#30394a" },
            jean: { name: "Jean", price: 0, color: "#4f74a8" },
            beige: { name: "Beige", price: 0, color: "#c9ad82" },
            gris: { name: "Gris", price: 0, color: "#7c838f" },
            rouge: { name: "Rouge", price: 250 * K, color: "#a93a34" },
            blanc: { name: "Blanc", price: 250 * K, color: "#f1eee6" }
        }
    },
    skin: {
        name: "Peau",
        items: {
            sable: { name: "Sable", price: 0, color: "#e6b894" },
            clair: { name: "Claire", price: 0, color: "#f6d7bf" },
            miel: { name: "Miel", price: 0, color: "#c98d5e" },
            brun: { name: "Brune", price: 0, color: "#8f5a3a" },
            ebene: { name: "Ébène", price: 0, color: "#5a3825" }
        }
    },
    hair: {
        name: "Cheveux",
        items: {
            brun: { name: "Bruns", price: 0, color: "#4a3226" },
            noir: { name: "Noirs", price: 0, color: "#22201f" },
            blond: { name: "Blonds", price: 0, color: "#e0b95c" },
            roux: { name: "Roux", price: 0, color: "#b5532a" },
            gris: { name: "Gris", price: 0, color: "#b9bcc2" },
            bleu: { name: "Bleus", price: 250 * K, color: "#3e7be0" },
            rose: { name: "Roses", price: 250 * K, color: "#ef6fa8" }
        }
    },
    hat: {
        name: "Chapeau",
        items: {
            aucun: { name: "Aucun", price: 0 },
            casquette: { name: "Casquette", price: 500 * K },
            bonnet: { name: "Bonnet", price: 500 * K },
            paille: { name: "Chapeau de paille", price: 1 * M },
            hautdeforme: { name: "Haut-de-forme", price: 5 * M },
            couronne: { name: "Couronne", price: 50 * M }
        }
    }
};

const DEFAULT_AVATAR = Object.fromEntries(
    Object.entries(AVATAR_PARTS).map(([part, { items }]) => [part, Object.keys(items)[0]])
);

// null si la partie ou l'article n'existe pas (la demande vient d'une page web)
function avatarItem(part, id) {
    if (typeof part !== "string" || typeof id !== "string") return null;
    if (!Object.hasOwn(AVATAR_PARTS, part) || !Object.hasOwn(AVATAR_PARTS[part].items, id)) return null;
    return AVATAR_PARTS[part].items[id];
}

// Ce que la page dessine : { shirt: "#…", pants: "#…", skin: "#…", hair: "#…", hat: "bonnet" }
function avatarStyle(avatar) {
    return Object.fromEntries(
        Object.entries(DEFAULT_AVATAR).map(([part, first]) => {
            const id = avatarItem(part, avatar[part]) ? avatar[part] : first;
            return [part, AVATAR_PARTS[part].items[id].color ?? id];
        })
    );
}

module.exports = { AVATAR_PARTS, DEFAULT_AVATAR, avatarItem, avatarStyle };
