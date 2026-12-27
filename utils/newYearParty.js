const { ActionRowBuilder, ButtonBuilder, ButtonStyle, Events } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money } = require("./helpers");
const {
    NEW_YEAR,
    CONFETTI,
    RESOLUTIONS,
    RESOLUTION_REWARD,
    newYearState,
    endOf,
    canToast,
    toastMoney
} = require("./newYear");
const { announceOnce } = require("./announce");
const { getEventChannel, canPost } = require("./randomEvents");
const { syncTitles, newTitlesText } = require("./titles");
const mentions = require("./mentions");

/*
==================================================
NOUVEL AN : ANNONCES (compte à rebours, minuit, tombola)
- Postée dans le salon des événements (/evenements salon), avec
  la même mention que les événements
- Une fois par serveur et par édition ; rattrapée dans la journée
  du 1er janvier si le bot était éteint à minuit
- Le bouton « Trinquer » marche toute la journée du 1er janvier,
  même après un redémarrage
- Sans salon utilisable, le propriétaire du serveur est prévenu en
  privé, une fois, dans les 5 jours avant la fête
- Résolutions tenues : payées chaque minute, avec un message privé
- Tombola : tirée une seule fois le 7 janvier à 0 h, annoncée
  jusqu'à 3 jours après si le bot était éteint
==================================================
*/

const TOAST_PREFIX = "newyear:toast:";
const TOMBOLA_ANNOUNCE_WINDOW = 3 * 24 * 60 * 60 * 1000;

function midnightPayload(edition, mode) {
    const embed = new EmbedBuilder()
        .setColor("Gold")
        .setTitle(`🎆 Bonne année ${edition} ! 🎆`)
        .setDescription(
            `Que ${edition} vous apporte la fortune, la chance et zéro braquage !\n\n` +
                `🥂 **Trinque avec le serveur** : **+${money(toastMoney(edition))}** et **+${NEW_YEAR.TOAST_XP} XP**, ` +
                "une fois par personne, toute la journée.\n" +
                "🎁 Et n'oublie pas tes étrennes du jour : `/nouvelan etrennes`"
        );
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${TOAST_PREFIX}${edition}`)
            .setLabel("Trinquer")
            .setEmoji("🥂")
            .setStyle(ButtonStyle.Success)
    );
    return { embeds: [embed], components: [row], ...mentions.pingPayload(mode, "🎆 **Bonne année !**") };
}

const WARNING_WINDOW = 5 * 24 * 60 * 60 * 1000;
const hasUsableChannel = (economy, guild) =>
    canPost(guild.channels.cache.get(getEventChannel(economy, guild.id) || ""));

async function warnMissingChannel(client, economy, now = Date.now()) {
    const state = newYearState(now);
    if (now >= state.midnightAt || (state.phase === "avant" && state.startsAt - now > WARNING_WINDOW)) return;
    for (const guild of client.guilds.cache.values()) {
        const key = `newyear.warned.${guild.id}`;
        if (hasUsableChannel(economy, guild) || economy.getSetting(key) === String(state.edition)) continue;
        // Noté avant l'envoi : des messages privés fermés ne doivent pas être retentés chaque minute
        economy.setSetting(key, String(state.edition));
        try {
            const owner = await guild.fetchOwner();
            await owner.send(
                `🎆 **Le Nouvel An approche sur ${guild.name}**, mais je n'ai aucun salon où l'annoncer.\n` +
                    "Choisis-en un avec `/evenements salon` (je dois pouvoir y écrire et y intégrer des liens). " +
                    "Sans lui, il n'y aura ni compte à rebours, ni toast de minuit, ni résultat de la tombola."
            );
        } catch (err) {
            console.warn(`⚠️ Nouvel An : aucun salon sur ${guild.name}, et propriétaire injoignable (${err.message})`);
        }
    }
}

// Dernières minutes du 31 décembre, sans mention (celle de minuit suffit)
async function announceCountdown(client, economy, now = Date.now()) {
    const { edition, midnightAt } = newYearState(now);
    const left = midnightAt - now;
    if (left <= 0 || left > NEW_YEAR.COUNTDOWN) return;
    const embed = new EmbedBuilder()
        .setColor("Gold")
        .setTitle(`🕛 ${edition} arrive !`)
        .setDescription(
            `Minuit sonne <t:${Math.floor(midnightAt / 1000)}:R>. Préparez les verres, on trinque ici ! 🥂\n` +
                "Dernière chance pour les étrennes du 31 décembre : `/nouvelan etrennes`"
        );
    await announceOnce(client, economy, "newyear.countdown", edition, () => ({ embeds: [embed] }));
}

const RESOLUTIONS_CLOSED_KEY = "newyear.resolutionsClosed";

// Paie les résolutions tenues. Après la fête, un dernier passage rattrape celles de la fin
// (les compteurs n'avancent pas quand le bot est éteint), puis l'édition est close.
async function payResolutions(client, economy, now = Date.now()) {
    const state = newYearState(now);
    const open = state.phase === "ouvert";
    const edition = open ? state.edition : state.edition - 1;
    if (!open && economy.getSetting(RESOLUTIONS_CLOSED_KEY) === String(edition)) return;
    const paid = economy.newYear.settleResolutions(edition, now);
    if (!open) economy.setSetting(RESOLUTIONS_CLOSED_KEY, String(edition));

    for (const { userId, key, level } of paid) {
        const titles = newTitlesText(syncTitles(economy, userId));
        const { emoji, name } = RESOLUTIONS[key];
        const lines = [
            `🎉 **Résolution tenue : ${emoji} ${name} !**`,
            `Tu gagnes **${money(RESOLUTION_REWARD.money)}**, **${RESOLUTION_REWARD.xp} XP** et 🎊 **${CONFETTI.resolution} confettis**.`,
            level.leveledUp ? `⬆️ Niveau **${level.level}** atteint !` : "",
            titles,
            open ? "Choisis la suivante avec `/nouvelan resolution`." : ""
        ];
        // Messages privés fermés : la récompense est quand même versée
        const user = await client.users.fetch(userId).catch(() => null);
        await user?.send(lines.filter(Boolean).join("\n")).catch(() => {});
    }
}

async function finishTombola(client, economy, now = Date.now()) {
    const state = newYearState(now);
    if (state.phase === "ouvert") return;
    const edition = state.edition - 1;
    const draw = economy.newYear.draw(edition, Math.random(), now);
    if (!draw || now - endOf(edition) > TOMBOLA_ANNOUNCE_WINDOW) return;
    const embed = new EmbedBuilder()
        .setColor("Gold")
        .setTitle(`🎟️ Tombola du Nouvel An ${edition}`)
        .setDescription(
            `Le ticket gagnant est celui de <@${draw.winnerId}>, qui remporte **${money(draw.pot)}** ! 🎉\n` +
                `_${draw.tickets} ticket${draw.tickets > 1 ? "s" : ""} en jeu. Merci d'avoir fêté ${edition} avec nous !_`
        );
    await announceOnce(client, economy, "newyear.tombola", edition, () => ({ embeds: [embed] }));
}

