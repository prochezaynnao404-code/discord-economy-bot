const path = require("path");
const { AttachmentBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { openingGif } = require("./cardAnimation");
const { PACKS } = require("./collection");

/*
==================================================
/cartes ouvrir : ANIMATION
Le paquet s'agite pendant que son ouverture est dessinée, puis elle est jouée.
Les cartes sont déjà à leur propriétaire : si l'animation échoue ou tarde, on
passe directement au résultat.
==================================================
*/

const MAX_WAIT = 12_000;
const LOADING = 900; // le temps que Discord charge l'image
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stageView(pack, title, file) {
    const embed = new EmbedBuilder()
        .setTitle(`${PACKS[pack].emoji} ${title}`)
        .setColor("Purple")
        .setImage("attachment://ouverture.gif");
    return {
        ...{ content: "", embeds: [embed], components: [] },
        files: [new AttachmentBuilder(file, { name: "ouverture.gif" })]
    };
}

// show(vue) remplace le message du joueur
async function playOpening(show, pack, cards) {
    let timer;
    try {
        const late = new Promise((_, reject) => {
            timer = setTimeout(reject, MAX_WAIT, new Error("trop d'ouvertures en même temps"));
        });
        const ready = Promise.race([openingGif(pack, cards), late]);
        const waiting = path.join(__dirname, "../assets/boosters", `${pack}.gif`);
        const [{ gif, duration }] = await Promise.all([ready, show(stageView(pack, "Ouverture…", waiting))]);
        await show(stageView(pack, PACKS[pack].name, gif));
        await pause(LOADING + duration);
    } catch (err) {
        console.error("❌ Animation d'ouverture :", err.message);
    } finally {
        clearTimeout(timer);
    }
}

module.exports = { playOpening };
