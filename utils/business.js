const { Events } = require("discord.js");

const { ECONOMY } = require("../config");
const { zonedToUtc } = require("./tax");
const { dayKey } = require("./factory");
const { researchBonus } = require("./research");
const { POST_EFFECTS, SENIORITY } = require("./posts");

/*
==================================================
ENTREPRISES
- Revenu passif par heure (base + robots), multiplié par le
  marketing et par le nombre d'employés humains
- Le revenu s'accumule dans le coffre jusqu'à une limite d'heures
- Les employés humains reversent une part de leurs /work au coffre
- Chaque mois, l'employé ayant le plus rapporté devient
  « employé du mois » et touche une prime
- Salaire fixe choisi par le patron, versé chaque jour à minuit
  (heure de Paris) depuis le coffre puis le revenu passif
- Avantages : chaque choix au niveau max de l'usine (délocalisation ou complexe)
  fait monter le rang de l'entreprise, et chaque rang débloque un avantage
==================================================
*/

const BUSINESS = {
    PRICE: ECONOMY.BUSINESS_PRICE,
    BASE_INCOME: 10_000, // $ / heure
    BASE_STORAGE_HOURS: 12,
    BASE_EMPLOYEES: 3,
    BASE_BOT_SLOTS: 2,
    EMPLOYEE_BONUS: 0.05, // +5 % de revenu passif par employé humain
    WORK_SHARE: 0.35, // part du salaire /work reversée au coffre (créée, pas retirée à l'employé)
    WORK_BONUS: 0.2, // bonus de salaire pour un employé
    EMPLOYEE_OF_MONTH: { BASE: 25_000, SHARE: 0.1 }
};

const UPGRADES = {
    marketing: {
        emoji: "📣",
        name: "Marketing",
        description: "+15 % de revenu passif par niveau",
        max: 10,
        baseCost: 750_000,
        growth: 1.6,
        effect: (lvl) => `+${lvl * 15} % de revenu`
    },
    bureaux: {
        emoji: "🏢",
        name: "Bureaux",
        description: "+2 places d'employé par niveau",
        max: 10,
        baseCost: 500_000,
        growth: 1.5,
        effect: (lvl) => `${BUSINESS.BASE_EMPLOYEES + lvl * 2} employés max`
    },
    coffre: {
        emoji: "🔐",
        name: "Coffre-fort",
        description: "+6 h de stockage du revenu passif par niveau",
        max: 6,
        baseCost: 400_000,
        growth: 1.7,
        effect: (lvl) => `${BUSINESS.BASE_STORAGE_HOURS + lvl * 6} h de stockage`
    },
    automatisation: {
        emoji: "⚙️",
        name: "Automatisation",
        description: "+2 emplacements de robot par niveau",
        max: 8,
        baseCost: 1_000_000,
        growth: 1.8,
        effect: (lvl) => `${BUSINESS.BASE_BOT_SLOTS + lvl * 2} robots max`
    }
};

// Plus un robot est puissant, plus il est long à rentabiliser : il fait surtout gagner de la place
const BOTS = {
    basique: { emoji: "🤖", name: "Robot basique", cost: 500_000, income: 2_500 },
    avance: { emoji: "🦾", name: "Robot avancé", cost: 2_000_000, income: 9_000 },
    ia: { emoji: "🧠", name: "IA quantique", cost: 8_000_000, income: 32_000 },
    drone: { emoji: "🛸", name: "Escadron de drones", cost: 25_000_000, income: 90_000 },
    androide: { emoji: "🦿", name: "Androïde", cost: 75_000_000, income: 250_000 },
    superordinateur: { emoji: "🖥️", name: "Superordinateur", cost: 250_000_000, income: 750_000 },
    autonome: { emoji: "🌌", name: "Usine autonome", cost: 800_000_000, income: 2_200_000 }
};

/*
---------- Avantages (rang = étoiles de l'usine + niveau du complexe) ----------
Débloqués dans l'ordre, quel que soit le choix fait au niveau max de l'usine.
*/
const PERKS = [
    {
        id: "banque",
        emoji: "🏦",
        name: "Virement direct",
        description: "L'argent encaissé arrive directement en banque, hors de portée des amendes"
    },
    {
        id: "auto",
        emoji: "⏰",
        name: "Encaissement automatique",
        description: "Chaque nuit après les salaires, tout est encaissé pour toi (la paie du lendemain reste au coffre)"
    },
    { id: "entrepot", emoji: "📦", name: "Grand entrepôt", description: "+12 h de stockage du revenu passif" },
    {
        id: "prime",
        emoji: "💼",
        name: "Prime d'entreprise",
        description: "+10 % de salaire en plus sur /work pour tes employés"
    },
    { id: "annexe", emoji: "🏢", name: "Bureaux annexes", description: "+2 places d'employé" },
    { id: "robotique", emoji: "🤖", name: "Atelier robotique", description: "+2 emplacements de robot" },
    { id: "marque", emoji: "📣", name: "Marque reconnue", description: "+20 % de revenu passif" },
    {
        id: "fiscal",
        emoji: "🧾",
        name: "Optimisation fiscale",
        description: "−25 % d'impôt sur la fortune pour le fondateur"
    },
    {
        id: "eotm",
        emoji: "🏆",
        name: "Employé du mois en or",
        description: "Prime de l'employé du mois doublée (payée par la maison)"
    },
    { id: "holding", emoji: "💎", name: "Holding", description: "+30 % de revenu passif en plus" }
].map((p, i) => ({ ...p, rank: i + 1 }));

