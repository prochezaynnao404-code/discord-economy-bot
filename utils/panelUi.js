const { ButtonBuilder, ButtonStyle } = require("discord.js");

// Petits éléments communs aux panneaux des entreprises

const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

function bar(ratio, size = 12) {
    const filled = Math.round(Math.max(0, Math.min(1, ratio)) * size);
    return "▰".repeat(filled) + "▱".repeat(size - filled);
}

function btn(id, label, style = ButtonStyle.Secondary, { emoji, disabled = false } = {}) {
    const b = new ButtonBuilder().setCustomId(id).setLabel(label.slice(0, 80)).setStyle(style).setDisabled(disabled);
    if (emoji) b.setEmoji(emoji);
    return b;
}

module.exports = { ts, bar, btn };
