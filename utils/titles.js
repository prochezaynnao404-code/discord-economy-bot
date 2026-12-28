/*
==================================================
TITRES
- Débloqués par des exploits (vérifiés à partir des stats)
  ou achetés en boutique (l'argent est détruit)
- Un titre débloqué est gardé pour toujours, même si la
  condition n'est plus remplie (ex. on redevient pauvre)
- On équipe un titre : il s'affiche sur le profil
==================================================
*/

const RARITIES = {
    commun: { label: "Commun", emoji: "⚪", color: "#a3acbd", order: 0 },
    rare: { label: "Rare", emoji: "🔵", color: "#5b8def", order: 1 },
    epique: { label: "Épique", emoji: "🟣", color: "#a77bf3", order: 2 },
    legendaire: { label: "Légendaire", emoji: "🟡", color: "#f7c948", order: 3 },
    mythique: { label: "Mythique", emoji: "🔴", color: "#f2545b", order: 4 }
};

const CATEGORIES = {
    economie: "💰 Économie",
    activite: "💬 Activité",
    niveaux: "✨ Niveaux",
    entreprise: "🏢 Entreprise",
    bar: "🍻 Bar",
    jeux: "🎮 Jeux",
    travail: "💼 Travail",
    crime: "🦹 Crime",
    art: "🎨 Art",
    nouvelan: "🎆 Nouvel An",
    noel: "🎄 Noël",
    monument: "🗽 Monument",
    mariage: "💍 Mariage",
    encheres: "🔨 Enchères",
    cartes: "🃏 Cartes",
    enigme: "🗝️ Énigme",
    boutique: "🛒 Boutique"
};

const M = 1_000_000;