const PERK_EFFECTS = {
    entrepotHours: 12,
    primeBonus: 0.1,
    annexeSlots: 2,
    robotiqueSlots: 2,
    marque: 0.2,
    fiscal: 0.25,
    eotm: 2,
    holding: 0.3
};

const PERK_BY_ID = Object.fromEntries(PERKS.map((p) => [p.id, p]));

// L'entreprise de ce rang a-t-elle l'avantage `id` ?
const hasPerk = (rank, id) => rank >= PERK_BY_ID[id].rank;

// Avantages débloqués et prochain avantage
function perksOf(rank) {
    return { rank, unlocked: PERKS.filter((p) => p.rank <= rank), next: PERKS.find((p) => p.rank > rank) || null };
}

// Bonus de salaire /work d'un employé de cette entreprise
const workBonus = (rank) => BUSINESS.WORK_BONUS + (hasPerk(rank, "prime") ? PERK_EFFECTS.primeBonus : 0);

const HOUR = 60 * 60 * 1000;

function upgradeCost(key, level) {
    const u = UPGRADES[key];
    if (!u || level >= u.max) return null;
    return Math.round((u.baseCost * u.growth ** level) / 1000) * 1000;
}

// Statistiques dérivées d'une entreprise (niveaux d'amélioration, robots, nb d'employés, rang des avantages)
// research : niveaux de recherche ({ gestion, robots, … }) ; sellers : employés au poste de vendeur
function businessStats(biz, bots = {}, employeeCount = 0, rank = 0, research = {}, sellers = 0) {
    const botIncome = Math.floor(
        Object.entries(bots).reduce((sum, [type, n]) => sum + (BOTS[type]?.income || 0) * n, 0) *
            researchBonus(research, "robots")
    );
    const botCount = Object.values(bots).reduce((a, b) => a + b, 0);
    const brand =
        1 + (hasPerk(rank, "marque") ? PERK_EFFECTS.marque : 0) + (hasPerk(rank, "holding") ? PERK_EFFECTS.holding : 0);
    const multiplier =
        (1 + biz.marketing * 0.15) *
        (1 + employeeCount * BUSINESS.EMPLOYEE_BONUS + sellers * POST_EFFECTS.income) *
        brand *
        researchBonus(research, "gestion");
    const hourly = Math.floor((BUSINESS.BASE_INCOME + botIncome) * multiplier);
    const storageHours =
        BUSINESS.BASE_STORAGE_HOURS + biz.coffre * 6 + (hasPerk(rank, "entrepot") ? PERK_EFFECTS.entrepotHours : 0);
    return {
        hourly,
        multiplier,
        botIncome,
        botCount,
        storageHours,
        storageMax: hourly * storageHours,
        maxEmployees:
            BUSINESS.BASE_EMPLOYEES + biz.bureaux * 2 + (hasPerk(rank, "annexe") ? PERK_EFFECTS.annexeSlots : 0),
        maxBots:
            BUSINESS.BASE_BOT_SLOTS +
            biz.automatisation * 2 +
            (hasPerk(rank, "robotique") ? PERK_EFFECTS.robotiqueSlots : 0)
    };
}

// Revenu passif en attente : ce qui était déjà accumulé + le temps écoulé, plafonné
function accruedPassive(biz, stats, now = Date.now()) {
    const elapsed = Math.max(0, now - biz.lastSettle);
    return Math.min(stats.storageMax, biz.pending + Math.floor((stats.hourly * elapsed) / HOUR));
}

// Mois au format "2026-11" (heure de Paris)
function monthKey(ms = Date.now()) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" })
        .formatToParts(new Date(ms))
        .reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
    return `${parts.year}-${parts.month}`;
}

// Début du mois suivant (minuit, heure de Paris)
function nextMonthStart(ms = Date.now()) {
    const [year, month] = monthKey(ms).split("-").map(Number);
    return month === 12
        ? zonedToUtc(year + 1, 1, 1, 0, 0, "Europe/Paris")
        : zonedToUtc(year, month + 1, 1, 0, 0, "Europe/Paris");
}

const MONTHS = [
    "janvier",
    "février",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "août",
    "septembre",
    "octobre",
    "novembre",
    "décembre"
];

function monthLabel(key) {
    const [year, month] = key.split("-").map(Number);
    return `${MONTHS[month - 1]} ${year}`;
}

function employeeOfMonthPrize(contributed) {
    return BUSINESS.EMPLOYEE_OF_MONTH.BASE + Math.floor(contributed * BUSINESS.EMPLOYEE_OF_MONTH.SHARE);
}

/*
---------- Employé du mois (automatique au changement de mois) ----------
*/

