const { Events } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { money } = require("./helpers");
const { announceOnce } = require("./announce");
const { weekKey } = require("./factory");

/*
==================================================
FIN DE SEMAINE DES ENTREPRISES (chaque lundi, heure de Paris)
Verse les prix de l'entreprise de la semaine, rend les caisses des contrats
communs ratés et les lots d'échange expirés, puis annonce le podium.
==================================================
*/

const MEDALS = ["🥇", "🥈", "🥉"];

function podiumEmbed(podium) {
    const lines = podium.map(
        (p) => `${MEDALS[p.rank - 1]} **${p.name}** (<@${p.ownerId}>) : ${p.points} points, ${money(p.prize)}`
    );
    return new EmbedBuilder()
        .setTitle("🏁 L'entreprise de la semaine")
        .setColor("Gold")
        .setDescription(
            `Bravo à **${podium[0].name}** ! Sa coupe trône sur son bâtiment en ville jusqu'à lundi.\n\n${lines.join("\n")}\n\n` +
                "Les compteurs repartent de zéro : `/entreprise projets`"
        );
}

async function runBusinessWeek(client, economy, now = Date.now()) {
    economy.alliance.closeOld(now);
    economy.league.closeOld(now);
    economy.trade.expire(now);
    const podium = economy.league.podium(now);
    if (!podium.length) return;
    await announceOnce(client, economy, "business.week", weekKey(now), () => ({
        embeds: [podiumEmbed(podium)],
        allowedMentions: { parse: [] }
    }));
}

function startBusinessWeek(client, economy) {
    let running = false;
    const check = async () => {
        if (running) return;
        running = true;
        try {
            await runBusinessWeek(client, economy);
        } catch (err) {
            console.error("❌ Semaine des entreprises :", err);
        } finally {
            running = false;
        }
    };
    client.once(Events.ClientReady, check);
    setInterval(() => client.isReady() && check(), 60 * 1000).unref();
}

module.exports = { podiumEmbed, runBusinessWeek, startBusinessWeek };
