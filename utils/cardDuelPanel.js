const { AttachmentBuilder, ButtonStyle, StringSelectMenuBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money, shuffle } = require("./helpers");
const { btn } = require("./panelUi");
const { cardSheet } = require("./cardRender");
const { ALL_FAMILIES, CARDS, baseOf, isShiny } = require("./collection");
const { TEAM, BEATS, POWERS, fight, forceOf, powerOf } = require("./cardDuel");
const { NO_PINGS, row, cardView, cardText, quickName, titlesText } = require("./cardViews");
const { setupMatch, recordResult, unlockPlayers } = require("./games/session");

/*
==================================================
/cartes combat
L'adversaire accepte, chacun choisit ses 3 cartes en secret, puis tout se joue
d'un coup. La mise n'est prise qu'à ce moment-là : si l'un ne choisit pas ou
n'a plus l'argent, personne ne perd rien.
==================================================
*/

const PICK_TIME = 5 * 60 * 1000;
const PER_MENU = 25;

const RULES =
    `Choisis **${TEAM} cartes, dans l'ordre** : la 1re affronte sa 1re, et ainsi de suite.\n` +
    `Avantage de famille, **+3** : ${Object.entries(BEATS)
        .map(([from, { family }]) => `${ALL_FAMILIES[from].emoji} bat ${ALL_FAMILIES[family].emoji}`)
        .join(" · ")}`;

const powerText = (id) => {
    const { emoji, name, text } = POWERS[powerOf(id)];
    return `${emoji} ${name} : ${text}`;
};

// Une seule version de chaque carte (la brillante si on l'a), les plus fortes d'abord
function fighters(economy, userId) {
    const best = new Map();
    for (const id of economy.collection.cardsOf(userId).keys()) {
        if (!best.has(baseOf(id)) || isShiny(id)) best.set(baseOf(id), id);
    }
    return [...best.values()].sort((a, b) => forceOf(b) - forceOf(a));
}

/* ---------- Choix de l'équipe (message privé au joueur) ---------- */

function pickerView(client, cards, team, page) {
    const left = cards.filter((id) => !team.includes(id));
    const pages = Math.ceil(left.length / PER_MENU);
    const at = Math.min(page, pages - 1);
    const chosen = team.map((id, i) => `**${i + 1}.** ${quickName(client, id)} (force ${forceOf(id)})`).join("\n");
    const select = new StringSelectMenuBuilder()
        .setCustomId("team:add")
        .setPlaceholder(`Carte ${team.length + 1} sur ${TEAM}`)
        .addOptions(
            left.slice(at * PER_MENU, (at + 1) * PER_MENU).map((id) => ({
                label: `${forceOf(id)} · ${quickName(client, id)}`.slice(0, 100),
                description: powerText(id).slice(0, 100),
                value: id
            }))
        );
    const buttons = [btn("team:clear", "Recommencer", ButtonStyle.Secondary, { disabled: !team.length })];
    if (pages > 1) buttons.push(btn("team:more", `Autres cartes (${at + 1}/${pages})`, ButtonStyle.Secondary));
    return { content: `${RULES}\n\n${chosen || "Aucune carte choisie."}`, components: [row(select), row(...buttons)] };
}

async function openPicker(client, click, cards, onTeam) {
    let [team, page] = [[], 0];
    const reply = await click.reply({ ...pickerView(client, cards, team, page), flags: EPHEMERAL, withResponse: true });
    const collector = reply.resource.message.createMessageComponentCollector({ time: PICK_TIME });
    collector.on("collect", async (i) => {
        try {
            if (i.customId === "team:clear") [team, page] = [[], 0];
            else if (i.customId === "team:more") page = (page + 1) % Math.ceil((cards.length - team.length) / PER_MENU);
            else if (cards.includes(i.values[0]) && !team.includes(i.values[0])) team = [...team, i.values[0]];
            if (team.length < TEAM) return await i.update(pickerView(client, cards, team, page));
            collector.stop("ready");
            const names = team.map((id) => quickName(client, id)).join(" → ");
            await i.update({ content: `✅ Ton équipe : ${names}`, components: [] });
            await onTeam(team);
        } catch (err) {
            console.error("❌ Combat de cartes :", err);
        }
    });
}

