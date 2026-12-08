const { ActionRowBuilder, ButtonBuilder, ButtonStyle, Events, PermissionFlagsBits } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money, shuffle } = require("./helpers");
const { gameEvents } = require("./games/events");
const { syncTitles, newTitlesText } = require("./titles");

/*
==================================================
TOURNOIS À ÉLIMINATION DIRECTE
- Un organisateur crée le tournoi (jeu, mise, places, bonus)
- Les joueurs s'inscrivent en payant la mise : tout va dans la cagnotte
- Tableau tiré au sort, les places vides deviennent des exemptions
- Chaque match se joue avec la commande normale du jeu
  (ex. /puissance4 adversaire:@x) : le résultat est détecté tout seul
- Match nul : on rejoue
- Gains : 60 % au vainqueur, 25 % au finaliste, 15 % partagés
  entre les demi-finalistes (un joueur qui a déclaré forfait ne
  touche rien : sa part va au vainqueur)
==================================================
*/

const GAMES = {
    echecs: { label: "♟️ Échecs", command: "echecs" },
    dames: { label: "⚪ Dames", command: "dames" },
    puissance4: { label: "🔴 Puissance 4", command: "puissance4" },
    morpion: { label: "❌ Morpion", command: "morpion" },
    bataillenavale: { label: "🚢 Bataille navale", command: "bataillenavale" },
    pfc: { label: "✂️ Pierre-feuille-ciseaux", command: "pfc" }
};

const SIZES = [4, 8, 16];
const MIN_PLAYERS = 3;
const MAX_FEE = 10_000_000;
const MAX_BONUS = 100_000_000;
const SHARES = { champion: 0.6, finalist: 0.25, semis: 0.15 };

const BYE = "__bye__";

/*
---------- Tableau (fonctions pures) ----------
bracket = { rounds: [[{ a, b, winner }]], withdrawn: [userId] }
a / b : userId, BYE (exemption) ou null (pas encore connu)
*/

function seededShuffle(list, rng) {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

const nextPow2 = (n) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));

function buildBracket(ids, rng = null) {
    const players = rng ? seededShuffle(ids, rng) : shuffle(ids);
    const size = nextPow2(players.length);
    let byes = size - players.length;
    const first = [];
    for (let i = 0; i < size / 2; i++) {
        const a = players.shift();
        const b = byes-- > 0 ? BYE : players.shift();
        first.push({ a, b, winner: null });
    }
    // Répartir les exemptions entre les deux moitiés du tableau
    const withBye = first.filter((m) => m.b === BYE);
    const full = first.filter((m) => m.b !== BYE);
    const ordered = [];
    while (withBye.length || full.length) {
        if (withBye.length) ordered.push(withBye.shift());
        if (full.length) ordered.push(full.shift());
    }
    const rounds = [ordered];
    for (let n = size / 4; n >= 1; n /= 2) {
        rounds.push(Array.from({ length: n }, () => ({ a: null, b: null, winner: null })));
    }
    const bracket = { rounds, withdrawn: [] };
    resolve(bracket);
    return bracket;
}

const isPlayer = (id) => Boolean(id) && id !== BYE;

// Fait avancer les exemptions et les forfaits, propage les vainqueurs
function resolve(bracket) {
    const out = new Set(bracket.withdrawn || []);
    const { rounds } = bracket;
    for (let r = 0; r < rounds.length; r++) {
        rounds[r].forEach((m, i) => {
            if (!m.winner && m.a && m.b) {
                if (m.b === BYE) m.winner = m.a;
                else if (m.a === BYE) m.winner = m.b;
                else if (out.has(m.a) && !out.has(m.b)) m.winner = m.b;
                else if (out.has(m.b) && !out.has(m.a)) m.winner = m.a;
                else if (out.has(m.a) && out.has(m.b)) m.winner = m.a; // les deux ont abandonné
            }
            const next = rounds[r + 1]?.[Math.floor(i / 2)];
            if (next && m.winner) next[i % 2 === 0 ? "a" : "b"] = m.winner;
        });
    }
    return bracket;
}

