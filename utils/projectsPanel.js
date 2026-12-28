const { ActionRowBuilder, ButtonStyle, StringSelectMenuBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money } = require("./helpers");
const { ts, bar, btn } = require("./panelUi");
const { compact, weekKey } = require("./factory");
const { weekEnd } = require("./cityGoals");
const { ALLIANCE } = require("./alliance");
const { CRATE, TRADE, GOODS, goodLabel, tradeTax } = require("./trade");
const { SOURCES, LEAGUE } = require("./league");

/*
==================================================
PROJETS DE L'ENTREPRISE (/entreprise projets)
Quatre onglets : décision du jour, contrat commun, échanges, semaine.
Le patron et son bras droit agissent ; les autres employés peuvent regarder.
Seul le patron achète un lot : c'est lui qui paie.
==================================================
*/

const IDLE = 10 * 60 * 1000;
const NO_PINGS = { parse: [] };
const TABS = [
    ["decision", "Décision", "🎲"],
    ["alliance", "Contrat commun", "🤝"],
    ["trade", "Échanges", "⚖️"],
    ["week", "Semaine", "🏁"]
];
const MEDALS = ["🥇", "🥈", "🥉"];

const row = (...components) => new ActionRowBuilder().addComponents(components);
const tabRow = (tab) =>
    row(
        ...TABS.map(([id, label, emoji]) =>
            btn(`prj:tab:${id}`, label, id === tab ? ButtonStyle.Primary : ButtonStyle.Secondary, { emoji })
        )
    );
const menu = (id, placeholder, options) =>
    row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).addOptions(options.slice(0, 25)));
const percent = (x) => `${Math.floor(x * 100 + 1e-6)} %`;
const signed = (n) => (n < 0 ? `−${money(-n)}` : `+${money(n)}`);

/* ---------- Décision du jour ---------- */

function choiceLine({ label, cost, worst, best, boost, needed }) {
    const parts = [];
    if (cost) parts.push(`coûte ${money(cost)}`);
    if (worst < 0) parts.push(`risqué : de ${signed(worst)} à ${signed(best)}`);
    else if (best > 0) parts.push(worst === best ? `rapporte ${money(best)}` : `rapporte jusqu'à ${money(best)}`);
    if (boost) parts.push(`usine ×${boost.mult} pendant ${boost.hours} h`);
    if (needed) parts.push(`il faut ${money(needed)} au coffre`);
    return `**${label}** : ${parts.join(", ")}`;
}

function decisionTab({ economy, biz, manager }) {
    const { decision, choices, cash, done } = economy.decisions.today(biz.id);
    const embed = new EmbedBuilder()
        .setTitle(`🎲 ${decision.title}`)
        .setColor("Blurple")
        .setFooter({ text: `Une décision par jour · au coffre : ${money(cash)}` });
    if (done) {
        const boost = choices[done.choice].boost && !done.amount ? "" : `\n**${signed(done.amount)}** au coffre`;
        embed.setDescription(
            `${decision.text}\n\n<@${done.userId}> a choisi : **${choices[done.choice].label}**\n_${done.result}_${boost}\n\nÀ demain pour la suite !`
        );
        return { embed, rows: [] };
    }
    embed.setDescription(`${decision.text}\n\n${choices.map(choiceLine).join("\n")}`);
    const buttons = choices.map((c, i) =>
        btn(`prj:choose:${decision.id}:${i}`, c.label, ButtonStyle.Primary, { disabled: !manager || cash < c.needed })
    );
    return { embed, rows: [row(...buttons)] };
}

/* ---------- Contrat commun ---------- */

function allianceRules() {
    return (
        `Une fois par semaine, associe-toi avec 1 ou ${ALLIANCE.MAX - 1} autres entreprises pour une énorme commande de caisses. ` +
        "Chacune a une part à la taille de sa propre usine, et chacune est payée selon son effort.\n" +
        "Si le contrat n'est pas fini dimanche soir, les caisses sont rendues."
    );
}

function noAllianceTab({ economy, manager }) {
    const open = economy.alliance.joinable();
    const embed = new EmbedBuilder()
        .setTitle("🤝 Contrat commun de la semaine")
        .setColor("Blurple")
        .setDescription(
            `${allianceRules()}\n\n` +
                (open.length
                    ? open
                          .slice(0, 10)
                          .map((a) => `• **${a.name}** avec ${a.members.map((m) => m.name).join(" et ")}`)
                          .join("\n")
                    : "_Personne ne cherche d'associé pour l'instant. Lance le premier !_")
        );
    if (!manager) return { embed, rows: [] };
    const rows = [row(btn("prj:open", "Lancer un contrat", ButtonStyle.Success, { emoji: "📣" }))];
    if (open.length) {
        const options = open.map((a) => ({
            label: a.name.slice(0, 100),
            description: `Avec ${a.members.map((m) => m.name).join(" et ")}`.slice(0, 100),
            value: String(a.id)
        }));
        rows.push(menu("prj:join", "🤝 Rejoindre un contrat…", options));
    }
    return { embed, rows };
}

