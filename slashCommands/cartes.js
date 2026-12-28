const { AttachmentBuilder, ButtonStyle, SlashCommandBuilder, StringSelectMenuBuilder } = require("discord.js");

const { EmbedBuilder } = require("../utils/theme");
const { EPHEMERAL, money } = require("../utils/helpers");
const { btn } = require("../utils/panelUi");
const { cardSheet } = require("../utils/cardRender");
const { forceOf } = require("../utils/cardDuel");
const { startDuel, powerText } = require("../utils/cardDuelPanel");
const { sellCard, showMarket } = require("../utils/cardMarketPanel");
const { indexPage } = require("../utils/cardIndexPanel");
const { playOpening } = require("../utils/cardOpeningPanel");
const { SLOTS, showRanking, setShowcase } = require("../utils/cardRankPanel");
const { MARKET } = require("../utils/db/cardMarket");
const {
    NO_PINGS,
    row,
    cardView,
    cardText,
    fullName,
    quickName,
    showcase,
    familiesText,
    titlesText,
    followClicks
} = require("../utils/cardViews");
const {
    ALL_FAMILIES,
    CARDS,
    EVENT_CHANCE,
    EVENT_FAMILIES,
    FAMILIES,
    FAMILY_REWARD,
    MEMBER_CHANCE,
    PACKS,
    RARITIES,
    UNIQUE_CARD,
    UNIQUE_FAMILIES,
    currentEvent,
    memberOf,
    rarityOf,
    shinyOf
} = require("../utils/collection");

/*
==================================================
/cartes : paquets, album, échanges, éclats et cartes de membres
(marché, combats et vitrine : utils/card*Panel.js)
==================================================
*/

const TRADE_TIME = 10 * 60 * 1000;
const MEMBERS_PER_PAGE = 9;
const INDEX = "index"; // page de l'album qui montre toutes les cartes
const SHOWN_OFF = ["legendaire", "evenement", "membre", "epique"]; // raretés montrées en grand, la plus belle d'abord
const percent = (x) => `${(x * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;

/* ---------- Paquets ---------- */

function oddsText({ odds }) {
    return Object.entries(odds)
        .map(([r, chance]) => `${RARITIES[r].emoji} ${percent(chance)}`)
        .join(" · ");
}

// Annonce de la série limitée, pendant sa fête
function eventText() {
    const event = currentEvent();
    if (!event) return "";
    return `\n\n${event.emoji} **Édition limitée ${event.name}**, ${event.when} : ${percent(EVENT_CHANCE)} de chances d'en avoir une dans chaque paquet. Après, elles ne sortiront plus jamais !`;
}

function shopView(economy, userId) {
    const ready = economy.collection.freeReady(userId);
    const { money: wallet } = economy.getUser(userId);
    const lines = Object.entries(PACKS).map(
        ([id, p]) =>
            `${p.emoji} **${p.name}** : ${p.size} cartes, ${p.price ? money(p.price) : ready ? "gratuit" : "déjà ouvert, reviens demain"}\n└ ${oddsText(PACKS[id])}`
    );
    const embed = new EmbedBuilder()
        .setTitle("🃏 Ouvrir un paquet")
        .setColor("Purple")
        .setDescription(
            `${lines.join("\n")}\n\nChances pour chaque carte. La dernière carte a aussi ${percent(MEMBER_CHANCE)} de chances d'être celle d'un membre du serveur, s'il y en a. Une carte peut aussi être ✨ brillante (${percent(PACKS.gratuit.shiny)}, ${percent(PACKS.premium.shiny)} dans le ${PACKS.premium.name}).${eventText()}`
        )
        .setFooter({ text: `En poche : ${money(wallet)}` });
    const buttons = Object.entries(PACKS).map(([id, p]) =>
        btn(`cards:open:${id}`, p.price ? `${p.name} · ${money(p.price)}` : p.name, ButtonStyle.Primary, {
            emoji: p.emoji,
            disabled: p.price ? wallet < p.price : !ready
        })
    );
    return { embeds: [embed], files: [], components: [row(...buttons)] };
}