async function announceMidnight(client, economy, now = Date.now()) {
    const { edition } = newYearState(now);
    if (!canToast(edition, now)) return;
    await announceOnce(client, economy, "newyear.announced", edition, (guild) =>
        midnightPayload(edition, mentions.getPing(economy, "events", guild.id))
    );
}

function toastReply(economy, userId, edition, now = Date.now()) {
    if (!canToast(edition, now)) return "⌛ Les verres sont vides : on ne trinque que le 1er janvier.";
    const result = economy.newYear.toast(userId, edition, now);
    if (!result.ok) return "🥂 Tu as déjà trinqué cette année. Bonne année !";
    const titles = newTitlesText(syncTitles(economy, userId));
    return [
        `🥂 **Santé !** Tu gagnes **${money(result.money)}**, **${result.xp} XP** et 🎊 **${result.confetti} confettis**. Bonne année ${edition} !`,
        result.level.leveledUp ? `⬆️ Niveau **${result.level.level}** atteint !` : "",
        titles
    ]
        .filter(Boolean)
        .join("\n");
}

function startNewYear(client, economy) {
    client.on(Events.InteractionCreate, async (interaction) => {
        if (!interaction.isButton() || !interaction.customId.startsWith(TOAST_PREFIX)) return;
        try {
            const edition = Number(interaction.customId.slice(TOAST_PREFIX.length));
            await interaction.reply({ content: toastReply(economy, interaction.user.id, edition), flags: EPHEMERAL });
        } catch (err) {
            console.error("❌ Nouvel An (bouton) :", err);
            interaction.reply({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
        }
    });

    let timer = null;
    let running = false;
    const tick = async () => {
        if (running) return;
        running = true;
        // Une étape en échec ne bloque pas les suivantes
        for (const step of [warnMissingChannel, announceCountdown, announceMidnight, payResolutions, finishTombola]) {
            await step(client, economy).catch((err) => console.error(`❌ Nouvel An (${step.name}) :`, err));
        }
        running = false;
        // Dernière minute avant minuit : on vise l'heure pile
        const wait = newYearState().midnightAt - Date.now();
        if (!timer && wait > 0 && wait <= 60 * 1000) {
            timer = setTimeout(() => {
                timer = null;
                tick();
            }, wait);
            timer.unref();
        }
    };
    client.once(Events.ClientReady, tick);
    setInterval(() => client.isReady() && tick(), 60 * 1000).unref();
}

module.exports = {
    hasUsableChannel,
    warnMissingChannel,
    payResolutions,
    announceCountdown,
    finishTombola,
    midnightPayload,
    announceMidnight,
    toastReply,
    startNewYear
};