// Match à jouer entre ces deux joueurs (dans n'importe quel ordre), ou null
function findPending(bracket, x, y) {
    for (let r = 0; r < bracket.rounds.length; r++) {
        for (let i = 0; i < bracket.rounds[r].length; i++) {
            const m = bracket.rounds[r][i];
            if (m.winner || !isPlayer(m.a) || !isPlayer(m.b)) continue;
            if ((m.a === x && m.b === y) || (m.a === y && m.b === x)) return { round: r, index: i, match: m };
        }
    }
    return null;
}

// Match en cours (ou en attente d'adversaire) d'un joueur encore en lice, ou null
function currentMatch(bracket, userId) {
    for (let r = 0; r < bracket.rounds.length; r++) {
        for (let i = 0; i < bracket.rounds[r].length; i++) {
            const m = bracket.rounds[r][i];
            if (!m.winner && (m.a === userId || m.b === userId)) return { round: r, index: i, match: m };
        }
    }
    return null;
}

function applyResult(bracket, winnerId, loserId) {
    const found = findPending(bracket, winnerId, loserId);
    if (!found) return false;
    found.match.winner = winnerId;
    resolve(bracket);
    return true;
}

function withdraw(bracket, userId) {
    bracket.withdrawn = [...new Set([...(bracket.withdrawn || []), userId])];
    resolve(bracket);
}

const finalMatch = (bracket) => bracket.rounds[bracket.rounds.length - 1][0];
const championOf = (bracket) => finalMatch(bracket).winner || null;

// Matchs dont les deux joueurs sont connus et qui restent à jouer
function playableMatches(bracket) {
    return bracket.rounds.flat().filter((m) => !m.winner && isPlayer(m.a) && isPlayer(m.b));
}

function placements(bracket) {
    const final = finalMatch(bracket);
    const champion = final.winner || null;
    const finalist = champion ? (final.a === champion ? final.b : final.a) : null;
    const semiRound = bracket.rounds.length >= 2 ? bracket.rounds[bracket.rounds.length - 2] : [];
    const semis = semiRound
        .map((m) => (m.winner === m.a ? m.b : m.a))
        .filter((id) => isPlayer(id) && id !== champion && id !== finalist);
    return { champion, finalist: isPlayer(finalist) ? finalist : null, semis };
}

// { userId: montant } ; le reste (arrondis, parts sans preneur) va au vainqueur
function computePrizes(pool, bracket, shares = SHARES) {
    const { champion, finalist, semis } = placements(bracket);
    if (!champion || pool <= 0) return {};
    const out = new Set(bracket.withdrawn || []);
    const prizes = {};
    if (finalist && !out.has(finalist)) prizes[finalist] = Math.floor(pool * shares.finalist);
    const eligibleSemis = semis.filter((id) => !out.has(id));
    for (const id of eligibleSemis) prizes[id] = Math.floor((pool * shares.semis) / eligibleSemis.length);
    const given = Object.values(prizes).reduce((s, v) => s + v, 0);
    prizes[champion] = pool - given;
    return prizes;
}

function roundName(matchCount) {
    return { 1: "🏆 Finale", 2: "Demi-finales", 4: "Quarts de finale", 8: "Huitièmes de finale" }[matchCount] || "Tour";
}

const poolOf = (t, playerCount) => t.fee * playerCount + t.bonus;

/*
---------- Affichage ----------
*/

function name(id) {
    if (id === BYE) return "_exempté_";
    if (!id) return "❔";
    return `<@${id}>`;
}

