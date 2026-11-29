const fs = require("fs");
const path = require("path");
const { PermissionFlagsBits } = require("discord.js");

const config = require("../config");

/*
==================================================
LOCKDOWN MANUEL (/security lockdown et unlock)
Retire l'envoi de messages, les fils et la connexion vocale à @everyone sur tous les salons,
et garde les permissions d'origine dans un fichier pour pouvoir les remettre.
==================================================
*/

const LOCK_DIR = path.join(config.BACKUP_DIR, "lockdown");
const lockFile = (guildId) => path.join(LOCK_DIR, `${guildId}.json`);
const isLocked = (guildId) => fs.existsSync(lockFile(guildId));

async function lockdown(guild, reason = "Anti-Nuke") {
    if (isLocked(guild.id)) return 0;
    const previous = {};
    let locked = 0;
    for (const channel of guild.channels.cache.values()) {
        if (!channel.permissionOverwrites || channel.isThread()) continue;
        const overwrite = channel.permissionOverwrites.cache.get(guild.roles.everyone.id);
        const state = (flag) => (overwrite?.allow.has(flag) ? true : overwrite?.deny.has(flag) ? false : null);
        previous[channel.id] = {
            SendMessages: state(PermissionFlagsBits.SendMessages),
            CreatePublicThreads: state(PermissionFlagsBits.CreatePublicThreads),
            CreatePrivateThreads: state(PermissionFlagsBits.CreatePrivateThreads),
            Connect: state(PermissionFlagsBits.Connect)
        };
        try {
            await channel.permissionOverwrites.edit(
                guild.roles.everyone,
                { SendMessages: false, CreatePublicThreads: false, CreatePrivateThreads: false, Connect: false },
                { reason: `Irisiabot Lockdown : ${reason}` }
            );
            locked++;
        } catch (error) {
            console.log(`⚠️ Lockdown impossible pour ${channel.name} : ${error.message}`);
        }
    }
    fs.mkdirSync(LOCK_DIR, { recursive: true });
    fs.writeFileSync(lockFile(guild.id), JSON.stringify({ createdAt: Date.now(), reason, previous }, null, 2));
    return locked;
}

async function unlock(guild) {
    if (!isLocked(guild.id)) return null;
    const { previous } = JSON.parse(fs.readFileSync(lockFile(guild.id), "utf8"));
    let restored = 0;
    for (const [channelId, perms] of Object.entries(previous)) {
        const channel = guild.channels.cache.get(channelId);
        if (!channel) continue;
        try {
            await channel.permissionOverwrites.edit(guild.roles.everyone, perms, {
                reason: "Irisiabot : fin du lockdown"
            });
            restored++;
        } catch (error) {
            console.log(`⚠️ Unlock impossible pour ${channel.name} : ${error.message}`);
        }
    }
    fs.unlinkSync(lockFile(guild.id));
    return restored;
}

module.exports = { lockdown, unlock, isLocked };
