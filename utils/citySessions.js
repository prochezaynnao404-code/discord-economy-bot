const crypto = require("crypto");

const { publicUrl } = require("./drawSessions");
const { money } = require("./helpers");
const { MONUMENTS, MONUMENT, monumentAt, completionText } = require("./monument");
const { syncTitles } = require("./titles");
const { festivalAt } = require("./festivals");
const { WEEK_GOAL, STREAK_SHOWN } = require("./cityGoals");
const { cityClock } = require("../web/city3d/calendar");
const { isBotAdmin } = require("../config");
const { WORD_MAX } = require("./cityLife");
const { HOUSE_PARTS, houseItem, houseStyle } = require("./house");
const { AVATAR_PARTS, avatarItem, avatarStyle } = require("./avatar");
const { EMOTES, walk } = require("./cityWalk");
const { SECTORS } = require("./businessProfile");
const { businessIcon, iconVersion } = require("./businessRender");

/*
==================================================
VILLE DES MONUMENTS (page web)
Chaque joueur reçoit un lien secret vers /ville/<jeton> (depuis /monument ville).
La ville est commune à tout le monde : les monuments terminés, celui en
chantier, une maison par donateur et un bâtiment par entreprise. La page
envoie un montant à verser, un style de maison, un mot pour le livre d'or ou un
vote pour le prochain monument ; le bot vérifie et débite.
==================================================
*/

const TTL = 12 * 60 * 60 * 1000;
const MAX_RESIDENTS = 200;
// Dons cumulés à partir desquels la maison grandit (cabane, maison, immeuble, tour, gratte-ciel)
const HOUSE_TIERS = [0, 1_000_000, 10_000_000, 100_000_000, 1_000_000_000];
const MAX_FIRMS = 40;
// Points (améliorations + 5 par rang) à partir desquels l'entreprise grandit : atelier, usine, bureaux, tour, siège
const FIRM_TIERS = [0, 6, 15, 28, 45];
const sessions = new Map(); // jeton -> session

const webCityEnabled = () => Boolean(publicUrl());

// Réutilise le lien en cours du joueur ; les annonces vont dans le dernier salon utilisé
function openCitySession({ client, economy, userId, channelId = null, guildId = null }, now = Date.now()) {
    for (const s of sessions.values()) {
        if (s.userId === userId && s.economy === economy && s.expiresAt > now) {
            s.expiresAt = now + TTL;
            s.channelId = channelId;
            s.guildId = guildId;
            return s;
        }
    }
    const token = crypto.randomBytes(24).toString("base64url");
    const session = {
        token,
        client,
        economy,
        userId,
        channelId,
        guildId,
        expiresAt: now + TTL,
        url: `${publicUrl()}/ville/${token}`
    };
    sessions.set(token, session);
    return session;
}

function getCitySession(token, now = Date.now()) {
    const session = typeof token === "string" ? sessions.get(token) : null;
    if (!session) return null;
    if (session.expiresAt <= now) {
        sessions.delete(token);
        return null;
    }
    return session;
}

function userName(client, id) {
    const cached = client?.users?.cache?.get(id);
    if (!cached) client?.users?.fetch?.(id).catch(() => {}); // prêt à la prochaine actualisation
    return cached ? cached.globalName || cached.username : "Habitant";
}

// Photo de profil Discord ; absente tant que le membre n'est pas connu
function avatarOf(client, id) {
    const avatar = client?.users?.cache?.get(id)?.displayAvatarURL?.({ extension: "png", size: 128 });
    return avatar ? { avatar } : {};
}

const houseTier = (donated) => HOUSE_TIERS.filter((min) => donated >= min).length - 1;

const firmTier = ({ upgrades, rank }) => FIRM_TIERS.filter((min) => upgrades + rank * 5 >= min).length - 1;

// Les entreprises gardent leur place (ordre de création) ; celle du joueur est toujours là
function firmsView(client, economy, userId, now = Date.now()) {
    const firms = economy.business.cityBusinesses(MAX_FIRMS + 1);
    const shown = firms.slice(0, MAX_FIRMS);
    if (!shown.some((f) => f.ownerId === userId) && economy.business.getBusinessByOwner(userId)) {
        const mine = economy.business.cityBusinesses(-1).find((f) => f.ownerId === userId);
        shown.splice(MAX_FIRMS - 1, 1, mine);
    }
    const champion = economy.league.champion(now);
    return shown
        .sort((a, b) => a.id - b.id)
        .map((f) => ({
            id: f.id,
            name: f.name,
            slogan: f.slogan,
            sector: SECTORS[f.sector]?.name ?? null,
            employees: f.employees,
            champion: f.id === champion, // entreprise de la semaine
            logo: iconVersion(economy, f),
            owner: userName(client, f.ownerId),
            you: f.ownerId === userId,
            tier: firmTier(f),
            color: /^#[0-9a-f]{6}$/i.test(f.color ?? "") ? f.color : null
        }));
}

