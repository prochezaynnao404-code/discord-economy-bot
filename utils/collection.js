const { newYearState } = require("./newYear");

/*
==================================================
CARTES À COLLECTIONNER : RÈGLES
- On ouvre des paquets : un gratuit par jour, les autres se paient (l'argent
  est détruit)
- 5 familles de 6 cartes ; une famille complète donne une récompense, une fois
- Les doubles se recyclent en éclats, qui servent à fabriquer la carte voulue
- Un membre qui est d'accord a sa propre carte, trouvable sur son serveur. S'il
  change d'avis, elle disparaît des paquets et son nom n'est plus montré
- Chaque carte a une version brillante, très rare, notée « chat* »
- Les cartes d'événement ne sortent que pendant leur fête ; elles ne comptent
  pas dans les 30 cartes de l'album
==================================================
*/

// dust : éclats rendus par un double ; craft : éclats pour la fabriquer ; force : en combat
const RARITIES = {
    commune: { name: "Commune", emoji: "⚪", color: "#a3acbd", dust: 1, craft: 8, force: 5 },
    rare: { name: "Rare", emoji: "🔵", color: "#5b8def", dust: 4, craft: 30, force: 6 },
    epique: { name: "Épique", emoji: "🟣", color: "#a77bf3", dust: 20, craft: 120, force: 7 },
    legendaire: { name: "Légendaire", emoji: "🟡", color: "#f7c948", dust: 80, craft: 500, force: 8 },
    membre: { name: "Membre", emoji: "🟢", color: "#43c59e", dust: 5, craft: null, force: 6 },
    evenement: { name: "Événement", emoji: "🎆", color: "#ff7ac0", dust: 10, craft: null, force: 7 },
    unique: { name: "Unique", emoji: "🗝️", color: "#8f7bff", dust: 0, craft: null, force: 9 }
};

// Dans chaque famille : 2 communes, 2 rares, 1 épique, 1 légendaire
const FAMILY_RARITIES = ["commune", "commune", "rare", "rare", "epique", "legendaire"];
const FAMILIES = {
    animaux: {
        name: "Animaux",
        emoji: "🐾",
        colors: ["#fff6e6", "#ffd59a"],
        cards: [
            ["chat", "Chat du quartier", "🐱", "Il connaît tous les toits du quartier."],
            ["poisson", "Poisson rouge", "🐟", "Il a déjà oublié pourquoi il est là."],
            ["hibou", "Hibou sage", "🦉", "Il répond toujours, mais jamais avant minuit."],
            ["renard", "Renard malin", "🦊", "Si une affaire est trop belle, c'est la sienne."],
            ["panda", "Panda gourmand", "🐼", "Douze heures de repas, douze heures de sieste."],
            ["baleine", "Baleine céleste", "🐋", "Elle nage entre les étoiles, une fois par siècle."]
        ]
    },
    cuisine: {
        name: "Cuisine",
        emoji: "🍕",
        colors: ["#fff0f5", "#ffb4cd"],
        cards: [
            ["pizza", "Part de pizza", "🍕", "La dernière part. Personne n'a rien vu."],
            ["donut", "Donut rose", "🍩", "Le trou est offert par la maison."],
            ["burger", "Burger maison", "🍔", "Trop grand pour une seule bouche."],
            ["sushi", "Sushi saumon", "🍣", "Coupé d'un seul geste, avalé d'un seul coup."],
            ["gateau", "Gâteau de fête", "🎂", "On fête quoi ? Peu importe, coupe !"],
            ["glace", "Glace royale", "🍨", "Elle règne sur l'été et ne fond jamais."]
        ]
    },
    espace: {
        name: "Espace",
        emoji: "🚀",
        colors: ["#eceeff", "#aab0f5"],
        cards: [
            ["lune", "Pleine lune", "🌕", "Ce soir, elle éclaire toute la ville."],
            ["comete", "Comète", "☄️", "Fais un vœu, elle ne repassera pas demain."],
            ["fusee", "Fusée", "🚀", "Prochain arrêt : beaucoup plus haut."],
            ["saturne", "Saturne", "🪐", "La seule planète qui porte sa bague."],
            ["astronaute", "Astronaute", "👨‍🚀", "Parti chercher du pain. Pas encore rentré."],
            ["trounoir", "Trou noir", "🌌", "Même la lumière n'en revient pas."]
        ]
    },
    casino: {
        name: "Casino",
        emoji: "🎰",
        colors: ["#e6f9ee", "#93d6b2"],
        cards: [
            ["de", "Dé porte-bonheur", "🎲", "Il tombe toujours du bon côté. Ou presque."],
            ["jeton", "Jeton", "🪙", "Petit, rond, et déjà misé."],
            ["as", "As de pique", "🃏", "Il attendait dans la manche."],
            ["cerises", "Cerises", "🍒", "Trois à la suite et la salle se lève."],
            ["roulette", "Roulette", "🎡", "Rouge ou noir ? Elle le sait déjà."],
            ["diamant", "Diamant", "💎", "Il a fait sauter la banque, deux fois."]
        ]
    },
    ville: {
        name: "Ville",
        emoji: "🏙️",
        colors: ["#eef8ff", "#a3d4fb"],
        cards: [
            ["cabane", "Cabane", "🛖", "Petite, chaude, et payée comptant."],
            ["fontaine", "Fontaine", "⛲", "Une pièce dedans, un vœu dehors."],
            ["phare", "Phare", "🗼", "Il ramène tout le monde à bon port."],
            ["pont", "Grand pont", "🌉", "Il relie ceux qui ne se parlaient plus."],
            ["gratteciel", "Gratte-ciel", "🏙️", "Du dernier étage, on voit demain."],
            ["chateau", "Château", "🏰", "On dit que son trésor est encore dedans."]
        ]
    }
};

