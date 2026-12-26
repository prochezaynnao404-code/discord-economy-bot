const { AttachmentBuilder, Events, PermissionFlagsBits } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { money } = require("./helpers");
const { announceIn, announceOnce } = require("./announce");
const { cityRow } = require("./cityPanel");
const { photoCity } = require("./citySessions");
const { takePhoto } = require("./cityPhoto");
const { festivalAt } = require("./festivals");
const { WEEK_GOAL, addDays } = require("./cityGoals");
const { dayKey, weekKey } = require("./factory");
const { zonedToUtc } = require("./tax");

/*
==================================================
NOUVELLES DE LA VILLE (salon choisi avec /evenements salon, sans mention)
- « Presque fini » : une fois par monument, dès 90 %
- Lundi à 10 h : résultat de la semaine passée et nouvel objectif
- Dimanche à 18 h : photo de la ville et plus gros donateurs de la semaine
- Premier jour d'une fête à 10 h : le décor est en place
Si le bot était éteint, l'annonce part à son retour (la photo : le dimanche même).
==================================================
*/

const ALMOST = 0.9;
const MORNING = 10;
const PHOTO_HOUR = 18;
const NO_PINGS = { parse: [] };

const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;
const medal = (i) => ["🥇", "🥈", "🥉"][i] ?? `**${i + 1}.**`;
const { REWARD, MEMBER_MIN } = WEEK_GOAL;
const REWARD_TEXT = `**${money(REWARD.money)}** et **${REWARD.xp} XP**`;

// Cette heure de Paris est-elle passée, ce jour-là ?
function isPast(day, hour, now) {
    const [y, m, d] = day.split("-").map(Number);
    return now >= zonedToUtc(y, m, d, hour, 0, "Europe/Paris");
}

const post = (embed, extra = {}) => ({
    embeds: [embed],
    components: cityRow(),
    allowedMentions: NO_PINGS,
    ...extra
});

// ---------- Presque fini ----------

async function announceAlmost(client, economy, now = Date.now()) {
    const { monument, raised } = economy.monument.status(now);
    const ratio = raised / monument.goal;
    if (ratio < ALMOST) return;
    const embed = new EmbedBuilder()
        .setColor("Gold")
        .setTitle(`${monument.emoji} ${monument.name} : presque fini !`)
        .setDescription(
            `Le chantier en est à **${Math.floor(ratio * 100)} %**. Il ne manque que **${money(monument.goal - raised)}**.\n` +
                `Une fois fini, tout le serveur gagne **+${Math.round(monument.bonus * 100)} %** sur \`/work\` et \`/daily\` pendant 7 jours.\n\n` +
                "Qui posera la dernière pierre ? `/monument donner`"
        );
    await announceOnce(client, economy, "city.almost", monument.index, () => post(embed));
}

// ---------- Objectif de la semaine ----------

function resultText({ reached, raised, target, members }) {
    if (!reached) {
        return `La semaine dernière, vous avez réuni **${money(raised)}** sur ${money(target)}. On retente cette semaine !`;
    }
    const who = members > 1 ? `Les **${members}** participants ont reçu` : "Le participant a reçu";
    return `✅ **Objectif réussi la semaine dernière : ${money(raised)} réunis !** ${who} ${REWARD_TEXT}.`;
}

function goalPayload(goal, last) {
    const embed = new EmbedBuilder()
        .setColor("Green")
        .setTitle("🎯 L'objectif de la semaine")
        .setDescription(
            [
                last ? `${resultText(last)}\n` : "",
                `Cette semaine, on essaie de réunir **${money(goal.target)}** pour la ville, tous ensemble. Fin ${ts(goal.endsAt)}.`,
                `Si on y arrive, chaque personne qui a donné au moins **${money(MEMBER_MIN)}** reçoit ${REWARD_TEXT}.`,
                goal.raised ? `Déjà réuni : **${money(goal.raised)}**.` : "",
                "\n`/monument donner` pour participer."
            ]
                .filter(Boolean)
                .join("\n")
        );
    return post(embed);
}