// show(vue) : remplace le message pour y jouer l'animation ; sans lui, on passe droit au résultat
async function openPack(client, userId, pack, guildId, show = null) {
    const { economy } = client;
    const result = economy.collection.open(userId, pack, guildId);
    const shop = shopView(economy, userId);
    if (result.status !== "ok") {
        const content = {
            money: `❌ Il te faut ${money(PACKS[pack].price)} en poche.`,
            wait: "❌ Tu as déjà ouvert ton paquet du jour. Reviens demain !"
        }[result.status];
        return { content, ...shop };
    }
    const views = await Promise.all(
        result.cards.map(async ({ id, fresh }) => ({ ...(await cardView(client, id)), fresh }))
    );
    const [opened] = await Promise.all([
        openedView(client, userId, pack, result, views),
        show && playOpening(show, pack, views)
    ]);
    return { ...opened, components: shop.components };
}

async function openedView(client, userId, pack, result, views) {
    const { economy } = client;
    const lines = await Promise.all(
        result.cards.map(async ({ id, fresh }) => `${await cardText(client, id)}${fresh ? " · nouvelle !" : ""}`)
    );
    const embed = new EmbedBuilder()
        .setTitle(`${PACKS[pack].emoji} ${PACKS[pack].name}`)
        .setColor("Purple")
        .setDescription(lines.join("\n") + familiesText(result.families) + titlesText(economy, userId))
        .setImage("attachment://paquet.png")
        .setFooter({ text: `${economy.collection.countDistinct(userId)}/${CARDS.length} cartes dans ton album` });
    const embeds = [embed];
    const files = [new AttachmentBuilder(await cardSheet(views), { name: "paquet.png" })];
    // La plus belle carte du paquet est montrée en grand
    const best =
        views.find((v) => v.shiny) ?? SHOWN_OFF.map((rarity) => views.find((v) => v.rarity === rarity)).find(Boolean);
    if (best) {
        const star = await showcase(best, "vedette");
        const { name, color } = RARITIES[best.rarity];
        embeds.push(
            new EmbedBuilder()
                .setTitle(`✨ ${best.shiny ? "Carte brillante" : name} !`)
                .setColor(color)
                .setImage(`attachment://${star.name}`)
        );
        files.push(star);
    }
    return { content: "", embeds, files };
}

/* ---------- Album ---------- */

// Pages du menu : les familles, puis les séries limitées en cours ou déjà commencées
function albumFamilies(bases) {
    const events = Object.entries(EVENT_FAMILIES).filter(
        ([, f]) => f === currentEvent() || f.cards.some(([id]) => bases.has(id))
    );
    const unique = Object.entries(UNIQUE_FAMILIES).filter(([, f]) => f.cards.some(([id]) => bases.has(id)));
    return [...Object.entries(FAMILIES), ...events, ...unique];
}

// Menu de l'album : l'index, chaque famille, puis les cartes de membres
function pageMenu(families, bases, memberPages, page) {
    const have = (family) => family.cards.filter(([id]) => bases.has(id)).length;
    const options = [
        { label: "Toutes les cartes", emoji: "🗂️", value: INDEX },
        ...families.map(([value, f]) => ({
            label: f.name,
            description: `${have(f)}/${f.cards.length} cartes`,
            emoji: f.emoji,
            value
        }))
    ];
    const room = 25 - options.length;
    for (let i = 0; i < Math.min(memberPages, room); i++) {
        options.push({ label: memberPages > 1 ? `Membres (${i + 1})` : "Membres", emoji: "👤", value: `membres-${i}` });
    }
    return row(
        new StringSelectMenuBuilder()
            .setCustomId("cards:page")
            .addOptions(options.map((o) => ({ ...o, default: o.value === page })))
    );
}