/* ---------- Résultat ---------- */

function sideText(names, { id, parts, total }) {
    const detail = parts.map((p, i) => (i ? `+${p.points} ${p.label}` : p.points)).join(" ");
    return `${names.get(id)} **${total}** (${detail})`;
}

async function resultView(client, players, teams, result, stake) {
    const names = new Map(await Promise.all(teams.flat().map(async (id) => [id, await cardText(client, id)])));
    const lines = result.rounds.map(({ sides, winner }, i) => {
        const end = winner === null ? "égalité" : `point pour **${players[winner].name}**`;
        return `**Manche ${i + 1}** : ${end}\n${sideText(names, sides[0])}\n${sideText(names, sides[1])}`;
    });
    const { winner, score, totals } = result;
    const tie = score[0] === score[1] && winner !== null ? `, au total des points ${totals[0]}-${totals[1]}` : "";
    const end =
        winner === null
            ? "🤝 **Match nul**, chacun garde sa mise."
            : `🏆 **${players[winner].name} gagne ${Math.max(...score)}-${Math.min(...score)}**${tie}${stake ? ` et remporte **${money(stake)}**` : ""} !`;
    const views = await Promise.all(
        teams.flatMap((team, s) =>
            team.map(async (id, i) => {
                const won = result.rounds[i].winner;
                return {
                    ...(await cardView(client, id)),
                    dim: won === 1 - s,
                    tag: {
                        text: String(result.rounds[i].sides[s].total),
                        color: won === s ? "#1f8f5f" : won === null ? "#667085" : "#c92a2a"
                    }
                };
            })
        )
    );
    const titles = winner !== null && !players[winner].isBot ? titlesText(client.economy, players[winner].id) : "";
    const embed = new EmbedBuilder()
        .setTitle(`⚔️ ${players[0].name} contre ${players[1].name}`)
        .setColor("Gold")
        .setDescription(`${lines.join("\n\n")}\n\n${end}${titles}`)
        .setImage("attachment://combat.png")
        .setFooter({ text: `En haut : ${players[0].name} · en bas : ${players[1].name}` });
    const files = [new AttachmentBuilder(await cardSheet(views), { name: "combat.png" })];
    return { content: "", embeds: [embed], files, components: [], allowedMentions: NO_PINGS };
}

// Joue et règle la mise en une fois. { result } ou { problem }
function settle(economy, players, teams, stake, random = Math.random) {
    return economy.db.transaction(() => {
        for (const [s, p] of players.entries()) {
            if (p.isBot) continue;
            const owned = economy.collection.cardsOf(p.id);
            if (!teams[s].every((id) => owned.has(id))) return { problem: `${p.name} n'a plus toutes ses cartes` };
            if (economy.getUser(p.id).money < stake) return { problem: `${p.name} n'a plus la mise en poche` };
        }
        const result = fight(teams, random);
        if (stake && result.winner !== null) {
            economy.takeMoney(players[1 - result.winner].id, stake);
            economy.addMoney(players[result.winner].id, stake);
        }
        return { result };
    })();
}

/* ---------- Déroulement ---------- */

function waitingView(players, teams, stake) {
    const state = players.map((p, i) => `${teams[i] ? "✅" : "⏳"} ${p.mention}`).join("\n");
    const embed = new EmbedBuilder()
        .setTitle("⚔️ Combat de cartes")
        .setColor("Purple")
        .setDescription(`${RULES}\n\n${state}${stake ? `\n\nMise : **${money(stake)}** chacun` : ""}`);
    return {
        embeds: [embed],
        components: [row(btn("duel:pick", "Choisir mes cartes", ButtonStyle.Primary, { emoji: "🃏" }))]
    };
}

