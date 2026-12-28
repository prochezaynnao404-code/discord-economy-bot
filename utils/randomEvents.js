const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentType,
    Events,
    PermissionFlagsBits
} = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money, pick, randInt } = require("./helpers");
const { syncTitles, newTitlesText } = require("./titles");
const { normalize, scramble } = require("./work"); // mêmes règles que les mini-jeux de /work
const mentions = require("./mentions");
const { luckyFor } = require("./luck");
const { cardSheet } = require("./cardRender");
const { drawWild } = require("./collection");
const { cardText, cardView, familiesText } = require("./cardViews");
const { CONFETTI, isNewYear, newYearState } = require("./newYear");

/*
==================================================
ÉVÉNEMENTS ALÉATOIRES
- Activés par serveur avec /evenements salon
- Un événement toutes les 45 à 120 min environ, seulement si le
  serveur est actif (au moins 2 personnes ont parlé récemment)
- Types :
  🚚 Camion de billets : le premier qui clique ramasse tout
  🌧️ Pluie de billets : tous ceux qui cliquent gagnent un peu
  🔤 Anagramme : le premier qui retrouve le mot
  🧮 Calcul mental : le premier qui donne le résultat
  🗝️ Coffre mystère : le premier qui l'ouvre (gros lot… ou piège)
  🃏 Carte sauvage : le premier qui l'attrape la garde
  🎆 Feu d'artifice : comme la pluie, en plus généreux ; au hasard
     seulement pendant le Nouvel An (31 décembre au 6 janvier)
==================================================
*/

const CONFIG = {
    DELAY_MIN: 45 * 60 * 1000,
    DELAY_MAX: 120 * 60 * 1000,
    ACTIVITY_WINDOW: 20 * 60 * 1000,
    ACTIVITY_USERS: 2,
    DURATION: 60 * 1000,
    RAIN_DURATION: 45 * 1000,
    RAIN_MAX: 25,
    MAX_RUNNING: 5, // événements en même temps sur un serveur
    REWARDS: {
        camion: [8_000, 25_000],
        pluie: [1_500, 4_000],
        artifice: [4_000, 10_000],
        anagramme: [10_000, 20_000],
        calcul: [8_000, 18_000],
        coffre: [10_000, 40_000],
        jackpot: [60_000, 120_000],
        piege: [3_000, 10_000]
    }
};

const TYPES = {
    camion: "🚚 Camion de billets",
    pluie: "🌧️ Pluie de billets",
    anagramme: "🔤 Anagramme",
    calcul: "🧮 Calcul mental",
    coffre: "🗝️ Coffre mystère",
    artifice: "🎆 Feu d'artifice",
    carte: "🃏 Carte sauvage"
};

const WORDS = [
    "banque",
    "casino",
    "fortune",
    "tresor",
    "monnaie",
    "billet",
    "lingot",
    "salaire",
    "braquage",
    "coffre",
    "economie",
    "richesse",
    "jackpot",
    "roulette",
    "entreprise",
    "marche",
    "impots",
    "voleur",
    "diamant",
    "chocolat",
    "vacances",
    "aventure",
    "pirate",
    "dragon",
    "chateau",
    "musique",
    "planete",
    "galaxie",
    "fromage",
    "baguette",
    "croissant",
    "montagne",
    "riviere",
    "papillon",
    "elephant",
    "girafe",
    "tortue",
    "requin",
    "pingouin",
    "trophee"
];

/*
---------- Fonctions pures (testées) ----------
*/

// { text, answer }
function makeCalc(rng = Math.random) {
    const r = (min, max) => Math.floor(rng() * (max - min + 1)) + min;
    const kind = r(0, 2);
    if (kind === 0) {
        const a = r(12, 99);
        const b = r(12, 99);
        const c = r(2, 20);
        return { text: `${a} + ${b} - ${c}`, answer: a + b - c };
    }
    if (kind === 1) {
        const a = r(6, 19);
        const b = r(3, 12);
        const c = r(1, 40);
        return { text: `${a} × ${b} + ${c}`, answer: a * b + c };
    }
    const b = r(3, 12);
    const q = r(4, 15);
    const c = r(2, 9);
    return { text: `${b * q} ÷ ${b} × ${c}`, answer: q * c };
}

// roll dans [0, 1[ : 10 % piège, 15 % jackpot, sinon gain normal
function chestOutcome(roll) {
    if (roll < 0.1) return "piege";
    if (roll < 0.25) return "jackpot";
    return "coffre";
}

const nextDelay = (rng = Math.random) => Math.round(CONFIG.DELAY_MIN + rng() * (CONFIG.DELAY_MAX - CONFIG.DELAY_MIN));