function matchLine(m, withdrawn) {
    if (m.b === BYE || m.a === BYE) return `➡️ ${name(m.a === BYE ? m.b : m.a)} passe (exemption)`;
    if (m.winner) {
        const loser = m.winner === m.a ? m.b : m.a;
        const forfeit = withdrawn.has(loser) ? " (forfait)" : "";
        return `✅ **${name(m.winner)}** bat ${name(loser)}${forfeit}`;
    }
    if (isPlayer(m.a) && isPlayer(m.b)) return `⚔️ ${name(m.a)} vs ${name(m.b)}`;
    return `⏳ ${name(m.a)} vs ${name(m.b)}`;
}

function tournamentEmbed(t, players) {
    const game = GAMES[t.game];
    const pool = poolOf(t, players.length);
    const embed = new EmbedBuilder().setTitle(`🏟️ Tournoi #${t.id} — ${game.label}`);
    const head =
        `Organisé par <@${t.organizerId}>\n` +
        `💵 Mise : **${t.fee ? money(t.fee) : "gratuit"}**` +
        (t.bonus ? ` · 🎁 Bonus : **${money(t.bonus)}**` : "") +
        `\n💰 Cagnotte : **${money(pool)}** (60 % / 25 % / 15 % aux demi-finalistes)`;

    if (t.status === "inscriptions") {
        embed
            .setColor("Blue")
            .setDescription(
                `${head}\n\n👥 **Inscrits (${players.length}/${t.size})**\n` +
                    (players.map((p) => `<@${p.userId}>`).join(", ") || "_Personne pour l'instant_") +
                    `\n\nIl faut au moins ${MIN_PLAYERS} joueurs. L'organisateur lance le tournoi quand il veut.`
            );
        return embed;
    }

    if (t.status === "annule") {
        return embed
            .setColor("Grey")
            .setDescription(`${head}\n\n🚫 **Tournoi annulé** : tout le monde a été remboursé.`);
    }

    const withdrawn = new Set(t.bracket.withdrawn || []);
    embed
        .setColor(t.status === "termine" ? "Gold" : "Purple")
        .setDescription(
            head +
                (t.status === "termine"
                    ? `\n\n👑 **Vainqueur : ${name(t.winnerId)}**`
                    : `\n\nJouez vos matchs avec \`/${game.command}\` en choisissant votre adversaire : le résultat compte tout seul.`)
        );
    t.bracket.rounds.forEach((round) => {
        const value = round.map((m) => matchLine(m, withdrawn)).join("\n");
        embed.addFields({ name: roundName(round.length), value: value.slice(0, 1024) || "—" });
    });
    return embed;
}

function tournamentComponents(t) {
    if (t.status !== "inscriptions") return [];
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`tournoi:join:${t.id}`)
                .setLabel("S'inscrire")
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(`tournoi:leave:${t.id}`)
                .setLabel("Se désinscrire")
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`tournoi:start:${t.id}`).setLabel("Lancer").setStyle(ButtonStyle.Primary)
        )
    ];
}

function tournamentPayload(economy, id) {
    const t = economy.tournaments.get(id);
    const players = economy.tournaments.players(id);
    return {
        embeds: [tournamentEmbed(t, players)],
        components: tournamentComponents(t),
        allowedMentions: { parse: [] }
    };
}

/*
---------- Actions (communes aux boutons et à /tournoi) ----------
*/

async function fetchChannel(client, t) {
    return client.channels.fetch(t.channelId).catch(() => null);
}

async function refreshMessage(client, economy, id) {
    const t = economy.tournaments.get(id);
    if (!t?.messageId) return;
    const channel = await fetchChannel(client, t);
    const message = await channel?.messages.fetch(t.messageId).catch(() => null);
    await message?.edit(tournamentPayload(economy, id)).catch(() => {});
}

async function announce(client, t, content, mentions = []) {
    const channel = await fetchChannel(client, t);
    await channel?.send({ content, allowedMentions: { users: mentions } }).catch(() => {});
}