function allianceTab(context) {
    const { economy, biz, manager } = context;
    const mine = economy.alliance.current(biz.id);
    if (!mine) return noAllianceTab(context);
    const done = mine.state === "done";
    const lines = mine.members.map(
        (m) =>
            `**${m.name}** : ${percent(m.effort)} de sa part\n` +
            `└ ${compact(m.delivered)} / ${compact(m.goal)} caisses · ${done ? "reçu" : "pour l'instant"} ${money(Math.round(m.reward * m.effort))}`
    );
    const alone = mine.members.length < ALLIANCE.MIN;
    const embed = new EmbedBuilder()
        .setTitle(`🤝 Construire ${mine.name}`)
        .setColor(done ? "Green" : "Blurple")
        .setDescription(
            `${bar(mine.progress)} **${percent(mine.progress)}**\n\n${lines.join("\n")}\n\n` +
                (done
                    ? "✅ Contrat réussi ! Le prochain arrive lundi."
                    : alone
                      ? "Il te faut au moins un associé. Dis aux autres patrons d'ouvrir `/entreprise projets`."
                      : `Tu peux livrer jusqu'à ${percent(ALLIANCE.MAX_EFFORT)} de ta part pour aider les autres. Fin ${ts(weekEnd(mine.week))}.`)
        );
    if (done || !manager) return { embed, rows: [] };
    const crates = economy.factory.getFactory(biz.id).crates;
    const disabled = alone || crates <= 0;
    const buttons = [
        btn("prj:give:half", "Livrer la moitié de mes caisses", ButtonStyle.Primary, { emoji: "📦", disabled }),
        btn("prj:give:max", "Livrer le maximum", ButtonStyle.Success, { emoji: "🚚", disabled })
    ];
    if (!mine.started) buttons.push(btn("prj:leave", "Quitter", ButtonStyle.Danger));
    embed.setFooter({ text: `En stock : ${compact(crates)} caisses` });
    return { embed, rows: [row(...buttons)] };
}

/* ---------- Échanges ---------- */

const offerText = (o) => `${goodLabel(o.good, o.units)} pour **${money(o.price)}**`;
const offerOption = (o, description) => ({
    label: `${o.units.toLocaleString("fr-FR")} ${GOODS[o.good].name} : ${money(o.price)}`.slice(0, 100),
    description: description.slice(0, 100),
    emoji: GOODS[o.good].emoji,
    value: String(o.id)
});

function tradeTab({ economy, biz, owner, manager, confirm }) {
    const offers = economy.trade.offers();
    const others = offers.filter((o) => o.businessId !== biz.id);
    const mine = economy.trade.offersOf(biz.id);
    const lines = others.slice(0, 15).map((o) => `• ${offerText(o)} · ${o.name}`);
    const embed = new EmbedBuilder()
        .setTitle("⚖️ Échanges entre entreprises")
        .setColor("Blurple")
        .setDescription(
            (lines.join("\n") || "_Rien en vente pour l'instant._") +
                "\n\n**Tes lots**\n" +
                (mine.map((o) => `• ${offerText(o)} · revient ${ts(o.createdAt + TRADE.TTL)}`).join("\n") ||
                    "_Aucun_") +
                "\n\nUn lot rendu va dans la limite de ton entrepôt. Si l'usine repart de zéro, ses caisses en vente sont perdues." +
                "\n\nPour vendre des caisses ou des ressources : `/entreprise vendre`"
        )
        .setFooter({ text: `Taxe de ${percent(TRADE.TAX)} pour le vendeur · les ressources demandent un complexe` });
    const rows = [];
    if (owner && others.length) {
        rows.push(
            menu(
                "prj:pick",
                "🛒 Acheter un lot…",
                others.map((o) => offerOption(o, `Vendu par ${o.name}`))
            )
        );
    }
    const picked = confirm && others.find((o) => o.id === confirm);
    if (picked) {
        rows.push(
            row(
                btn(`prj:buy:${picked.id}`, `Payer ${money(picked.price)} de ma poche`, ButtonStyle.Success, {
                    emoji: "✅"
                }),
                btn("prj:refresh", "Annuler")
            )
        );
    }
    if (manager && mine.length) {
        rows.push(
            menu(
                "prj:cancel",
                "↩️ Retirer un de mes lots…",
                mine.map((o) => offerOption(o, "Il revient dans ton stock"))
            )
        );
    }
    return { embed, rows };
}

/* ---------- Semaine ---------- */

