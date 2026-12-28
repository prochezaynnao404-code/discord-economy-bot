const {
    SlashCommandBuilder,
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonStyle,
    ComponentType,
    StringSelectMenuBuilder,
    UserSelectMenuBuilder
} = require("discord.js");
const { EmbedBuilder } = require("../utils/theme");

const { EPHEMERAL, money } = require("../utils/helpers");
const {
    BUSINESS,
    UPGRADES,
    BOTS,
    HOUR,
    upgradeCost,
    monthKey,
    monthLabel,
    nextMonthStart,
    employeeOfMonthPrize,
    PERKS,
    workBonus
} = require("../utils/business");
const { LIMITS, SECTORS, PALETTE, embedColor, parseColor, cleanText, importIcon } = require("../utils/businessProfile");
const { businessIcon, renderBusinessCard } = require("../utils/businessRender");
const { openFactoryPanel } = require("../utils/factoryPanel");
const { FACTORY } = require("../utils/factory");
const { BRANCHES, RESEARCH, researchCost, researchDuration, effectText } = require("../utils/research");
const { ts, bar, btn } = require("../utils/panelUi");
const { POSTS, DEPUTY, postLabel, seniorityOf } = require("../utils/posts");
const { TRADE, GOODS } = require("../utils/trade");
const { openProjects, sellGoods } = require("../utils/projectsPanel");

const NO_PINGS = { parse: [] };
const IDLE = 10 * 60 * 1000;
const MEDALS = ["🥇", "🥈", "🥉"];

function navRow(page) {
    const pages = [
        ["home", "Accueil", "🏢"],
        ["upgrades", "Améliorations", "⬆️"],
        ["bots", "Robots", "🤖"],
        ["staff", "Employés", "👥"],
        ["eotm", "Employé du mois", "🏆"]
    ];
    return new ActionRowBuilder().addComponents(
        pages.map(([id, label, emoji]) =>
            btn(`biz:nav:${id}`, label, id === page ? ButtonStyle.Primary : ButtonStyle.Secondary, { emoji })
        )
    );
}

async function userLabel(client, id) {
    const user = await client.users.fetch(id).catch(() => null);
    return user ? user.username : `Utilisateur ${id}`;
}

/*
==================================================
PAGES DU TABLEAU DE BORD (patron)
==================================================
*/

function homePage(view, wallet) {
    const { biz, stats, passive, collectable, employees } = view;
    const fullIn = stats.hourly > 0 ? ((stats.storageMax - passive) / stats.hourly) * HOUR : 0;
    const leader = view.monthTop;

    const embed = new EmbedBuilder()
        .setTitle(`🏢 ${biz.name}`)
        .setColor(collectable > 0 ? "Gold" : "Blurple")
        .setDescription(
            `**💰 À encaisser : ${money(collectable)}**\n` +
                `${bar(stats.storageMax ? passive / stats.storageMax : 0)} ` +
                `${Math.floor((passive / (stats.storageMax || 1)) * 100)} %\n` +
                `Revenu passif ${money(passive)} / ${money(stats.storageMax)}` +
                (passive >= stats.storageMax
                    ? " — ⚠️ **coffre plein**, encaisse pour ne rien perdre !"
                    : ` — plein ${ts(Date.now() + fullIn)}`) +
                `\nCoffre (employés + livraisons de l'usine) : ${money(biz.vault)}` +
                (biz.autoCollectedAt
                    ? `\n⏰ Dernier encaissement automatique : ${money(biz.autoCollected)} ${ts(biz.autoCollectedAt)}`
                    : "")
        )
        .addFields(
            {
                name: "📈 Revenu passif",
                value: `**${money(stats.hourly)} / h**\n×${stats.multiplier.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} (marketing + équipe)`,
                inline: true
            },
            {
                name: "🤖 Robots",
                value: `${stats.botCount} / ${stats.maxBots}\n+${money(stats.botIncome)} / h`,
                inline: true
            },
            {
                name: "👥 Employés",
                value: `${employees.length} / ${stats.maxEmployees}\n+${Math.round(BUSINESS.EMPLOYEE_BONUS * 100)} % chacun`,
                inline: true
            },
            {
                name: `🏆 Employé du mois (${monthLabel(monthKey())})`,
                value: leader
                    ? `En tête : <@${leader.userId}> — ${money(leader.contributed)}`
                    : "Personne pour l'instant",
                inline: true
            },
            { name: "📊 Total encaissé", value: money(biz.totalEarned), inline: true },
            { name: "👛 Ton portefeuille", value: money(wallet), inline: true }
        )
        .setFooter({ text: `Créée le ${new Date(biz.createdAt).toLocaleDateString("fr-FR")}` });

    const actions = new ActionRowBuilder().addComponents(
        btn("biz:collect", `Encaisser ${money(collectable)}`, ButtonStyle.Success, {
            emoji: "💰",
            disabled: collectable <= 0
        }),
        btn("biz:factory", "Usine", ButtonStyle.Primary, { emoji: "🏭" }),
        btn("biz:nav:perks", `Avantages (${view.perks.unlocked.length}/${PERKS.length})`, ButtonStyle.Secondary, {
            emoji: "🎖️"
        }),
        btn("biz:profile", "Profil", ButtonStyle.Secondary, { emoji: "🪪" }),
        btn("biz:refresh", "Actualiser", ButtonStyle.Secondary, { emoji: "🔄" })
    );
    const more = new ActionRowBuilder().addComponents(
        btn("biz:projects", "Projets", ButtonStyle.Primary, { emoji: "🎲" }),
        btn("biz:nav:research", "Recherche", ButtonStyle.Secondary, { emoji: "🔬" })
    );
    return { embeds: [embed], components: [navRow("home"), actions, more] };
}

function upgradesPage(view, wallet) {
    const { biz } = view;
    const lines = Object.entries(UPGRADES).map(([key, u]) => {
        const lvl = biz[key];
        const cost = upgradeCost(key, lvl);
        const head = `${u.emoji} **${u.name}** — niv. ${lvl}/${u.max}`;
        if (cost === null) return `${head} ✅ MAX\n└ ${u.effect(lvl)}`;
        return `${head}\n└ ${u.effect(lvl)} → **${u.effect(lvl + 1)}** · ${money(cost)}`;
    });

    const embed = new EmbedBuilder()
        .setTitle(`⬆️ Améliorations — ${biz.name}`)
        .setColor("Blue")
        .setDescription(lines.join("\n\n"))
        .setFooter({ text: `Portefeuille : ${money(wallet)} · le revenu déjà accumulé est conservé` });

    const row = new ActionRowBuilder().addComponents(
        Object.entries(UPGRADES).map(([key, u]) => {
            const cost = upgradeCost(key, biz[key]);
            return btn(`biz:up:${key}`, cost === null ? `${u.name} MAX` : money(cost), ButtonStyle.Primary, {
                emoji: u.emoji,
                disabled: cost === null || cost > wallet
            });
        })
    );
    return { embeds: [embed], components: [navRow("upgrades"), row] };
}

