const { SlashCommandBuilder, PermissionFlagsBits } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const { levelBonus } = require("../utils/levels");
const {
    NEW_YEAR,
    GIFTS,
    CONFETTI,
    SHOP,
    RESOLUTIONS,
    RESOLUTION_REWARD,
    TOMBOLA,
    newYearState,
    toastMoney
} = require("../utils/newYear");
const { syncTitles, newTitlesText } = require("../utils/titles");
const { hasUsableChannel } = require("../utils/newYearParty");

const MEDALS = ["🥇", "🥈", "🥉"];
const NO_PINGS = { parse: [] };
const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

function giftLine(gift, day, opened, today) {
    const received = opened.get(day);
    const name = `${gift.emoji} **${gift.date}** · ${gift.label}`;
    if (received) return `✅ ${name} — ${money(received.money)}${received.vintage ? " 🍾" : ""}`;
    if (day === today) return `🎁 ${name} — **à récupérer !**`;
    if (day < today) return `❌ ${name} — raté`;
    return `🔒 ${name} — ${money(gift.money)}`;
}

function partyEmbed(economy, user, state) {
    const opened = new Map(economy.newYear.getGifts(user.id, state.edition).map((g) => [g.day, g]));
    const today = state.phase === "ouvert" ? state.day : 0;
    const status =
        state.phase === "ouvert"
            ? `🎉 La fête bat son plein ! Elle se termine ${ts(state.endsAt)}.`
            : `⏳ La fête commence ${ts(state.startsAt)}.`;
    const countdown = state.midnightAt > Date.now() ? `\n🕛 Passage en ${state.edition} : ${ts(state.midnightAt)}` : "";
    return new EmbedBuilder()
        .setColor("Gold")
        .setTitle(`🎆 Nouvel An ${state.edition}`)
        .setDescription(`${status}${countdown}\n\n${GIFTS.map((g, i) => giftLine(g, i + 1, opened, today)).join("\n")}`)
        .addFields(
            {
                name: "🎁 Étrennes",
                value:
                    `${opened.size}/${NEW_YEAR.DAYS} reçues · \`/nouvelan etrennes\` chaque jour\n` +
                    `🍾 Grand millésime : gains ×${NEW_YEAR.VINTAGE_MULTIPLIER} · ` +
                    `les ${NEW_YEAR.DAYS} étrennes : **+${money(NEW_YEAR.FULL_BONUS)}**`
            },
            {
                name: "🥂 À minuit",
                value: `Trinque dans le salon des événements : **+${money(toastMoney(state.edition))}**`
            },
            { name: "🎆 Feux d'artifice", value: "Ils s'ajoutent aux événements aléatoires pendant la fête" },
            {
                name: `🎊 Confettis : ${economy.newYear.confetti(user.id, state.edition)}`,
                value: "Gagnés avec les étrennes, le toast, les feux d'artifice et les résolutions · `/nouvelan boutique`"
            },
            {
                name: "📝 Bonnes résolutions",
                value: `Tiens-les pour **+${money(RESOLUTION_REWARD.money)}** chacune · \`/nouvelan resolution\``
            },
            {
                name: `🎟️ Tombola : ${money(economy.newYear.tombola(state.edition).pot)}`,
                value: "Tirage le 7 janvier à minuit · `/nouvelan tombola`"
            }
        );
}

function rewardEmbed(result, user, titles) {
    const { gift } = result;
    const base = result.money - (result.full ? NEW_YEAR.FULL_BONUS : 0);
    const lines = [
        `💰 **+${money(base)}**   ✨ **+${result.xp} XP**   🎊 **+${result.confetti} confettis**`,
        result.vintage ? `🍾 **Grand millésime !** Gains ×${NEW_YEAR.VINTAGE_MULTIPLIER} !` : "",
        result.full ? `🎊 **${NEW_YEAR.DAYS}/${NEW_YEAR.DAYS} étrennes !** **+${money(NEW_YEAR.FULL_BONUS)}** !` : "",
        result.level.leveledUp ? `⬆️ Niveau **${result.level.level}** atteint !` : "",
        titles
    ];
    return new EmbedBuilder()
        .setColor(result.vintage || result.full ? "Gold" : "Green")
        .setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
        .setTitle(`${gift.emoji} Étrennes du ${gift.date} : ${gift.label}`)
        .setDescription(lines.filter(Boolean).join("\n\n"))
        .setFooter({ text: `${result.opened}/${NEW_YEAR.DAYS} étrennes reçues` });
}

// Hors de la fête, on garde le classement de la dernière édition jouée
function rankingEdition(economy, state) {
    const last = state.edition - 1;
    return state.phase === "avant" && economy.newYear.top(last, 1).length ? last : state.edition;
}