async function albumPage(client, owner, page) {
    const { collection } = client.economy;
    const owned = collection.cardsOf(owner.id);
    const bases = collection.basesOf(owner.id);
    const members = [...owned.keys()].filter(memberOf);
    const families = albumFamilies(bases);
    const menu = pageMenu(families, bases, Math.ceil(members.length / MEMBERS_PER_PAGE), page);
    if (page === INDEX) {
        return { ...(await indexPage(client.economy, owner, families)), components: [menu], allowedMentions: NO_PINGS };
    }
    const number = page.startsWith("membres") ? Number(page.split("-")[1]) : null;
    const ids =
        number === null
            ? ALL_FAMILIES[page].cards.map(([id]) => (owned.has(shinyOf(id)) ? shinyOf(id) : id))
            : members.slice(number * MEMBERS_PER_PAGE, (number + 1) * MEMBERS_PER_PAGE);
    const views = await Promise.all(
        ids.map(async (id) => ({
            ...(await cardView(client, id)),
            amount: owned.get(id) ?? 0,
            missing: !owned.has(id)
        }))
    );
    const total = collection.countDistinct(owner.id);
    const { shiny } = collection.specials(owner.id);
    const title = number === null ? `${ALL_FAMILIES[page].emoji} ${ALL_FAMILIES[page].name}` : "👤 Cartes de membres";
    const embed = new EmbedBuilder()
        .setTitle(`${title} — album de ${owner.globalName || owner.username}`)
        .setColor("Purple")
        .setDescription(
            `**${total}/${CARDS.length}** cartes · **${members.length}** carte(s) de membres · **${shiny}** brillante(s) · ✨ **${collection.dust(owner.id)}** éclats\n` +
                `Trouver toute une famille rapporte ${money(FAMILY_REWARD.money)} et ${FAMILY_REWARD.xp} XP, une seule fois. Les cartes échangées ou achetées ne comptent pas pour cette prime.`
        )
        .setImage("attachment://album.png");
    const image = new AttachmentBuilder(await cardSheet(views, 3), { name: "album.png" });
    return { embeds: [embed], files: [image], components: [menu], allowedMentions: NO_PINGS };
}

/* ---------- Commandes ---------- */

// Les membres partis sans que le bot le voie (il était éteint, par exemple) sortent des paquets
async function forgetGone(guild, collection) {
    const ids = guild ? collection.members(guild.id) : [];
    for (let i = 0; i < ids.length; i += 100) {
        const part = ids.slice(i, i + 100);
        const here = await guild.members.fetch({ user: part });
        part.filter((id) => !here.has(id)).forEach((id) => collection.removeMember(id, guild.id));
    }
}

async function showShop(interaction) {
    const { client, user, guild, guildId } = interaction;
    forgetGone(guild, client.economy.collection).catch((err) => console.error("❌ Cartes de membres :", err.message));
    await interaction.reply({ ...shopView(client.economy, user.id), allowedMentions: NO_PINGS });
    await followClicks(interaction, (i) =>
        openPack(client, user.id, i.customId.split(":")[2], guildId, (view) =>
            i.editReply({ attachments: [], ...view })
        )
    );
}

async function showAlbum(interaction, page = Object.keys(FAMILIES)[0]) {
    const owner = interaction.options.getUser("joueur") ?? interaction.user;
    await interaction.deferReply();
    await interaction.editReply(await albumPage(interaction.client, owner, page));
    await followClicks(interaction, (i) => albumPage(interaction.client, owner, i.values[0]));
}

async function showCard(interaction) {
    const { client, user, options } = interaction;
    const id = options.getString("carte");
    const amount = client.economy.collection.cardsOf(user.id).get(id);
    if (!amount) return interaction.reply({ content: "❌ Choisis une de tes cartes dans la liste.", flags: EPHEMERAL });
    await interaction.deferReply();
    const card = await cardView(client, id);
    const image = await showcase(card, "carte");
    const embed = new EmbedBuilder()
        .setTitle(`${card.emoji ?? "👤"} ${fullName(card)}`)
        .setColor(RARITIES[card.rarity].color)
        .setDescription(
            `${RARITIES[card.rarity].emoji} ${RARITIES[card.rarity].name} · ${user} en a **${amount}**\n` +
                `⚔️ Force **${forceOf(id)}** · ${powerText(id)}`
        )
        .setImage(`attachment://${image.name}`);
    return interaction.editReply({ embeds: [embed], files: [image], allowedMentions: NO_PINGS });
}

