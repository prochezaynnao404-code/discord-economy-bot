const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const { MONUMENT, monumentAt } = require("../utils/monument");
const { syncTitles, newTitlesText } = require("../utils/titles");

const NO_PINGS = { parse: [] };
const pct = (x) => `+${Math.round(x * 100)} %`;
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

function bar(ratio, size = 16) {
    const filled = Math.min(size, Math.floor(ratio * size));
    return "█".repeat(filled) + "░".repeat(size - filled);
}

const medal = (i) => ["🥇", "🥈", "🥉"][i] ?? `**${i + 1}.**`;
const donorLines = (rows) => rows.map((r, i) => `${medal(i)} <@${r.userId}> — ${money(r.amount)}`).join("\n");

function statusEmbed(economy, now = Date.now()) {
    const { monument, raised, bonus, top } = economy.monument.status(now);
    const next = monumentAt(monument.index + 1);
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
            { name: "🏆 Donateurs de ce monument", value: top.length ? donorLines(top) : "_Personne pour l'instant_" },
            { name: "🔜 Ensuite", value: `${next.emoji} ${next.name} — ${money(next.goal)} (${pct(next.bonus)})` }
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
        .addSubcommand((s) => s.setName("classement").setDescription("Les plus grands mécènes du serveur")),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const sub = interaction.options.getSubcommand();

        if (sub === "voir") {
            return interaction.reply({ embeds: [statusEmbed(economy)], allowedMentions: NO_PINGS });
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
                                  const m = monumentAt(d.index);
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
            lines.push(
                `\n🎉 **${m.emoji} ${m.name} est terminé !** Tout le serveur gagne **${pct(m.bonus)}** sur \`/work\` et \`/daily\` pendant 7 jours.` +
                    (m.topDonor ? `\n🏗️ Plus gros donateur : <@${m.topDonor}>, nommé **Grand architecte**.` : "")
            );
        }
        // Titres : le donateur, et les architectes des monuments terminés
        const fresh = syncTitles(economy, interaction.user.id);
        for (const m of result.completed) {
            if (m.topDonor && m.topDonor !== interaction.user.id) syncTitles(economy, m.topDonor);
        }
        if (fresh.length) lines.push(newTitlesText(fresh));

        return interaction.reply({
            content: lines.join("\n"),
            embeds: [statusEmbed(economy)],
            allowedMentions: { users: result.completed.map((m) => m.topDonor).filter(Boolean) }
        });
    }
};