// Séries limitées : available dit si elles sortent des paquets en ce moment
const EVENT_FAMILIES = {
    nouvelan2027: {
        name: "Nouvel An 2027",
        emoji: "🎆",
        edition: 2027,
        colors: ["#fff0f8", "#ffb3da"],
        when: "du 31 décembre 2026 au 6 janvier 2027",
        available(now) {
            const { phase, edition } = newYearState(now);
            return phase === "ouvert" && edition === 2027;
        },
        cards: [
            ["feudartifice", "Bouquet final", "🎆", "Toute la ville a levé les yeux en même temps."],
            ["champagne", "Coupe de minuit", "🥂", "À la tienne, et à l'année qui vient !"],
            ["horloge", "Douze coups", "🕛", "Elle ne sonne vraiment qu'une fois par an."],
            ["galette", "Galette des rois", "👑", "La fève est dans la part du plus jeune."],
            ["confettis", "Pluie de confettis", "🎊", "On en retrouvera encore cet été."],
            ["trefle", "Trèfle de l'An", "🍀", "Quatre feuilles, trois cent soixante-cinq chances."]
        ]
    }
};
// Un seul exemplaire dans tout le jeu, pour le premier qui résout /enigme ou /abime
const UNIQUE_CARD = "clef";
const UNIQUE_CARDS_BY_RIDDLE = { enigme: UNIQUE_CARD, abime: "abime" };
const UNIQUE_FAMILIES = {
    enigme: {
        name: "L'Énigme",
        emoji: "🗝️",
        colors: ["#d8d0ff", "#8f7bff"],
        cards: [[UNIQUE_CARD, "La Clef", "🗝️", "Il n'en existe qu'une. Elle a choisi."]]
    },
    abime: {
        name: "L'Abîme",
        emoji: "🕳️",
        colors: ["#3a3550", "#0b0a12"],
        cards: [["abime", "L'Abîme", "🕳️", "Tu l'as regardé. Il a cligné le premier."]]
    }
};
const ALL_FAMILIES = { ...FAMILIES, ...EVENT_FAMILIES, ...UNIQUE_FAMILIES };

const CARDS = Object.entries(FAMILIES).flatMap(([family, { cards }]) =>
    cards.map(([id, name, emoji, text], i) => ({ id, name, emoji, text, family, rarity: FAMILY_RARITIES[i] }))
);
CARDS.forEach((card, i) => (card.number = i + 1));
const CARD_BY_ID = new Map(CARDS.map((c) => [c.id, c]));

const EVENT_CARDS = Object.entries(EVENT_FAMILIES).flatMap(([family, { cards, edition }]) =>
    cards.map(([id, name, emoji, text]) => ({ id, name, emoji, text, family, edition, rarity: "evenement" }))
);

const UNIQUE_CARDS = Object.entries(UNIQUE_FAMILIES).flatMap(([family, { cards }]) =>
    cards.map(([id, name, emoji, text]) => ({ id, name, emoji, text, family, rarity: "unique" }))
);

/* ---------- Versions brillantes ---------- */

const SHINY_MARK = "*";
const SHINY_DUST = 10; // un double brillant rend 10 fois plus d'éclats
const isShiny = (id) => id.endsWith(SHINY_MARK);
const baseOf = (id) => (isShiny(id) ? id.slice(0, -SHINY_MARK.length) : id);
const shinyOf = (id) => baseOf(id) + SHINY_MARK;