// Articles d'une boutique (maison ou personnage) : current = { partie: article }, owned = Set de "partie:article"
function shopView(parts, current, owned) {
    return Object.entries(parts).map(([part, { name, items }]) => ({
        part,
        name,
        items: Object.entries(items).map(([id, item]) => ({
            id,
            ...item,
            owned: !item.price || owned.has(`${part}:${id}`),
            active: current[part] === id
        }))
    }));
}

const houseShop = (economy, userId) => shopView(HOUSE_PARTS, economy.house.get(userId), economy.house.owned(userId));

// Le personnage est pour tout le monde, même sans maison
function avatarView(economy, userId) {
    const avatar = economy.avatar.get(userId);
    return {
        shop: shopView(AVATAR_PARTS, avatar, economy.avatar.owned(userId)),
        style: avatarStyle(avatar),
        emotes: EMOTES
    };
}

// Fête en cours ; l'anniversaire est celui du serveur Discord d'où vient le lien
function partyView(client, guildId, now) {
    const festival = festivalAt(now, client?.guilds?.cache?.get(guildId)?.createdTimestamp);
    return festival && { id: festival.id, text: festival.text };
}

// Objectif de la semaine et série de dons du joueur
function weekView(economy, userId, now) {
    const { target, raised, endsAt, reached } = economy.cityGoals.current(now);
    return {
        ...{ target, raised, reached, left: endsAt - now },
        mine: economy.cityGoals.givenBy(userId, now),
        needed: WEEK_GOAL.MEMBER_MIN,
        reward: WEEK_GOAL.REWARD
    };
}

// Nom affiché d'un terrain pas encore en travaux
function plannedDesign(economy, index, current) {
    if (index > current + 1) return { emoji: "🌱", name: "Terrain libre" };
    return economy.monument.upcoming() ?? { emoji: "🗳️", name: "Prochain monument" };
}

// Tous les terrains à monument : construits, en chantier ou à venir
function monumentsView(client, economy, now) {
    const { monument: current, raised, bonus } = economy.monument.status(now);
    const done = new Map(economy.monument.completed().map((d) => [d.index, d]));
    const endsAt = new Map(bonus.active.map((m) => [m.index, m.endsAt]));

    // Toute la liste de départ, et toujours au moins le monument suivant
    const count = Math.max(MONUMENTS.length, current.index + 2);
    return Array.from({ length: count }, (_, index) => {
        const { goal, bonus: gain } = monumentAt(index);
        const finished = done.get(index);
        const { kind, emoji, name } =
            index <= current.index ? economy.monument.at(index) : plannedDesign(economy, index, current.index);
        return {
            index,
            kind,
            emoji,
            name,
            goal,
            bonus: gain,
            state: finished ? "done" : index === current.index ? "current" : "planned",
            raised: finished ? goal : index === current.index ? raised : 0,
            completedAt: finished?.completedAt ?? null,
            architect: finished?.topDonor ? userName(client, finished.topDonor) : null,
            bonusLeft: endsAt.has(index) ? endsAt.get(index) - now : 0
        };
    });
}