function botsPage(view, wallet, confirm) {
    const { biz, bots, stats } = view;
    const full = stats.botCount >= stats.maxBots;
    const lines = Object.entries(BOTS).map(
        ([type, b]) =>
            `${b.emoji} **${b.name}** × ${bots[type] || 0}\n` +
            `└ +${money(b.income)} / h · ${money(b.cost)} (rentabilisé en ~${Math.ceil(b.cost / b.income)} h)`
    );

    const embed = new EmbedBuilder()
        .setTitle(`🤖 Robots — ${biz.name}`)
        .setColor("DarkAqua")
        .setDescription(
            "Les robots travaillent **24 h/24** et ne prennent jamais de pause. Leur revenu est boosté par le marketing et l'équipe.\n\n" +
                lines.join("\n\n")
        )
        .addFields({
            name: "Emplacements",
            value: `${stats.botCount} / ${stats.maxBots}${full ? " — améliore l'**Automatisation** pour en ajouter" : ""}`
        })
        .setFooter({ text: `Portefeuille : ${money(wallet)} · revente à 50 % du prix` });

    const rows = [navRow("bots")];
    if (!full) rows.push(botMenu("biz:bot:buy", "🛒 Acheter un robot…", Object.entries(BOTS), buyHint(wallet)));
    const owned = Object.entries(BOTS).filter(([type]) => bots[type]);
    if (owned.length) {
        rows.push(botMenu("biz:bot:pick", "💸 Revendre un robot…", owned, (b) => `Rapporte ${money(b.cost / 2)}`));
    }
    if (confirm?.action === "sell" && bots[confirm.arg]) {
        const { name, emoji, cost } = BOTS[confirm.arg];
        rows.push(
            new ActionRowBuilder().addComponents(
                btn(`biz:bot:sell:${confirm.arg}`, `Revendre ${name} (+${money(cost / 2)})`, ButtonStyle.Danger, {
                    emoji
                }),
                btn("biz:nav:bots:cancel", "Annuler")
            )
        );
    }
    return { embeds: [embed], components: rows };
}

const buyHint = (wallet) => (b) =>
    `+${money(b.income)} / h${b.cost > wallet ? ` · il te manque ${money(b.cost - wallet)}` : ""}`;

const botMenu = (id, placeholder, list, hint) =>
    new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(id)
            .setPlaceholder(placeholder)
            .addOptions(
                list.map(([value, b]) => ({
                    label: `${b.name} · ${money(b.cost)}`,
                    description: hint(b),
                    emoji: b.emoji,
                    value
                }))
            )
    );

const STAFF_LINES = 12;

async function staffPage(view, client, confirm) {
    const { biz, employees, stats } = view;
    const lines = employees.map(
        (e, i) =>
            `${MEDALS[i] || "▫️"} <@${e.userId}> — ${money(e.contributed)} rapportés · ${e.works} service(s) · depuis ${ts(e.hiredAt)}\n` +
            `└ ${postLabel(e.post)} · 💵 ${money(e.salaryEarned)} de salaire · 🏭 ${money(e.factoryEarned)} de l'usine`
    );
    const posts = Object.values(POSTS).map(
        (p) => `${p.emoji} **${p.name}**${p.max ? ` (${p.max} max)` : ""} : ${p.effect}`
    );

    // Discord limite la longueur du message : les premiers en détail, les autres restent dans les menus
    const shown = lines.slice(0, STAFF_LINES);
    if (lines.length > shown.length) shown.push(`_… et ${lines.length - shown.length} autre(s)_`);

    const embed = new EmbedBuilder()
        .setTitle(`👥 Employés — ${biz.name} (${employees.length}/${stats.maxEmployees})`)
        .setColor("Green")
        .setDescription(
            (shown.length ? shown.join("\n") : "_Aucun employé humain pour l'instant._") +
                `\n\n**💵 Salaire : ${money(biz.salary)} / jour** par employé` +
                (biz.salary ? ` (${money(biz.salary * employees.length)} / jour au total)` : "") +
                "\nVersé à minuit depuis le coffre puis le revenu passif. Change-le avec `/entreprise salaire`." +
                `\n🏭 Les employés touchent aussi **${Math.round(FACTORY.WORKER_SHARE * 100)} %** des livraisons de l'usine, selon les caisses qu'ils ont fabriquées.` +
                "\n\n**Pourquoi recruter ?**\n" +
                `• Chaque employé ajoute **+${Math.round(BUSINESS.EMPLOYEE_BONUS * 100)} %** au revenu passif\n` +
                `• À chaque \`/work\`, **${Math.round(BUSINESS.WORK_SHARE * 100)} %** de son salaire est versé en plus dans ton coffre\n` +
                `• L'employé touche **+${Math.round(workBonus(view.perks.rank) * 100)} %** de salaire et peut devenir employé du mois`
        )
        .addFields({ name: "🪪 Les postes", value: posts.join("\n") });

    const rows = [navRow("staff")];
    if (employees.length < stats.maxEmployees) {
        rows.push(
            new ActionRowBuilder().addComponents(
                new UserSelectMenuBuilder().setCustomId("biz:hire").setPlaceholder("➕ Recruter un joueur…")
            )
        );
    }
    if (employees.length) {
        const options = await Promise.all(
            employees.slice(0, 25).map(async (e) => ({
                label: await userLabel(client, e.userId),
                description: `${money(e.contributed)} rapportés`,
                value: e.userId
            }))
        );
        rows.push(
            new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId("biz:fire")
                    .setPlaceholder("🚪 Licencier un employé…")
                    .addOptions(options)
            ),
            new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId("biz:post")
                    .setPlaceholder("🪪 Donner un poste à…")
                    .addOptions(
                        options.map((o, i) => ({ ...o, description: POSTS[employees[i].post]?.name ?? "Sans poste" }))
                    )
            )
        );
    }
    if (confirm?.action === "post") {
        rows.push(
            new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId(`biz:postok:${confirm.arg}`)
                    .setPlaceholder(`Quel poste pour ${confirm.label} ?`.slice(0, 150))
                    .addOptions([
                        ...Object.entries(POSTS).map(([value, p]) => ({
                            label: p.name,
                            description: p.effect,
                            emoji: p.emoji,
                            value
                        })),
                        { label: "Sans poste", value: "aucun" }
                    ])
            )
        );
    }
    if (confirm?.action === "fire") {
        rows.push(
            new ActionRowBuilder().addComponents(
                btn(`biz:fireok:${confirm.arg}`, `Confirmer le licenciement de ${confirm.label}`, ButtonStyle.Danger),
                // Identifiant distinct du bouton "Employés" de la barre : Discord refuse les doublons
                btn("biz:nav:staff:cancel", "Annuler")
            )
        );
    }
    return { embeds: [embed], components: rows };
}

