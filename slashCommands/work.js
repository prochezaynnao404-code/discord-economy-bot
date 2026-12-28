const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { ECONOMY } = require("../config");
const { EPHEMERAL, money, duration, randInt, lockUser, unlockUser } = require("../utils/helpers");
const { applyBonus, levelBonus, formatBonus } = require("../utils/levels");
const { BUSINESS, workBonus } = require("../utils/business");
const { seniorityOf } = require("../utils/posts");
const { ivresseState } = require("../utils/bar");
const { syncTitles, newTitlesText } = require("../utils/titles");
const { jailNotice } = require("../utils/heist");
const { applyMonumentBonus } = require("../utils/monument");
const { WORK, gradeFor, makeChallenge, checkAnswer, isFast, workPay, careerBar } = require("../utils/work");

const pct = (x) => `+${Math.round(x * 100)} %`;

function buttonRow(challenge, clicked = null) {
    const done = clicked !== null;
    return new ActionRowBuilder().addComponents(
        challenge.choices.map((choice, i) =>
            new ButtonBuilder()
                .setCustomId(`work:${i}`)
                .setLabel(choice)
                .setDisabled(done)
                .setStyle(
                    !done
                        ? ButtonStyle.Secondary
                        : choice === challenge.answer
                          ? ButtonStyle.Success
                          : i === clicked
                            ? ButtonStyle.Danger
                            : ButtonStyle.Secondary
                )
        )
    );
}

// Attend la réponse : un clic (calcul) ou un message (mots). Renvoie { answer, elapsed, msg }
async function awaitAnswer(interaction, challenge, message, start) {
    if (challenge.kind === "math") {
        const click = await message
            .awaitMessageComponent({
                componentType: ComponentType.Button,
                filter: (b) => b.user.id === interaction.user.id && b.customId.startsWith("work:"),
                time: challenge.time
            })
            .catch(() => null);
        const index = click ? Number(click.customId.split(":")[1]) : -1;
        const elapsed = Date.now() - start;
        if (click) await click.update({ components: [buttonRow(challenge, index)] }).catch(() => {});
        else await interaction.editReply({ components: [buttonRow(challenge, -1)] }).catch(() => {});
        return { answer: click ? challenge.choices[index] : null, elapsed, msg: null };
    }

    const collected = await interaction.channel
        .awaitMessages({
            filter: (m) => m.author.id === interaction.user.id,
            max: 1,
            time: challenge.time,
            errors: ["time"]
        })
        .catch(() => null);
    const msg = collected?.first() || null;
    return { answer: msg?.content ?? null, elapsed: msg ? msg.createdTimestamp - start : Infinity, msg };
}

