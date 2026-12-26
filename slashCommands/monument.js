const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { isBotAdmin } = require("../config");
const { EPHEMERAL, money } = require("../utils/helpers");
const { MONUMENT, monumentAt, completionText } = require("../utils/monument");
const { WEEK_GOAL } = require("../utils/cityGoals");
const { syncTitles, newTitlesText } = require("../utils/titles");
const { cityRow, sendCityLink } = require("../utils/cityPanel");

const NO_PINGS = { parse: [] };
const pct = (x) => `+${Math.round(x * 100)} %`;
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

function bar(ratio, size = 16) {
    const filled = Math.min(size, Math.floor(ratio * size));
    return "█".repeat(filled) + "░".repeat(size - filled);
}

const medal = (i) => ["🥇", "🥈", "🥉"][i] ?? `**${i + 1}.**`;
const donorLines = (rows) => rows.map((r, i) => `${medal(i)} <@${r.userId}> — ${money(r.amount)}`).join("\n");

function lifetimeText(economy, userId, now) {
    const { lifetime } = economy.monument.bonusFor(userId, now);
    const { given, needed } = economy.monument.lifetimeProgress(userId);
    return (
        `<@${userId}> : **${pct(lifetime)}** sur /work et /daily (maximum ${pct(MONUMENT.LIFETIME_MAX)})\n` +
        (lifetime >= MONUMENT.LIFETIME_MAX
            ? "✅ Tu as atteint le maximum."
            : given >= needed
              ? `✅ Ton don à ce chantier te donnera **${pct(MONUMENT.LIFETIME_STEP)}** à vie.`
              : `Donne encore **${money(needed - given)}** à ce chantier pour garder **${pct(MONUMENT.LIFETIME_STEP)}** à vie.`)
    );
}

function weekText(economy, userId, now) {
    const { target, raised, endsAt, reached } = economy.cityGoals.current(now);
    const { MEMBER_MIN, REWARD } = WEEK_GOAL;
    const left = MEMBER_MIN - economy.cityGoals.givenBy(userId, now);
    const reward = `**${money(REWARD.money)}** et **${REWARD.xp} XP**`;
    return (
        `\`${bar(raised / target)}\` ${money(raised)} / ${money(target)}, fin ${ts(endsAt)}\n` +
        (reached ? "✅ Réussi ! " : "") +
        (left > 0
            ? `Donne encore **${money(left)}** cette semaine pour participer et gagner ${reward}${reached ? "" : " si on réussit"}.`
            : `Tu participes : ${reward} pour toi ${reached ? "à la fin de la semaine" : "si on réussit"}.`)
    );
}

function streakText(economy, userId, now) {
    const { current, best, today } = economy.cityGoals.streak(userId, now);
    const days = (n) => `**${n} jour${n > 1 ? "s" : ""}**`;
    const small = `même ${money(MONUMENT.MIN_DONATION)}`;
    if (!current) return `Donne un peu chaque jour (${small}) : tu gagnes des titres à 3, 7, 30 et 100 jours de suite.`;
    return (
        `${days(current)} de suite (record : ${days(best)}). ` +
        (today ? "Reviens demain pour continuer !" : `Donne aujourd'hui, ${small}, pour ne pas la perdre.`)
    );
}

// Le monument suivant, ou les projets entre lesquels le serveur vote
function nextText(economy, index) {
    const { goal, bonus } = monumentAt(index);
    const price = `${money(goal)} (${pct(bonus)})`;
    const known = economy.monument.upcoming();
    if (known) return `${known.emoji} ${known.name} — ${price}`;
    const lines = economy.monument
        .ballot("")
        .map((c) => `${c.emoji} ${c.name} : **${c.votes}** vote${c.votes > 1 ? "s" : ""}`);
    return `${lines.join("\n")}\nPrix : ${price}. Vote depuis la ville, avec \`/monument ville\`.`;
}

