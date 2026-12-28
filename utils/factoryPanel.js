const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money } = require("./helpers");
const { embedColor } = require("./businessProfile");
const { newTitlesText, syncTitles } = require("./titles");
const { FACTORY, PRESTIGE, CONTRACTS, MACHINES, machineCost, compact, contractReward } = require("./factory");
const { RESOURCES, BUILDINGS, buildingCost, chainBalance } = require("./complex");
const { PERKS, perksOf } = require("./business");
const {
    openFactorySession,
    webFactoryEnabled,
    produce,
    BUY_ERRORS,
    DELOCALIZE_ERRORS,
    CONTRACT_ERRORS,
    EXPAND_ERRORS,
    BUILD_ERRORS
} = require("./factorySessions");

/*
==================================================
USINE : PANNEAU DISCORD
Avec une adresse publique, on joue sur la page web : un seul bouton sur Discord.
Sans adresse, des boutons permettent de produire, d'acheter et de livrer.
==================================================
*/

const IDLE = 10 * 60 * 1000;
const CLICKS_PER_PRESS = 5; // Discord est bien plus lent que la page : un appui compte pour plusieurs clics

// « ⭐⭐⭐ » (étoiles d'usine), vide sans délocalisation
const starsText = (stars) => "🌟".repeat(stars);

function contractsText(contracts) {
    if (!contracts.length) return "Aucune commande pour l'instant.";
    return contracts
        .map((c) => {
            const head = `${CONTRACTS[c.slot].emoji} **${CONTRACTS[c.slot].name}** pour ${c.client}`;
            return c.done ? `~~${head}~~ ✅` : `${head} : 📦 ${compact(c.crates)}\n↳ ${contractReward(c)}`;
        })
        .join("\n");
}

function panelEmbed(economy, biz) {
    const f = economy.factory.getFactory(biz.id);
    const contracts = economy.factory.getContracts(biz.id);
    const owned = Object.entries(f.machines)
        .filter(([type]) => MACHINES[type])
        .map(([type, n]) => `${MACHINES[type].emoji} ${n}`)
        .join("  ");
    const embed = new EmbedBuilder()
        .setTitle(`🏭 Usine — ${biz.name}${f.stars ? ` ${starsText(f.stars)}` : ""}`)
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
                value:
                    `${compact(f.perSecond)} / s\n${compact(f.perClick)} / clic` +
                    (f.boost ? `\n🚀 ×${f.boost.mult} jusqu'à <t:${Math.floor(f.boost.until / 1000)}:t>` : "") +
                    (f.ownerBoost ? `\n🏭 Boost +${Math.round(f.ownerBoost * 100)} %` : ""),
                inline: true
            },
            {
                name: "⭐ Niveau",
                value:
                    `${f.level} / ${FACTORY.LEVEL_MAX}` +
                    (f.stars ? `\n${starsText(f.stars)} ×${f.starMultiplier.toLocaleString("fr-FR")} production` : ""),
                inline: true
            },
            {
                name: "🚚 Livraisons du jour",
                value: `${money(f.sale.soldToday)} / ${money(f.sale.cap)} (${money(FACTORY.CRATE_PRICE)} la caisse)`
            },
            { name: "🏗️ Machines", value: owned || "Aucune pour l'instant" },
            { name: "📋 Commandes spéciales", value: contractsText(contracts) }
        );
    if (f.canDelocalize || f.canExpand) {
        const options = [];
        if (f.canDelocalize) {
            options.push(
                `🌍 **Délocaliser** : une étoile 🌟, soit +${Math.round(PRESTIGE.PRODUCTION * 100)} % de production ` +
                    `et +${Math.round(PRESTIGE.CAP * 100)} % de plafond de livraison pour toujours, et des machines exclusives.`
            );
        }
        if (f.canExpand) {
            options.push(
                economy.complex.levelOf(biz.id)
                    ? "🏗️ **Agrandir le complexe industriel** : nouveaux ateliers, vitesse, stockage et expéditions."
                    : "🏗️ **Construire un complexe industriel** : une chaîne de production qui tourne sans clics."
            );
        }
        const next = perksOf(economy.business.perkRank(biz.id)).next;
        embed.addFields({
            name: "🎯 Niveau max : au fondateur de choisir",
            value:
                `${options.join("\n")}\nDans les deux cas, l'usine à clics repart de zéro` +
                (next
                    ? ` et l'entreprise débloque un avantage : ${next.emoji} **${next.name}** (${next.description}).`
                    : ".")
        });
    }
    const complex = economy.complex.getComplex(biz.id);
    if (complex) {
        const balance = chainBalance(complex.buildings, complex.speed);
        const stock = Object.entries(RESOURCES)
            .filter(([id]) => complex.stock[id] >= 1)
            .map(([id, r]) => `${r.emoji} ${compact(Math.floor(complex.stock[id]))}`)
            .join("  ");
        const workshops = Object.entries(complex.buildings)
            .map(([type, n]) => {
                const eff = balance.buildings[type]?.efficiency ?? 1;
                return `${BUILDINGS[type].emoji} ${n}${eff < 0.999 ? ` (⚠️ ${Math.round(eff * 100)} %)` : ""}`;
            })
            .join("  ");
        embed.addFields({
            name: `🏗️ Complexe industriel · niveau ${complex.level}`,
            value:
                `**Stock** : ${stock || "vide"} (max ${compact(complex.storage)} chacun)\n` +
                `**Ateliers** : ${workshops || "aucun"}\n` +
                `**Expéditions du jour** : ${compact(complex.shipping.shippedToday)} / ${compact(complex.shipping.cap)} unités`
        });
    }
    return embed;
}