function matchesText(t, matches) {
    const cmd = GAMES[t.game].command;
    return (
        matches.map((m) => `⚔️ <@${m.a}> vs <@${m.b}>`).join("\n") +
        `\n_Lancez \`/${cmd}\` en choisissant votre adversaire : le résultat compte tout seul._`
    );
}

// Après tout changement du tableau : sauvegarde, fin éventuelle, annonces
async function afterChange(client, economy, t, bracket, before) {
    const repo = economy.tournaments;
    const champion = championOf(bracket);
    if (champion) {
        const players = repo.players(t.id);
        const prizes = computePrizes(poolOf(t, players.length), bracket);
        if (!repo.finish(t.id, bracket, champion, prizes)) return;
        await refreshMessage(client, economy, t.id);
        const lines = Object.entries(prizes)
            .sort((a, b) => b[1] - a[1])
            .map(([id, amount]) => `• <@${id}> : **${money(amount)}**`);
        const titles = newTitlesText(syncTitles(economy, champion));
        await announce(
            client,
            t,
            `🏆 **<@${champion}> remporte le tournoi #${t.id} (${GAMES[t.game].label}) !**\n` +
                (lines.length ? `💰 Gains :\n${lines.join("\n")}` : "") +
                (titles ? `\n${titles}` : ""),
            [champion, ...Object.keys(prizes)]
        );
        return;
    }
    repo.saveBracket(t.id, bracket);
    await refreshMessage(client, economy, t.id);
    const fresh = playableMatches(bracket).filter((m) => !before.has(`${m.a}|${m.b}`));
    if (fresh.length) {
        await announce(
            client,
            t,
            `📣 **Tournoi #${t.id}** : nouveau${fresh.length > 1 ? "x" : ""} match${fresh.length > 1 ? "s" : ""} à jouer\n${matchesText(t, fresh)}`,
            fresh.flatMap((m) => [m.a, m.b])
        );
    }
}

const playableKeys = (bracket) => new Set(playableMatches(bracket).map((m) => `${m.a}|${m.b}`));

const canManage = (t, userId, permissions) =>
    t.organizerId === userId || Boolean(permissions?.has(PermissionFlagsBits.ManageGuild));

// Renvoie un message d'erreur, ou null si le tournoi est lancé
async function startTournament(client, economy, id, userId, permissions) {
    const repo = economy.tournaments;
    const t = repo.get(id);
    if (!t || t.status !== "inscriptions") return "Ce tournoi n'est plus en inscriptions.";
    if (!canManage(t, userId, permissions)) return "Seul l'organisateur (ou un admin) peut lancer le tournoi.";
    const players = repo.players(id).map((p) => p.userId);
    if (players.length < MIN_PLAYERS)
        return `Il faut au moins ${MIN_PLAYERS} inscrits (actuellement ${players.length}).`;
    const bracket = buildBracket(players);
    if (!repo.start(id, bracket)) return "Ce tournoi a déjà été lancé.";
    await refreshMessage(client, economy, id);
    await announce(
        client,
        t,
        `🏁 **Le tournoi #${id} commence !** ${players.length} joueurs, cagnotte de **${money(poolOf(t, players.length))}**.\n${matchesText(t, playableMatches(bracket))}`,
        players
    );
    return null;
}

// Forfait d'un joueur (lui-même, l'organisateur ou un admin). Renvoie un message d'erreur ou null
async function forfeit(client, economy, t, targetId) {
    if (t.status === "inscriptions") {
        const r = economy.tournaments.leave(t.id, targetId);
        if (r !== "ok") return "Ce joueur n'est pas inscrit.";
        await refreshMessage(client, economy, t.id);
        return null;
    }
    const bracket = t.bracket;
    if (!currentMatch(bracket, targetId)) return "Ce joueur n'est plus en lice.";
    const before = playableKeys(bracket);
    withdraw(bracket, targetId);
    await announce(client, t, `🏳️ <@${targetId}> déclare forfait dans le tournoi #${t.id}.`);
    await afterChange(client, economy, t, bracket, before);
    return null;
}