function recycle(interaction) {
    const { economy } = interaction.client;
    const { count, dust } = economy.collection.recycle(interaction.user.id);
    const total = economy.collection.dust(interaction.user.id);
    return interaction.reply({
        content: count
            ? `♻️ ${count} double(s) recyclé(s) : **+${dust}** ✨. Tu as **${total}** éclats, à utiliser avec \`/cartes fabriquer\`.`
            : `Tu n'as aucun double. Tu as **${total}** ✨ éclats.`,
        flags: EPHEMERAL
    });
}

async function craft(interaction) {
    const { client, user } = interaction;
    const { economy } = client;
    const id = interaction.options.getString("carte");
    const result = economy.collection.craft(user.id, id);
    if (result.status !== "ok") {
        const content = {
            invalid: "❌ Choisis une carte dans la liste.",
            owned: "❌ Tu as déjà cette carte.",
            dust: `❌ Il te faut ${result.needed} ✨ éclats, tu en as ${economy.collection.dust(user.id)}. Recycle tes doubles avec \`/cartes recycler\`.`
        }[result.status];
        return interaction.reply({ content, flags: EPHEMERAL });
    }
    await interaction.deferReply();
    const image = await showcase(await cardView(client, id), "carte");
    return interaction.editReply({
        content:
            `🔨 ${user} fabrique ${await cardText(client, id)} !` +
            familiesText(result.families) +
            titlesText(economy, user.id),
        files: [image],
        allowedMentions: NO_PINGS
    });
}

/* ---------- Échange ---------- */

async function offerTrade(interaction) {
    const { client, user, options } = interaction;
    const { collection } = client.economy;
    const other = options.getUser("joueur");
    const [mine, theirs] = [options.getString("donne"), options.getString("recoit")];
    const fail = (content) => interaction.reply({ content, flags: EPHEMERAL, allowedMentions: NO_PINGS });
    if (other.bot || other.id === user.id) return fail("❌ Choisis un autre joueur.");
    if (mine === theirs) return fail("❌ C'est la même carte des deux côtés.");
    if ([mine, theirs].includes(UNIQUE_CARD)) return fail("❌ Cette carte ne s'échange pas.");
    if (!collection.cardsOf(user.id).has(mine))
        return fail("❌ Tu n'as pas la carte que tu donnes : choisis-la dans la liste.");
    if (!collection.cardsOf(other.id).has(theirs)) {
        return fail(`❌ ${other} n'a pas cette carte : choisis-la dans la liste.`);
    }
    await interaction.deferReply();
    const give = { ...(await cardView(client, mine)), amount: 1 };
    const get = { ...(await cardView(client, theirs)), amount: 1 };
    const [giveText, getText] = [await cardText(client, mine), await cardText(client, theirs)];
    const offer = `${user} donne ${giveText}\n${other} donne ${getText}`;
    const embed = (title, color, text) =>
        new EmbedBuilder().setTitle(title).setColor(color).setDescription(text).setImage("attachment://echange.png");
    const message = await interaction.editReply({
        content: `${other}, ${user} te propose un échange !`,
        embeds: [embed("🔁 Échange de cartes", "Purple", `${offer}\n\nL'offre dure 10 minutes.`)],
        files: [new AttachmentBuilder(await cardSheet([give, get]), { name: "echange.png" })],
        components: [
            row(
                btn("cards:yes", "Accepter", ButtonStyle.Success, { emoji: "✅" }),
                btn("cards:no", "Refuser", ButtonStyle.Danger, { emoji: "✖️" })
            )
        ],
        allowedMentions: { users: [other.id] }
    });
    // Modifier une réponse ne prévient personne : il faut un nouveau message
    interaction
        .followUp({
            content: `🔔 ${other}, un échange t'attend juste au-dessus.`,
            allowedMentions: { users: [other.id] }
        })
        .catch(() => {});
    const click = await waitAnswer(message, user.id, other.id);
    const close = (title, color, text) =>
        interaction.editReply({
            content: "",
            embeds: [embed(title, color, text)],
            components: [],
            allowedMentions: NO_PINGS
        });
    if (!click) return close("🔁 Échange expiré", "Grey", offer);
    await click.deferUpdate();
    if (click.customId === "cards:no")
        return close("🔁 Échange annulé", "Red", `${offer}\n\nAnnulé par ${click.user}.`);
    const { status } = collection.swap(user.id, other.id, mine, theirs);
    if (status !== "ok") {
        return close("🔁 Échange impossible", "Red", `${offer}\n\nL'un de vous n'a plus sa carte.`);
    }
    const news = [user, other]
        .map((u) => titlesText(client.economy, u.id))
        .map((text, i) => text && `\n${[user, other][i]}${text}`)
        .join("");
    return close("🔁 Échange réussi", "Green", offer + news);
}