function eotmPage(economy, view) {
    const { biz } = view;
    const month = monthKey();
    const ranking = economy.business.monthRanking(biz.id, month).slice(0, 10);
    const awards = economy.business.recentAwards(biz.id, 6);

    const embed = new EmbedBuilder()
        .setTitle(`🏆 Employé du mois — ${biz.name}`)
        .setColor("Gold")
        .setDescription(
            `L'employé qui rapporte le plus à l'entreprise avec \`/work\` en **${monthLabel(month)}** reçoit une prime ` +
                `de **${money(BUSINESS.EMPLOYEE_OF_MONTH.BASE)} + ${Math.round(BUSINESS.EMPLOYEE_OF_MONTH.SHARE * 100)} %** de ce qu'il a rapporté.\n` +
                `Résultats ${ts(nextMonthStart())}.`
        )
        .addFields(
            {
                name: `📅 Classement de ${monthLabel(month)}`,
                value: ranking.length
                    ? ranking
                          .map(
                              (r, i) =>
                                  `${MEDALS[i] || `**${i + 1}.**`} <@${r.userId}> — ${money(r.contributed)} · ${r.works} service(s)` +
                                  (i === 0
                                      ? `\n└ Prime actuelle : **${money(employeeOfMonthPrize(r.contributed))}**`
                                      : "")
                          )
                          .join("\n")
                    : "_Personne n'a encore travaillé ce mois-ci._"
            },
            {
                name: "🎖️ Palmarès",
                value: awards.length
                    ? awards
                          .map(
                              (a) =>
                                  `**${monthLabel(a.month)}** : <@${a.userId}> — ${money(a.contributed)} (prime ${money(a.prize)})`
                          )
                          .join("\n")
                    : "_Aucun employé du mois pour l'instant._"
            }
        );
    return { embeds: [embed], components: [navRow("eotm")] };
}

function perksPage(economy, view) {
    const { biz, perks } = view;
    const stars = economy.factory.getFactory(biz.id)?.stars ?? 0;
    const complexLevel = economy.complex.levelOf(biz.id);
    const lines = PERKS.map((p) => {
        const head = `${p.emoji} **${p.name}** — rang ${p.rank}`;
        return p.rank <= perks.rank ? `✅ ${head}\n└ ${p.description}` : `🔒 ${head}\n└ ${p.description}`;
    });
    const embed = new EmbedBuilder()
        .setTitle(`🎖️ Avantages — ${biz.name}`)
        .setColor("Gold")
        .setDescription(
            `**Rang ${perks.rank}** : ${stars} étoile(s) d'usine + complexe niveau ${complexLevel}.\n` +
                "Chaque fois que l'usine atteint le niveau max, délocaliser **ou** investir dans le complexe " +
                "fait monter le rang d'un cran et débloque l'avantage suivant.\n\n" +
                lines.join("\n")
        )
        .setFooter({
            text: perks.next
                ? `Prochain avantage : ${perks.next.name} (rang ${perks.next.rank})`
                : "Tous les avantages sont débloqués !"
        });
    return { embeds: [embed], components: [navRow("perks")] };
}

function researchPage(economy, view, wallet) {
    const { biz } = view;
    const { levels, active } = economy.research.view(biz.id);
    const hasComplex = economy.complex.levelOf(biz.id) > 0;
    const lines = Object.entries(BRANCHES).map(([id, b]) => {
        const level = levels[id];
        const cost = researchCost(id, level);
        const head = `${b.emoji} **${b.name}** — niv. ${level}/${RESEARCH.MAX_LEVEL}${level ? ` (${effectText(id, level)})` : ""}`;
        let next;
        if (active?.branch === id) next = `🔬 niveau ${active.level} en cours, fini ${ts(active.endsAt)}`;
        else if (cost === null) next = "✅ Recherche terminée";
        else if (b.complex && !hasComplex) next = "🔒 Il faut un complexe industriel (choix au niveau max de l'usine)";
        else
            next = `Niv. ${level + 1} : ${effectText(id, 1)} de plus — ${money(cost)}, ${Math.round(researchDuration(level) / HOUR)} h`;
        return `${head}\n└ ${next}`;
    });
    const embed = new EmbedBuilder()
        .setTitle(`🔬 Recherche — ${biz.name}`)
        .setColor("Purple")
        .setDescription(
            "Des améliorations **permanentes**, payées de ta poche (l'argent est détruit). " +
                "Une seule recherche à la fois ; chaque niveau coûte 3 fois plus que le précédent.\n\n" +
                lines.join("\n")
        )
        .setFooter({ text: `Portefeuille : ${money(wallet)}` });

    const buttons = Object.entries(BRANCHES).map(([id, b]) => {
        const cost = researchCost(id, levels[id]);
        return btn(`biz:research:${id}`, cost === null ? `${b.name} MAX` : money(cost), ButtonStyle.Primary, {
            emoji: b.emoji,
            disabled: cost === null || !!active || (b.complex && !hasComplex) || cost > wallet
        });
    });
    return {
        embeds: [embed],
        components: [
            navRow("research"),
            new ActionRowBuilder().addComponents(buttons.slice(0, 3)),
            new ActionRowBuilder().addComponents(buttons.slice(3))
        ]
    };
}

async function renderOwner(interaction, page, confirm) {
    const economy = interaction.client.economy;
    const biz = economy.business.getBusinessByOwner(interaction.user.id);
    if (!biz) return { content: "❌ Tu n'as plus d'entreprise.", embeds: [], components: [] };
    const view = economy.business.getBusinessView(biz.id);
    view.monthTop = economy.business.monthRanking(biz.id, monthKey())[0] || null;
    const wallet = economy.getUser(interaction.user.id).money;

    if (page === "upgrades") return upgradesPage(view, wallet);
    if (page === "bots") return botsPage(view, wallet, confirm);
    if (page === "staff") return staffPage(view, interaction.client, confirm);
    if (page === "eotm") return eotmPage(economy, view);
    if (page === "perks") return perksPage(economy, view);
    if (page === "research") return researchPage(economy, view, wallet);
    return homePage(view, wallet);
}

/*
==================================================
OFFRE D'EMPLOI (commande ou menu)
==================================================
*/