function weekTab({ economy, biz }) {
    const ranking = economy.league.ranking();
    const detail = economy.league.detail(biz.id);
    const podium = economy.league.podium();
    const place = ranking.findIndex((r) => r.businessId === biz.id) + 1;
    const sources = Object.entries(SOURCES).map(
        ([id, s]) => `${s.emoji} **${s.name}** ${detail[id]}/${s.max} · ${s.points} points ${s.about}`
    );
    const top = ranking
        .slice(0, 10)
        .map((r, i) => `${MEDALS[i] || `**${i + 1}.**`} **${r.name}** : ${r.points} points`);
    const [first, second, third] = LEAGUE.PRIZE_HOURS;
    const embed = new EmbedBuilder()
        .setTitle("🏁 L'entreprise de la semaine")
        .setColor("Gold")
        .setDescription(
            "Ce qui compte, c'est l'activité, pas la fortune : une petite entreprise peut gagner. " +
                `Les trois premières reçoivent ${first} h, ${second} h et ${third} h de leur revenu passif ` +
                `(à partir de ${LEAGUE.MIN_POINTS} points). Résultat ${ts(weekEnd(weekKey()))}.`
        )
        .addFields(
            { name: "Classement", value: top.join("\n") || "_Personne n'a encore de points._" },
            { name: place ? `Tes points (${place}ᵉ)` : "Tes points", value: sources.join("\n") }
        );
    if (podium.length) embed.setFooter({ text: `Semaine dernière : ${podium.map((p) => p.name).join(", ")}` });
    return { embed, rows: [] };
}

const RENDER = { decision: decisionTab, alliance: allianceTab, trade: tradeTab, week: weekTab };

/* ---------- Actions ---------- */

async function dm(client, id, content) {
    const user = await client.users.fetch(id).catch(() => null);
    await user?.send({ content, allowedMentions: NO_PINGS }).catch(() => {});
}

function choose({ economy, biz, userId }, decisionId, index) {
    const result = economy.decisions.choose(biz.id, userId, decisionId, Number(index));
    return {
        ok: `🎲 ${result.text}`,
        none: "❌ Seuls le patron et son bras droit peuvent décider.",
        done: "❌ La décision du jour est déjà prise.",
        stale: "❌ Cette situation est passée, voici celle du jour.",
        cash: `❌ Il faut ${money(result.needed ?? 0)} au coffre pour ce choix.`
    }[result.status];
}

async function deliver({ client, economy, biz, userId }, amount) {
    const result = economy.alliance.deliver(biz.id, userId, amount === "half" ? 0.5 : 1);
    if (result.payouts) {
        for (const p of result.payouts) {
            const text = `🤝 Contrat commun réussi : **${result.name}** ! ${money(p.amount)} au coffre de **${p.name}**.`;
            if (p.ownerId !== userId) dm(client, p.ownerId, text).catch(() => {});
        }
        return `🎉 Contrat réussi ! ${money(result.payouts.find((p) => p.businessId === biz.id).amount)} au coffre.`;
    }
    return {
        ok: `🚚 ${compact(result.crates ?? 0)} caisses livrées au chantier commun.`,
        none: "❌ Tu ne peux pas livrer pour ce contrat.",
        alone: "❌ Il te faut d'abord un associé.",
        done: "❌ Ce contrat est déjà terminé.",
        full: "❌ Tu as déjà livré tout ce que tu pouvais. Aux autres de jouer !",
        crates: "❌ Aucune caisse en stock."
    }[result.status];
}

function buy({ client, economy, userId }, id) {
    const result = economy.trade.buy(userId, Number(id));
    if (result.status === "ok") {
        const { offer, received, seller, buyer } = result;
        const text = `⚖️ **${buyer.name}** a acheté ${goodLabel(offer.good, offer.units)} : ${money(received)} au coffre de **${seller.name}**.`;
        dm(client, seller.ownerId, text).catch(() => {});
        return `✅ ${goodLabel(offer.good, offer.units)} dans ton stock pour ${money(offer.price)}.`;
    }
    return {
        none: "❌ Seul le patron peut acheter : c'est lui qui paie.",
        gone: "❌ Ce lot n'est plus en vente.",
        own: "❌ C'est ton propre lot.",
        missing: "❌ Il te faut un complexe industriel pour stocker des ressources.",
        space:
            result.offer?.good === CRATE
                ? "❌ Trop de caisses pour ton usine : ton stock ne peut pas dépasser ce qu'elle livre en un jour."
                : "❌ Pas assez de place dans l'entrepôt du complexe.",
        money: `❌ Il te faut ${money(result.offer?.price ?? 0)} en poche.`
    }[result.status];
}