// activity : [{ userId, at }] ; actif si assez de personnes différentes ont parlé récemment
function isActive(activity, now = Date.now()) {
    const recent = new Set(activity.filter((a) => now - a.at <= CONFIG.ACTIVITY_WINDOW).map((a) => a.userId));
    return recent.size >= CONFIG.ACTIVITY_USERS;
}

/*
---------- Réglages ----------
*/

const channelKey = (guildId) => `events.channel.${guildId}`;
const getEventChannel = (economy, guildId) => economy.getSetting(channelKey(guildId)) || null;
const setEventChannel = (economy, guildId, channelId) => economy.setSetting(channelKey(guildId), channelId || "");

function canPost(channel) {
    if (!channel?.isTextBased?.() || !channel.guild) return false;
    const perms = channel.permissionsFor(channel.guild.members.me);
    return Boolean(
        perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
    );
}

/*
---------- Déroulement ----------
*/

const running = new Map(); // guildId -> nombre d'événements en cours
const pings = new Map(); // guildId -> mode de mention des événements

// Premier message d'un événement : avec @here / @everyone selon les réglages du serveur
function announce(channel, payload) {
    const mode = pings.get(channel.guild.id) || "aucun";
    return channel.send({ ...payload, ...mentions.pingPayload(mode, "🎲 **Événement !**") });
}

function embed(title, description, color = "Gold") {
    return new EmbedBuilder().setTitle(title).setDescription(description).setColor(color);
}

function reward(economy, userId, amount) {
    const applied = economy.rewardEvent(userId, amount);
    return { applied, titles: newTitlesText(syncTitles(economy, userId)) };
}

// Le premier qui clique gagne
async function firstClick(channel, { title, text, label, emoji, image, onWin }) {
    const card = (...args) => embed(title, ...args).setImage(image ? "attachment://carte.png" : null);
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("event_claim").setLabel(label).setEmoji(emoji).setStyle(ButtonStyle.Success)
    );
    const message = await announce(channel, {
        embeds: [card(text)],
        components: [row],
        files: image ? [new AttachmentBuilder(image, { name: "carte.png" })] : []
    });
    const click = await message
        .awaitMessageComponent({ componentType: ComponentType.Button, time: CONFIG.DURATION })
        .catch(() => null);
    if (!click) {
        await message
            .edit({ embeds: [card(`${text}\n\n⌛ Personne n'a été assez rapide…`, "Grey")], components: [] })
            .catch(() => {});
        return;
    }
    const result = onWin(click.user);
    await click.update({ embeds: [card(`${text}\n\n${result}`, "Green")], components: [] }).catch(() => {});
}

// Le premier qui écrit la bonne réponse gagne
async function firstAnswer(economy, channel, { title, text, answer, prize }) {
    const message = await announce(channel, {
        embeds: [embed(title, `${text}\n\n_Réponds dans ce salon, tu as ${CONFIG.DURATION / 1000} s !_`)]
    });
    const expected = normalize(answer);
    const collected = await channel
        .awaitMessages({
            filter: (m) => !m.author.bot && normalize(m.content) === expected,
            max: 1,
            time: CONFIG.DURATION
        })
        .catch(() => null);
    const winnerMsg = collected?.first();
    if (!winnerMsg) {
        await message
            .edit({ embeds: [embed(title, `${text}\n\n⌛ Temps écoulé ! La réponse était **${answer}**.`, "Grey")] })
            .catch(() => {});
        return;
    }
    const { titles } = reward(economy, winnerMsg.author.id, prize);
    await message
        .edit({
            embeds: [
                embed(
                    title,
                    `${text}\n\n🏆 ${winnerMsg.author} a trouvé **${answer}** et gagne **${money(prize)}** !`,
                    "Green"
                )
            ]
        })
        .catch(() => {});
    await winnerMsg.react("🏆").catch(() => {});
    if (titles) {
        await channel
            .send({ content: `${winnerMsg.author} ${titles}`, allowedMentions: { parse: [] } })
            .catch(() => {});
    }
}

async function runCamion(economy, channel) {
    const prize = randInt(...CONFIG.REWARDS.camion);
    await firstClick(channel, {
        title: TYPES.camion,
        text: `Un camion de transport de fonds s'est renversé ! **${money(prize)}** traînent par terre…\nLe premier qui clique ramasse tout.`,
        label: "Ramasser",
        emoji: "💰",
        onWin(user) {
            const { titles } = reward(economy, user.id, prize);
            return `🏆 ${user} ramasse **${money(prize)}** !${titles ? `\n${titles}` : ""}`;
        }
    });
}