async function sendJobOffer(source, ownerId, target, { followUp = false } = {}) {
    const economy = source.client.economy;
    const reply = (content) =>
        followUp
            ? source.followUp({ content, flags: EPHEMERAL, allowedMentions: NO_PINGS })
            : source.reply({ content, flags: EPHEMERAL, allowedMentions: NO_PINGS });

    const biz = economy.business.getBusinessByOwner(ownerId);
    if (!biz) return reply("❌ Tu n'as pas d'entreprise.");
    if (target.bot || target.id === ownerId) return reply("❌ Tu ne peux pas recruter ce joueur.");
    const current = economy.business.getEmployment(target.id);
    if (current) return reply(`❌ ${target.username} travaille déjà chez **${current.name}**.`);
    if (economy.business.getBusinessByOwner(target.id))
        return reply(`❌ ${target.username} dirige déjà sa propre entreprise.`);
    const view = economy.business.getBusinessView(biz.id);
    if (view.employees.length >= view.stats.maxEmployees) {
        return reply("❌ Plus de place : améliore tes **Bureaux** pour recruter.");
    }

    const row = new ActionRowBuilder().addComponents(
        btn("hire_yes", "Accepter", ButtonStyle.Success, { emoji: "✅" }),
        btn("hire_no", "Refuser", ButtonStyle.Danger)
    );
    const offer = {
        embeds: [
            new EmbedBuilder()
                .setTitle("💼 Offre d'emploi")
                .setColor("Blurple")
                .setDescription(
                    `${target}, **${biz.name}** (patron : <@${ownerId}>) te propose un emploi !\n\n` +
                        (biz.salary ? `• **${money(biz.salary)} / jour** de salaire 💵\n` : "") +
                        `• **+${Math.round(workBonus(view.perks.rank) * 100)} %** de salaire sur \`/work\`\n` +
                        `• **${Math.round(FACTORY.WORKER_SHARE * 100)} %** des livraisons de l'usine, selon tes caisses fabriquées 🏭\n` +
                        "• Une prime si tu deviens **employé du mois** 🏆\n" +
                        `• Revenu de l'entreprise : ${money(view.stats.hourly)} / h`
                )
                .setFooter({ text: "L'offre expire dans 60 secondes" })
        ],
        components: [row],
        allowedMentions: { users: [target.id] }
    };

    const message = followUp
        ? await source.followUp(offer)
        : (await source.reply({ ...offer, withResponse: true })).resource.message;

    const click = await message
        .awaitMessageComponent({
            componentType: ComponentType.Button,
            filter: (b) => {
                if (b.user.id === target.id) return true;
                b.reply({ content: "❌ Cette offre ne t'est pas destinée.", flags: EPHEMERAL }).catch(() => {});
                return false;
            },
            time: 60000
        })
        .catch(() => null);

    const done = (content) => ({ content, embeds: [], components: [], allowedMentions: NO_PINGS });
    const edit = (opts) => (followUp ? source.webhook.editMessage(message, opts) : source.editReply(opts));
    if (!click) return edit(done(`⌛ L'offre de **${biz.name}** à ${target} a expiré.`));
    if (click.customId === "hire_no") return click.update(done(`❌ ${target} a refusé l'offre de **${biz.name}**.`));

    const status = economy.business.hire(biz.id, target.id);
    if (status === "full") return click.update(done(`❌ **${biz.name}** n'a plus de place.`));
    if (status !== "ok") return click.update(done("❌ Tu as déjà un emploi (ou ta propre entreprise)."));
    return click.update(done(`✅ ${target} a rejoint **${biz.name}** ! 🎉`));
}

/*
==================================================
VUES SANS BOUTONS (employé, visiteur)
==================================================
*/

function publicEmbed(economy, biz, title) {
    const view = economy.business.getBusinessView(biz.id);
    const leader = economy.business.monthRanking(biz.id, monthKey())[0];
    const botsText =
        Object.entries(view.bots)
            .map(([type, n]) => `${BOTS[type].emoji} ${n}`)
            .join("  ") || "aucun";
    return new EmbedBuilder()
        .setTitle(title)
        .setColor(embedColor(biz))
        .addFields(
            { name: "👔 Patron", value: `<@${biz.ownerId}>`, inline: true },
            { name: "📈 Revenu passif", value: `${money(view.stats.hourly)} / h`, inline: true },
            { name: "📊 Total encaissé", value: money(biz.totalEarned), inline: true },
            { name: "👥 Employés", value: `${view.employees.length} / ${view.stats.maxEmployees}`, inline: true },
            { name: "🤖 Robots", value: `${botsText} (${view.stats.botCount}/${view.stats.maxBots})`, inline: true },
            {
                name: "🏆 Employé du mois",
                value: leader ? `<@${leader.userId}> (en tête)` : "—",
                inline: true
            },
            {
                name: "⬆️ Améliorations",
                value: Object.entries(UPGRADES)
                    .map(([k, u]) => `${u.emoji} ${u.name} ${biz[k]}/${u.max}`)
                    .join(" · ")
            }
        );
}

async function employeeMenu(interaction, job) {
    const economy = interaction.client.economy;
    const biz = economy.business.getBusiness(job.businessId);
    const month = monthKey();
    const ranking = economy.business.monthRanking(biz.id, month);
    const rank = ranking.findIndex((r) => r.userId === interaction.user.id);
    const mine = ranking[rank];

    const embed = publicEmbed(economy, biz, `💼 Ton emploi chez ${biz.name}`).addFields({
        name: `🙋 Toi (${monthLabel(month)})`,
        value: mine
            ? `**${rank + 1}ᵉ** sur ${ranking.length} · ${money(mine.contributed)} rapportés · ${mine.works} service(s)` +
              (rank === 0
                  ? `\n🏆 Tu es en tête ! Prime actuelle : ${money(employeeOfMonthPrize(mine.contributed))}`
                  : "")
            : "Pas encore de `/work` ce mois-ci. Au boulot !"
    });
    const { days, bonus, next } = seniorityOf(job.hiredAt);
    embed.addFields(
        {
            name: "🪪 Ton poste",
            value:
                (POSTS[job.post]
                    ? `**${postLabel(job.post)}** : ${POSTS[job.post].effect}`
                    : "Pas de poste pour l'instant") +
                (job.post === DEPUTY ? "\nTes outils : `/entreprise projets` et `/entreprise usine`" : "")
        },
        {
            name: `🎂 Ancienneté : ${days} jour(s)`,
            value:
                (bonus ? `+${Math.round(bonus * 100)} % sur \`/work\`. ` : "") +
                (next
                    ? `À ${next.days} jours : +${Math.round(next.bonus * 100)} % et une prime de ${money(next.prime)} (une seule fois, avec au moins ${next.days} services)`
                    : "Tu as atteint le dernier palier, bravo !")
        },
        {
            name: "💵 Ta paye",
            value:
                (biz.salary ? `Salaire : **${money(biz.salary)} / jour**, versé à minuit` : "Pas de salaire fixe") +
                `\nReçu depuis ton arrivée : ${money(job.salaryEarned)} de salaire · ${money(job.factoryEarned)} de l'usine`
        },
        {
            name: "🏭 Usine",
            value:
                "Fabrique des caisses avec toute l'équipe : `/entreprise usine`\n" +
                `À chaque livraison, tu touches ta part des ${Math.round(FACTORY.WORKER_SHARE * 100)} % réservés aux employés.`
        }
    );
    embed.setFooter({
        text: `Depuis ton arrivée : ${money(job.contributed)} rapportés en ${job.works} service(s)`
    });

    const response = await interaction.reply({
        embeds: [embed],
        components: [
            new ActionRowBuilder().addComponents(btn("biz:quit", "Démissionner", ButtonStyle.Danger, { emoji: "🚪" }))
        ],
        flags: EPHEMERAL,
        withResponse: true
    });

    const message = response.resource.message;
    let click = await message.awaitMessageComponent({ time: IDLE }).catch(() => null);
    if (!click) return interaction.editReply({ components: [] }).catch(() => {});
    await click.update({
        components: [
            new ActionRowBuilder().addComponents(
                btn("biz:quitok", `Oui, quitter ${biz.name}`, ButtonStyle.Danger),
                btn("biz:quitno", "Annuler")
            )
        ]
    });
    click = await message.awaitMessageComponent({ time: 60000 }).catch(() => null);
    if (!click || click.customId !== "biz:quitok") {
        return (click ? click.update({ components: [] }) : interaction.editReply({ components: [] })).catch(() => {});
    }
    const ok = economy.business.removeEmployee(interaction.user.id);
    return click.update({
        content: ok ? `🚪 Tu as quitté **${biz.name}**.` : "❌ Tu n'as plus d'emploi.",
        embeds: [],
        components: [],
        allowedMentions: NO_PINGS
    });
}

