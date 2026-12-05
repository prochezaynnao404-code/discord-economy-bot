const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money } = require("./helpers");
const { embedColor } = require("./businessProfile");
const { FACTORY, MACHINES, machineCost, compact } = require("./factory");
const { openFactorySession, webFactoryEnabled, produce, BUY_ERRORS } = require("./factorySessions");

/*
==================================================
USINE : PANNEAU DISCORD
Avec une adresse publique, on joue sur la page web : un seul bouton sur Discord.
Sans adresse, des boutons permettent de produire, d'acheter et de livrer.
==================================================
*/

const IDLE = 10 * 60 * 1000;
const CLICKS_PER_PRESS = 5; // Discord est bien plus lent que la page : un appui compte pour plusieurs clics

function panelEmbed(economy, biz) {
    const f = economy.factory.getFactory(biz.id);
    const owned = Object.entries(f.machines)
        .filter(([type]) => MACHINES[type])
        .map(([type, n]) => `${MACHINES[type].emoji} ${n}`)
        .join("  ");
    return new EmbedBuilder()
        .setTitle(`🏭 Usine — ${biz.name}`)
        .setColor(embedColor(biz))
        .setDescription(
            "Toute l'entreprise travaille sur la même presse : **chaque clic fabrique des caisses** 📦.\n" +
                "Toute l'équipe peut acheter des machines avec les caisses ; le fondateur les livre contre " +
                `de l'argent : ${Math.round(FACTORY.WORKER_SHARE * 100)} % pour les employés selon leurs caisses, ` +
                "le reste au coffre de l'entreprise."
        )
        .addFields(
            { name: "📦 Caisses", value: `**${compact(Math.floor(f.crates))}**`, inline: true },
            {
                name: "⚙️ Production",
                value: `${compact(f.perSecond)} / s\n${compact(f.perClick)} / clic`,
                inline: true
            },
            { name: "⭐ Niveau", value: `${f.level} / ${FACTORY.LEVEL_MAX}`, inline: true },
            {
                name: "🚚 Livraisons du jour",
                value: `${money(f.sale.soldToday)} / ${money(f.sale.cap)} (${money(FACTORY.CRATE_PRICE)} la caisse)`
            },
            { name: "🏗️ Machines", value: owned || "Aucune pour l'instant" }
        );
}

// Boutons utilisés seulement sans page web
function fallbackRows(economy, biz, userId) {
    const f = economy.factory.getFactory(biz.id);
    const owner = biz.ownerId === userId;
    const buttons = [
        new ButtonBuilder()
            .setCustomId("factory:produce")
            .setLabel(`Produire (${CLICKS_PER_PRESS} clics)`)
            .setEmoji("📦")
            .setStyle(ButtonStyle.Primary)
    ];
    if (owner) {
        buttons.push(
            new ButtonBuilder()
                .setCustomId("factory:sell")
                .setLabel(`Livrer pour ${money(f.sale.value)}`)
                .setEmoji("🚚")
                .setStyle(ButtonStyle.Success)
                .setDisabled(f.sale.value <= 0)
        );
    }
    buttons.push(
        new ButtonBuilder()
            .setCustomId("factory:refresh")
            .setLabel("Actualiser")
            .setEmoji("🔄")
            .setStyle(ButtonStyle.Secondary)
    );
    const rows = [new ActionRowBuilder().addComponents(buttons)];
    rows.push(
        new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId("factory:buy")
                .setPlaceholder("🏗️ Acheter une machine…")
                .addOptions(
                    Object.entries(MACHINES).map(([type, m]) => {
                        const n = f.machines[type] || 0;
                        const cost = machineCost(type, n);
                        return {
                            label: `${m.name} × ${n}`,
                            description:
                                cost === null
                                    ? "Maximum atteint"
                                    : `${compact(cost)} caisses · +${compact(m.rate || m.click)} / ${m.rate ? "s" : "clic"}`,
                            emoji: m.emoji,
                            value: type
                        };
                    })
                )
        )
    );
    return rows;
}