// Toutes les cartes dessinées, normales et brillantes ; art : l'identifiant du dessin
const KNOWN = new Map(
    [...CARDS, ...EVENT_CARDS, ...UNIQUE_CARDS].flatMap((card) => {
        const { force } = RARITIES[card.rarity];
        return [
            [card.id, { ...card, art: card.id, shiny: false, force }],
            [shinyOf(card.id), { ...card, id: shinyOf(card.id), art: card.id, shiny: true, force: force + 1 }]
        ];
    })
);
// undefined pour une carte de membre ou inconnue
const cardOf = (id) => KNOWN.get(id);

// odds : chances de chaque rareté, pour chaque carte du paquet ; shiny : chance qu'elle soit brillante
const PACKS = {
    gratuit: {
        name: "Paquet du jour",
        emoji: "🎁",
        price: 0,
        size: 3,
        odds: { commune: 0.6, rare: 0.29, epique: 0.09, legendaire: 0.02 },
        shiny: 0.01
    },
    classique: {
        name: "Paquet classique",
        emoji: "🃏",
        price: 250_000,
        size: 5,
        odds: { commune: 0.54, rare: 0.31, epique: 0.12, legendaire: 0.03 },
        shiny: 0.01
    },
    premium: {
        name: "Paquet premium",
        emoji: "💠",
        price: 5_000_000,
        size: 5,
        odds: { rare: 0.54, epique: 0.34, legendaire: 0.12 },
        shiny: 0.03
    }
};

// Carte sauvage, qui apparaît dans un salon (voir randomEvents.js)
const WILD = { odds: { commune: 0.4, rare: 0.37, epique: 0.16, legendaire: 0.07 }, shiny: 0.05 };

const EVENT_CHANCE = 0.5; // que la première carte d'un paquet soit celle de la fête en cours
const MEMBER_CHANCE = 0.25; // que la dernière carte d'un paquet soit celle d'un membre
const FAMILY_REWARD = { money: 500_000, xp: 500 };

const MEMBER_PREFIX = "membre:";
const memberCard = (userId) => MEMBER_PREFIX + userId;
const memberOf = (cardId) => (cardId.startsWith(MEMBER_PREFIX) ? cardId.slice(MEMBER_PREFIX.length) : null);

// Rareté d'une carte ; null si elle n'existe pas
const rarityOf = (cardId) => (memberOf(cardId) ? "membre" : (cardOf(cardId)?.rarity ?? null));

// Elle reste avec son propriétaire : ni vente, ni échange
const isUnique = (cardId) => rarityOf(cardId) === "unique";

function drawRarity(odds, roll) {
    let left = roll;
    const list = Object.entries(odds);
    for (const [rarity, chance] of list) if ((left -= chance) < 0) return rarity;
    return list[0][0];
}

const pickOne = (list, random) => list[Math.floor(random() * list.length)];

const maybeShiny = (id, chance, random) => (random() >= 1 - chance ? shinyOf(id) : id);

function drawCard({ odds, shiny }, random) {
    const rarity = drawRarity(odds, random());
    const { id } = pickOne(
        CARDS.filter((c) => c.rarity === rarity),
        random
    );
    return maybeShiny(id, shiny, random);
}

// Série de la fête en cours ; undefined le reste du temps
const currentEvent = (now = Date.now()) => Object.values(EVENT_FAMILIES).find((f) => f.available(now));

const drawWild = (random = Math.random) => drawCard(WILD, random);

// members : joueurs dont la carte peut sortir ici
function drawPack(pack, members, random = Math.random, now = Date.now()) {
    const { size } = PACKS[pack];
    const cards = Array.from({ length: size }, () => drawCard(PACKS[pack], random));
    const event = currentEvent(now);
    if (event && random() < EVENT_CHANCE)
        cards[0] = maybeShiny(pickOne(event.cards, random)[0], PACKS[pack].shiny, random);
    if (members.length && random() < MEMBER_CHANCE) {
        cards[size - 1] = memberCard(pickOne(members, random));
    }
    return cards;
}

module.exports = {
    RARITIES,
    FAMILIES,
    CARDS,
    CARD_BY_ID,
    PACKS,
    MEMBER_CHANCE,
    FAMILY_REWARD,
    memberCard,
    memberOf,
    rarityOf,
    drawRarity,
    drawPack,
    drawWild,
    EVENT_FAMILIES,
    EVENT_CARDS,
    UNIQUE_FAMILIES,
    UNIQUE_CARD,
    UNIQUE_CARDS,
    UNIQUE_CARDS_BY_RIDDLE,
    isUnique,
    EVENT_CHANCE,
    ALL_FAMILIES,
    SHINY_DUST,
    currentEvent,
    cardOf,
    baseOf,
    shinyOf,
    isShiny
};