/*
==================================================
PROFIL PUBLIC
==================================================
*/

async function profileMessage(client, biz) {
    const economy = client.economy;
    const { stats, employees, bots } = economy.business.getBusinessView(biz.id);
    const leader = economy.business.monthRanking(biz.id, monthKey())[0];
    const sector = SECTORS[biz.sector];
    const card = await renderBusinessCard({
        biz,
        icon: await businessIcon(economy, biz),
        founder: await userLabel(client, biz.ownerId),
        rank: economy.business.businessRank(biz.id),
        stats,
        employees,
        factory: { ...economy.factory.getFactory(biz.id), complexLevel: economy.complex.levelOf(biz.id) }
    });

    const embed = new EmbedBuilder()
        .setTitle(`🏢 ${biz.name}`)
        .setColor(embedColor(biz))
        .addFields(
            { name: "👔 Fondateur", value: `<@${biz.ownerId}>`, inline: true },
            { name: "🏷️ Secteur", value: sector ? `${sector.emoji} ${sector.name}` : "—", inline: true },
            { name: "🏆 Employé du mois", value: leader ? `<@${leader.userId}> (en tête)` : "—", inline: true },
            {
                name: "⬆️ Améliorations",
                value: Object.entries(UPGRADES)
                    .map(([k, u]) => `${u.emoji} ${u.name} ${biz[k]}/${u.max}`)
                    .join(" · ")
            }
        )
        .setImage("attachment://entreprise.png");
    if (biz.description) embed.setDescription(biz.description);
    const wins = economy.league.wins(biz.id);
    if (wins) embed.addFields({ name: "🏁 Entreprise de la semaine", value: `${wins} fois`, inline: true });
    if (stats.botCount) {
        embed.addFields({
            name: "🤖 Robots",
            value: Object.entries(bots)
                .map(([type, n]) => `${BOTS[type].emoji} ${BOTS[type].name} × ${n}`)
                .join(" · ")
        });
    }
    return {
        embeds: [embed],
        files: [new AttachmentBuilder(card, { name: "entreprise.png" })],
        allowedMentions: NO_PINGS
    };
}

// Entreprise dirigée par un joueur, sinon celle où il travaille
function businessOf(economy, userId) {
    const job = economy.business.getEmployment(userId);
    return economy.business.getBusinessByOwner(userId) || (job && economy.business.getBusiness(job.businessId));
}

async function showProfile(interaction) {
    const economy = interaction.client.economy;
    const query = interaction.options.getString("entreprise");
    const target = interaction.options.getUser("joueur");
    const fail = (content) => interaction.reply({ content, flags: EPHEMERAL, allowedMentions: NO_PINGS });

    let biz;
    if (query) {
        // "id:12" si une suggestion a été choisie, sinon le texte tapé
        const id = /^id:(\d{1,15})$/.exec(query)?.[1];
        biz = id ? economy.business.getBusiness(Number(id)) : economy.business.searchBusinesses(query, 1)[0];
        if (!biz) return fail("❌ Aucune entreprise ne porte ce nom.");
    } else {
        const user = target || interaction.user;
        biz = businessOf(economy, user.id);
        if (!biz) {
            return fail(
                user.id === interaction.user.id
                    ? "❌ Tu n'as ni entreprise ni emploi. Cherche une entreprise par son nom ou par un joueur."
                    : `❌ ${user.username} n'a ni entreprise ni emploi.`
            );
        }
    }
    await interaction.deferReply();
    return interaction.editReply(await profileMessage(interaction.client, biz));
}

const RESETS = {
    logo: { label: "Logo (automatique)", changes: { icon: null } },
    couleur: { label: "Couleur (automatique)", changes: { color: null } },
    slogan: { label: "Slogan", changes: { slogan: null } },
    description: { label: "Description", changes: { description: null } },
    secteur: { label: "Secteur", changes: { sector: null } },
    tout: {
        label: "Tout sauf le nom",
        changes: { icon: null, color: null, slogan: null, description: null, sector: null }
    }
};

async function editProfile(interaction) {
    const economy = interaction.client.economy;
    const userId = interaction.user.id;
    const { options } = interaction;
    await interaction.deferReply({ flags: EPHEMERAL });

    if (!economy.business.getBusinessByOwner(userId)) {
        return interaction.editReply("❌ Seul le fondateur d'une entreprise peut modifier son profil.");
    }

    // La remise à zéro passe d'abord : on peut tout effacer et remplir un champ en même temps
    const changes = { ...RESETS[options.getString("reinitialiser")]?.changes };

    const name = options.getString("nom");
    if (name !== null) {
        changes.name = cleanText(name);
        if (changes.name.length < 2) return interaction.editReply("❌ Le nom doit contenir au moins 2 caractères.");
    }
    for (const key of ["slogan", "description"]) {
        const value = options.getString(key);
        if (value !== null) changes[key] = cleanText(value) || null;
    }
    const sector = options.getString("secteur");
    if (sector) changes.sector = sector;

    const color = options.getString("couleur");
    if (color !== null) {
        changes.color = parseColor(color);
        if (!changes.color) {
            return interaction.editReply(
                "❌ Couleur inconnue. Choisis-en une dans la liste ou donne un code comme `#5b8def`."
            );
        }
    }
    const attachment = options.getAttachment("logo");
    if (attachment) {
        const { icon, error } = await importIcon(attachment);
        if (error) return interaction.editReply(error);
        changes.icon = icon;
    }

    if (!Object.keys(changes).length) {
        return interaction.editReply(
            "ℹ️ Choisis au moins une option à changer : `nom`, `logo`, `slogan`, `description`, " +
                "`secteur`, `couleur` ou `reinitialiser`."
        );
    }
    const biz = economy.business.updateProfile(userId, changes);
    if (!biz) return interaction.editReply("❌ Tu n'as plus d'entreprise.");
    return interaction.editReply({
        content: "✅ Profil mis à jour ! Voici ce que voient les autres :",
        ...(await profileMessage(interaction.client, biz))
    });
}

/*
==================================================
HISTORIQUE DE PAYE (7 jours)
==================================================
*/

