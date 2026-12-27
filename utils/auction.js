/*
==================================================
ENCHÈRES HEBDOMADAIRES (/encheres)
- Chaque semaine, un lot unique : un titre ou un fond de profil
  exclusif. Une fois adjugé, il ne revient jamais.
- La mise est retirée de la poche tout de suite ; le joueur dépassé
  est remboursé en banque. L'argent du gagnant est détruit.
- Fin le dimanche à 20 h (avant l'impôt de 21 h). Une mise dans les
  5 dernières minutes repousse la fin de 5 minutes.
- Quand tous les lots exclusifs sont partis : trophée d'enchères.
==================================================
*/

const { Events } = require("discord.js");

const { nextDueTime } = require("./tax");
const { BACKGROUNDS } = require("./cosmetics");
const { TITLE_BY_ID, syncTitles } = require("./titles");

const AUCTION = {
    START_PRICE: 1_000_000,
    STEP: 0.05, // surenchère minimale : +5 %…
    MIN_STEP: 100_000, // … et au moins 100 000 $
    SNIPE_WINDOW: 5 * 60 * 1000,
    END: { weekday: 0, hour: 20, minute: 0, timeZone: "Europe/Paris" } // dimanche 20 h
};

// Ordre de mise en vente (un lot invendu est remis en vente la semaine suivante)
const LOTS = [
    { id: "titre:pharaon", kind: "title", ref: "pharaon" },
    { id: "fond:cosmos", kind: "background", ref: "cosmos" },
    { id: "titre:tsar", kind: "title", ref: "tsar" },
    { id: "fond:diamant", kind: "background", ref: "diamant" },
    { id: "titre:maharadja", kind: "title", ref: "maharadja" },
    { id: "fond:pourpre", kind: "background", ref: "pourpre" },
    { id: "titre:doge", kind: "title", ref: "doge" },
    { id: "fond:volcan", kind: "background", ref: "volcan" },
    { id: "titre:roisoleil", kind: "title", ref: "roisoleil" }
];
const TROPHY = { id: "trophee", kind: "trophy", ref: null };
const LOT_BY_ID = Object.fromEntries([...LOTS, TROPHY].map((l) => [l.id, l]));

function lotInfo(lotId) {
    const lot = LOT_BY_ID[lotId] || TROPHY;
    if (lot.kind === "title") {
        const t = TITLE_BY_ID[lot.ref];
        return { ...lot, emoji: "🎖️", name: `Titre « ${t.name} »`, detail: "Titre mythique, unique sur le serveur" };
    }
    if (lot.kind === "background") {
        const b = BACKGROUNDS[lot.ref];
        return {
            ...lot,
            emoji: b.emoji,
            name: `Fond de profil « ${b.name} »`,
            detail: "Fond de carte de profil exclusif (`/style`)"
        };
    }
    return { ...lot, emoji: "🏆", name: "Trophée des enchères", detail: "Un trophée de plus sur ton profil" };
}

// Premier lot exclusif pas encore adjugé
function nextLot(wonLotIds) {
    const won = new Set(wonLotIds);
    return LOTS.find((l) => !won.has(l.id)) || TROPHY;
}

// Mise minimale pour reprendre la tête
function minimumBid(topBid) {
    if (!topBid) return AUCTION.START_PRICE;
    return Math.max(Math.ceil(topBid * (1 + AUCTION.STEP)), topBid + AUCTION.MIN_STEP);
}

// Fin (sans prolongation) de l'enchère en cours à l'instant now
const auctionDue = (now = Date.now()) => nextDueTime(now, AUCTION.END);

/*
---------- Règlement et annonces ----------
*/

const CHANNEL_KEY = "auction.channel"; // salon où /encheres a servi en dernier

const fmt = (n) => `${Number(n).toLocaleString("fr-FR")} $`;

// Annonce les enchères réglées (salon des enchères + MP au gagnant)
async function announceResults(client, economy, results) {
    if (!results.length) return;
    const channelId = economy.getSetting(CHANNEL_KEY);
    const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
    for (const r of results) {
        const lot = lotInfo(r.lot);
        const text = r.winner
            ? `🔨 **Adjugé, vendu !** ${lot.emoji} **${lot.name}** part à <@${r.winner}> pour **${fmt(r.price)}**.`
            : `🔨 Personne n'a misé sur ${lot.emoji} **${lot.name}** : il est remis en vente cette semaine.`;
        await channel?.send({ content: text, allowedMentions: { users: r.winner ? [r.winner] : [] } }).catch(() => {});
        if (r.winner) {
            const user = await client.users.fetch(r.winner).catch(() => null);
            await user
                ?.send(
                    `🔨 Tu as remporté l'enchère : ${lot.emoji} **${lot.name}** pour **${fmt(r.price)}** !\n${lot.detail}.`
                )
                .catch(() => {});
        }
    }
}

async function settleAuctions(client, economy, now = Date.now()) {
    const results = economy.auction.settleDue(now);
    for (const r of results) if (r.winner) syncTitles(economy, r.winner, now);
    await announceResults(client, economy, results);
    return results;
}

function startAuctions(client, economy) {
    let running = false;
    const check = async () => {
        if (running) return;
        running = true;
        try {
            await settleAuctions(client, economy);
        } catch (err) {
            console.error("❌ Erreur enchères :", err);
        } finally {
            running = false;
        }
    };
    client.once(Events.ClientReady, check);
    setInterval(() => client.isReady() && check(), 60 * 1000).unref();
}

module.exports = {
    AUCTION,
    LOTS,
    TROPHY,
    CHANNEL_KEY,
    lotInfo,
    nextLot,
    minimumBid,
    auctionDue,
    settleAuctions,
    startAuctions
};