async function announceGoal(client, economy, now = Date.now()) {
    const goal = economy.cityGoals.current(now); // verse aussi les primes de la semaine finie
    if (!isPast(goal.week, MORNING, now)) return;
    const last = economy.cityGoals.previous(now);
    await announceOnce(client, economy, "city.goal", goal.week, () => goalPayload(goal, last));
}

// ---------- Photo du dimanche ----------

function photoEmbed(economy, now) {
    const { monument, raised } = economy.monument.status(now);
    const goal = economy.cityGoals.current(now);
    const top = economy.cityGoals.top(now);
    const percent = Math.floor((raised / monument.goal) * 100);
    return new EmbedBuilder()
        .setColor("Blue")
        .setTitle("📸 La ville cette semaine")
        .setDescription(
            `${monument.emoji} **${monument.name}** en est à **${percent} %**.\n` +
                (goal.reached
                    ? `🎯 Objectif de la semaine réussi : **${money(goal.raised)}** réunis !`
                    : `🎯 Objectif : **${money(goal.raised)}** sur ${money(goal.target)}, fin ${ts(goal.endsAt)}.`)
        )
        .addFields({
            name: "🏆 Les plus gros dons de la semaine",
            value: top.length
                ? top.map((d, i) => `${medal(i)} <@${d.userId}> — ${money(d.amount)}`).join("\n")
                : "_Personne cette semaine. Il reste quelques heures !_"
        });
}

const canAttach = (channel) =>
    Boolean(channel.permissionsFor(channel.guild.members.me)?.has(PermissionFlagsBits.AttachFiles));

const albums = new WeakMap(); // economy -> { week, taken : décor -> photo }

// Une image par semaine et par décor : les serveurs qui ne fêtent rien partagent la même,
// et un envoi refusé par Discord est retenté sans la redessiner
function photographer(economy, now, shoot) {
    const week = weekKey(now);
    if (albums.get(economy)?.week !== week) albums.set(economy, { week, taken: new Map() });
    const { taken } = albums.get(economy);
    return (guild) => {
        const festival = festivalAt(now, guild.createdTimestamp);
        const key = festival?.id ?? "";
        if (!taken.has(key)) {
            const photo = Promise.resolve()
                .then(() => shoot(photoCity(economy, festival, now)))
                .catch((err) => {
                    console.error("❌ Photo de la ville :", err.message);
                    return null; // le message part quand même, sans image
                });
            taken.set(key, photo);
        }
        return taken.get(key);
    };
}

async function announcePhoto(client, economy, now = Date.now(), shoot = takePhoto) {
    const week = weekKey(now);
    if (!isPast(addDays(week, 6), PHOTO_HOUR, now)) return;
    const photoOf = photographer(economy, now, shoot);
    await announceOnce(client, economy, "city.photo", week, async (guild, channel) => {
        const embed = photoEmbed(economy, now);
        const image = canAttach(channel) ? await photoOf(guild) : null;
        if (!image) return post(embed);
        const files = [new AttachmentBuilder(image, { name: "ville.jpg" })];
        return post(embed.setImage("attachment://ville.jpg"), { files });
    });
}

// ---------- Fêtes ----------

async function announceFestivals(client, economy, now = Date.now()) {
    if (!isPast(dayKey(now), MORNING, now)) return;
    for (const guild of client.guilds.cache.values()) {
        const festival = festivalAt(now, guild.createdTimestamp);
        if (!festival?.news) continue;
        const embed = new EmbedBuilder().setColor("Gold").setTitle(festival.title).setDescription(festival.news);
        await announceIn(guild, economy, `city.fete.${festival.id}`, festival.edition, () => post(embed));
    }
}

function startCityNews(client, economy) {
    let running = false;
    const tick = async () => {
        if (running) return;
        running = true;
        // Une étape en échec ne bloque pas les suivantes
        for (const step of [announceAlmost, announceGoal, announcePhoto, announceFestivals]) {
            await step(client, economy).catch((err) => console.error(`❌ Ville (${step.name}) :`, err));
        }
        running = false;
    };
    client.once(Events.ClientReady, tick);
    setInterval(() => client.isReady() && tick(), 60 * 1000).unref();
}

module.exports = { announceAlmost, announceGoal, announcePhoto, announceFestivals, startCityNews };