const PAY_KINDS = {
    salaire: { emoji: "💵", label: "Salaires" },
    usine: { emoji: "🏭", label: "Usine" },
    prime: { emoji: "🏆", label: "Primes" },
    anciennete: { emoji: "🎂", label: "Ancienneté" }
};
const WEEK = 7 * 24 * HOUR;

async function showPayHistory(interaction) {
    const economy = interaction.client.economy;
    const userId = interaction.user.id;
    const since = Date.now() - WEEK;
    const owned = economy.business.getBusinessByOwner(userId);

    if (owned) {
        // Patron : ce que l'entreprise a versé à chaque employé
        const rows = economy.business.businessPayTotals(owned.id, since);
        const byUser = new Map();
        for (const r of rows) {
            const u = byUser.get(r.userId) || { total: 0 };
            u[r.kind] = r.total;
            u.total += r.total;
            byUser.set(r.userId, u);
        }
        const sorted = [...byUser.entries()].sort((a, b) => b[1].total - a[1].total);
        const kindTotals = Object.keys(PAY_KINDS).map((k) => [
            k,
            rows.filter((r) => r.kind === k).reduce((s, r) => s + r.total, 0)
        ]);
        const embed = new EmbedBuilder()
            .setTitle(`🧾 Paye versée par ${owned.name} — 7 jours`)
            .setColor("Green")
            .setDescription(
                (sorted
                    .map(
                        ([id, u]) =>
                            `<@${id}> — **${money(u.total)}**\n└ ` +
                            Object.entries(PAY_KINDS)
                                .map(([k, kind]) => `${kind.emoji} ${money(u[k] || 0)}`)
                                .join(" · ")
                    )
                    .join("\n") || "_Aucune paye versée ces 7 derniers jours._") +
                    `\n\nSalaire actuel : **${money(owned.salary)} / jour** (\`/entreprise salaire\`)`
            )
            .addFields(
                kindTotals.map(([k, total]) => ({
                    name: `${PAY_KINDS[k].emoji} ${PAY_KINDS[k].label}`,
                    value: money(total),
                    inline: true
                }))
            );
        return interaction.reply({ embeds: [embed], flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }

    // Employé (ou ancien employé) : ce qu'il a reçu
    const entries = economy.business.payHistory(userId, since);
    if (!entries.length && !economy.business.getEmployment(userId)) {
        return interaction.reply({
            content: "❌ Tu n'as reçu aucune paye ces 7 derniers jours (et tu n'as pas d'emploi).",
            flags: EPHEMERAL
        });
    }
    const totals = Object.fromEntries(Object.keys(PAY_KINDS).map((k) => [k, 0]));
    for (const e of entries) totals[e.kind] += e.amount;
    const total = Object.values(totals).reduce((a, b) => a + b, 0);
    const lines = entries
        .slice(0, 20)
        .map((e) => `${PAY_KINDS[e.kind]?.emoji || "•"} **${money(e.amount)}** · ${e.businessName} ${ts(e.at)}`);
    const embed = new EmbedBuilder()
        .setTitle("🧾 Ta paye — 7 derniers jours")
        .setColor("Green")
        .setDescription(
            `**Total : ${money(total)}**\n\n` +
                (lines.join("\n") || "_Rien pour l'instant._") +
                (entries.length > 20 ? `\n… et ${entries.length - 20} autre(s)` : "")
        )
        .addFields(
            Object.entries(PAY_KINDS).map(([k, kind]) => ({
                name: `${kind.emoji} ${kind.label}`,
                value: money(totals[k]),
                inline: true
            }))
        );
    return interaction.reply({ embeds: [embed], flags: EPHEMERAL });
}

function introEmbed() {
    return new EmbedBuilder()
        .setTitle("🏢 Créer ton entreprise")
        .setColor("Blurple")
        .setDescription(
            `Tu n'as pas encore d'entreprise. Fonde-la avec \`/entreprise creer\` pour **${money(BUSINESS.PRICE)}** :\n\n` +
                `💰 **Revenu passif** : ${money(BUSINESS.BASE_INCOME)} / h dès le départ, même hors ligne\n` +
                "⬆️ **Améliorations** : marketing, bureaux, coffre-fort, automatisation\n" +
                "🤖 **Robots** : des employés qui travaillent 24 h/24\n" +
                "👥 **Employés humains** : boostent le revenu et versent une part de leur `/work`\n" +
                "🏆 **Employé du mois** : une prime pour le meilleur employé chaque mois\n" +
                "🏭 **Usine** : un jeu de clics en équipe pour fabriquer et livrer des caisses\n" +
                "🎲 **Projets** : une décision par jour, des contrats et des échanges avec les autres entreprises\n" +
                "🪪 **Profil** : un logo, un slogan et des couleurs à ton image\n\n" +
                "_Tu peux aussi te faire embaucher par un autre joueur._"
        );
}

/*
==================================================
COMMANDE
==================================================
*/

module.exports = {
    staffPage, // pour les tests
    botsPage,
    data: new SlashCommandBuilder()
        .setName("entreprise")
        .setDescription("Gérer ton entreprise : revenu passif, améliorations, employés")
        .addSubcommand((s) => s.setName("menu").setDescription("Ouvrir le tableau de bord de ton entreprise"))
        .addSubcommand((s) =>
            s
                .setName("creer")
                .setDescription(`Fonder une entreprise (${BUSINESS.PRICE.toLocaleString("fr-FR")} $)`)
                .addStringOption((o) =>
                    o
                        .setName("nom")
                        .setDescription("Nom de l'entreprise")
                        .setRequired(true)
                        .setMinLength(2)
                        .setMaxLength(LIMITS.name)
                )
        )
        .addSubcommand((s) =>
            s.setName("usine").setDescription("Cliquer en équipe pour fabriquer des caisses et faire grandir l'usine")
        )
        .addSubcommand((s) =>
            s
                .setName("profil")
                .setDescription("Voir le profil d'une entreprise (la tienne par défaut)")
                .addStringOption((o) =>
                    o
                        .setName("entreprise")
                        .setDescription("Nom de l'entreprise")
                        .setMaxLength(100)
                        .setAutocomplete(true)
                )
                .addUserOption((o) => o.setName("joueur").setDescription("Patron ou employé de l'entreprise"))
        )
        .addSubcommand((s) =>
            s
                .setName("modifier")
                .setDescription("[Fondateur] Modifier le profil de ton entreprise")
                .addStringOption((o) =>
                    o.setName("nom").setDescription("Nouveau nom").setMinLength(2).setMaxLength(LIMITS.name)
                )
                .addAttachmentOption((o) =>
                    o.setName("logo").setDescription("Image PNG, JPG, WebP ou GIF (4 Mo max), recadrée en carré")
                )
                .addStringOption((o) =>
                    o.setName("slogan").setDescription("Phrase courte sous le nom").setMaxLength(LIMITS.slogan)
                )
                .addStringOption((o) =>
                    o
                        .setName("description")
                        .setDescription("Présentation de l'entreprise")
                        .setMaxLength(LIMITS.description)
                )
                .addStringOption((o) =>
                    o
                        .setName("secteur")
                        .setDescription("Secteur d'activité")
                        .addChoices(
                            Object.entries(SECTORS).map(([value, { emoji, name }]) => ({
                                name: `${emoji} ${name}`,
                                value
                            }))
                        )
                )
                .addStringOption((o) =>
                    o
                        .setName("couleur")
                        .setDescription("Une couleur de la liste ou un code comme #5b8def")
                        .setMaxLength(20)
                        .setAutocomplete(true)
                )
                .addStringOption((o) =>
                    o
                        .setName("reinitialiser")
                        .setDescription("Effacer un élément ou revenir à la version automatique")
                        .addChoices(Object.entries(RESETS).map(([value, { label }]) => ({ name: label, value })))
                )
        )
        .addSubcommand((s) =>
            s
                .setName("recruter")
                .setDescription("Proposer un emploi à un joueur")
                .addUserOption((o) => o.setName("joueur").setDescription("Joueur à recruter").setRequired(true))
        )
        .addSubcommand((s) =>
            s
                .setName("voir")
                .setDescription("Voir l'entreprise d'un joueur")
                .addUserOption((o) => o.setName("joueur").setDescription("Patron ou employé").setRequired(true))
        )
        .addSubcommand((s) =>
            s
                .setName("salaire")
                .setDescription("[Fondateur] Salaire versé chaque jour à chaque employé, depuis le coffre")
                .addIntegerOption((o) =>
                    o
                        .setName("montant")
                        .setDescription("Salaire quotidien par employé (0 pour aucun)")
                        .setRequired(true)
                        .setMinValue(0)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("projets")
                .setDescription("Décision du jour, contrat commun, échanges et entreprise de la semaine")
        )
        .addSubcommand((s) =>
            s
                .setName("vendre")
                .setDescription("Vendre des caisses ou des ressources aux autres entreprises")
                .addStringOption((o) =>
                    o
                        .setName("marchandise")
                        .setDescription("Ce que tu vends")
                        .setRequired(true)
                        .addChoices(
                            Object.entries(GOODS).map(([value, g]) => ({ name: `${g.emoji} ${g.name}`, value }))
                        )
                )
                .addIntegerOption((o) =>
                    o
                        .setName("quantite")
                        .setDescription("Nombre d'unités")
                        .setRequired(true)
                        .setMinValue(TRADE.MIN_UNITS)
                        .setMaxValue(TRADE.MAX_UNITS)
                )
                .addIntegerOption((o) =>
                    o.setName("prix").setDescription("Prix de tout le lot, en $").setRequired(true).setMinValue(1)
                )
        )
        .addSubcommand((s) =>
            s.setName("paye").setDescription("Historique de paye des 7 derniers jours (salaires, usine, primes)")
        )
        .addSubcommand((s) => s.setName("classement").setDescription("Les entreprises les plus rentables")),

    async autocomplete(interaction) {
        const { name, value } = interaction.options.getFocused(true);
        if (name === "couleur") {
            const q = value.trim().toLowerCase();
            return interaction.respond(
                PALETTE.filter((c) => c.name.toLowerCase().includes(q)).map((c) => ({
                    name: `${c.name} (${c.hex})`,
                    value: c.hex
                }))
            );
        }
        return interaction.respond(
            interaction.client.economy.business
                .searchBusinesses(value)
                .map((b) => ({ name: b.name.slice(0, 100), value: `id:${b.id}` }))
        );
    },

    async execute(interaction) {
        const economy = interaction.client.economy;
        const sub = interaction.options.getSubcommand();
        const userId = interaction.user.id;

        if (sub === "usine") return openFactoryPanel(interaction);
        if (sub === "projets") return openProjects(interaction);
        if (sub === "vendre") return sellGoods(interaction);
        if (sub === "profil") return showProfile(interaction);
        if (sub === "modifier") return editProfile(interaction);

        if (sub === "creer") {
            const name = cleanText(interaction.options.getString("nom"));
            if (name.length < 2) {
                return interaction.reply({
                    content: "❌ Le nom doit contenir au moins 2 caractères.",
                    flags: EPHEMERAL
                });
            }
            const status = economy.business.createBusiness(userId, name, BUSINESS.PRICE);
            const errors = {
                exists: "❌ Tu possèdes déjà une entreprise.",
                employed: "❌ Tu es employé ailleurs : démissionne d'abord (`/entreprise menu`).",
                money: `❌ Il te faut ${money(BUSINESS.PRICE)} en poche.`
            };
            if (errors[status]) return interaction.reply({ content: errors[status], flags: EPHEMERAL });
            return interaction.reply({
                content:
                    `🏢 Entreprise **${name}** fondée ! Elle rapporte déjà **${money(BUSINESS.BASE_INCOME)} / h**.\n` +
                    "Ouvre ton tableau de bord avec `/entreprise menu`, fais tourner l'usine avec `/entreprise usine` " +
                    "et personnalise ton profil (logo, slogan, couleur…) avec `/entreprise modifier`.",
                allowedMentions: NO_PINGS
            });
        }

        if (sub === "paye") return showPayHistory(interaction);

        if (sub === "salaire") {
            const amount = interaction.options.getInteger("montant");
            const status = economy.business.setSalary(userId, amount);
            if (status === "none") {
                return interaction.reply({ content: "❌ Tu n'as pas d'entreprise.", flags: EPHEMERAL });
            }
            if (status !== "ok") return interaction.reply({ content: "❌ Montant invalide.", flags: EPHEMERAL });
            const view = economy.business.getBusinessView(economy.business.getBusinessByOwner(userId).id);
            const count = view.employees.length;
            return interaction.reply({
                content: amount
                    ? `💵 Salaire fixé à **${money(amount)} / jour** par employé` +
                      (count ? ` (${money(amount * count)} / jour pour tes ${count} employé(s))` : "") +
                      ".\nIl est versé chaque jour à minuit depuis le coffre, puis le revenu passif. " +
                      "S'il n'y a pas assez d'argent, les employés les plus récents ne sont pas payés."
                    : "💵 Salaire supprimé : tes employés ne touchent plus de paye quotidienne.",
                flags: EPHEMERAL
            });
        }

        if (sub === "recruter") {
            return sendJobOffer(interaction, userId, interaction.options.getUser("joueur"));
        }

        if (sub === "voir") {
            const target = interaction.options.getUser("joueur");
            const biz = businessOf(economy, target.id);
            if (!biz) {
                return interaction.reply({
                    content: `❌ ${target.username} n'a ni entreprise ni emploi.`,
                    flags: EPHEMERAL,
                    allowedMentions: NO_PINGS
                });
            }
            await interaction.deferReply();
            return interaction.editReply(await profileMessage(interaction.client, biz));
        }

        if (sub === "classement") {
            const top = economy.business.topBusinesses(10);
            const lines = top.map((b, i) => {
                const { stats } = economy.business.getBusinessView(b.id);
                return (
                    `${MEDALS[i] || `**${i + 1}.**`} **${b.name}** — <@${b.ownerId}>\n` +
                    `└ ${money(b.totalEarned)} encaissés · ${money(stats.hourly)} / h · 👥 ${b.employeeCount}`
                );
            });
            const week = economy.league
                .ranking()
                .slice(0, 3)
                .map((r, i) => `${MEDALS[i]} **${r.name}** : ${r.points} points`);
            return interaction.reply({
                embeds: [
                    new EmbedBuilder()
                        .setTitle("🏆 Classement des entreprises")
                        .setColor("Gold")
                        .setDescription(lines.join("\n") || "_Aucune entreprise pour l'instant._")
                        .addFields({
                            name: "🏁 Cette semaine",
                            value: week.join("\n") || "_Pas encore de points : `/entreprise projets`_"
                        })
                ],
                allowedMentions: NO_PINGS
            });
        }

        // ---------- menu ----------
        if (!economy.business.getBusinessByOwner(userId)) {
            const job = economy.business.getEmployment(userId);
            if (job) return employeeMenu(interaction, job);
            return interaction.reply({ embeds: [introEmbed()], flags: EPHEMERAL });
        }

        let page = "home";
        let confirm = null;
        const response = await interaction.reply({
            ...(await renderOwner(interaction, page)),
            flags: EPHEMERAL,
            allowedMentions: NO_PINGS,
            withResponse: true
        });

        const collector = response.resource.message.createMessageComponentCollector({ idle: IDLE });

        collector.on("collect", async (i) => {
            try {
                const [, action, arg, extra] = i.customId.split(":");

                // Ces boutons ouvrent leur propre message : le tableau de bord ne change pas
                if (action === "factory") return await openFactoryPanel(i);
                if (action === "projects") return await openProjects(i);
                if (action === "profile") {
                    const biz = economy.business.getBusinessByOwner(userId);
                    if (!biz) return await i.update(await renderOwner(interaction, page));
                    await i.deferReply({ flags: EPHEMERAL });
                    return await i.editReply({
                        content: "✏️ Change le logo, le nom, le slogan… avec `/entreprise modifier`.",
                        ...(await profileMessage(i.client, biz))
                    });
                }

                let notice = null;
                const previousConfirm = confirm;
                confirm = null;

                if (action === "nav") {
                    page = arg;
                } else if (action === "research") {
                    const result = economy.research.start(userId, arg);
                    const b = BRANCHES[arg];
                    notice = {
                        ok: `🔬 Recherche **${b.name}** niveau ${result.level} lancée pour ${money(result.cost)} : fin ${ts(result.endsAt)}.`,
                        busy: "❌ Une recherche est déjà en cours.",
                        max: "❌ Cette recherche est au niveau maximum.",
                        locked: "❌ Il faut d'abord construire le complexe industriel.",
                        money: `❌ Il te faut ${money(result.cost)} en poche.`,
                        none: "❌ Tu n'as plus d'entreprise."
                    }[result.status];
                } else if (action === "collect") {
                    const result = economy.business.collectBusiness(userId);
                    notice = result?.amount
                        ? `💰 Tu as encaissé **${money(result.amount)}** (passif ${money(result.passive)} + coffre ${money(result.vault)})` +
                          (result.toBank ? ", versés directement en banque 🏦." : ".")
                        : "Rien à encaisser pour l'instant.";
                } else if (action === "up") {
                    const biz = economy.business.getBusinessByOwner(userId);
                    const cost = biz && upgradeCost(arg, biz[arg]);
                    const status = cost === null ? "max" : economy.business.buyUpgrade(userId, arg, cost);
                    notice = {
                        ok: `✅ **${UPGRADES[arg].name}** amélioré au niveau ${biz[arg] + 1} pour ${money(cost)}.`,
                        max: "❌ Niveau maximum atteint.",
                        money: `❌ Il te faut ${money(cost)} en poche.`,
                        none: "❌ Tu n'as plus d'entreprise."
                    }[status];
                } else if (action === "bot" && arg === "buy") {
                    const type = i.values[0];
                    const status = economy.business.buyBot(userId, type);
                    notice = {
                        ok: `✅ ${BOTS[type].emoji} **${BOTS[type].name}** installé !`,
                        full: "❌ Plus d'emplacement : améliore l'**Automatisation**.",
                        money: `❌ Il te faut ${money(BOTS[type].cost)} en poche.`,
                        none: "❌ Tu n'as plus d'entreprise."
                    }[status];
                } else if (action === "bot" && arg === "pick") {
                    confirm = { action: "sell", arg: i.values[0] };
                } else if (action === "bot" && arg === "sell") {
                    if (previousConfirm?.action === "sell" && previousConfirm.arg === extra) {
                        const refund = economy.business.sellBot(userId, extra);
                        notice = refund
                            ? `💸 ${BOTS[extra].name} revendu pour ${money(refund)}.`
                            : "❌ Aucun robot à revendre.";
                    }
                } else if (action === "hire") {
                    await i.update(await renderOwner(interaction, page, confirm));
                    const target = i.users.first();
                    return sendJobOffer(i, userId, target, { followUp: true }).catch((err) =>
                        console.error("❌ Offre d'emploi :", err)
                    );
                } else if (action === "fire") {
                    const targetId = i.values[0];
                    confirm = { action: "fire", arg: targetId, label: await userLabel(i.client, targetId) };
                } else if (action === "post") {
                    const targetId = i.values[0];
                    confirm = { action: "post", arg: targetId, label: await userLabel(i.client, targetId) };
                } else if (action === "postok") {
                    const post = i.values[0] === "aucun" ? null : i.values[0];
                    notice = {
                        ok: `🪪 <@${arg}> : **${postLabel(post)}**.`,
                        none: "❌ Cet employé ne travaille plus chez toi.",
                        full: `❌ Il n'y a plus de place au poste ${postLabel(post)}. Change d'abord le poste de quelqu'un.`
                    }[economy.business.setPost(userId, arg, post)];
                } else if (action === "fireok") {
                    const biz = economy.business.getBusinessByOwner(userId);
                    const ok = biz && economy.business.removeEmployee(arg, biz.id);
                    notice = ok ? `🚪 <@${arg}> a été licencié.` : "❌ Cet employé ne travaille plus chez toi.";
                    if (ok) {
                        const fired = await i.client.users.fetch(arg).catch(() => null);
                        fired?.send(`🚪 Tu as été licencié de **${biz.name}**.`).catch(() => {});
                    }
                } else if (action !== "refresh") {
                    return;
                }

                const view = await renderOwner(interaction, page, confirm);
                await i.update({ ...view, content: notice || "", allowedMentions: NO_PINGS });
            } catch (err) {
                console.error("❌ Erreur tableau de bord entreprise :", err);
                i.reply({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
            }
        });

        collector.on("end", () => {
            interaction.editReply({ components: [] }).catch(() => {});
        });
    }
};