// Ouvre l'usine de l'entreprise du joueur (commande ou bouton du tableau de bord)
async function openFactoryPanel(interaction) {
    const { client, user } = interaction;
    const { economy } = client;
    const userId = user.id;
    const businessId =
        economy.business.getBusinessByOwner(userId)?.id ?? economy.business.getEmployment(userId)?.businessId;
    if (!businessId) {
        return interaction.reply({
            content:
                "❌ L'usine est réservée aux entreprises : fonde la tienne avec `/entreprise creer` " +
                "ou fais-toi recruter.",
            flags: EPHEMERAL
        });
    }
    const getBiz = () => economy.business.getBusiness(businessId);

    if (webFactoryEnabled()) {
        // Pseudos du classement des ouvriers : chargés d'avance, la page les lit dans le cache du bot
        const workers = economy.factory.topWorkers(businessId);
        await Promise.all(workers.map((w) => client.users.fetch(w.userId).catch(() => null)));
        const session = openFactorySession({
            economy,
            userId,
            businessId,
            userName: (id) => {
                const cached = client.users.cache.get(id);
                if (!cached) client.users.fetch(id).catch(() => {}); // prêt à la prochaine actualisation
                return cached ? cached.globalName || cached.username : "Ouvrier";
            }
        });
        return interaction.reply({
            content: "🌐 Ton accès personnel à l'usine. **Ne partage pas ce lien.**",
            embeds: [panelEmbed(economy, getBiz())],
            components: [
                new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setStyle(ButtonStyle.Link)
                        .setURL(session.url)
                        .setLabel("Entrer dans l'usine")
                        .setEmoji("🏭")
                )
            ],
            flags: EPHEMERAL
        });
    }

    const render = () => ({
        embeds: [panelEmbed(economy, getBiz())],
        components: fallbackRows(economy, getBiz(), userId)
    });
    const response = await interaction.reply({ ...render(), flags: EPHEMERAL, withResponse: true });
    const collector = response.resource.message.createMessageComponentCollector({ idle: IDLE });

    collector.on("collect", async (i) => {
        try {
            // Entreprise supprimée, démission ou licenciement entre-temps
            if (!economy.factory.getRole(businessId, userId)) {
                await i.update({
                    content: "❌ Tu ne travailles plus dans cette entreprise.",
                    embeds: [],
                    components: []
                });
                return collector.stop("left");
            }
            let notice = "";
            if (i.customId === "factory:produce") {
                const made = produce({ economy, businessId, userId }, CLICKS_PER_PRESS);
                notice = made ? `📦 +${compact(made)} caisses !` : "🥵 Trop vite ! La presse doit souffler un instant.";
            } else if (i.customId === "factory:sell") {
                const sold = economy.factory.sellCrates(businessId, userId);
                notice = sold?.crates
                    ? `🚚 ${compact(sold.crates)} caisses livrées pour **${money(sold.value)}** : ` +
                      `${money(sold.vault)} au coffre` +
                      (sold.payouts.length
                          ? `, ${money(sold.value - sold.vault)} partagés entre ${sold.payouts.length} employé(s).`
                          : ".")
                    : "❌ Aucune caisse à livrer pour l'instant.";
            } else if (i.customId === "factory:buy") {
                const type = i.values[0];
                const status = economy.factory.buyMachine(businessId, userId, type);
                notice =
                    status === "ok"
                        ? `✅ ${MACHINES[type].emoji} **${MACHINES[type].name}** installé(e) !`
                        : `❌ ${BUY_ERRORS[status]}`;
            }
            await i.update({ ...render(), content: notice });
        } catch (err) {
            console.error("❌ Usine (Discord) :", err);
            i.reply({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
        }
    });

    collector.on("end", (_, reason) => {
        if (reason !== "left") interaction.editReply({ components: [] }).catch(() => {});
    });
}

module.exports = { openFactoryPanel, panelEmbed, fallbackRows };