const LAST_MONTH_KEY = "business.employeeOfMonth.lastMonth";

async function runEmployeeOfMonth(client, economy, month) {
    const winners = economy.business.awardEmployeesOfMonth(month, employeeOfMonthPrize);
    console.log(`🏆 Employé du mois (${month}) : ${winners.length} entreprise(s)`);
    for (const w of winners) {
        const text =
            `🏆 **Employé du mois — ${monthLabel(month)}**\n` +
            `<@${w.userId}> est l'employé du mois de **${w.businessName}** ` +
            `avec **${w.contributed.toLocaleString("fr-FR")} $** rapportés en ${w.works} service(s) !\n` +
            `💰 Prime : **${w.prize.toLocaleString("fr-FR")} $**`;
        for (const id of new Set([w.userId, w.ownerId])) {
            const user = await client.users.fetch(id).catch(() => null);
            await user?.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
        }
    }
    return winners;
}

/*
---------- Salaires (chaque jour à minuit, heure de Paris) ----------
*/

const LAST_PAYROLL_KEY = "business.payroll.lastDay";

async function runPayroll(client, economy, now = Date.now()) {
    const results = economy.business.runPayroll(now);
    // Avantage « Encaissement automatique » : juste après les salaires
    const collected = economy.business.autoCollect(now);
    console.log(`⏰ Encaissement automatique : ${collected.length} entreprise(s)`);
    const loyal = economy.business.payLoyalty(now);
    const unpaidCount = results.reduce((sum, r) => sum + r.unpaid.length, 0);
    console.log(`💵 Salaires : ${results.length} entreprise(s), ${unpaidCount} salaire(s) impayé(s)`);
    const dm = async (id, content) => {
        const user = await client.users.fetch(id).catch(() => null);
        await user?.send({ content, allowedMentions: { parse: [] } }).catch(() => {});
    };
    for (const r of results) {
        if (!r.unpaid.length) continue;
        const salary = r.salary.toLocaleString("fr-FR");
        await dm(
            r.ownerId,
            `⚠️ **${r.businessName}** n'avait pas assez d'argent pour payer ${r.unpaid.length} salaire(s) de ${salary} $ ` +
                "aujourd'hui. Le coffre et le revenu passif servent à payer les employés : baisse le salaire " +
                "avec `/entreprise salaire` ou laisse le coffre se remplir."
        );
        for (const id of r.unpaid) {
            await dm(id, `⚠️ **${r.businessName}** n'a pas pu te verser ton salaire de ${salary} $ aujourd'hui.`);
        }
    }
    for (const { userId, businessName, level, prime } of loyal) {
        const { days, bonus } = SENIORITY[level - 1];
        await dm(
            userId,
            `🎂 Déjà ${days} jours chez **${businessName}** ! Tu reçois une prime de **${prime.toLocaleString("fr-FR")} $**, ` +
                `et ton salaire \`/work\` gagne maintenant +${Math.round(bonus * 100)} %.`
        );
    }
    return results;
}

function startPayroll(client, economy) {
    if (!economy.getSetting(LAST_PAYROLL_KEY)) economy.setSetting(LAST_PAYROLL_KEY, dayKey());

    let running = false;
    const check = async () => {
        if (running) return;
        const today = dayKey();
        if (economy.getSetting(LAST_PAYROLL_KEY) === today) return;
        running = true;
        try {
            // On marque le jour avant de payer : jamais deux paies le même jour
            economy.setSetting(LAST_PAYROLL_KEY, today);
            await runPayroll(client, economy);
        } catch (err) {
            console.error("❌ Erreur salaires :", err);
        } finally {
            running = false;
        }
    };

    client.once(Events.ClientReady, check);
    setInterval(() => client.isReady() && check(), 60 * 1000).unref();
}

function startEmployeeOfMonth(client, economy) {
    if (!economy.getSetting(LAST_MONTH_KEY)) economy.setSetting(LAST_MONTH_KEY, monthKey());

    let running = false;
    const check = async () => {
        if (running) return;
        const last = economy.getSetting(LAST_MONTH_KEY);
        const current = monthKey();
        if (last === current) return;
        running = true;
        try {
            // On marque le mois avant d'envoyer les MP : jamais de double prime
            economy.setSetting(LAST_MONTH_KEY, current);
            await runEmployeeOfMonth(client, economy, last);
        } catch (err) {
            console.error("❌ Erreur employé du mois :", err);
        } finally {
            running = false;
        }
    };

    client.once(Events.ClientReady, check);
    setInterval(() => client.isReady() && check(), 60 * 1000).unref();
}

module.exports = {
    BUSINESS,
    PERKS,
    PERK_EFFECTS,
    hasPerk,
    perksOf,
    workBonus,
    UPGRADES,
    BOTS,
    HOUR,
    upgradeCost,
    businessStats,
    accruedPassive,
    monthKey,
    monthLabel,
    nextMonthStart,
    employeeOfMonthPrize,
    runEmployeeOfMonth,
    startEmployeeOfMonth,
    runPayroll,
    startPayroll
};
