const { ActionRowBuilder, ButtonBuilder, ButtonStyle, Events, StringSelectMenuBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { EPHEMERAL, money, pick } = require("./helpers");
const { percent } = require("./bar");
const { syncTitles, newTitlesText } = require("./titles");
const rules = require("./bossRules");
const { luckOf } = require("./luck");

const { CONFIG, BOSSES, MATERIALS, UPGRADES, hpBar, lootText, costText } = rules;

/*
==================================================
BOSS DE SERVEUR : DISCORD
- Message public : barre de vie, classement, bouton « Combattre »
- « Combattre » ouvre un panneau perso (visible par toi seul) :
  chaque clic sur ⚔️ Frapper inflige des dégâts, comme la presse de l'usine,
  et le menu permet d'améliorer son équipement
- Les règles (dégâts, endurance, butin, coûts) sont dans utils/bossRules.js
==================================================
*/

const PANEL_IDLE = 10 * 60 * 1000;
const PUBLIC_REFRESH = 15 * 1000; // le message public est mis à jour au plus toutes les 15 s
const MEDALS = ["🥇", "🥈", "🥉"];

const fmt = (n) => Number(n).toLocaleString("fr-FR");
const pct = (hp, maxHp) => Math.ceil((hp / maxHp) * 100);
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

/*
---------- Message public ----------
*/

function bossEmbed(boss, hits) {
    const b = BOSSES[boss.bossKey];
    const total = hits.reduce((s, h) => s + h.damage, 0);
    const top = hits
        .filter((h) => h.damage > 0)
        .slice(0, 10)
        .map(
            (h, i) =>
                `${MEDALS[i] || `**${i + 1}.**`} <@${h.userId}> — **${fmt(h.damage)}** (${Math.round((h.damage / total) * 100)} %)` +
                (h.reward ? ` → ${money(h.reward)}` : "")
        )
        .join("\n");

    const embed = new EmbedBuilder().setTitle(`${b.emoji} ${b.name}`).addFields(
        {
            name: "❤️ Points de vie",
            value: `${hpBar(boss.hp, boss.maxHp)}\n**${fmt(boss.hp)}** / ${fmt(boss.maxHp)} PV (${pct(boss.hp, boss.maxHp)} %)`
        },
        { name: "💰 Cagnotte", value: money(boss.reward), inline: true },
        { name: "👥 Combattants", value: String(hits.length), inline: true },
        {
            name: boss.status === "actif" ? "⏳ S'enfuit" : "🏁 Fin",
            value: ts(boss.status === "actif" ? boss.endsAt : boss.finishedAt || boss.endsAt),
            inline: true
        },
        { name: "⚔️ Classement des dégâts", value: top || "_Personne n'a encore frappé._" }
    );

    if (boss.status === "actif") {
        return embed
            .setColor("Red")
            .setDescription(
                `${b.intro}\n\nClique sur **Combattre** puis martèle **⚔️ Frapper** : chaque clic fait des dégâts. ` +
                    "Le boss lâche de la ferraille 🔩 et des cristaux 💎 pour améliorer ton équipement. " +
                    `La cagnotte est partagée selon les dégâts, +${CONFIG.KILL_BONUS * 100} % pour le coup fatal.`
            );
    }
    if (boss.status === "vaincu") {
        return embed
            .setColor("Gold")
            .setDescription(
                `🏆 **${b.name} est vaincu !** Coup fatal porté par <@${boss.killerId}>. Les récompenses ont été versées.`
            );
    }
    if (boss.status === "enfui") {
        return embed
            .setColor("Grey")
            .setDescription(
                `💨 **${b.name} s'est enfui…** Les combattants se partagent ${CONFIG.DEFEAT_SHARE * 100} % de la cagnotte en consolation.`
            );
    }
    return embed.setColor("Grey").setDescription("🚫 Ce boss a été retiré par un admin. Aucune récompense.");
}

function bossPayload(economy, id) {
    const boss = economy.boss.get(id);
    const components =
        boss.status === "actif"
            ? [
                  new ActionRowBuilder().addComponents(
                      new ButtonBuilder()
                          .setCustomId(`boss:fight:${id}`)
                          .setLabel("Combattre")
                          .setEmoji("⚔️")
                          .setStyle(ButtonStyle.Danger)
                  )
              ]
            : [];
    return { embeds: [bossEmbed(boss, economy.boss.hits(id))], components, allowedMentions: { parse: [] } };
}

async function fetchMessage(client, boss) {
    if (!boss?.messageId) return { channel: null, message: null };
    const channel = await client.channels.fetch(boss.channelId).catch(() => null);
    const message = await channel?.messages.fetch(boss.messageId).catch(() => null);
    return { channel, message };
}

async function refresh(client, economy, id) {
    const { message } = await fetchMessage(client, economy.boss.get(id));
    await message?.edit(bossPayload(economy, id)).catch(() => {});
}

// Mise à jour groupée du message public (évite les limites de Discord quand tout le monde clique)
const refreshState = new Map(); // bossId -> { last, timer }
function scheduleRefresh(client, economy, id) {
    const state = refreshState.get(id) || { last: 0, timer: null };
    refreshState.set(id, state);
    if (state.timer) return;
    const wait = Math.max(0, state.last + PUBLIC_REFRESH - Date.now());
    state.timer = setTimeout(() => {
        state.timer = null;
        state.last = Date.now();
        refresh(client, economy, id).catch(() => {});
    }, wait);
    state.timer.unref?.();
}

/*
---------- Fin du combat ----------
*/

async function settle(client, economy, id) {
    const boss = economy.boss.get(id);
    if (boss.status !== "vaincu" && boss.status !== "enfui") return;
    const victory = boss.status === "vaincu";
    const hits = economy.boss.hits(id);
    const rewards = rules.computeRewards(boss.reward, hits, { victory, killerId: boss.killerId });
    const materials = rules.computeMaterialRewards(hits, { victory, killerId: boss.killerId });
    if (!economy.boss.payRewards(id, rewards, materials)) return;
    const b = BOSSES[boss.bossKey];
    const { channel } = await fetchMessage(client, boss);
    await refresh(client, economy, id);

    const lines = hits
        .filter((h) => rewards[h.userId] || materials[h.userId])
        .slice(0, 15)
        .map((h) => `• <@${h.userId}> : **${money(rewards[h.userId] || 0)}** ${lootText(materials[h.userId] || {})}`);
    const titles = hits
        .map((h) => {
            const t = newTitlesText(syncTitles(economy, h.userId));
            return t ? `<@${h.userId}> ${t}` : "";
        })
        .filter(Boolean);
    const head = victory
        ? `🏆 **${b.emoji} ${b.name} est vaincu !** Coup fatal : <@${boss.killerId}> (+${CONFIG.KILL_BONUS * 100} % de la cagnotte)`
        : `💨 **${b.emoji} ${b.name} s'est enfui !** Lot de consolation pour les ${hits.length} combattant${hits.length > 1 ? "s" : ""}.`;
    await channel
        ?.send({
            content: [head, lines.length ? `💰 Récompenses :\n${lines.join("\n")}` : "", ...titles]
                .filter(Boolean)
                .join("\n")
                .slice(0, 2000),
            allowedMentions: { users: hits.slice(0, 50).map((h) => h.userId) }
        })
        .catch(() => {});
}

/*
---------- Panneau de combat (perso) ----------
*/

/*
Limite de clics par joueur (seau de jetons, partagé entre Discord et la page web) :
CLICK_RATE clics par seconde, avec une réserve de CLICK_BURST pour les envois groupés.
*/
const buckets = new Map(); // userId -> { tokens, at }

function takeClicks(userId, wanted, now = Date.now()) {
    const b = buckets.get(userId) || { tokens: CONFIG.CLICK_BURST, at: now };
    b.tokens = Math.min(CONFIG.CLICK_BURST, b.tokens + ((now - b.at) / 1000) * CONFIG.CLICK_RATE);
    b.at = now;
    const accepted = Math.max(0, Math.min(wanted, Math.floor(b.tokens)));
    b.tokens -= accepted;
    buckets.set(userId, b);
    return accepted;
}

setInterval(() => {
    const now = Date.now();
    for (const [userId, b] of buckets) if (now - b.at > 60 * 1000) buckets.delete(userId);
}, 60 * 1000).unref();

/**
 * Plusieurs clics d'un coup (1 depuis Discord, un paquet depuis la page web).
 * Renvoie { status: "ok" | "over" | "tired" | "slow", accepted, dealt, crits, misses, loot, killed, lastCrit, lastMiss }
 */
function strikeMany(economy, bossId, userId, clicks, now = Date.now()) {
    const out = { status: "ok", accepted: 0, dealt: 0, crits: 0, misses: 0, loot: {}, killed: false };
    const allowed = takeClicks(userId, clicks, now);
    if (!allowed) return { ...out, status: "slow" };
    const user = economy.getUser(userId);
    const ivresse = economy.bar.getIvresse(userId, now);
    const drinkBoost = (n) => economy.bar.drinkBoost(userId, "degats", n, now);
    const luck = luckOf(economy, userId, now);
    for (let i = 0; i < allowed; i++) {
        const roll = rules.rollClick({
            gear: economy.boss.getGear(userId, now),
            level: user.level,
            drinkBoost,
            ivresse,
            luck
        });
        const loot = roll.miss ? {} : rules.rollLoot(Math.random, luck);
        const r = economy.boss.click(bossId, userId, roll.damage, loot, now);
        if (r.status !== "ok") {
            if (!out.accepted) out.status = r.status;
            break;
        }
        out.accepted++;
        out.dealt += r.dealt;
        if (roll.crit) out.crits++;
        if (roll.miss) out.misses++;
        out.lastCrit = roll.crit;
        out.lastMiss = roll.miss;
        for (const [k, n] of Object.entries(loot)) out.loot[k] = (out.loot[k] || 0) + n;
        if (r.killed) {
            out.killed = true;
            break;
        }
    }
    return out;
}

const TIRED_TEXT = `😮‍💨 Plus d'endurance ! +1 toutes les ${CONFIG.STAMINA_REGEN / 1000} s (améliore 💪 Endurance pour une plus grande barre).`;

// Un clic sur Frapper depuis Discord. Renvoie { text, killed } ou { error }
function clickBoss(economy, bossId, userId, now = Date.now()) {
    const r = strikeMany(economy, bossId, userId, 1, now);
    if (r.status === "slow") return { error: "🥵 Doucement, reprends ton souffle !" };
    if (r.status === "over") return { error: "Ce boss n'est plus là." };
    if (r.status === "tired") return { error: TIRED_TEXT };
    const b = BOSSES[economy.boss.get(bossId).bossKey];
    let text = r.lastMiss
        ? "🥴 Trop ivre : ton coup part dans le vide !"
        : `${r.lastCrit ? "💥 **CRITIQUE !** " : "⚔️ "}**−${fmt(r.dealt)}** PV${r.lastCrit ? ` · _${pick(b.hitLines)}_` : ""}`;
    const got = lootText(r.loot);
    if (got) text += `  ·  🎁 ${got}`;
    if (r.killed) text += "\n🏆 **C'est toi qui portes le coup fatal !**";
    return { text, killed: r.killed };
}

// Après des dégâts (Discord, page web ou mercenaires) : paiement si le boss meurt, sinon mise à jour du message
async function afterDamage(client, economy, bossId, killed) {
    if (killed) await settle(client, economy, bossId);
    else scheduleRefresh(client, economy, bossId);
}

function staminaBar(value, max, size = 10) {
    const filled = Math.round((value / max) * size);
    return "🟩".repeat(filled) + "⬛".repeat(size - filled);
}

function panelEmbed(economy, boss, userId, now = Date.now()) {
    const gear = economy.boss.getGear(userId, now);
    const mats = economy.boss.materials(userId);
    const wallet = economy.getUser(userId).money;
    const boost = economy.bar.drinkBoost(userId, "degats", 100, now) - 100;
    const embed = new EmbedBuilder().setColor("Red");

    if (boss) {
        const b = BOSSES[boss.bossKey];
        const hits = economy.boss.hits(boss.id);
        const index = hits.findIndex((h) => h.userId === userId);
        const me = hits[index];
        embed.setTitle(`⚔️ Combat — ${b.emoji} ${b.name}`).addFields(
            {
                name: "❤️ Boss",
                value: `${hpBar(boss.hp, boss.maxHp, 15)}\n${fmt(boss.hp)} / ${fmt(boss.maxHp)} PV · s'enfuit ${ts(boss.endsAt)}`
            },
            {
                name: "📊 Tes dégâts",
                value: me ? `**${fmt(me.damage)}** · #${index + 1} sur ${hits.length}` : "Pas encore frappé",
                inline: true
            }
        );
    } else {
        embed.setTitle("🛠️ Atelier du combattant").setDescription("Aucun boss en vie : profites-en pour t'équiper !");
    }

    const nextRegen = gear.stamina < gear.maxStamina ? ` · +1 ${ts(gear.staminaAt + CONFIG.STAMINA_REGEN)}` : "";
    embed.addFields(
        {
            name: "💪 Endurance",
            value: `${staminaBar(gear.stamina, gear.maxStamina)} **${gear.stamina}** / ${gear.maxStamina}${nextRegen}`,
            inline: !boss
        },
        {
            name: "🧰 Équipement",
            value:
                Object.entries(UPGRADES)
                    .map(([key, u]) => `${u.emoji} ${u.name} niv. **${gear[key]}** — ${u.format(u.effect(gear[key]))}`)
                    .join("\n") + (boost > 0 ? `\n🍹 Boisson active : ${percent(boost / 100)} de dégâts` : "")
        },
        {
            name: "🎒 Ressources",
            value: `💵 ${money(wallet)} · ${Object.entries(MATERIALS)
                .map(([k, m]) => `${m.emoji} ${fmt(mats[k])}`)
                .join(" · ")}`
        }
    );
    return embed.setFooter({
        text: "Les mercenaires frappent chaque minute si tu as cliqué dans les 30 dernières minutes"
    });
}

function panelRows(economy, boss, userId, webUrl = null) {
    const gear = economy.boss.getGear(userId);
    const buttons = [
        new ButtonBuilder()
            .setCustomId("bp:hit")
            .setLabel("Frapper")
            .setEmoji("⚔️")
            .setStyle(ButtonStyle.Danger)
            .setDisabled(!boss || boss.status !== "actif"),
        new ButtonBuilder().setCustomId("bp:refresh").setEmoji("🔄").setStyle(ButtonStyle.Secondary)
    ];
    // Page web : on clique bien plus vite qu'avec les boutons Discord
    if (webUrl) {
        buttons.push(
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(webUrl).setLabel("Arène web").setEmoji("🌐")
        );
    }
    return [
        new ActionRowBuilder().addComponents(buttons),
        new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId("bp:up")
                .setPlaceholder("🛠️ Améliorer mon équipement…")
                .addOptions(
                    Object.entries(UPGRADES).map(([key, u]) => {
                        const level = gear[key];
                        const maxed = level >= u.max;
                        return {
                            label: maxed ? `${u.name} niv. ${level} (max)` : `${u.name} niv. ${level} → ${level + 1}`,
                            description: (maxed
                                ? "Niveau maximum atteint"
                                : `${costText(u.cost(level + 1), money)} · ${u.format(u.effect(level + 1))}`
                            ).slice(0, 100),
                            emoji: u.emoji,
                            value: key
                        };
                    })
                )
        )
    ];
}