function statusEmbed(economy, userId, now = Date.now()) {
    const { monument, raised, bonus, top } = economy.monument.status(now);
    const ratio = raised / monument.goal;
    const embed = new EmbedBuilder()
        .setTitle(`${monument.emoji} Monument du serveur : ${monument.name}`)
        .setColor("Gold")
        .setDescription(
            "Un chantier commun : chacun verse ce qu'il veut, **l'argent est détruit**. " +
                `Une fois terminé, **tout le serveur** gagne **${pct(monument.bonus)}** sur \`/work\` et \`/daily\` pendant 7 jours.\n\n` +
                `\`${bar(ratio)}\` **${(ratio * 100).toFixed(1)} %**\n` +
                `${money(raised)} / ${money(monument.goal)} — il manque **${money(monument.goal - raised)}**`
        )
        .addFields(
            {
                name: "🎁 Bonus actif",
                value: bonus.total
                    ? `**${pct(bonus.total)}** sur /work et /daily\n` +
                      bonus.active.map((m) => `${m.emoji} ${m.name} : fin ${ts(m.endsAt)}`).join("\n")
                    : "_Aucun : termine le monument pour l'activer_",
                inline: false
            },
            { name: "🎯 Objectif de la semaine", value: weekText(economy, userId, now) },
            { name: "🔥 Ta série de dons", value: streakText(economy, userId, now) },
            { name: "♾️ Bonus à vie", value: lifetimeText(economy, userId, now) },
            { name: "🏆 Donateurs de ce monument", value: top.length ? donorLines(top) : "_Personne pour l'instant_" },
            { name: "🔜 Ensuite", value: nextText(economy, monument.index + 1) }
        )
        .setFooter({ text: "Le plus gros donateur d'un monument terminé reçoit le titre « Grand architecte »" });
    return embed;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("monument")
        .setDescription("Le monument du serveur : un chantier commun qui donne un bonus à tous")
        .addSubcommand((s) => s.setName("voir").setDescription("Avancement du chantier et bonus actif"))
        .addSubcommand((s) =>
            s
                .setName("donner")
                .setDescription("Verser de l'argent au chantier (depuis ta poche, l'argent est détruit)")
                .addIntegerOption((o) =>
                    o
                        .setName("montant")
                        .setDescription("Montant à donner")
                        .setRequired(true)
                        .setMinValue(MONUMENT.MIN_DONATION)
                )
        )
        .addSubcommand((s) => s.setName("ville").setDescription("Visiter la ville que le serveur construit (page web)"))
        .addSubcommand((s) =>
            s
                .setName("effacer-mot")
                .setDescription("Admins du bot : effacer le mot d'un membre dans le livre d'or de la ville")
                .addUserOption((o) => o.setName("membre").setDescription("Auteur du mot").setRequired(true))
        )
        .addSubcommand((s) => s.setName("classement").setDescription("Les plus grands mécènes du serveur")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const sub = interaction.options.getSubcommand();

        if (sub === "voir") {
            return interaction.reply({
                embeds: [statusEmbed(economy, interaction.user.id)],
                components: cityRow(),
                allowedMentions: NO_PINGS
            });
        }

        if (sub === "ville") return sendCityLink(interaction, economy);

        if (sub === "effacer-mot") {
            // La ville est commune à tous les serveurs du bot : gérer un serveur ne suffit pas
            if (!isBotAdmin(interaction.user.id)) {
                return interaction.reply({ content: "❌ Réservé aux admins du bot.", flags: EPHEMERAL });
            }
            const member = interaction.options.getUser("membre");
            const removed = economy.cityLife.removeWord(member.id);
            return interaction.reply({
                content: removed ? `🧹 Le mot de ${member} est effacé.` : `${member} n'a pas laissé de mot.`,
                flags: EPHEMERAL,
                allowedMentions: NO_PINGS
            });
        }

        if (sub === "classement") {
            const rows = economy.monument.allTimeDonors(10);
            const done = economy.monument.completed();
            const embed = new EmbedBuilder()
                .setTitle("🗽 Mécènes du serveur")
                .setColor("Gold")
                .setDescription(rows.length ? donorLines(rows) : "_Personne n'a encore donné._")
                .addFields({
                    name: `🏛️ Monuments terminés (${done.length})`,
                    value: done.length
                        ? done
                              .slice(-10)
                              .map((d) => {
                                  const m = economy.monument.at(d.index);
                                  return `${m.emoji} ${m.name}${d.topDonor ? ` — architecte <@${d.topDonor}>` : ""}`;
                              })
                              .join("\n")
                        : "_Aucun pour l'instant_"
                });
            return interaction.reply({ embeds: [embed], allowedMentions: NO_PINGS });
        }

        // donner
        const amount = interaction.options.getInteger("montant");
        const result = economy.monument.donate(interaction.user.id, amount);
        if (result.status === "money") {
            return interaction.reply({ content: `❌ Il te faut ${money(amount)} en poche.`, flags: EPHEMERAL });
        }
        if (result.status !== "ok") {
            return interaction.reply({
                content: `❌ Don minimum : ${money(MONUMENT.MIN_DONATION)}.`,
                flags: EPHEMERAL
            });
        }

        const lines = [`🧱 ${interaction.user} verse **${money(amount)}** au chantier du monument !`];
        for (const m of result.completed) {
            lines.push(`\n${completionText(m)}`);
        }
        // Titres : le donateur, et les architectes des monuments terminés
        const fresh = syncTitles(economy, interaction.user.id);
        for (const m of result.completed) {
            if (m.topDonor && m.topDonor !== interaction.user.id) syncTitles(economy, m.topDonor);
        }
        if (fresh.length) lines.push(newTitlesText(fresh));

        return interaction.reply({
            content: lines.join("\n"),
            embeds: [statusEmbed(economy, interaction.user.id)],
            components: cityRow(),
            allowedMentions: { users: result.completed.map((m) => m.topDonor).filter(Boolean) }
        });
    }
};
