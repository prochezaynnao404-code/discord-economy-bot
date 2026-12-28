/*
==================================================
DÉCISION DU JOUR : RÈGLES (sans Discord ni base de données)
- Chaque jour, une situation et 2 ou 3 choix, pour le patron ou son bras droit
- Les montants sont en heures de revenu passif : le même enjeu pour une
  petite et une grande entreprise
- Il y a toujours un choix gratuit et sans risque
- Pour tenter un pari, il faut avoir au coffre de quoi le perdre : vider
  le coffre avant de choisir ne protège de rien
==================================================
*/

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// cost : heures payées d'avance ; outcomes : { chance, hours (gain ou perte), boost (production de l'usine), text }
const safe = (label, hours, text) => ({ label, cost: 0, outcomes: [{ chance: 1, hours, text }] });
const bet = (label, cost, ...outcomes) => ({ label, cost, outcomes });
const maybe = (chance, hours, text, boost = null) => ({ chance, hours, text, boost });
const X2 = { mult: 2, hours: 2 };

const DECISIONS = [
    {
        id: "machine",
        title: "Un drôle de bruit",
        text: "La plus vieille machine de l'atelier s'est mise à grincer. Le technicien peut passer aujourd'hui.",
        choices: [
            bet("La faire réparer", 1, maybe(1, 0, "Elle repart comme neuve, et plus vite qu'avant !", X2)),
            bet(
                "Tenter le coup",
                0,
                maybe(0.6, 1.5, "C'était juste une vis. La journée a bien rapporté."),
                maybe(0.4, -1, "Elle a lâché à midi. Il a fallu tout nettoyer.")
            ),
            safe("L'arrêter pour la journée", 0.2, "Rien de cassé. Une journée calme.")
        ]
    },
    {
        id: "influenceur",
        title: "Une vidéo sur vous",
        text: "Un créateur connu propose de parler de l'entreprise dans sa prochaine vidéo.",
        choices: [
            bet(
                "Payer la vidéo",
                1,
                maybe(0.65, 3, "La vidéo cartonne, le téléphone n'arrête pas de sonner !"),
                maybe(0.35, 0.5, "La vidéo est passée inaperçue.")
            ),
            safe("Lui envoyer un cadeau", 0.4, "Il vous a remercié en story. C'est déjà ça.")
        ]
    },
    {
        id: "commande",
        title: "Un client très pressé",
        text: "Un client veut tout pour ce soir et promet de payer plus cher.",
        choices: [
            bet(
                "Accepter",
                0,
                maybe(0.65, 1.8, "Livré à la dernière minute. Il est ravi et paie le supplément."),
                maybe(0.35, -0.8, "Livré trop tard : il a fallu le rembourser.")
            ),
            safe("Proposer demain", 0.5, "Il a râlé, puis il a dit oui.")
        ]
    },
    {
        id: "equipe",
        title: "L'équipe est fatiguée",
        text: "Tout le monde bâille depuis ce matin. Quelqu'un parle d'aller manger ensemble.",
        choices: [
            bet(
                "Inviter tout le monde au restaurant",
                0.8,
                maybe(1, 0, "Le moral remonte, l'usine tourne à fond !", X2)
            ),
            safe("Offrir le café", 0.3, "Petit geste, grand sourire.")
        ]
    },
    {
        id: "stock",
        title: "Un vieux carton",
        text: "Au fond de l'entrepôt, on a retrouvé un carton sans étiquette, bien fermé.",
        choices: [
            bet(
                "Le vendre sans l'ouvrir",
                0,
                maybe(0.5, 2, "Un collectionneur l'a acheté une fortune !"),
                maybe(0.5, -0.6, "C'était vide. L'acheteur a voulu être remboursé.")
            ),
            safe("L'ouvrir", 0.5, "Des pièces de rechange. Ça servira.")
        ]
    },
    {
        id: "voisin",
        title: "Le voisin se plaint",
        text: "Le voisin trouve que les camions font trop de bruit le matin.",
        choices: [
            bet(
                "Installer un mur antibruit",
                0.7,
                maybe(1, 1.4, "Le voisin est devenu client. Et il parle de vous partout.")
            ),
            bet(
                "Faire la sourde oreille",
                0,
                maybe(0.6, 1, "Il a fini par s'y habituer."),
                maybe(0.4, -0.7, "La mairie est passée. Amende.")
            ),
            safe("Décaler les livraisons", 0.3, "Tout le monde est content.")
        ]
    },
    {
        id: "salon",
        title: "Le grand salon",
        text: "Il reste un stand au salon des entreprises, mais il faut réserver tout de suite.",
        choices: [
            bet(
                "Prendre le grand stand",
                1.5,
                maybe(0.7, 3.5, "File d'attente toute la journée, carnet de commandes plein !"),
                maybe(0.3, 1, "Peu de monde, mais quelques bons contacts.")
            ),
            safe("Distribuer des cartes à l'entrée", 0.4, "Deux ou trois personnes ont rappelé.")
        ]
    },
    {
        id: "meteo",
        title: "Tempête annoncée",
        text: "On annonce beaucoup de vent cette nuit, et le toit de l'entrepôt n'est plus tout jeune.",
        choices: [
            bet("Renforcer le toit", 0.5, maybe(1, 1, "Le toit a tenu. L'assurance vous offre une remise.")),
            bet(
                "Croiser les doigts",
                0,
                maybe(0.65, 1, "Juste un peu de pluie. Bien joué."),
                maybe(0.35, -1, "Une partie du toit s'est envolée.")
            ),
            safe("Rentrer les cartons", 0.2, "Tout est resté au sec.")
        ]
    },
    {
        id: "recette",
        title: "Une idée de l'équipe",
        text: "Un collègue a une idée pour aller plus vite, mais il faut tout réorganiser.",
        choices: [
            bet(
                "Tout changer aujourd'hui",
                0.4,
                maybe(0.7, 0.5, "Ça marche ! L'usine n'a jamais tourné aussi vite.", { mult: 2, hours: 3 }),
                maybe(0.3, 0, "Personne ne retrouve ses outils. On remet comme avant.")
            ),
            safe("Essayer sur un seul poste", 0.4, "Un petit gain, sans rien casser.")
        ]
    },
    {
        id: "camion",
        title: "Un camion à vendre",
        text: "Un transporteur ferme et vend son camion pour presque rien.",
        choices: [
            bet(
                "L'acheter",
                1,
                maybe(0.7, 2.4, "Il roule très bien, les livraisons sont plus rapides."),
                maybe(0.3, 0.4, "Il est tombé en panne. Revendu en pièces.")
            ),
            safe("Le louer pour la journée", 0.4, "Une belle tournée, puis retour au parking.")
        ]
    },
    {
        id: "ecole",
        title: "Une classe en visite",
        text: "Une école demande si ses élèves peuvent visiter les locaux.",
        choices: [
            bet("Organiser une vraie journée", 0.5, maybe(1, 1.2, "Le journal local en a parlé. Les parents aussi.")),
            safe("Une visite rapide", 0.5, "Vingt enfants ravis et une vitre pleine de doigts.")
        ]
    },
    {
        id: "panne",
        title: "Plus de courant",
        text: "Le quartier est dans le noir depuis une heure. Personne ne sait quand ça reviendra.",
        choices: [
            bet("Louer un générateur", 0.6, maybe(1, 0.4, "Vous êtes les seuls ouverts : l'usine en profite !", X2)),
            bet(
                "Attendre",
                0,
                maybe(0.6, 0.8, "Le courant est revenu cinq minutes après."),
                maybe(0.4, -0.5, "Trois heures de perdues.")
            ),
            safe("Ranger l'atelier à la lampe", 0.2, "Il n'a jamais été aussi propre.")
        ]
    }
];

const DECISION_BY_ID = Object.fromEntries(DECISIONS.map((d) => [d.id, d]));

// Situation du jour : elles défilent toutes avant de revenir, décalées d'une entreprise à l'autre
function decisionFor(businessId, day) {
    const [y, m, d] = day.split("-").map(Number);
    return DECISIONS[(Date.UTC(y, m - 1, d) / DAY + businessId * 5) % DECISIONS.length];
}

const amountOf = (hours, hourly) => Math.round((hours * hourly) / 100) * 100;

// Argent à avoir au coffre pour ce choix : son prix, plus la pire perte possible
const cashNeeded = ({ cost, outcomes }, hourly) =>
    amountOf(cost, hourly) + Math.max(0, ...outcomes.map((o) => -amountOf(o.hours, hourly)));

// Résultat tiré au sort ; roll entre 0 et 1
function drawOutcome({ outcomes }, roll) {
    let left = roll;
    return outcomes.find((o) => (left -= o.chance) < 0) ?? outcomes.at(-1);
}

module.exports = { DECISIONS, DECISION_BY_ID, HOUR, decisionFor, amountOf, cashNeeded, drawOutcome };