module.exports = {
    data: new SlashCommandBuilder().setName("work").setDescription("Travailler (1 fois par heure) et monter en grade"),

    async execute(interaction) {
        const economy = interaction.client.economy;
        const userId = interaction.user.id;

        if (!interaction.channel) {
            return interaction.reply({ content: "❌ Commande indisponible ici.", flags: EPHEMERAL });
        }
        if (!lockUser(userId)) {
            return interaction.reply({ content: "❌ Tu es déjà dans un mini-jeu.", flags: EPHEMERAL });
        }

        try {
            const jail = economy.heist.getJail(userId);
            if (jail) return interaction.reply({ content: jailNotice(jail), flags: EPHEMERAL });

            // Cooldown stocké en base : il survit aux redémarrages
            const remaining = economy.tryCooldown(userId, "lastWork", ECONOMY.WORK_COOLDOWN);
            if (remaining > 0) {
                return interaction.reply({
                    content:
                        `⏳ Tu dois attendre **${duration(remaining)}**.\n\n` +
                        careerBar(economy.getUser(userId).workShifts),
                    flags: EPHEMERAL
                });
            }

            const job = economy.business.getEmployment(userId);
            // Bonus d'employé, plus l'avantage « Prime d'entreprise » s'il est débloqué, plus l'ancienneté
            const seniority = job ? seniorityOf(job.hiredAt).bonus : 0;
            const bonus = job ? workBonus(economy.business.perkRank(job.businessId)) : 0;
            const challenge = makeChallenge();
            const embed = new EmbedBuilder()
                .setTitle("💼 Travail")
                .setColor("Blue")
                .setDescription(
                    `${challenge.job}${job ? ` chez **${job.name}**` : ""}\n\n${challenge.prompt}\n\n` +
                        `⏳ ${challenge.time / 1000} secondes · ⚡ prime si tu réponds en moins de ` +
                        `${Math.floor((challenge.time * WORK.FAST_RATIO) / 1000)} s`
                );

            const res = await interaction.reply({
                embeds: [embed],
                components: challenge.kind === "math" ? [buttonRow(challenge)] : [],
                withResponse: true
            });
            const start = Date.now();
            const { answer, elapsed, msg } = await awaitAnswer(interaction, challenge, res.resource.message, start);
            const respond = (payload) => (msg ? msg.reply(payload) : interaction.followUp(payload));

            // Service raté : pas de salaire, mais on peut retenter plus tôt
            if (answer === null || !checkAnswer(challenge, answer)) {
                economy.shortenCooldown(userId, "lastWork", ECONOMY.WORK_COOLDOWN, WORK.FAIL_COOLDOWN);
                return respond(
                    `${answer === null ? "⏰ Trop lent" : "❌ Mauvaise réponse"}, pas de salaire cette fois.\n` +
                        `La bonne réponse était **${challenge.answer}**. ` +
                        `Tu peux retenter dans **${duration(WORK.FAIL_COOLDOWN)}**.`
                );
            }

            // Trop bu au bar : on peut rater son service (cooldown complet)
            const drunk = ivresseState(economy.bar.getIvresse(userId));
            if (drunk.workFail > 0 && Math.random() < drunk.workFail) {
                return respond(
                    `${drunk.emoji} Tu es **${drunk.label.toLowerCase()}** : tu t'es endormi au travail. Pas de salaire cette fois.\n` +
                        "_Un ☕ café au `/bar` aide à dessoûler._"
                );
            }

            const user = economy.getUser(userId);
            const grade = gradeFor(user.workShifts);
            const fast = isFast(challenge, elapsed);
            let gain = workPay(randInt(...ECONOMY.WORK_GAIN), {
                businessBonus: bonus + seniority,
                gradeBonus: grade.bonus,
                fast
            });
            gain = applyBonus(gain, user.level);
            // Monuments : bonus de tout le serveur (7 jours) et bonus à vie du joueur
            const monument = economy.monument.bonusFor(userId).total;
            gain = applyMonumentBonus(gain, monument);
            const beforeDrink = gain;
            gain = economy.bar.drinkBoost(userId, "gains", gain);
            const shifts = economy.recordWork(userId, gain);
            const newGrade = gradeFor(shifts);

            // Une part en plus (non retirée à l'employé) va au coffre de l'entreprise
            const share = job ? Math.floor(gain * BUSINESS.WORK_SHARE) : 0;
            if (share > 0) economy.business.recordEmployeeWork(userId, share);
            // Le patron qui travaille marque aussi des points pour l'entreprise de la semaine
            const owned = economy.business.getBusinessByOwner(userId);
            if (owned) economy.league.add(owned.id, "travail");

            const bonuses = [
                ...(grade.bonus > 0 ? [`${grade.name.toLowerCase()} ${pct(grade.bonus)}`] : []),
                ...(fast ? [`rapidité ${pct(WORK.FAST_BONUS)}`] : []),
                ...(job ? [`entreprise ${pct(bonus)}`] : []),
                ...(seniority > 0 ? [`ancienneté ${pct(seniority)}`] : []),
                ...(levelBonus(user.level) > 0 ? [`niveau ${formatBonus(user.level)}`] : []),
                ...(monument > 0 ? [`monument ${pct(monument)}`] : []),
                ...(gain > beforeDrink ? [`bar +${money(gain - beforeDrink)}`] : [])
            ];
            const newTitles = syncTitles(economy, userId);
            return respond({
                content:
                    `✅ Travail réussi${fast ? ` ⚡ en ${(elapsed / 1000).toFixed(1)} s` : ""}\n` +
                    `💰 +${money(gain)}${bonuses.length ? ` (bonus ${bonuses.join(", ")})` : ""}` +
                    (share > 0
                        ? `\n🏢 +${money(share)} versés à **${job.name}** pour le titre d'employé du mois`
                        : "") +
                    (newGrade.index > grade.index
                        ? `\n🎉 **Promotion !** Tu passes ${newGrade.emoji} **${newGrade.name}** ` +
                          `(salaire ${pct(newGrade.bonus)})`
                        : "") +
                    `\n${careerBar(shifts)}` +
                    (newTitles.length ? `\n${newTitlesText(newTitles)}` : ""),
                allowedMentions: { parse: [] }
            });
        } finally {
            unlockUser(userId);
        }
    }
};