// Boutons utilisés seulement sans page web
function fallbackRows(economy, biz, userId) {
    const f = economy.factory.getFactory(biz.id);
    const owner = biz.ownerId === userId;
    const manager = economy.business.canManage(biz.id, userId);
    const buttons = [
        new ButtonBuilder()
            .setCustomId("factory:produce")
            .setLabel(`Produire (${CLICKS_PER_PRESS} clics)`)
            .setEmoji("📦")
            .setStyle(ButtonStyle.Primary)
    ];
    if (manager) {
        buttons.push(
            new ButtonBuilder()
                .setCustomId("factory:sell")
                .setLabel(`Livrer pour ${money(f.sale.value)}`)
                .setEmoji("🚚")
                .setStyle(ButtonStyle.Success)
                .setDisabled(f.sale.value <= 0)
        );
        if (owner && f.canDelocalize) {
            buttons.push(
                new ButtonBuilder()
                    .setCustomId("factory:delocalize")
                    .setLabel("Délocaliser")
                    .setEmoji("🌍")
                    .setStyle(ButtonStyle.Danger)
            );
        }
        if (owner && f.canExpand) {
            buttons.push(
                new ButtonBuilder()
                    .setCustomId("factory:expand")
                    .setLabel(economy.complex.levelOf(biz.id) ? "Agrandir le complexe" : "Construire le complexe")
                    .setEmoji("🏗️")
                    .setStyle(ButtonStyle.Danger)
            );
        }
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
                                (m.stars || 0) > f.stars
                                    ? `🔒 Après ${m.stars} délocalisation(s)`
                                    : cost === null
                                      ? "Maximum atteint"
                                      : `${compact(cost)} caisses · +${compact(m.rate || m.click)} / ${m.rate ? "s" : "clic"}`,
                            emoji: m.emoji,
                            value: type
                        };
                    })
                )
        )
    );
    const open = manager ? economy.factory.getContracts(biz.id).filter((c) => !c.done) : [];
    if (open.length) {
        rows.push(
            new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId("factory:contract")
                    .setPlaceholder("📋 Honorer une commande…")
                    .addOptions(
                        open.map((c) => ({
                            label: `${CONTRACTS[c.slot].name} : ${compact(c.crates)} caisses`.slice(0, 100),
                            description: contractReward(c).slice(0, 100),
                            emoji: CONTRACTS[c.slot].emoji,
                            value: c.slot
                        }))
                    )
            )
        );
    }
    const complex = manager ? economy.complex.getComplex(biz.id) : null;
    if (complex) {
        const options = Object.entries(BUILDINGS)
            .filter(([, b]) => b.level <= complex.level)
            .map(([type, b]) => {
                const owned = complex.buildings[type] || 0;
                const cost = buildingCost(type, owned);
                const parts = cost
                    ? Object.entries(cost.parts)
                          .map(([res, n]) => ` + ${compact(n)} ${RESOURCES[res].emoji}`)
                          .join("")
                    : "";
                return {
                    label: `${b.name} × ${owned}`,
                    description: cost ? `${money(cost.money)}${parts}`.slice(0, 100) : "Maximum atteint",
                    emoji: b.emoji,
                    value: type
                };
            });
        if (owner) {
            rows.push(
                new ActionRowBuilder().addComponents(
                    new StringSelectMenuBuilder()
                        .setCustomId("factory:complex-build")
                        .setPlaceholder("🏗️ Construire un atelier du complexe…")
                        .addOptions(options)
                )
            );
        }
        rows.push(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId("factory:complex-ship")
                    .setLabel("Expédier la production du complexe")
                    .setEmoji("🚚")
                    .setStyle(ButtonStyle.Success)
                    .setDisabled(complex.shipping.left <= 0)
            )
        );
    }
    return rows;
}

