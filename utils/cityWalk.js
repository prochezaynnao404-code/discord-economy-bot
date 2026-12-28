const { avatarStyle } = require("./avatar");

/*
==================================================
PROMENADE DANS LA VILLE
Positions des promeneurs, en mémoire seulement : la page envoie la sienne et
reçoit celles des autres. Se promener ne rapporte rien, il n'y a donc rien à
gagner en trichant sur sa position. Pas de discussion : seulement des gestes.
==================================================
*/

const EMOTES = ["👋", "😂", "❤️", "🎉", "👍", "😮"];
const GONE_AFTER = 8_000; // sans nouvelles, le promeneur est parti
const EMOTE_TIME = 4_000;
const MAX_SHOWN = 40;
const LIMIT = 2_000; // coordonnées acceptées, bien plus grand que la ville
// Attente conseillée à la page avant le prochain échange, en ms
const EVERY = { together: 350, alone: 1_500, watching: 1_000, empty: 5_000 };

const cities = new WeakMap(); // Economy -> Map joueur -> promeneur
let lastId = 0;

function walkersOf(economy) {
    if (!cities.has(economy)) cities.set(economy, new Map());
    return cities.get(economy);
}

const isPlace = (v) => typeof v === "number" && Math.abs(v) <= LIMIT; // refuse aussi NaN
const round = (v) => Math.round(v * 1000) / 1000;

// body : { x, y, dir, emote? } pour se promener, {} pour seulement regarder, { leave: true } pour partir
// { status: "ok", people, every } | { status: "invalid" }
function walk({ economy, userId }, body, nameOf, now = Date.now()) {
    const walkers = walkersOf(economy);
    for (const [id, w] of walkers) if (now - w.at > GONE_AFTER) walkers.delete(id);

    const { x, y, dir, emote, leave } = body ?? {};
    const walking = x !== undefined && !leave;
    if (walking) {
        if (![x, y, dir].every(isPlace)) return { status: "invalid" };
        if (emote !== undefined && !EMOTES.includes(emote)) return { status: "invalid" };
        const before = walkers.get(userId);
        walkers.set(userId, {
            // Numéro au hasard de la visite : l'identifiant Discord ne sort pas du bot
            id: before?.id ?? ++lastId,
            ...{ x: round(x), y: round(y), dir: round(dir), at: now },
            emote: emote ? { emote, at: now } : before?.emote
        });
    } else if (leave) walkers.delete(userId);

    const people = [...walkers]
        .filter(([id]) => id !== userId)
        .slice(0, MAX_SHOWN)
        .map(([id, w]) => ({
            ...{ id: w.id, name: nameOf(id), x: w.x, y: w.y, dir: w.dir },
            style: avatarStyle(economy.avatar.get(id)),
            ...(w.emote && now - w.emote.at < EMOTE_TIME ? { emote: w.emote.emote } : {})
        }));
    const mood = walking ? (people.length ? "together" : "alone") : people.length ? "watching" : "empty";
    return { status: "ok", people, every: EVERY[mood] };
}

module.exports = { EMOTES, EVERY, GONE_AFTER, walk };