// Le joueur visé accepte ou refuse ; celui qui propose peut seulement annuler
async function waitAnswer(message, fromId, toId) {
    const filter = (i) => {
        if (i.user.id === toId || (i.user.id === fromId && i.customId === "cards:no")) return true;
        i.reply({ content: "❌ Cet échange n'est pas pour toi.", flags: EPHEMERAL }).catch(() => {});
        return false;
    };
    return message.awaitMessageComponent({ filter, time: TRADE_TIME }).catch(() => null);
}

/* ---------- Carte de membre ---------- */

function setMyCard(interaction) {
    const { client, user, guildId } = interaction;
    if (!guildId) return interaction.reply({ content: "❌ À faire sur un serveur.", flags: EPHEMERAL });
    const { collection } = client.economy;
    const wanted = interaction.options.getBoolean("active");
    if (wanted) collection.addMember(guildId, user.id);
    else collection.removeMember(user.id); // sur tous les serveurs, même ceux qu'il a quittés
    const owners = collection.ownersOf(user.id);
    return interaction.reply({
        content: wanted
            ? "🟢 Ta carte existe ! Ton pseudo et ta photo de profil peuvent maintenant sortir des paquets de ce serveur. " +
              `Elle est déjà dans ${owners} album(s). Pour l'arrêter : \`/cartes ma-carte active:Non\`.`
            : "⚪ Ta carte ne sortira plus des paquets, sur aucun serveur. " +
              "Dans les albums, ton nom et ta photo ne sont plus montrés.",
        flags: EPHEMERAL
    });
}

/* ---------- Suggestions ---------- */

async function choicesFor(interaction, focused) {
    const { client, user, options } = interaction;
    const { collection } = client.economy;
    if (focused.name === "carte" && options.getSubcommand() === "fabriquer") {
        const owned = collection.basesOf(user.id);
        return CARDS.filter((c) => !owned.has(c.id)).map((c) => ({
            name: `${c.emoji} ${c.name} · ${RARITIES[c.rarity].name} · ${RARITIES[c.rarity].craft} éclats`,
            value: c.id
        }));
    }
    const ownerId = focused.name === "recoit" ? options.get("joueur")?.value : user.id;
    if (!ownerId) return [];
    return [...collection.cardsOf(ownerId)].map(([id, amount]) => ({
        name: `${quickName(client, id)} · ${RARITIES[rarityOf(id)].name} ×${amount}`.slice(0, 100),
        value: id
    }));
}