// Après un choix au niveau max : avantage débloqué et nouveaux titres
function perkNotice(economy, businessId, userId) {
    const perk = PERKS.find((p) => p.rank === economy.business.perkRank(businessId));
    return (
        (perk ? `\n🎖️ Nouvel avantage d'entreprise : ${perk.emoji} **${perk.name}** (${perk.description}).` : "") +
        `\n${newTitlesText(syncTitles(economy, userId))}`
    );
}

// Confirmation avant un choix du niveau max (rien n'est fait avant le second bouton)
const confirmRows = (action, label, emoji) => [
    new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`factory:${action}-confirm`)
            .setLabel(label)
            .setEmoji(emoji)
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("factory:refresh").setLabel("Annuler").setStyle(ButtonStyle.Secondary)
    )
];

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
            if (i.customId === "factory:delocalize") {
                return await i.update({
                    content:
                        "🌍 **Délocaliser l'usine ?** Les caisses, les machines et le niveau repartent de zéro. " +
                        "Les caisses pas encore livrées sont perdues, avec la part en attente des employés : " +
                        "livre d'abord ce que tu peux. En échange, une étoile 🌟 pour toujours.",
                    embeds: [panelEmbed(economy, getBiz())],
                    components: confirmRows("delocalize", "Oui, délocaliser", "🌍")
                });
            }
            if (i.customId === "factory:expand") {
                const built = economy.complex.levelOf(businessId);
                return await i.update({
                    content:
                        `🏗️ **${built ? "Agrandir" : "Construire"} le complexe industriel ?** L'usine à clics repart de zéro ` +
                        "(caisses, machines, niveau), sans gagner d'étoile. Les caisses pas encore livrées sont perdues, " +
                        "avec la part en attente des employés.",
                    embeds: [panelEmbed(economy, getBiz())],
                    components: confirmRows("expand", built ? "Oui, agrandir" : "Oui, construire", "🏗️")
                });
            }
            if (i.customId === "factory:delocalize-confirm") {
                const done = economy.factory.delocalize(businessId, userId);
                notice =
                    done.status === "ok"
                        ? `🌍 Usine délocalisée ! Elle a maintenant ${done.stars} étoile(s) ${starsText(done.stars)}.`
                        : `❌ ${DELOCALIZE_ERRORS[done.status]}`;
                if (done.status === "ok") notice += perkNotice(economy, businessId, userId);
            } else if (i.customId === "factory:expand-confirm") {
                const done = economy.factory.expand(businessId, userId);
                notice =
                    done.status === "ok"
                        ? done.complexLevel === 1
                            ? "🏗️ Complexe industriel construit ! Construis tes premiers ateliers avec le menu ci-dessous."
                            : `🏗️ Complexe agrandi : niveau ${done.complexLevel} !`
                        : `❌ ${EXPAND_ERRORS[done.status]}`;
                if (done.status === "ok") notice += perkNotice(economy, businessId, userId);
            } else if (i.customId === "factory:complex-build") {
                const type = i.values[0];
                const status = economy.complex.build(businessId, userId, type);
                notice =
                    status === "ok"
                        ? `✅ ${BUILDINGS[type].emoji} **${BUILDINGS[type].name}** construit(e) !`
                        : `❌ ${BUILD_ERRORS[status]}`;
            } else if (i.customId === "factory:complex-ship") {
                const done = economy.complex.ship(businessId, userId);
                notice = done.units
                    ? `🚚 ${compact(done.units)} unité(s) expédiée(s) : **${money(done.value)}** au coffre.\n` +
                      newTitlesText(syncTitles(economy, userId))
                    : "❌ Rien à expédier (stock vide ou limite du jour atteinte).";
            } else if (i.customId === "factory:contract") {
                const slot = i.values[0];
                const done = economy.factory.fulfillContract(businessId, userId, slot);
                notice =
                    done.status === "ok"
                        ? `📋 **${CONTRACTS[slot].name}** honorée ! ${contractReward(done.contract)}`
                        : `❌ ${CONTRACT_ERRORS[done.status]}`;
                if (done.status === "ok") notice += `\n${newTitlesText(syncTitles(economy, userId))}`;
            } else if (i.customId === "factory:produce") {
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
            await i.update({ ...render(), content: notice.trim() });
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