// goal : objectif ; value(ctx) : progression actuelle
// retired : ne s'obtient plus, affiché seulement à ceux qui l'ont
const TITLES = [
    // Économie
    {
        id: "epargnant",
        name: "Petit épargnant",
        rarity: "commun",
        category: "economie",
        hint: "Avoir 100 000 $ en banque",
        goal: 100_000,
        value: (c) => c.bank
    },
    {
        id: "millionnaire",
        name: "Millionnaire",
        rarity: "rare",
        category: "economie",
        hint: "Posséder 1 000 000 $ (poche + banque)",
        goal: M,
        value: (c) => c.wealth
    },
    {
        id: "magnat",
        name: "Magnat",
        rarity: "epique",
        category: "economie",
        hint: "Posséder 50 000 000 $",
        goal: 50 * M,
        value: (c) => c.wealth
    },
    {
        id: "cresus",
        name: "Crésus",
        rarity: "legendaire",
        category: "economie",
        hint: "Posséder 500 000 000 $",
        goal: 500 * M,
        value: (c) => c.wealth
    },
    {
        id: "contribuable",
        name: "Contribuable modèle",
        rarity: "rare",
        category: "economie",
        hint: "Payer 1 000 000 $ d'impôt sur la fortune au total",
        goal: M,
        value: (c) => c.taxPaid
    },

    // Activité
    {
        id: "bavard",
        name: "Bavard",
        rarity: "commun",
        category: "activite",
        hint: "Envoyer 1 000 messages",
        goal: 1000,
        value: (c) => c.messages
    },
    {
        id: "moulin",
        name: "Moulin à paroles",
        rarity: "rare",
        category: "activite",
        hint: "Envoyer 10 000 messages",
        goal: 10_000,
        value: (c) => c.messages
    },
    {
        id: "voix",
        name: "Voix d'or",
        rarity: "rare",
        category: "activite",
        hint: "Passer 100 h en vocal",
        goal: 100 * 3600,
        value: (c) => c.voice,
        unit: "h"
    },
    {
        id: "assidu",
        name: "Assidu",
        rarity: "commun",
        category: "activite",
        hint: "Atteindre une série de 7 daily",
        goal: 7,
        value: (c) => c.dailyStreak
    },

    // Niveaux
    {
        id: "motive",
        name: "Débutant motivé",
        rarity: "commun",
        category: "niveaux",
        hint: "Atteindre le niveau 5",
        goal: 5,
        value: (c) => c.level
    },
    {
        id: "veteran",
        name: "Vétéran",
        rarity: "rare",
        category: "niveaux",
        hint: "Atteindre le niveau 25",
        goal: 25,
        value: (c) => c.level
    },
    {
        id: "legende",
        name: "Légende vivante",
        rarity: "legendaire",
        category: "niveaux",
        hint: "Atteindre le niveau 75",
        goal: 75,
        value: (c) => c.level
    },
    {
        id: "numero1",
        name: "Numéro 1",
        rarity: "mythique",
        category: "niveaux",
        hint: "Être 1er du classement des niveaux",
        goal: 1,
        value: (c) => (c.rank === 1 && c.level > 1 ? 1 : 0)
    },

    // Entreprise
    {
        id: "entrepreneur",
        name: "Entrepreneur",
        rarity: "rare",
        category: "entreprise",
        hint: "Fonder une entreprise",
        goal: 1,
        value: (c) => (c.business ? 1 : 0)
    },
    {
        id: "empire",
        name: "Empire industriel",
        rarity: "epique",
        category: "entreprise",
        hint: "Encaisser 50 000 000 $ avec ton entreprise",
        goal: 50 * M,
        value: (c) => c.business?.totalEarned ?? 0
    },
    {
        id: "robots",
        name: "Roi des robots",
        rarity: "epique",
        category: "entreprise",
        hint: "Posséder 10 robots",
        goal: 10,
        value: (c) => c.botCount
    },
    {
        id: "employe",
        name: "Employé modèle",
        rarity: "rare",
        category: "entreprise",
        hint: "Être élu employé du mois",
        goal: 1,
        value: (c) => c.awards
    },
    {
        id: "employeannee",
        name: "Employé de l'année",
        rarity: "legendaire",
        category: "entreprise",
        hint: "Être élu employé du mois 3 fois",
        goal: 3,
        value: (c) => c.awards
    },
    {
        id: "fournisseur",
        name: "Fournisseur officiel",
        rarity: "rare",
        category: "entreprise",
        hint: "Honorer 25 commandes spéciales à l'usine",
        goal: 25,
        value: (c) => c.contractsDone
    },
    {
        id: "delocalise",
        name: "Délocalisateur",
        rarity: "epique",
        category: "entreprise",
        hint: "Délocaliser son usine (gagner une étoile)",
        goal: 1,
        value: (c) => c.factoryStars
    },
    {
        id: "baronindustrie",
        name: "Baron de l'industrie",
        rarity: "legendaire",
        category: "entreprise",
        hint: "Atteindre 5 étoiles d'usine",
        goal: 5,
        value: (c) => c.factoryStars
    },
    {
        id: "capitaine",
        name: "Capitaine d'industrie",
        rarity: "epique",
        category: "entreprise",
        hint: "Construire un complexe industriel (choix au niveau max de l'usine)",
        goal: 1,
        value: (c) => c.complexLevel
    },
    {
        id: "automobile",
        name: "Roi de l'automobile",
        rarity: "legendaire",
        category: "entreprise",
        hint: "Expédier 1 000 voitures depuis le complexe",
        goal: 1000,
        value: (c) => c.carsShipped
    },
    {
        id: "tycoon",
        name: "Tycoon intergalactique",
        rarity: "mythique",
        category: "entreprise",
        hint: "Atteindre 10 étoiles d'usine",
        goal: 10,
        value: (c) => c.factoryStars
    },

    // Bar
    {
        id: "comptoir",
        name: "Pilier de comptoir",
        rarity: "rare",
        category: "bar",
        hint: "Boire 50 verres au bar",
        goal: 50,
        value: (c) => c.drinks
    },
    {
        id: "genereux",
        name: "Généreux",
        rarity: "rare",
        category: "bar",
        hint: "Offrir 10 verres",
        goal: 10,
        value: (c) => c.drinksOffered
    },

    // Jeux
    {
        id: "joueur",
        name: "Joueur",
        rarity: "commun",
        category: "jeux",
        hint: "Gagner 10 parties de mini-jeux",
        goal: 10,
        value: (c) => c.gameWins
    },
    {
        id: "champion",
        name: "Champion",
        rarity: "epique",
        category: "jeux",
        hint: "Gagner 100 parties de mini-jeux",
        goal: 100,
        value: (c) => c.gameWins
    },
    {
        id: "opportuniste",
        name: "Opportuniste",
        rarity: "rare",
        category: "activite",
        hint: "Gagner 25 événements aléatoires",
        goal: 25,
        value: (c) => c.eventWins
    },
    {
        id: "coup_de_grace",
        name: "Coup de grâce",
        rarity: "rare",
        category: "jeux",
        hint: "Porter le coup fatal à un boss de serveur",
        goal: 1,
        value: (c) => c.bossKills
    },
    {
        id: "fleau_des_boss",
        name: "Fléau des boss",
        rarity: "epique",
        category: "jeux",
        hint: "Infliger 250 000 dégâts aux boss au total",
        goal: 250_000,
        value: (c) => c.bossDamage
    },
    {
        id: "vainqueur_tournoi",
        name: "Vainqueur de tournoi",
        rarity: "rare",
        category: "jeux",
        hint: "Gagner un tournoi (/tournoi)",
        goal: 1,
        value: (c) => c.tournamentWins
    },
    {
        id: "legende_tournois",
        name: "Légende des tournois",
        rarity: "legendaire",
        category: "jeux",
        hint: "Gagner 10 tournois",
        goal: 10,
        value: (c) => c.tournamentWins
    },

    // Crime (braquages en équipe)
    {
        id: "complice",
        name: "Complice",
        rarity: "commun",
        category: "crime",
        hint: "Participer à un braquage en équipe",
        goal: 1,
        value: (c) => c.heists
    },
    {
        id: "taulard",
        name: "Taulard",
        rarity: "commun",
        category: "crime",
        hint: "Aller 3 fois en prison",
        goal: 3,
        value: (c) => c.jailCount
    },
    {
        id: "braqueur",
        name: "Braqueur",
        rarity: "rare",
        category: "crime",
        hint: "Réussir 5 braquages en équipe",
        goal: 5,
        value: (c) => c.heistsWon
    },
    {
        id: "ennemipublic",
        name: "Ennemi public n°1",
        rarity: "epique",
        category: "crime",
        hint: "Réussir 25 braquages en équipe",
        goal: 25,
        value: (c) => c.heistsWon
    },
    {
        id: "cerveau",
        name: "Cerveau du crime",
        rarity: "legendaire",
        category: "crime",
        hint: "Amasser 10 000 000 $ en braquages",
        goal: 10 * M,
        value: (c) => c.heistLoot
    },

    // Travail (/work)
    {
        id: "bosseur",
        name: "Bosseur",
        rarity: "commun",
        category: "travail",
        hint: "Réussir 25 services avec /work",
        goal: 25,
        value: (c) => c.workShifts
    },
    {
        id: "acharne",
        name: "Acharné du boulot",
        rarity: "rare",
        category: "travail",
        hint: "Réussir 150 services avec /work",
        goal: 150,
        value: (c) => c.workShifts
    },
    {
        id: "directeur",
        name: "Directeur général",
        rarity: "epique",
        category: "travail",
        hint: "Atteindre le grade Directeur (300 services)",
        goal: 300,
        value: (c) => c.workShifts
    },
    {
        id: "salaireministre",
        name: "Salaire de ministre",
        rarity: "legendaire",
        category: "travail",
        hint: "Gagner 10 000 000 $ avec /work",
        goal: 10 * M,
        value: (c) => c.workEarned
    },

    // Art (dessin)
    {
        id: "artiste",
        name: "Artiste en herbe",
        rarity: "commun",
        category: "art",
        hint: "Enregistrer 3 œuvres dans ta galerie",
        goal: 3,
        value: (c) => c.works
    },
    {
        id: "admire",
        name: "Artiste admiré",
        rarity: "rare",
        category: "art",
        hint: "Recevoir 10 ❤️ sur tes œuvres",
        goal: 10,
        value: (c) => c.likes
    },
    {
        id: "maitre",
        name: "Maître de l'art",
        rarity: "epique",
        category: "art",
        hint: "Recevoir 50 ❤️ sur tes œuvres",
        goal: 50,
        value: (c) => c.likes
    },
    {
        id: "devin",
        name: "Devin",
        rarity: "rare",
        category: "art",
        hint: "Deviner 20 mots à « Dessine et devine »",
        goal: 20,
        value: (c) => c.drawGuesses
    },
    {
        id: "duoparfait",
        name: "Duo parfait",
        rarity: "epique",
        category: "art",
        hint: "Faire 450 points en une partie de « Dessine et devine »",
        goal: 450,
        value: (c) => c.drawBest
    },

    // Nouvel An (/nouvelan)
    {
        id: "minuit",
        name: "Premier de l'An",
        rarity: "rare",
        category: "nouvelan",
        hint: "Trinquer avec le serveur le 1er janvier",
        goal: 1,
        value: (c) => c.toasts
    },
    {
        id: "fetard",
        name: "Fêtard",
        rarity: "epique",
        category: "nouvelan",
        hint: "Recevoir 4 étrennes au même Nouvel An",
        goal: 4,
        value: (c) => c.newYearGifts
    },
    {
        id: "grandmillesime",
        name: "Grand Millésime",
        rarity: "legendaire",
        category: "nouvelan",
        hint: "Recevoir les 7 étrennes du même Nouvel An",
        goal: 7,
        value: (c) => c.newYearGifts
    },

    {
        id: "roiconfetti",
        name: "Roi du Confetti",
        rarity: "epique",
        category: "nouvelan",
        hint: "Dépenser 120 confettis au même Nouvel An",
        goal: 120,
        value: (c) => c.confettiSpent
    },
    {
        id: "resolu",
        name: "Résolu",
        rarity: "legendaire",
        category: "nouvelan",
        hint: "Tenir les 4 résolutions du même Nouvel An",
        goal: 4,
        value: (c) => c.resolutionsKept
    },
    {
        id: "veinard",
        name: "Veinard de l'An",
        rarity: "mythique",
        category: "nouvelan",
        hint: "Gagner la tombola du Nouvel An",
        goal: 1,
        value: (c) => c.tombolaWins
    },

    // Noël (ancien calendrier de l'Avent)
    {
        id: "lutin",
        name: "Lutin de Noël",
        rarity: "rare",
        category: "noel",
        hint: "Ouvrir 12 cases du calendrier de l'Avent la même année",
        goal: 12,
        value: (c) => c.adventBest,
        retired: true
    },
    {
        id: "perenoel",
        name: "Père Noël",
        rarity: "legendaire",
        category: "noel",
        hint: "Ouvrir les 24 cases du calendrier de l'Avent la même année",
        goal: 24,
        value: (c) => c.adventBest,
        retired: true
    },

    // Mariage (/mariage)
    {
        id: "jeunesmaries",
        name: "Jeune marié·e",
        rarity: "rare",
        category: "mariage",
        hint: "Se marier",
        goal: 1,
        value: (c) => (c.married ? 1 : 0)
    },
    {
        id: "noces",
        name: "Noces de coton",
        rarity: "epique",
        category: "mariage",
        hint: "Rester marié·e 30 jours",
        goal: 30,
        value: (c) => c.marriedDays
    },
    {
        id: "ameternelle",
        name: "Âme sœur",
        rarity: "legendaire",
        category: "mariage",
        hint: "Rester marié·e 365 jours",
        goal: 365,
        value: (c) => c.marriedDays
    },

    // Monument du serveur (/monument)
    {
        id: "mecene",
        name: "Mécène",
        rarity: "rare",
        category: "monument",
        hint: "Donner 10 000 000 $ au monument du serveur",
        goal: 10 * M,
        value: (c) => c.donated
    },
    {
        id: "batisseur",
        name: "Bâtisseur",
        rarity: "epique",
        category: "monument",
        hint: "Donner 100 000 000 $ au monument du serveur",
        goal: 100 * M,
        value: (c) => c.donated
    },
    {
        id: "bienfaiteur",
        name: "Bienfaiteur du serveur",
        rarity: "legendaire",
        category: "monument",
        hint: "Donner 1 000 000 000 $ au monument du serveur",
        goal: 1000 * M,
        value: (c) => c.donated
    },
    {
        id: "bonvoisin",
        name: "Bon voisin",
        rarity: "commun",
        category: "monument",
        hint: "Donner au monument 3 jours de suite, même un peu",
        goal: 3,
        value: (c) => c.giftStreak
    },
    {
        id: "fidele",
        name: "Fidèle du chantier",
        rarity: "rare",
        category: "monument",
        hint: "Donner au monument 7 jours de suite, même un peu",
        goal: 7,
        value: (c) => c.giftStreak
    },
    {
        id: "coeurville",
        name: "Cœur de la ville",
        rarity: "epique",
        category: "monument",
        hint: "Donner au monument 30 jours de suite, même un peu",
        goal: 30,
        value: (c) => c.giftStreak
    },
    {
        id: "pilierville",
        name: "Pilier de la ville",
        rarity: "legendaire",
        category: "monument",
        hint: "Donner au monument 100 jours de suite, même un peu",
        goal: 100,
        value: (c) => c.giftStreak
    },
    {
        id: "architecte",
        name: "Grand architecte",
        rarity: "mythique",
        category: "monument",
        hint: "Être le plus gros donateur d'un monument terminé",
        goal: 1,
        value: (c) => c.architect
    },

    // Enchères (/encheres) : gagner des ventes, et les lots exclusifs (uniques sur le serveur)
    {
        id: "adjuge",
        name: "Adjugé, vendu !",
        rarity: "epique",
        category: "encheres",
        hint: "Remporter une enchère hebdomadaire",
        goal: 1,
        value: (c) => c.auctionsWon
    },
    {
        id: "collectionneur",
        name: "Grand collectionneur",
        rarity: "legendaire",
        category: "encheres",
        hint: "Remporter 5 enchères hebdomadaires",
        goal: 5,
        value: (c) => c.auctionsWon
    },
    // Cartes à collectionner (/cartes)
    {
        id: "cartophile",
        name: "Cartophile",
        rarity: "rare",
        category: "cartes",
        hint: "Avoir 15 cartes différentes dans ton album",
        goal: 15,
        value: (c) => c.cards
    },
    {
        id: "albumcomplet",
        name: "Album complet",
        rarity: "legendaire",
        category: "cartes",
        hint: "Avoir les 30 cartes de l'album",
        goal: 30,
        value: (c) => c.cards
    },
    {
        id: "oeilbrillant",
        name: "Œil brillant",
        rarity: "epique",
        category: "cartes",
        hint: "Avoir 3 cartes brillantes",
        goal: 3,
        value: (c) => c.shinyCards
    },
    {
        id: "maitreclefs",
        name: "Maître des Clefs",
        rarity: "legendaire",
        category: "enigme",
        hint: "Résoudre l'Énigme avant tout le monde",
        goal: 1,
        value: (c) => c.enigmaFirst
    },
    {
        id: "initie",
        name: "Initié",
        rarity: "epique",
        category: "enigme",
        hint: "Résoudre l'Énigme",
        goal: 1,
        value: (c) => c.enigmaDone
    },
    {
        id: "souffleabime",
        name: "Souffle de l'Abîme",
        rarity: "mythique",
        category: "enigme",
        hint: "Sortir de l'Abîme avant tout le monde",
        goal: 1,
        value: (c) => c.abyssFirst
    },
    {
        id: "remonte",
        name: "Remonté du Noir",
        rarity: "legendaire",
        category: "enigme",
        hint: "Sortir de l'Abîme",
        goal: 1,
        value: (c) => c.abyssDone
    },
    {
        id: "gardienminuit",
        name: "Gardien de minuit",
        rarity: "legendaire",
        category: "cartes",
        hint: "Avoir les 6 cartes du Nouvel An 2027",
        goal: 6,
        value: (c) => c.eventCards
    },
    {
        id: "duelliste",
        name: "Duelliste",
        rarity: "epique",
        category: "cartes",
        hint: "Gagner 25 combats de cartes contre des joueurs",
        goal: 25,
        value: (c) => c.cardDuels
    },
    { id: "pharaon", name: "Pharaon", rarity: "mythique", category: "encheres", auction: true },
    { id: "tsar", name: "Tsar", rarity: "mythique", category: "encheres", auction: true },
    { id: "maharadja", name: "Maharadja", rarity: "mythique", category: "encheres", auction: true },
    { id: "doge", name: "Doge de Venise", rarity: "mythique", category: "encheres", auction: true },
    { id: "roisoleil", name: "Roi-Soleil", rarity: "mythique", category: "encheres", auction: true },

    // Boutique
    { id: "baron", name: "Baron", rarity: "rare", category: "boutique", price: 10 * M },
    { id: "comte", name: "Comte", rarity: "epique", category: "boutique", price: 50 * M },
    { id: "duc", name: "Duc", rarity: "legendaire", category: "boutique", price: 250 * M },
    { id: "empereur", name: "Empereur", rarity: "mythique", category: "boutique", price: 1000 * M }
];