// Vérifie avant d'inviter ; renvoie le texte d'erreur
function refusal(economy, user, other, stake) {
    if (fighters(economy, user.id).length < TEAM) return `Il te faut ${TEAM} cartes différentes. Ouvre un paquet !`;
    if (!other || other.bot) return stake ? "On ne mise pas contre le bot : choisis un adversaire." : null;
    if (fighters(economy, other.id).length < TEAM)
        return `${other.username} n'a pas encore ${TEAM} cartes différentes.`;
    if (economy.getUser(user.id).money < stake) return "Tu n'as pas cette somme en poche.";
    if (economy.getUser(other.id).money < stake) return `${other.username} n'a pas cette somme en poche.`;
    return null;
}

async function startDuel(interaction) {
    const { client, user, options } = interaction;
    const { economy } = client;
    const stake = options.getInteger("mise") ?? 0;
    const problem = refusal(economy, user, options.getUser("adversaire"), stake);
    if (problem) return interaction.reply({ content: `❌ ${problem}`, flags: EPHEMERAL });
    const game = stake ? `Combat de cartes, mise de ${money(stake)}` : "Combat de cartes";
    const match = await setupMatch(interaction, { game });
    if (!match) return;
    const { players, vsBot } = match;
    const teams = players.map((p) => (p.isBot ? shuffle(CARDS.map((c) => c.id)).slice(0, TEAM) : null));
    const humans = players.filter((p) => !p.isBot).map((p) => p.id);
    const message = await match.respond(waitingView(players, teams, stake)).catch((err) => {
        unlockPlayers(humans); // sinon ils resteraient « en partie »
        throw err;
    });
    const collector = message.createMessageComponentCollector({ time: PICK_TIME });
    let over = false;

    const cancel = async (why) => {
        over = true;
        unlockPlayers(humans);
        await message
            .edit({ content: `⌛ Combat annulé : ${why}. Personne ne perd rien.`, embeds: [], components: [] })
            .catch(() => {});
    };
    const onTeam = async (index, team) => {
        if (over) return;
        teams[index] = team;
        if (!teams.every(Boolean)) return message.edit(waitingView(players, teams, stake));
        over = true;
        collector.stop("ready");
        const { result, problem: why } = settle(economy, players, teams, stake);
        if (why) return cancel(why);
        recordResult(economy, "cartes", {
            ...{ players: players.filter((p) => !p.isBot), vsBot },
            state: { result: { winner: humanWinner(players, result.winner) } }
        });
        await message.edit(await resultView(client, players, teams, result, stake));
    };

    collector.on("collect", async (click) => {
        try {
            const index = players.findIndex((p) => p.id === click.user.id && !p.isBot);
            if (index < 0) return await click.reply({ content: "❌ Ce combat n'est pas le tien.", flags: EPHEMERAL });
            if (teams[index]) return await click.reply({ content: "✅ Ton équipe est prête.", flags: EPHEMERAL });
            const cards = fighters(economy, click.user.id);
            if (cards.length < TEAM) {
                // Cartes vendues ou échangées depuis l'invitation
                await click.reply({ content: `❌ Tu n'as plus ${TEAM} cartes différentes.`, flags: EPHEMERAL });
                await cancel(`${players[index].name} n'a plus assez de cartes`);
                return collector.stop("cancel");
            }
            await openPicker(client, click, cards, (team) => onTeam(index, team));
        } catch (err) {
            console.error("❌ Combat de cartes :", err);
        }
    });
    collector.on("end", () => {
        if (!over) cancel("une équipe n'a pas été choisie à temps");
    });
}

// recordResult reçoit seulement les humains : place du gagnant parmi eux
function humanWinner(players, winner) {
    if (winner === null) return null;
    const humans = players.filter((p) => !p.isBot);
    const place = humans.indexOf(players[winner]);
    return place < 0 ? humans.length : place; // le bot a gagné : aucun humain ne correspond
}

module.exports = { startDuel, settle, fighters, resultView, refusal, powerText };
