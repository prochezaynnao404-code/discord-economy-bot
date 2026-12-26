const { newYearState } = require("./newYear");
const { dayKey } = require("./factory");

/*
==================================================
FÊTES DE LA VILLE (heure de Paris)
Une seule à la fois, dans cet ordre : Nouvel An, anniversaire du serveur
Discord d'où vient le visiteur (3 jours), Halloween, Saint-Valentin.
Le décor est dans web/city3d/festivals.js (et guirlandes en 2D dans city.html).
==================================================
*/

const DAY = 24 * 60 * 60 * 1000;
const BIRTHDAY_DAYS = 3;

// Premier et dernier jour, au format "mois-jour"
const YEARLY = [
    {
        id: "halloween",
        from: "10-25",
        to: "10-31",
        text: "🎃 Halloween en ville jusqu'au 31 octobre",
        title: "🎃 Halloween s'installe en ville !",
        news: "Citrouilles à tous les coins de rue et guirlandes orange, jusqu'au 31 octobre."
    },
    {
        id: "valentin",
        from: "02-12",
        to: "02-14",
        text: "💝 La ville fête la Saint-Valentin",
        title: "💝 La ville est amoureuse !",
        news: "Des cœurs, des ballons et des pétales dans toutes les rues, jusqu'au 14 février."
    }
];

const utcDay = (key) => Date.parse(`${key}T00:00:00Z`);

function newYear(now) {
    const { phase, edition, midnightAt } = newYearState(now);
    if (phase !== "ouvert") return null;
    const text = now >= midnightAt ? `🎆 Bonne année ${edition} !` : `🎆 ${edition} arrive à minuit !`;
    return { id: "nouvelan", edition: String(edition), text };
}

// foundedAt : création du serveur Discord. Le 29 février se fête le 1er mars les années normales
function birthday(now, foundedAt) {
    if (!foundedAt) return null;
    const [year, month, day] = dayKey(foundedAt).split("-").map(Number);
    const today = utcDay(dayKey(now));
    const thisYear = new Date(today).getUTCFullYear();
    // L'année d'avant aussi : un anniversaire du 30 décembre déborde sur janvier
    for (const y of [thisYear, thisYear - 1]) {
        const since = (today - Date.UTC(y, month - 1, day)) / DAY;
        const age = y - year;
        if (age < 1 || since < 0 || since >= BIRTHDAY_DAYS) continue;
        const years = `${age} an${age > 1 ? "s" : ""}`;
        return {
            id: "anniversaire",
            edition: String(y),
            text: `🎂 Le serveur fête ses ${years} !`,
            title: `🎂 Le serveur fête ses ${years} !`,
            news: "Ballons, gâteaux et feux d'artifice en ville pendant 3 jours. Merci d'être là !"
        };
    }
    return null;
}

function yearly(now) {
    const [year, month, day] = dayKey(now).split("-");
    const found = YEARLY.find(({ from, to }) => `${month}-${day}` >= from && `${month}-${day}` <= to);
    if (!found) return null;
    const { id, text, title, news } = found;
    return { id, edition: year, text, title, news };
}

// { id, edition, text, title?, news? } ou null ; title et news : annonce sur Discord (le Nouvel An a la sienne)
const festivalAt = (now = Date.now(), foundedAt = 0) => newYear(now) ?? birthday(now, foundedAt) ?? yearly(now);

module.exports = { festivalAt };