const TITLE_BY_ID = Object.fromEntries(TITLES.map((t) => [t.id, t]));

// Statistiques utiles aux conditions
function titleContext(economy, userId) {
    const user = economy.getUser(userId);
    const business = economy.business.getBusinessByOwner(userId);
    const games = economy.getGameStats(userId);
    const factory = business ? economy.factory.getFactory(business.id) : null;
    const cardSpecials = economy.collection.specials(userId);
    return {
        bank: user.bank,
        wealth: user.money + user.bank,
        messages: user.messages,
        voice: user.voiceTime,
        dailyStreak: user.dailyStreak,
        level: user.level,
        rank: economy.levelRank(userId),
        taxPaid: economy.tax.getTaxSummary(userId).total,
        business,
        botCount: business ? economy.business.getBusinessView(business.id).stats.botCount : 0,
        awards: economy.business.countEmployeeAwards(userId),
        factoryStars: factory?.stars ?? 0,
        contractsDone: factory?.contractsDone ?? 0,
        complexLevel: business ? economy.complex.levelOf(business.id) : 0,
        carsShipped: (business && economy.complex.getComplex(business.id)?.carsShipped) || 0,
        drinks: user.drinks,
        drinksOffered: user.drinksOffered,
        gameWins: games.reduce((sum, g) => sum + g.wins, 0),
        tournamentWins: economy.tournaments.winsOf(userId),
        eventWins: user.eventWins,
        bossDamage: user.bossDamage,
        bossKills: user.bossKills,
        heists: user.heists,
        heistsWon: user.heistsWon,
        heistLoot: user.heistLoot,
        workShifts: user.workShifts,
        workEarned: user.workEarned,
        jailCount: user.jailCount,
        works: economy.drawing.getDrawings(userId).length,
        likes: economy.drawing.likesReceived(userId),
        drawGuesses: user.drawGuesses,
        drawBest: user.drawBest,
        toasts: economy.newYear.toastCount(userId),
        newYearGifts: economy.newYear.bestGifts(userId),
        ...economy.newYear.titleStats(userId),
        ...economy.enigma.titleStats(userId),
        ...economy.abyss.titleStats(userId),
        donated: user.donated,
        giftStreak: economy.cityGoals.streak(userId).best,
        architect: economy.monument.architectCount(userId),
        auctionsWon: user.auctionsWon,
        cards: economy.collection.countDistinct(userId),
        shinyCards: cardSpecials.shiny,
        eventCards: cardSpecials.event,
        cardDuels: games.find((g) => g.game === "cartes")?.wins ?? 0,
        married: !!economy.marriage.get(userId),
        marriedDays: economy.marriage.marriedDays(userId)
    };
}