async function runCoffre(economy, channel) {
    await firstClick(channel, {
        title: TYPES.coffre,
        text: "Un coffre mystérieux vient d'apparaître… Gros lot ou piège ? Le premier qui l'ouvre le saura.",
        label: "Ouvrir",
        emoji: "🗝️",
        onWin(user) {
            const outcome = luckyFor(
                economy,
                user.id,
                () => chestOutcome(Math.random()),
                (o) => o !== "piege"
            );
            const amount = randInt(...CONFIG.REWARDS[outcome]);
            const { applied, titles } = reward(economy, user.id, outcome === "piege" ? -amount : amount);
            const suffix = titles ? `\n${titles}` : "";
            if (outcome === "piege") return `💥 C'était un piège ! ${user} perd **${money(-applied)}**.${suffix}`;
            if (outcome === "jackpot") return `💎 **JACKPOT !** ${user} trouve **${money(applied)}** !${suffix}`;
            return `🏆 ${user} trouve **${money(applied)}** dans le coffre !${suffix}`;
        }
    });
}

async function runCarte(economy, channel) {
    const { client } = channel;
    const id = drawWild();
    const [name, view] = await Promise.all([cardText(client, id), cardView(client, id)]);
    const canAttach = channel.permissionsFor?.(channel.guild.members.me)?.has(PermissionFlagsBits.AttachFiles) ?? true;
    await firstClick(channel, {
        title: TYPES.carte,
        text: `${name} s'est échappée d'un paquet !\nLe premier qui l'attrape la garde.`,
        label: "Attraper",
        emoji: "🃏",
        image: canAttach ? await cardSheet([view]) : null,
        onWin(user) {
            const { fresh, families } = economy.collection.grant(user.id, id);
            const titles = newTitlesText(syncTitles(economy, user.id));
            const news = fresh ? " C'est une nouvelle carte pour son album !" : "";
            return `🏆 ${user} attrape ${name} !${news}${familiesText(families)}${titles ? `\n${titles}` : ""}`;
        }
    });
}

// Tous ceux qui cliquent gagnent quelque chose
async function everyoneClicks(economy, channel, { title, intro, label, emoji, range, over, onCatch = () => "" }) {
    const text = `${intro} (${CONFIG.RAIN_DURATION / 1000} s, ${CONFIG.RAIN_MAX} places).`;
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("event_rain").setLabel(label).setEmoji(emoji).setStyle(ButtonStyle.Success)
    );
    const message = await announce(channel, { embeds: [embed(title, text)], components: [row] });
    const gains = new Map();
    const collector = message.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: CONFIG.RAIN_DURATION
    });
    const ended = new Promise((resolve) => collector.once("end", resolve));
    collector.on("collect", async (click) => {
        if (gains.has(click.user.id)) {
            return click.reply({ content: "❌ Tu as déjà attrapé ta part !", flags: EPHEMERAL }).catch(() => {});
        }
        if (gains.size >= CONFIG.RAIN_MAX) {
            return click.reply({ content: "❌ Trop tard, il n'y a plus rien !", flags: EPHEMERAL }).catch(() => {});
        }
        const amount = randInt(...range);
        gains.set(click.user.id, amount);
        const extra = onCatch(click.user.id);
        const { titles } = reward(economy, click.user.id, amount);
        await click
            .reply({
                content: `${emoji} Tu attrapes **${money(amount)}** !${extra}${titles ? `\n${titles}` : ""}`,
                flags: EPHEMERAL
            })
            .catch(() => {});
        if (gains.size >= CONFIG.RAIN_MAX) collector.stop("full");
    });
    await ended;
    const lines = [...gains].sort((a, b) => b[1] - a[1]).map(([id, amount]) => `• <@${id}> : ${money(amount)}`);
    await message
        .edit({
            embeds: [
                embed(
                    title,
                    lines.length
                        ? `${over} ! ${lines.length} chanceux :\n${lines.join("\n")}`
                        : `${over}… et personne n'a rien attrapé.`,
                    lines.length ? "Green" : "Grey"
                )
            ],
            components: [],
            allowedMentions: { parse: [] }
        })
        .catch(() => {});
}

const runPluie = (economy, channel) =>
    everyoneClicks(economy, channel, {
        title: TYPES.pluie,
        intro: "Il pleut des billets ! Clique pour en attraper",
        label: "Attraper",
        emoji: "💸",
        range: CONFIG.REWARDS.pluie,
        over: "🌤️ La pluie est finie"
    });

