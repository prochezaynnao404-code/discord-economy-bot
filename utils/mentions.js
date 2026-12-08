const { PermissionFlagsBits } = require("discord.js");

/*
==================================================
MENTIONS DES ANNONCES (boss, événements aléatoires)
- Par serveur et par type : @here (par défaut), @everyone ou aucune
- Il faut que le bot ait la permission « Mentionner @everyone, @here
  et tous les rôles » dans le salon, sinon Discord affiche le texte
  sans notifier personne
==================================================
*/

const MODES = {
    here: { label: "@here (membres en ligne)", tag: "@here" },
    everyone: { label: "@everyone (tout le monde)", tag: "@everyone" },
    aucun: { label: "Aucune mention", tag: null }
};
const DEFAULT_MODE = "here";

const CHOICES = Object.entries(MODES).map(([value, m]) => ({ name: m.label, value }));

const key = (scope, guildId) => `ping.${scope}.${guildId}`;

function getPing(economy, scope, guildId) {
    const mode = economy.getSetting(key(scope, guildId));
    return Object.hasOwn(MODES, mode || "") ? mode : DEFAULT_MODE;
}

function setPing(economy, scope, guildId, mode) {
    if (!Object.hasOwn(MODES, mode)) throw new Error(`Mode de mention inconnu : ${mode}`);
    economy.setSetting(key(scope, guildId), mode);
}

// Texte + allowedMentions d'une annonce ; text est ajouté après la mention
function pingPayload(mode, text = "") {
    const tag = MODES[mode]?.tag;
    const content = [tag, text].filter(Boolean).join(" ");
    return {
        ...(content ? { content } : {}),
        allowedMentions: tag ? { parse: ["everyone"] } : { parse: [] }
    };
}

// Le bot peut-il vraiment notifier @here / @everyone dans ce salon ?
function canMentionEveryone(channel) {
    const me = channel?.guild?.members?.me;
    if (!me) return true;
    return Boolean(channel.permissionsFor(me)?.has(PermissionFlagsBits.MentionEveryone));
}

function missingPermissionWarning(mode, channel) {
    if (!MODES[mode]?.tag || canMentionEveryone(channel)) return "";
    return (
        "\n⚠️ Je n'ai pas la permission **Mentionner @everyone, @here et tous les rôles** dans " +
        `${channel} : la mention s'affichera mais ne notifiera personne.`
    );
}

module.exports = {
    MODES,
    CHOICES,
    DEFAULT_MODE,
    getPing,
    setPing,
    pingPayload,
    canMentionEveryone,
    missingPermissionWarning
};