function rankingEmbed(economy, edition) {
    const lines = economy.newYear
        .top(edition)
        .map(
            (u, i) =>
                `${MEDALS[i] || `**${i + 1}.**`} <@${u.userId}> — ${u.gifts}/${NEW_YEAR.DAYS} étrennes · ${money(u.money)}`
        );
    return new EmbedBuilder()
        .setColor("Gold")
        .setTitle(`🏆 Nouvel An ${edition}`)
        .setDescription(lines.join("\n") || "_Personne n'a encore reçu d'étrennes._");
}

function shopEmbed(economy, userId, edition) {
    const lines = Object.values(SHOP).map((item) => {
        const effect = item.boost
            ? `+${item.boost.value * 100} % pendant ${item.boost.duration / 3_600_000} h`
            : `de ${money(item.surprise[0])} à ${money(item.surprise[1])}`;
        return `${item.emoji} **${item.name}** — ${item.price} 🎊\n└ ${effect}`;
    });
    return new EmbedBuilder()
        .setColor("Gold")
        .setTitle("🎊 Boutique du Nouvel An")
        .setDescription(
            `Tu as **${economy.newYear.confetti(userId, edition)} confettis**, valables jusqu'à la fin de la fête.\n\n` +
                `${lines.join("\n")}\n\nPour acheter : \`/nouvelan boutique article:…\``
        );
}

function buyItem(economy, userId, edition, key) {
    const item = SHOP[key];
    const result = economy.newYear.buy(userId, edition, key);
    if (result.status === "boost") return "❌ Tu as déjà un boost de ce type, attends qu'il se termine (`/mesboosts`).";
    if (result.status === "confetti") {
        return `❌ Il te faut **${item.price} confettis**, tu en as ${economy.newYear.confetti(userId, edition)}.`;
    }
    const gain = item.boost ? `actif jusqu'à ${ts(result.expiresAt, "t")}` : `tu trouves **${money(result.money)}**`;
    return [`${item.emoji} **${item.name}** : ${gain} !`, newTitlesText(syncTitles(economy, userId))]
        .filter(Boolean)
        .join("\n");
}

function resolutionEmbed(economy, userId, edition, notice) {
    const taken = new Map(economy.newYear.resolutions(userId, edition).map((r) => [r.key, r]));
    const lines = Object.entries(RESOLUTIONS).map(([key, r]) => {
        const mine = taken.get(key);
        const status = !mine ? "à prendre" : mine.doneAt ? "✅ tenue" : `⏳ **${mine.current}/${mine.goal}**`;
        return `${r.emoji} **${r.name}** — ${r.goal} ${r.unit} · ${status}`;
    });
    return new EmbedBuilder()
        .setColor("Gold")
        .setTitle(`📝 Mes bonnes résolutions ${edition}`)
        .setDescription(
            `${notice ? `${notice}\n\n` : ""}${lines.join("\n")}\n\n` +
                `Une à la fois, choisie avec \`/nouvelan resolution choix:…\`. La récompense est versée toute seule, dans la minute : ` +
                `**+${money(RESOLUTION_REWARD.money)}**, **+${RESOLUTION_REWARD.xp} XP** et **+${CONFETTI.resolution} confettis**.`
        );
}

function handleResolution(economy, userId, edition, choice) {
    const claimed = economy.newYear.claimResolution(userId, edition);
    const notices = [];
    if (claimed) {
        notices.push(`🎉 **Résolution tenue : ${RESOLUTIONS[claimed.key].name} !** Récompense versée.`);
        if (claimed.level.leveledUp) notices.push(`⬆️ Niveau **${claimed.level.level}** atteint !`);
        notices.push(newTitlesText(syncTitles(economy, userId)));
    }
    if (choice) {
        const status = economy.newYear.takeResolution(userId, edition, choice);
        notices.push(
            {
                ok: `✍️ C'est noté : **${RESOLUTIONS[choice].name}**. Le compteur démarre maintenant !`,
                active: "❌ Tiens d'abord ta résolution en cours.",
                taken: "❌ Tu as déjà pris cette résolution cette année."
            }[status]
        );
    }
    return resolutionEmbed(economy, userId, edition, notices.filter(Boolean).join("\n"));
}

function handleTombola(economy, userId, state, count) {
    const status = count ? economy.newYear.buyTickets(userId, state.edition, count) : null;
    const { total, mine, pot } = economy.newYear.tombola(state.edition, userId);
    const notice = {
        ok: `✅ **${count}** ticket${count > 1 ? "s" : ""} acheté${count > 1 ? "s" : ""} !\n\n`,
        max: `❌ Maximum ${TOMBOLA.MAX_TICKETS} tickets par personne.\n\n`,
        money: `❌ Il te faut ${money((count || 0) * TOMBOLA.PRICE)} en poche.\n\n`
    }[status];
    return new EmbedBuilder()
        .setColor("Gold")
        .setTitle(`🎟️ Tombola du Nouvel An ${state.edition}`)
        .setDescription(
            `${notice || ""}💰 Cagnotte : **${money(pot)}**\n🎟️ Tes tickets : **${mine}** sur ${total}` +
                `${total ? ` (${Math.round((mine / total) * 100)} % de chances)` : ""}\n` +
                `⏳ Tirage ${ts(state.endsAt)}, un seul gagnant\n\n` +
                `Le ticket coûte ${money(TOMBOLA.PRICE)} et fait grossir la cagnotte : \`/nouvelan tombola tickets:…\``
        );
}

