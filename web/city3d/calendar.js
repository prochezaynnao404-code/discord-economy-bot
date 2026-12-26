/*
==================================================
VILLE 3D : HEURE ET SAISON (heure de Paris, la même pour tout le monde)
==================================================
*/

// Lever et coucher du soleil à Paris au milieu de chaque mois, en heures
const SUN = [
    [8.6, 17.4],
    [7.9, 18.2],
    [7, 19],
    [7, 20.6],
    [6.2, 21.3],
    [5.8, 21.9],
    [6, 21.8],
    [6.7, 21.1],
    [7.4, 20],
    [8.1, 19],
    [7.9, 17.2],
    [8.6, 16.9]
];
const TWILIGHT = 0.7; // durée de part et d'autre du lever et du coucher
const SEASONS = ["hiver", "printemps", "ete", "automne"];
const clamp = (v) => Math.min(1, Math.max(0, v));

/**
 * dark : 0 en plein jour, 0,5 au lever et au coucher, 1 la nuit.
 * forced : { season, hour } pour prévisualiser une autre saison ou une autre heure
 */
function cityClock(date = new Date(), forced = {}) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        ...{ timeZone: "Europe/Paris", month: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }
    }).formatToParts(date);
    const read = (type) => Number(parts.find((p) => p.type === type).value);
    const month = read("month") - 1;
    const hour = Number.isFinite(forced.hour) ? forced.hour : read("hour") + read("minute") / 60;
    const [rise, set] = SUN[month];
    const morning = clamp((rise + TWILIGHT - hour) / (TWILIGHT * 2));
    const evening = clamp((hour - set + TWILIGHT) / (TWILIGHT * 2));
    const season = SEASONS.includes(forced.season) ? forced.season : SEASONS[Math.floor(((month + 1) % 12) / 3)];
    return { season, dark: Math.max(morning, evening) };
}

module.exports = { cityClock };
