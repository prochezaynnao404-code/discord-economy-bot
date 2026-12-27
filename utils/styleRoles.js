const { Events, PermissionFlagsBits } = require("discord.js");

const { COLORS } = require("./cosmetics");

/*
==================================================
RÔLES COLORÉS LOUÉS (/style role)
- Un rôle par couleur et par serveur, partagé par ses locataires,
  placé juste sous le rôle le plus haut du bot (pour que la couleur se voie)
- Retiré automatiquement à la fin de la location
==================================================
*/

const roleKey = (guildId, colorId) => `style.role:${guildId}:${colorId}`;

// { role } ou { error: "perm" | "position" }
async function ensureColorRole(guild, economy, colorId) {
    const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
    if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) return { error: "perm" };

    const color = COLORS[colorId];
    const savedId = economy.getSetting(roleKey(guild.id, colorId));
    let role = savedId ? await guild.roles.fetch(savedId).catch(() => null) : null;
    if (!role) {
        role = await guild.roles.create({
            name: `🎨 ${color.name}`,
            colors: { primaryColor: color.hex },
            permissions: [],
            reason: "Rôle coloré loué avec /style"
        });
        economy.setSetting(roleKey(guild.id, colorId), role.id);
    }
    const top = me.roles.highest.position;
    if (role.position < top - 1) await role.setPosition(top - 1).catch(() => {});
    if (role.position >= top) return { error: "position" };
    return { role };
}

// Retire le rôle coloré d'un membre (s'il est encore là)
async function removeColorRole(client, rental) {
    const guild = client.guilds.cache.get(rental.guildId);
    if (!guild) return;
    const member = await guild.members.fetch(rental.userId).catch(() => null);
    await member?.roles.remove(rental.roleId, "Fin de la location du rôle coloré").catch(() => {});
}

async function expireRentals(client, economy, now = Date.now()) {
    for (const rental of economy.cosmetics.expiredRentals(now)) {
        // Si le serveur n'est pas joignable, on réessaiera plus tard
        if (!client.guilds.cache.has(rental.guildId)) continue;
        await removeColorRole(client, rental);
        economy.cosmetics.endRental(rental.guildId, rental.userId);
        const user = await client.users.fetch(rental.userId).catch(() => null);
        await user
            ?.send("🎨 Ta location de rôle coloré est terminée. `/style role` pour la renouveler.")
            .catch(() => {});
    }
}

function startRoleRentals(client, economy) {
    let running = false;
    const check = async () => {
        if (running) return;
        running = true;
        try {
            await expireRentals(client, economy);
        } catch (err) {
            console.error("❌ Erreur rôles colorés :", err);
        } finally {
            running = false;
        }
    };
    client.once(Events.ClientReady, check);
    setInterval(() => client.isReady() && check(), 60 * 1000).unref();
}

module.exports = { ensureColorRole, removeColorRole, expireRentals, startRoleRentals };