// { nom: { emoji, name } } -> choix d'une option slash
const choicesOf = (items) => Object.entries(items).map(([value, i]) => ({ name: `${i.emoji} ${i.name}`, value }));

module.exports = {
    data: new SlashCommandBuilder()
        .setName("nouvelan")
        .setDescription("Fête du Nouvel An : étrennes, toast de minuit et feux d'artifice")
        .addSubcommand((s) => s.setName("voir").setDescription("Le programme de la fête et le compte à rebours"))
        .addSubcommand((s) =>
            s.setName("etrennes").setDescription("Recevoir tes étrennes du jour (31 décembre au 6 janvier)")
        )
        .addSubcommand((s) =>
            s
                .setName("boutique")
                .setDescription("Dépenser tes confettis")
                .addStringOption((o) =>
                    o
                        .setName("article")
                        .setDescription("Article à acheter (vide : voir la boutique)")
                        .addChoices(...choicesOf(SHOP))
                )
        )
        .addSubcommand((s) =>
            s
                .setName("resolution")
                .setDescription("Tes bonnes résolutions : en prendre une, voir ta progression, être récompensé")
                .addStringOption((o) =>
                    o
                        .setName("choix")
                        .setDescription("Résolution à prendre")
                        .addChoices(...choicesOf(RESOLUTIONS))
                )
        )
        .addSubcommand((s) =>
            s
                .setName("tombola")
                .setDescription("Voir la cagnotte et acheter des tickets")
                .addIntegerOption((o) =>
                    o
                        .setName("tickets")
                        .setDescription("Nombre de tickets à acheter")
                        .setMinValue(1)
                        .setMaxValue(TOMBOLA.MAX_TICKETS)
                )
        )
        .addSubcommand((s) => s.setName("classement").setDescription("Qui a reçu le plus d'étrennes")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const user = interaction.user;
        const sub = interaction.options.getSubcommand();
        const state = newYearState();

        if (sub === "voir") {
            await interaction.reply({ embeds: [partyEmbed(economy, user, state)] });
            const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
            if (!isAdmin || !interaction.guild || hasUsableChannel(economy, interaction.guild)) return;
            return interaction.followUp({
                content:
                    "⚠️ Je n'ai aucun salon où annoncer minuit et la tombola sur ce serveur. " +
                    "Choisis-en un avec `/evenements salon`.",
                flags: EPHEMERAL
            });
        }
        if (sub === "classement") {
            return interaction.reply({
                embeds: [rankingEmbed(economy, rankingEdition(economy, state))],
                allowedMentions: NO_PINGS
            });
        }

        if (state.phase !== "ouvert") {
            return interaction.reply({
                content: `🔒 La fête commence le **31 décembre**, ${ts(state.startsAt)}.`,
                flags: EPHEMERAL
            });
        }
        const { edition } = state;
        if (sub === "boutique") {
            const key = interaction.options.getString("article");
            const payload = key
                ? { content: buyItem(economy, user.id, edition, key) }
                : { embeds: [shopEmbed(economy, user.id, edition)] };
            return interaction.reply({ ...payload, flags: EPHEMERAL });
        }
        if (sub === "resolution") {
            const embed = handleResolution(economy, user.id, edition, interaction.options.getString("choix"));
            return interaction.reply({ embeds: [embed], flags: EPHEMERAL });
        }
        if (sub === "tombola") {
            const embed = handleTombola(economy, user.id, state, interaction.options.getInteger("tickets"));
            return interaction.reply({ embeds: [embed], flags: EPHEMERAL });
        }

        const { level } = economy.getUser(user.id);
        const result = economy.newYear.openGift(user.id, state.edition, state.day, {
            multiplier: 1 + levelBonus(level)
        });
        if (!result.ok) {
            const next =
                state.day < NEW_YEAR.DAYS ? "Reviens demain pour les suivantes !" : "C'étaient les dernières !";
            return interaction.reply({
                content: `✅ Tu as déjà reçu tes étrennes du jour. ${next}`,
                flags: EPHEMERAL
            });
        }
        const titles = newTitlesText(syncTitles(economy, user.id));
        return interaction.reply({ embeds: [rewardEmbed(result, user, titles)], allowedMentions: NO_PINGS });
    }
};