module.exports = {
    albumPage, // pour les tests
    forgetGone,
    openPack,
    data: new SlashCommandBuilder()
        .setName("cartes")
        .setDescription("Cartes à collectionner : paquets, album et échanges")
        .addSubcommand((s) => s.setName("ouvrir").setDescription("Ouvrir un paquet (un gratuit par jour)"))
        .addSubcommand((s) =>
            s
                .setName("album")
                .setDescription("Voir un album")
                .addUserOption((o) => o.setName("joueur").setDescription("L'album de qui ? (toi par défaut)"))
        )
        .addSubcommand((s) =>
            s
                .setName("index")
                .setDescription("Toutes les cartes sur une image, avec celles qui manquent")
                .addUserOption((o) => o.setName("joueur").setDescription("L'index de qui ? (toi par défaut)"))
        )
        .addSubcommand((s) =>
            s
                .setName("voir")
                .setDescription("Montrer une de tes cartes en grand, avec ses reflets animés")
                .addStringOption((o) =>
                    o.setName("carte").setDescription("La carte à montrer").setRequired(true).setAutocomplete(true)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("echanger")
                .setDescription("Proposer une carte contre une autre")
                .addUserOption((o) => o.setName("joueur").setDescription("Avec qui ?").setRequired(true))
                .addStringOption((o) =>
                    o.setName("donne").setDescription("La carte que tu donnes").setRequired(true).setAutocomplete(true)
                )
                .addStringOption((o) =>
                    o.setName("recoit").setDescription("La carte que tu veux").setRequired(true).setAutocomplete(true)
                )
        )
        .addSubcommand((s) => s.setName("recycler").setDescription("Changer tous tes doubles en éclats"))
        .addSubcommand((s) =>
            s
                .setName("fabriquer")
                .setDescription("Fabriquer une carte qui te manque avec tes éclats")
                .addStringOption((o) =>
                    o.setName("carte").setDescription("La carte voulue").setRequired(true).setAutocomplete(true)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("ma-carte")
                .setDescription("Avoir (ou non) ta propre carte dans les paquets de ce serveur")
                .addBooleanOption((o) =>
                    o
                        .setName("active")
                        .setDescription("Montrer ton pseudo et ta photo sur une carte ?")
                        .setRequired(true)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("combat")
                .setDescription("Combattre avec 3 de tes cartes")
                .addUserOption((o) => o.setName("adversaire").setDescription("Contre qui ? (le bot par défaut)"))
                .addIntegerOption((o) =>
                    o
                        .setName("mise")
                        .setDescription("Somme misée par chacun")
                        .setMinValue(1)
                        .setMaxValue(MARKET.MAX_PRICE)
                )
        )
        .addSubcommand((s) =>
            s
                .setName("vendre")
                .setDescription("Mettre une carte en vente au marché")
                .addStringOption((o) =>
                    o.setName("carte").setDescription("La carte à vendre").setRequired(true).setAutocomplete(true)
                )
                .addIntegerOption((o) =>
                    o
                        .setName("prix")
                        .setDescription("Ton prix")
                        .setRequired(true)
                        .setMinValue(MARKET.MIN_PRICE)
                        .setMaxValue(MARKET.MAX_PRICE)
                )
        )
        .addSubcommand((s) => s.setName("marche").setDescription("Acheter une carte, ou retirer une des tiennes"))
        .addSubcommand((s) => s.setName("classement").setDescription("Les meilleurs collectionneurs"))
        .addSubcommand((s) => {
            s.setName("vitrine").setDescription("Choisir jusqu'à 3 cartes à montrer sur ton /profil");
            SLOTS.forEach((slot, i) =>
                s.addStringOption((o) =>
                    o
                        .setName(slot)
                        .setDescription(`Carte n° ${i + 1}`)
                        .setAutocomplete(true)
                )
            );
            return s;
        }),

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused(true);
        const query = focused.value.toLowerCase();
        const choices = await choicesFor(interaction, focused);
        return interaction.respond(choices.filter((c) => c.name.toLowerCase().includes(query)).slice(0, 25));
    },

    async execute(interaction) {
        const actions = {
            ...{
                ouvrir: showShop,
                album: (i) => showAlbum(i),
                index: (i) => showAlbum(i, INDEX),
                voir: showCard,
                echanger: offerTrade
            },
            ...{ recycler: recycle, fabriquer: craft, "ma-carte": setMyCard },
            ...{ combat: startDuel, vendre: sellCard, marche: showMarket },
            ...{ classement: showRanking, vitrine: setShowcase }
        };
        return actions[interaction.options.getSubcommand()](interaction);
    }
};