// Renvoie le message à afficher au-dessus du panneau
async function act(context, action, arg, extra, value) {
    const { economy, biz, userId } = context;
    const notManager = "❌ Seuls le patron et son bras droit peuvent faire ça.";
    if (action === "choose") return choose(context, arg, extra);
    if (action === "give") return deliver(context, arg);
    if (action === "buy") return buy(context, arg);
    if (action === "open" || action === "join") {
        const status =
            action === "open"
                ? economy.alliance.open(biz.id, userId)
                : economy.alliance.join(biz.id, userId, Number(value));
        return {
            ok: action === "open" ? "📣 Contrat lancé ! Trouve un associé." : "🤝 Vous voilà associés !",
            none: notManager,
            already: "❌ Ton entreprise a déjà un contrat commun cette semaine.",
            gone: "❌ Ce contrat est complet ou déjà commencé."
        }[status];
    }
    if (action === "leave") {
        const status = economy.alliance.leave(biz.id, userId);
        return {
            ok: "👋 Tu as quitté le contrat commun.",
            none: notManager,
            started: "❌ Trop tard : des caisses ont déjà été livrées."
        }[status];
    }
    if (action === "cancel") {
        const status = economy.trade.cancel(biz.id, userId, Number(value));
        return { ok: "↩️ Lot retiré de la vente.", none: notManager, gone: "❌ Ce lot n'est plus en vente." }[status];
    }
    return "";
}

/* ---------- Panneau ---------- */

// Entreprise du joueur et ce qu'il a le droit de faire ; null s'il n'en a plus
function contextOf(client, userId) {
    const { economy } = client;
    const owned = economy.business.getBusinessByOwner(userId);
    const biz = owned ?? economy.business.getBusiness(economy.business.getEmployment(userId)?.businessId ?? 0);
    if (!biz) return null;
    return { client, economy, userId, biz, owner: Boolean(owned), manager: economy.business.canManage(biz.id, userId) };
}

function renderProjects(context, tab, confirm = null) {
    if (!context) return { content: "❌ Tu ne travailles plus dans une entreprise.", embeds: [], components: [] };
    const { embed, rows } = RENDER[tab]({ ...context, confirm });
    return { embeds: [embed], components: [tabRow(tab), ...rows], allowedMentions: NO_PINGS };
}

async function openProjects(interaction, tab = "decision") {
    const { client, user } = interaction;
    if (!contextOf(client, user.id)) {
        return interaction.reply({
            content: "❌ Il te faut une entreprise ou un emploi. Fonde la tienne avec `/entreprise creer`.",
            flags: EPHEMERAL
        });
    }
    const response = await interaction.reply({
        ...renderProjects(contextOf(client, user.id), tab),
        flags: EPHEMERAL,
        withResponse: true
    });
    const collector = response.resource.message.createMessageComponentCollector({ idle: IDLE });
    collector.on("collect", async (i) => {
        try {
            const [, action, arg, extra] = i.customId.split(":");
            const context = contextOf(client, user.id);
            let notice = "";
            let confirm = null;
            if (action === "tab") tab = arg;
            else if (action === "pick") confirm = Number(i.values[0]);
            else if (context) notice = await act(context, action, arg, extra, i.values?.[0]);
            await i.update({ content: notice, ...renderProjects(contextOf(client, user.id), tab, confirm) });
        } catch (err) {
            console.error("❌ Projets d'entreprise :", err);
            i.reply({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
        }
    });
    collector.on("end", () => interaction.editReply({ components: [] }).catch(() => {}));
}

// /entreprise vendre
function sellGoods(interaction) {
    const context = contextOf(interaction.client, interaction.user.id);
    const reply = (content) => interaction.reply({ content, flags: EPHEMERAL });
    if (!context) return reply("❌ Il te faut une entreprise pour vendre des marchandises.");
    const { options } = interaction;
    const [good, units, price] = [
        options.getString("marchandise"),
        options.getInteger("quantite"),
        options.getInteger("prix")
    ];
    const { economy, biz, userId } = context;
    const { status, range } = economy.trade.sell(biz.id, userId, good, units, price);
    return reply(
        {
            ok:
                `⚖️ ${goodLabel(good, units)} en vente pour **${money(price)}** pendant 48 h. ` +
                `Une fois vendu, ${money(price - tradeTax(price))} iront au coffre.`,
            none: "❌ Seuls le patron et son bras droit peuvent vendre.",
            invalid: "❌ Marchandise ou quantité invalide.",
            price: range && `❌ Pour ce lot, choisis un prix entre ${money(range.min)} et ${money(range.max)}.`,
            full: `❌ Tu as déjà ${TRADE.MAX_OFFERS} lots en vente. Retires-en un dans \`/entreprise projets\`.`,
            stock: "❌ Tu n'en as pas assez en stock."
        }[status]
    );
}

module.exports = { openProjects, renderProjects, contextOf, act, sellGoods };