const UPGRADE_ERRORS = {
    max: "Niveau maximum déjà atteint.",
    money: "Pas assez d'argent en poche.",
    materials: "Pas assez de matériaux : bats-toi contre les boss pour en récupérer."
};

// Ouvre le panneau (bouton « Combattre » ou /boss combattre)
async function openPanel(interaction, economy) {
    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const currentBoss = () => (guildId ? economy.boss.activeInGuild(guildId) : null);
    // Lien perso vers l'arène web (seulement si le bot a une adresse publique)
    const { openBossSession, webBossEnabled } = require("./bossSessions");
    const webUrl =
        guildId && webBossEnabled()
            ? openBossSession({ client: interaction.client, economy, userId, guildId }).url
            : null;
    const render = (notice = "") => {
        const boss = currentBoss();
        return {
            content:
                notice ||
                (webUrl ? "🌐 **Arène web** : ton lien perso pour cliquer bien plus vite. Ne le partage pas." : ""),
            embeds: [panelEmbed(economy, boss, userId)],
            components: panelRows(economy, boss, userId, webUrl)
        };
    };

    const response = await interaction.reply({ ...render(), flags: EPHEMERAL, withResponse: true });
    const collector = response.resource.message.createMessageComponentCollector({ idle: PANEL_IDLE });

    collector.on("collect", async (i) => {
        try {
            let notice = "";
            if (i.customId === "bp:hit") {
                const boss = currentBoss();
                if (!boss) notice = "❌ Ce boss n'est plus là.";
                else {
                    const r = clickBoss(economy, boss.id, userId);
                    notice = r.error ? `❌ ${r.error}` : r.text;
                    if (!r.error) {
                        await i.update(render(notice));
                        return afterDamage(i.client, economy, boss.id, r.killed);
                    }
                }
            } else if (i.customId === "bp:up") {
                const key = i.values[0];
                const status = economy.boss.upgrade(userId, key);
                const u = UPGRADES[key];
                notice =
                    status === "ok"
                        ? `✅ ${u.emoji} **${u.name}** passe au niveau **${economy.boss.getGear(userId)[key]}** !`
                        : `❌ ${UPGRADE_ERRORS[status]}`;
            }
            await i.update(render(notice));
        } catch (err) {
            console.error("❌ Boss (panneau) :", err);
            i.reply({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
        }
    });
    collector.on("end", () => interaction.editReply({ components: [] }).catch(() => {}));
}

/*
---------- Branchement ----------
*/

// Mercenaires : dégâts automatiques chaque minute pour les combattants actifs
async function mercenaryTick(client, economy, now = Date.now()) {
    for (const boss of economy.boss.active()) {
        if (boss.endsAt <= now) continue;
        let changed = false;
        for (const { userId } of economy.boss.recentFighters(boss.id, now - CONFIG.MERC_WINDOW)) {
            const dmg = rules.mercDamage(economy.boss.getGear(userId, now));
            if (!dmg) continue;
            const r = economy.boss.addDamage(boss.id, userId, dmg, now, { click: false });
            if (r.status !== "ok") break;
            changed = true;
            if (r.killed) {
                await settle(client, economy, boss.id);
                break;
            }
        }
        if (changed) scheduleRefresh(client, economy, boss.id);
    }
}

function startBoss(client, economy) {
    client.on(Events.InteractionCreate, (interaction) => {
        if (!interaction.isButton() || !interaction.customId.startsWith("boss:fight:")) return;
        openPanel(interaction, economy).catch((err) => {
            console.error("❌ Boss (bouton) :", err);
            interaction.reply({ content: "❌ Une erreur est survenue.", flags: EPHEMERAL }).catch(() => {});
        });
    });

    // Chaque minute : mercenaires, fuites (temps écoulé), paiements en retard (après un redémarrage)
    const tick = async () => {
        try {
            await mercenaryTick(client, economy);
            for (const boss of economy.boss.expired()) economy.boss.close(boss.id, "enfui");
            for (const boss of economy.boss.unpaid()) await settle(client, economy, boss.id);
        } catch (err) {
            console.error("❌ Boss (minute) :", err);
        }
    };
    client.once(Events.ClientReady, tick);
    setInterval(() => client.isReady() && tick(), 60 * 1000).unref();
}

module.exports = {
    ...rules,
    bossPayload,
    clickBoss,
    strikeMany,
    takeClicks,
    afterDamage,
    TIRED_TEXT,
    panelEmbed,
    panelRows,
    openPanel,
    mercenaryTick,
    settle,
    refresh,
    startBoss
};
