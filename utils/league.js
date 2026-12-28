/*
==================================================
ENTREPRISE DE LA SEMAINE : RÈGLES
- Du lundi au dimanche soir, chaque activité donne des points, avec un maximum
  par semaine. L'argent ne compte pas : une petite entreprise active peut gagner
- Les trois premières reçoivent des heures de leur propre revenu passif
==================================================
*/

// points : pour une activité entière ; max : points gagnés au plus dans la semaine
const SOURCES = {
    travail: { emoji: "💼", name: "Travail", points: 5, max: 200, about: "par `/work` du patron ou d'un employé" },
    livraison: {
        emoji: "🚚",
        name: "Livraisons",
        points: 20,
        max: 140,
        about: "par jour où tout le plafond est livré"
    },
    commande: { emoji: "📋", name: "Commandes", points: 10, max: 220, about: "par commande spéciale de l'usine" },
    decision: { emoji: "🎲", name: "Décisions", points: 10, max: 70, about: "par décision du jour" },
    contrat: { emoji: "🤝", name: "Contrat commun", points: 100, max: 100, about: "pour un contrat commun réussi" }
};

const LEAGUE = {
    MIN_POINTS: 50, // pour recevoir un prix
    PRIZE_HOURS: [24, 12, 6]
};

const isSource = (id) => Object.hasOwn(SOURCES, id);

module.exports = { SOURCES, LEAGUE, isSource };
