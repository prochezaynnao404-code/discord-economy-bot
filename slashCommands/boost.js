const { SlashCommandBuilder } = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { isBotAdmin } = require("../config");
const { EPHEMERAL, duration } = require("../utils/helpers");
const { EFFECTS, EVERYONE } = require("../utils/db/boosts");

/*
==================================================
/boost : réservé aux admins du bot (ADMIN_IDS)
Donne des boosts temporaires à un membre ou à tout le monde :
💰 argent · ✨ XP · ⚔️ dégâts au boss · 🍀 chance · 🏭 usine
==================================================
*/

const EFFECT_CHOICES = Object.entries(EFFECTS).map(([value, e]) => ({ name: `${e.emoji} ${e.label}`, value }));

const EXPLAIN = {
    gains: "argent gagné (messages, vocal, /work…)",
    xp: "XP gagnée",
    degats: "dégâts infligés au boss",
    chance: "chance de relancer un tirage perdant (casino, coffre) et de faire des critiques au boss",
    usine: "production de l'usine de son entreprise (machines et clics)"
};

const pct = (v) => `+${Math.round(v * 100)} %`;
const who = (userId) => (userId === EVERYONE ? "**tout le monde**" : `<@${userId}>`);

function boostLine(b, now) {
    const e = EFFECTS[b.effect];
    return `${e.emoji} **${e.label} ${pct(b.value)}** · ${who(b.userId)} · encore ${duration(b.expiresAt - now)}`;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("boost")
        .setDescription("[Propriétaire] Donner des boosts d'argent, d'XP, de dégâts, de chance ou d'usine")
        .setDefaultMemberPermissions(0)
        .setDMPermission(false)
        .addSubcommand((s) =>
            s
                .setName("donner")
                .setDescription("Donner un boost à un membre (ou à tout le monde)")
                .addStringOption((o) =>
                    o
                        .setName("type")
                        .setDescription("Type de boost")
                        .setRequired(true)
                        .addChoices(...EFFECT_CHOICES)
                )
                .addIntegerOption((o) =>
                    o
                        .setName("pourcentage")
                        .setDescription("Bonus en % (50 = +50 %). Chance : 100 % max")
                        .setRequired(true)
                        .setMinValue(1)
                        .setMaxValue(1000)
                )
                .addIntegerOption((o) =>
                    o
                        .setName("duree")
                        .setDescription("Durée en minutes (60 = 1 h, 1440 = 1 jour)")
                        .setRequired(true)
                        .setMinValue(1)
                        .setMaxValue(43_200)
                )
                .addUserOption((o) => o.setName("membre").setDescription("Vide = tout le monde"))
        )
        .addSubcommand((s) =>
            s
                .setName("retirer")
                .setDescription("Retirer un boost")
                .addUserOption((o) => o.setName("membre").setDescription("Vide = le boost de tout le monde"))
                .addStringOption((o) =>
                    o
                        .setName("type")
                        .setDescription("Vide = tous les types")
                        .addChoices(...EFFECT_CHOICES)
                )
        )
        .addSubcommand((s) => s.setName("liste").setDescription("Tous les boosts actifs")),

    async execute(interaction) {
        if (!isBotAdmin(interaction.user.id)) {
            return interaction.reply({
                content: "❌ Seul le propriétaire du bot peut donner des boosts.",
                flags: EPHEMERAL
            });
        }
        const economy = interaction.client.economy;
        const sub = interaction.options.getSubcommand();
        const member = interaction.options.getUser("membre");
        if (member?.bot) return interaction.reply({ content: "❌ Les bots n'ont pas de compte.", flags: EPHEMERAL });
        const target = member ? member.id : EVERYONE;
        const now = Date.now();

        if (sub === "donner") {
            const effect = interaction.options.getString("type");
            const minutes = interaction.options.getInteger("duree");
            const b = economy.boosts.give(
                target,
                effect,
                interaction.options.getInteger("pourcentage") / 100,
                minutes * 60_000,
                interaction.user.id,
                now
            );
            const e = EFFECTS[effect];
            const capped = b.value < interaction.options.getInteger("pourcentage") / 100;
            return interaction.reply({
                embeds: [
                    new EmbedBuilder()
                        .setColor("Gold")
                        .setTitle(`🚀 Boost ${e.emoji} ${e.label} ${pct(b.value)} !`)
                        .setDescription(
                            `${who(target)} profite de **${pct(b.value)}** sur ${EXPLAIN[effect]} ` +
                                `pendant **${duration(minutes * 60_000)}**.` +
                                (capped ? `\n_(plafonné à ${pct(e.max)})_` : "") +
                                "\n\nVoir ses boosts : `/mesboosts`"
                        )
                ],
                allowedMentions: { parse: [] }
            });
        }

        if (sub === "retirer") {
            const effect = interaction.options.getString("type");
            const removed = economy.boosts.remove(target, effect);
            return interaction.reply({
                content: removed
                    ? `✅ ${removed} boost${removed > 1 ? "s" : ""} retiré${removed > 1 ? "s" : ""} pour ${who(target)}.`
                    : `ℹ️ Aucun boost${effect ? ` ${EFFECTS[effect].label}` : ""} pour ${who(target)}.`,
                flags: EPHEMERAL,
                allowedMentions: { parse: [] }
            });
        }

        // liste
        economy.boosts.purgeExpired(now);
        const all = economy.boosts.all(now);
        return interaction.reply({
            embeds: [
                new EmbedBuilder()
                    .setColor("Gold")
                    .setTitle("🚀 Boosts actifs")
                    .setDescription(
                        all.length
                            ? all
                                  .slice(0, 40)
                                  .map((b) => boostLine(b, now))
                                  .join("\n")
                            : "Aucun boost actif. `/boost donner` pour en offrir un."
                    )
            ],
            flags: EPHEMERAL,
            allowedMentions: { parse: [] }
        });
    },

    boostLine,
    EXPLAIN
};