// État de la ville vu par ce joueur (objet JSON pour la page)
function cityView({ client, economy, userId, guildId }, now = Date.now()) {
    const { monument: current, bonus, top } = economy.monument.status(now);
    const user = economy.getUser(userId);
    const person = (id, amount) => ({ name: userName(client, id), amount, you: id === userId });

    // Au-delà du maximum, le joueur garde quand même sa maison
    const owners = economy.monument.allTimeDonors(MAX_RESIDENTS);
    if (user.donated > 0 && !owners.some((d) => d.userId === userId)) {
        owners.splice(MAX_RESIDENTS - 1, 1, { userId, amount: user.donated });
    }

    const homes = new Map(owners.map((d, i) => [d.userId, i]));
    const homeOf = (id) => homes.get(id) ?? null;
    const admin = isBotAdmin(userId);
    const words = economy.cityLife.words();
    const styles = economy.house.all();
    const streaks = economy.cityGoals.streaks(now);
    const resident = ({ userId: id, amount }) => {
        const style = houseStyle(styles.get(id));
        return {
            ...person(id, amount),
            ...avatarOf(client, id),
            tier: houseTier(amount),
            ...(Object.keys(style).length ? { style } : {}),
            ...(words.has(id) ? { word: words.get(id) } : {}),
            ...(streaks.get(id) >= STREAK_SHOWN ? { streak: streaks.get(id) } : {}),
            ...(admin && words.has(id) ? { id } : {}) // pour effacer ce mot
        };
    };
    const news = ({ at, type, userId: id, amount, text }) => ({
        ...{ at, type, amount, text },
        ...(id ? { name: userName(client, id), you: id === userId, home: homeOf(id) } : {})
    });

    return {
        monuments: monumentsView(client, economy, now),
        current: current.index,
        me: { name: userName(client, userId), ...avatarOf(client, userId) },
        donors: top.map((d) => ({
            ...person(d.userId, d.amount),
            ...avatarOf(client, d.userId),
            home: homeOf(d.userId)
        })),
        ballot: economy.monument.ballot(userId),
        journal: economy.cityLife.journal().map(news),
        word: words.get(userId) ?? "",
        wordMax: WORD_MAX,
        residents: owners.map(resident),
        firms: firmsView(client, economy, userId, now),
        house: user.donated > 0 ? houseShop(economy, userId) : null,
        avatar: avatarView(economy, userId),
        party: partyView(client, guildId, now),
        week: weekView(economy, userId, now),
        streak: economy.cityGoals.streak(userId, now),
        lifetime: {
            total: economy.monument.bonusFor(userId, now).lifetime,
            max: MONUMENT.LIFETIME_MAX,
            step: MONUMENT.LIFETIME_STEP,
            ...economy.monument.lifetimeProgress(userId)
        },
        bonus: bonus.total,
        money: user.money,
        donated: user.donated,
        minDonation: MONUMENT.MIN_DONATION
    };
}

// La ville de la photo du dimanche : mêmes bâtiments que la page, sans rien de personnel
function photoCity(economy, festival, now = Date.now()) {
    const { monument, raised } = economy.monument.status(now);
    const styles = economy.house.all();
    return {
        state: {
            monuments: monumentsView(null, economy, now),
            residents: economy.monument
                .allTimeDonors(MAX_RESIDENTS)
                .map(({ userId, amount }) => ({ tier: houseTier(amount), style: houseStyle(styles.get(userId)) })),
            firms: firmsView(null, economy, null, now).map(({ tier, color, champion }) => ({ tier, color, champion })),
            party: festival && { id: festival.id }
        },
        season: cityClock(new Date(now)).season,
        caption: { name: monument.name, ratio: raised / monument.goal }
    };
}

const logos = new Map(); // "entreprise|version" -> promesse du PNG
const LOGOS_KEPT = 100;

// Logo d'une entreprise pour la ville ; null si elle n'existe pas
function firmLogo({ economy }, id) {
    const biz = Number.isSafeInteger(id) ? economy.business.getBusiness(id) : null;
    if (!biz) return null;
    const key = `${id}|${iconVersion(economy, biz)}`;
    if (!logos.has(key)) {
        if (logos.size >= LOGOS_KEPT) logos.delete(logos.keys().next().value);
        const png = businessIcon(economy, biz);
        png.catch(() => logos.delete(key));
        logos.set(key, png);
    }
    return logos.get(key);
}

// Un monument terminé depuis la page est annoncé dans le salon d'où vient le lien
async function announceCompletion({ client, channelId, userId }, completed) {
    const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
    if (!channel?.isTextBased?.()) return;
    await channel
        .send({
            content: `🧱 <@${userId}> a posé la dernière pierre depuis la ville !\n${completed.map(completionText).join("\n")}`,
            allowedMentions: { users: completed.map((m) => m.topDonor).filter(Boolean) }
        })
        .catch((err) => console.error("❌ Annonce de la ville :", err.message));
}

/**
 * Don envoyé par la page : { amount }
 * Renvoie { status: "ok" | "expired" | "invalid" | "refused", error?, completed?, titles? }
 */
async function submitDonation(token, body, now = Date.now()) {
    const session = getCitySession(token, now);
    if (!session) return { status: "expired" };
    const amount = body?.amount;
    if (!Number.isSafeInteger(amount) || amount <= 0) return { status: "invalid" };
    session.expiresAt = now + TTL;

    const { economy, userId } = session;
    const result = economy.monument.donate(userId, amount, now);
    if (result.status === "min") {
        return { status: "refused", error: `Le don minimum est de ${money(MONUMENT.MIN_DONATION)}.` };
    }
    if (result.status === "money") return { status: "refused", error: `Il te faut ${money(amount)} en poche.` };

    const titles = syncTitles(economy, userId).map((t) => t.name);
    for (const m of result.completed) {
        if (m.topDonor && m.topDonor !== userId) syncTitles(economy, m.topDonor);
    }
    if (result.completed.length) await announceCompletion(session, result.completed);
    return { status: "ok", completed: result.completed.map((m) => m.index), titles };
}