function progressOf(title, ctx) {
    if (!title.goal) return null;
    const current = Math.max(0, title.value(ctx) || 0);
    return { current, goal: title.goal, ratio: Math.min(1, current / title.goal), done: current >= title.goal };
}

// Débloque les titres dont la condition est remplie ; renvoie les nouveaux
function syncTitles(economy, userId, now = Date.now()) {
    const ctx = titleContext(economy, userId);
    const earned = TITLES.filter((t) => t.goal && progressOf(t, ctx).done).map((t) => t.id);
    return economy.unlockTitles(userId, earned, now).map((id) => TITLE_BY_ID[id]);
}

// Titre équipé (objet complet) ou null
function equippedTitle(user) {
    return (user.title && TITLE_BY_ID[user.title]) || null;
}

function titleLabel(title) {
    const r = RARITIES[title.rarity];
    return `${r.emoji} **${title.name}**`;
}

// « 🎉 Nouveau titre débloqué : … » (vide s'il n'y en a pas)
function newTitlesText(titles) {
    if (!titles.length) return "";
    const s = titles.length > 1;
    return `🎉 **Nouveau${s ? "x" : ""} titre${s ? "s" : ""} débloqué${s ? "s" : ""} :** ${titles.map(titleLabel).join(", ")} — \`/titres\` pour l'équiper`;
}

module.exports = {
    newTitlesText,
    RARITIES,
    CATEGORIES,
    TITLES,
    TITLE_BY_ID,
    titleContext,
    progressOf,
    syncTitles,
    equippedTitle,
    titleLabel
};
