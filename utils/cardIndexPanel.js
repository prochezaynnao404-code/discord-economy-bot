const { AttachmentBuilder } = require("discord.js");

const { EmbedBuilder } = require("./theme");
const { cardIndex } = require("./cardRender");
const { CARDS, RARITIES, cardOf, shinyOf } = require("./collection");

/*
==================================================
/cartes index : TOUTES LES CARTES SUR UNE IMAGE
Une ligne par famille ; les cartes qui manquent sont en silhouette.
==================================================
*/

// 8/10 communes, 3/10 rares…
function rarityLines(bases) {
    return ["commune", "rare", "epique", "legendaire"].map((rarity) => {
        const all = CARDS.filter((c) => c.rarity === rarity);
        const have = all.filter((c) => bases.has(c.id)).length;
        return `${RARITIES[rarity].emoji} ${RARITIES[rarity].name} : **${have}/${all.length}**${have === all.length ? " ✅" : ""}`;
    });
}

// families : [[id, famille]] à montrer
async function indexPage({ collection }, owner, families) {
    const owned = collection.cardsOf(owner.id);
    const bases = collection.basesOf(owner.id);
    const rows = families.map(([, family]) => {
        const cards = family.cards.map(([id]) => ({
            ...cardOf(owned.has(shinyOf(id)) ? shinyOf(id) : id),
            missing: !bases.has(id)
        }));
        return { title: family.name, count: `${cards.filter((c) => !c.missing).length}/${cards.length}`, cards };
    });
    const total = collection.countDistinct(owner.id);
    const { shiny } = collection.specials(owner.id);
    const embed = new EmbedBuilder()
        .setTitle(`🗂️ Index — ${owner.globalName || owner.username}`)
        .setColor("Purple")
        .setDescription(
            `**${total}/${CARDS.length}** cartes · **${shiny}** brillante(s)\n${rarityLines(bases).join("\n")}\n\n` +
                "Pour une carte qui manque : `/cartes ouvrir`, `/cartes marche` ou `/cartes fabriquer`."
        )
        .setImage("attachment://index.png");
    return { embeds: [embed], files: [new AttachmentBuilder(await cardIndex(rows), { name: "index.png" })] };
}

module.exports = { indexPage };