const runArtifice = (economy, channel) =>
    everyoneClicks(economy, channel, {
        title: TYPES.artifice,
        intro: "Un feu d'artifice illumine le serveur et des étincelles d'or retombent ! Clique pour en attraper",
        label: "Attraper une étincelle",
        emoji: "🎇",
        range: CONFIG.REWARDS.artifice,
        over: "🌌 Le bouquet final est passé",
        onCatch(userId) {
            const state = newYearState();
            if (state.phase !== "ouvert") return "";
            economy.newYear.addConfetti(userId, state.edition, CONFETTI.artifice);
            return ` 🎊 +${CONFETTI.artifice} confettis`;
        }
    });

async function runAnagramme(economy, channel) {
    const word = pick(WORDS);
    await firstAnswer(economy, channel, {
        title: TYPES.anagramme,
        text: `Remets les lettres dans l'ordre : **${scramble(word).toUpperCase().split("").join(" ")}**`,
        answer: word,
        prize: randInt(...CONFIG.REWARDS.anagramme)
    });
}

async function runCalcul(economy, channel) {
    const calc = makeCalc();
    await firstAnswer(economy, channel, {
        title: TYPES.calcul,
        text: `Combien font **${calc.text}** ?`,
        answer: String(calc.answer),
        prize: randInt(...CONFIG.REWARDS.calcul)
    });
}

const RUNNERS = {
    camion: runCamion,
    pluie: runPluie,
    anagramme: runAnagramme,
    calcul: runCalcul,
    coffre: runCoffre,
    artifice: runArtifice,
    carte: runCarte
};

// Types tirés au hasard : le feu d'artifice est réservé au Nouvel An (toujours possible avec /evenements lancer)
const availableTypes = (now = Date.now()) => Object.keys(RUNNERS).filter((t) => t !== "artifice" || isNewYear(now));

// Lance un événement (type au hasard si non précisé). Plusieurs peuvent tourner en même temps ;
// false si le serveur en a déjà CONFIG.MAX_RUNNING en cours
async function launchEvent(economy, channel, type = pick(availableTypes())) {
    const guildId = channel.guild.id;
    const count = running.get(guildId) || 0;
    if (count >= CONFIG.MAX_RUNNING) return false;
    running.set(guildId, count + 1);
    pings.set(guildId, mentions.getPing(economy, "events", guildId));
    try {
        await RUNNERS[type](economy, channel);
    } finally {
        const left = (running.get(guildId) || 1) - 1;
        if (left > 0) running.set(guildId, left);
        else running.delete(guildId);
    }
    return true;
}

/*
---------- Planification ----------
*/

function startRandomEvents(client, economy) {
    const activity = new Map(); // guildId -> [{ userId, at }]
    const nextAt = new Map(); // guildId -> timestamp du prochain événement

    client.on(Events.MessageCreate, (message) => {
        if (message.author.bot || !message.guild) return;
        const now = Date.now();
        const list = (activity.get(message.guild.id) || []).filter((a) => now - a.at <= CONFIG.ACTIVITY_WINDOW);
        list.push({ userId: message.author.id, at: now });
        activity.set(message.guild.id, list.slice(-50));
    });

    const tick = () => {
        const now = Date.now();
        for (const guild of client.guilds.cache.values()) {
            const channelId = getEventChannel(economy, guild.id);
            if (!channelId) continue;
            if (!nextAt.has(guild.id)) nextAt.set(guild.id, now + nextDelay());
            if (now < nextAt.get(guild.id)) continue;
            if (!isActive(activity.get(guild.id) || [], now)) continue; // on attend que ça bouge

            nextAt.set(guild.id, now + nextDelay());
            const channel = guild.channels.cache.get(channelId);
            if (!canPost(channel)) continue;
            launchEvent(economy, channel).catch((err) => console.error("❌ Événement aléatoire :", err));
        }
    };

    setInterval(tick, 60 * 1000).unref();
}

const runningCount = (guildId) => running.get(guildId) || 0;

// Types au hasard, différents tant que possible
function randomTypes(n, rng = Math.random, now = Date.now()) {
    const all = availableTypes(now);
    const out = [];
    let pool = [];
    while (out.length < n) {
        if (pool.length === 0) pool = [...all];
        out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    }
    return out;
}

module.exports = {
    CONFIG,
    runningCount,
    availableTypes,
    randomTypes,
    TYPES,
    WORDS,
    normalize,
    scramble,
    makeCalc,
    chestOutcome,
    nextDelay,
    isActive,
    getEventChannel,
    setEventChannel,
    canPost,
    launchEvent,
    startRandomEvents
};