async function cancelTournament(client, economy, t) {
    if (!economy.tournaments.cancel(t.id)) return false;
    await refreshMessage(client, economy, t.id);
    await announce(client, t, `🚫 Le tournoi #${t.id} est annulé : mises et bonus remboursés.`);
    return true;
}

/*
---------- Branchement : boutons + résultats des parties ----------
*/

async function onResult(client, economy, { game, vsBot, players, winnerId, draw }) {
    if (vsBot || players.length !== 2) return;
    const [x, y] = players;
    for (const t of economy.tournaments.running()) {
        if (t.game !== game || !findPending(t.bracket, x, y)) continue;
        if (draw || !winnerId) {
            await announce(client, t, `🤝 Match nul entre <@${x}> et <@${y}> (tournoi #${t.id}) : rejouez !`, [x, y]);
            return;
        }
        const before = playableKeys(t.bracket);
        const loserId = winnerId === x ? y : x;
        applyResult(t.bracket, winnerId, loserId);
        await announce(
            client,
            t,
            `✅ **Tournoi #${t.id}** : <@${winnerId}> bat <@${loserId}> et passe au tour suivant.`
        );
        await afterChange(client, economy, t, t.bracket, before);
        return;
    }
}

const JOIN_ERRORS = {
    closed: "❌ Les inscriptions sont fermées.",
    full: "❌ Le tournoi est complet.",
    already: "❌ Tu es déjà inscrit.",
    money: "❌ Tu n'as pas assez d'argent en poche pour la mise."
};

async function onButton(interaction, economy) {
    const [, action, rawId] = interaction.customId.split(":");
    const id = Number(rawId);
    const reply = (content) => interaction.reply({ content, flags: EPHEMERAL });

    if (action === "join") {
        const r = economy.tournaments.join(id, interaction.user.id);
        if (r !== "ok") return reply(JOIN_ERRORS[r]);
        const t = economy.tournaments.get(id);
        await interaction.update(tournamentPayload(economy, id));
        return interaction
            .followUp({
                content: `✅ Inscrit au tournoi #${id}${t.fee ? ` (mise de ${money(t.fee)} prélevée)` : ""}.`,
                flags: EPHEMERAL
            })
            .catch(() => {});
    }
    if (action === "leave") {
        const r = economy.tournaments.leave(id, interaction.user.id);
        if (r === "closed") return reply("❌ Le tournoi a déjà commencé : utilise `/tournoi forfait`.");
        if (r === "absent") return reply("❌ Tu n'es pas inscrit.");
        return interaction.update(tournamentPayload(economy, id));
    }
    if (action === "start") {
        await interaction.deferUpdate();
        const error = await startTournament(
            interaction.client,
            economy,
            id,
            interaction.user.id,
            interaction.memberPermissions
        );
        if (error) await interaction.followUp({ content: `❌ ${error}`, flags: EPHEMERAL }).catch(() => {});
    }
}

function startTournaments(client, economy) {
    gameEvents.on("result", (event) => {
        onResult(client, economy, event).catch((err) => console.error("❌ Tournoi (résultat) :", err));
    });
    client.on(Events.InteractionCreate, (interaction) => {
        if (!interaction.isButton() || !interaction.customId.startsWith("tournoi:")) return;
        onButton(interaction, economy).catch((err) => {
            console.error("❌ Tournoi (bouton) :", err);
            interaction.reply({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
        });
    });
}

module.exports = {
    GAMES,
    SIZES,
    MIN_PLAYERS,
    MAX_FEE,
    MAX_BONUS,
    SHARES,
    BYE,
    buildBracket,
    resolve,
    findPending,
    currentMatch,
    applyResult,
    withdraw,
    championOf,
    playableMatches,
    placements,
    computePrizes,
    poolOf,
    tournamentPayload,
    canManage,
    startTournament,
    forfeit,
    cancelTournament,
    onResult,
    startTournaments
};