// Style de maison choisi sur la page : { part, item } ; même réponse que submitDonation, avec message
function submitHouse(token, body, now = Date.now()) {
    const session = getCitySession(token, now);
    if (!session) return { status: "expired" };
    const { economy, userId } = session;
    const result = economy.house.choose(userId, body?.part, body?.item);
    if (result.status === "invalid") return { status: "invalid" };
    session.expiresAt = now + TTL;
    if (result.status === "home") {
        return { status: "refused", error: "Donne d'abord au chantier : ta maison apparaîtra en ville." };
    }
    if (result.status === "money") return { status: "refused", error: `Il te faut ${money(result.price)} en poche.` };
    const { name } = houseItem(body.part, body.item);
    const label = `${HOUSE_PARTS[body.part].name} : ${name.toLowerCase()}`;
    return { status: "ok", message: result.paid ? `🏡 ${label}, acheté ${money(result.paid)}.` : `🏡 ${label}.` };
}

function submitAvatar(token, body, now = Date.now()) {
    const session = getCitySession(token, now);
    if (!session) return { status: "expired" };
    const result = session.economy.avatar.choose(session.userId, body?.part, body?.item);
    if (result.status === "invalid") return { status: "invalid" };
    session.expiresAt = now + TTL;
    if (result.status === "money") return { status: "refused", error: `Il te faut ${money(result.price)} en poche.` };
    const label = `${AVATAR_PARTS[body.part].name} : ${avatarItem(body.part, body.item).name.toLowerCase()}`;
    return { status: "ok", message: result.paid ? `🧍 ${label}, acheté ${money(result.paid)}.` : `🧍 ${label}.` };
}

// Position du promeneur, et celles des autres (voir cityWalk.js)
function submitWalk(token, body, now = Date.now()) {
    const session = getCitySession(token, now);
    if (!session) return { status: "expired" };
    return walk(session, body, (id) => userName(session.client, id), now);
}

const WORD_ERRORS = {
    home: "Donne d'abord au chantier : il te faut une maison en ville pour laisser un mot.",
    long: `Ton mot est trop long (${WORD_MAX} caractères maximum).`,
    link: "Les liens ne sont pas acceptés dans le livre d'or."
};

// Livre d'or : { text } pour son propre mot (vide : l'effacer), ou { remove: id } pour un admin du bot
function submitWord(token, body, now = Date.now()) {
    const session = getCitySession(token, now);
    if (!session) return { status: "expired" };
    const { economy, userId } = session;
    session.expiresAt = now + TTL;
    if (body?.remove !== undefined) {
        if (!isBotAdmin(userId) || typeof body.remove !== "string") return { status: "invalid" };
        return { status: "ok", message: economy.cityLife.removeWord(body.remove) ? "Mot effacé." : "Déjà effacé." };
    }
    const result = economy.cityLife.setWord(userId, body?.text, now);
    if (result.status === "invalid") return { status: "invalid" };
    if (result.status !== "ok") return { status: "refused", error: WORD_ERRORS[result.status] };
    if (result.removed !== undefined) return { status: "ok", message: "Ton mot est effacé." };
    return { status: "ok", message: "Ton mot est affiché devant ta maison." };
}

// Vote pour le prochain monument : { kind, rank } ; rank : le chantier en cours affiché sur la page
function submitVote(token, body, now = Date.now()) {
    const session = getCitySession(token, now);
    if (!session) return { status: "expired" };
    session.expiresAt = now + TTL;
    const { status, design } = session.economy.monument.vote(session.userId, body?.kind, body?.rank ?? null);
    if (status === "closed") {
        return { status: "refused", error: "Ce vote vient de se terminer. Voici les nouveaux choix." };
    }
    if (status === "invalid") return { status };
    if (status === "home")
        return { status: "refused", error: "Donne d'abord au chantier : seuls les habitants votent." };
    return { status, message: `C'est noté : tu votes pour ${design.emoji} ${design.name}.` };
}

setInterval(() => {
    const now = Date.now();
    for (const [token, s] of sessions) if (s.expiresAt <= now) sessions.delete(token);
}, 60 * 1000).unref();

module.exports = {
    webCityEnabled,
    openCitySession,
    getCitySession,
    cityView,
    firmLogo,
    submitAvatar,
    submitWalk,
    photoCity,
    submitDonation,
    submitHouse,
    submitWord,
    submitVote,
    houseTier,
    firmTier
};
