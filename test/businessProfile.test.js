const test = require("node:test");
const assert = require("node:assert");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

const { Economy } = require("../utils/db");
const {
    ICON_SIZE,
    ICON_MAX_BYTES,
    ICON_MAX_SIDE,
    businessColor,
    parseColor,
    cleanText,
    normalizeIcon,
    importIcon
} = require("../utils/businessProfile");
const { initials, renderAutoIcon, businessIcon } = require("../utils/businessRender");
const { openFactorySession, factoryView } = require("../utils/factorySessions");
const command = require("../slashCommands/entreprise");

function setup() {
    const eco = new Economy(":memory:");
    for (const [owner, name] of [
        ["boss", "Corp"],
        ["rival", "Café Étoile"]
    ]) {
        eco.addMoney(owner, 1000);
        eco.business.createBusiness(owner, name, 1000);
    }
    return { eco, biz: eco.business.getBusinessByOwner("boss") };
}

function picture(width, height, type = "image/png") {
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, width, height);
    return canvas.toBuffer(type);
}

// Fausse interaction /entreprise : garde les réponses envoyées
function interaction(eco, userId, sub, values = {}) {
    const replies = [];
    const send = async (payload) => void replies.push(typeof payload === "string" ? { content: payload } : payload);
    const get = (name) => values[name] ?? null;
    return {
        replies,
        user: { id: userId, username: userId },
        client: { economy: eco, users: { fetch: async (id) => ({ id, username: id }) } },
        options: { getSubcommand: () => sub, getString: get, getUser: get, getAttachment: get },
        deferReply: async () => {},
        reply: send,
        editReply: send
    };
}

test("couleurs et textes saisis par le fondateur", () => {
    assert.strictEqual(parseColor("#5B8DEF"), "#5b8def");
    assert.strictEqual(parseColor(" abc "), "#aabbcc");
    assert.strictEqual(parseColor("Violet"), "#a77bf3");
    for (const bad of ["", "#12345", "red;background:url(x)", "#gggggg"]) assert.strictEqual(parseColor(bad), null);

    const zeroWidth = String.fromCharCode(0x200b);
    const rightToLeft = String.fromCharCode(0x202e);
    assert.strictEqual(cleanText(`  Ma ${zeroWidth}\n super${rightToLeft} boîte `), "Ma super boîte");
    assert.strictEqual(cleanText("👨‍🍳 Chef"), "👨‍🍳 Chef"); // emoji composé intact
    assert.strictEqual(cleanText(zeroWidth), "");
});

test("logo automatique : initiales, stable, différent selon l'entreprise", async () => {
    assert.strictEqual(initials("Les Frites de Bob"), "LF");
    assert.strictEqual(initials("élan"), "É");
    assert.strictEqual(initials("𝓙𝓸𝓱𝓷 𝓓𝓸𝓮"), "JD");
    assert.strictEqual(initials("🍕🍕"), "E");

    const { eco, biz } = setup();
    const rival = eco.business.getBusinessByOwner("rival");
    const icon = await renderAutoIcon(biz);
    assert.ok(icon.equals(await renderAutoIcon(biz)));
    assert.ok(!icon.equals(await renderAutoIcon(rival)));
    assert.ok(!icon.equals(await renderAutoIcon({ ...biz, color: "#000000" })));
    const image = await loadImage(icon);
    assert.deepStrictEqual([image.width, image.height], [ICON_SIZE, ICON_SIZE]);
});

test("logo importé : carré en PNG, formats vérifiés d'après le contenu", async () => {
    for (const type of ["image/png", "image/jpeg", "image/webp"]) {
        const image = await loadImage(await normalizeIcon(picture(600, 200, type)));
        assert.deepStrictEqual([image.width, image.height], [ICON_SIZE, ICON_SIZE], type);
    }
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    assert.strictEqual(await normalizeIcon(svg), null);
    assert.strictEqual(await normalizeIcon(Buffer.alloc(0)), null);
    const truncated = Buffer.concat([picture(8, 8).subarray(0, 8), Buffer.alloc(20)]);
    assert.strictEqual(await normalizeIcon(truncated), null);
});

test("import : taille et dimensions refusées avant tout téléchargement", async (t) => {
    const download = t.mock.method(globalThis, "fetch", async () => new Response(picture(300, 300)));
    const file = { size: 1000, width: 300, height: 300, url: "https://cdn.discordapp.com/logo.png" };
    assert.match((await importIcon({ ...file, size: ICON_MAX_BYTES + 1 })).error, /lourde/);
    assert.match((await importIcon({ ...file, width: ICON_MAX_SIDE + 1 })).error, /grande/);
    assert.match((await importIcon({ ...file, width: null, height: null })).error, /illisible/);
    assert.strictEqual(download.mock.callCount(), 0);
    assert.ok(Buffer.isBuffer((await importIcon(file)).icon));
});

test("profil : seul le fondateur modifie le sien", async () => {
    const { eco, biz } = setup();
    const png = await normalizeIcon(picture(50, 50));
    const updated = eco.business.updateProfile("boss", { name: "Corp 2", slogan: "Go", color: "#123456", icon: png });
    assert.deepStrictEqual([updated.name, updated.slogan, businessColor(updated)], ["Corp 2", "Go", "#123456"]);
    assert.ok((await businessIcon(eco, updated)).equals(png));
    assert.strictEqual(eco.business.getBusinessByOwner("rival").name, "Café Étoile");

    eco.business.hire(biz.id, "w");
    assert.strictEqual(eco.business.updateProfile("w", { name: "Piraté" }), null);
    assert.throws(() => eco.business.updateProfile("boss", { vault: 1e9 }));

    // Sans « icon », le logo importé reste ; avec null, retour au logo automatique
    eco.business.updateProfile("boss", { slogan: null });
    assert.ok(eco.business.getIconVersion(biz.id) > 0);
    const reset = eco.business.updateProfile("boss", { icon: null });
    assert.strictEqual(eco.business.getIcon(biz.id), null);
    assert.ok((await businessIcon(eco, reset)).equals(await renderAutoIcon(reset)));

    eco.business.updateProfile("boss", { icon: png });
    eco.business.deleteBusiness("boss");
    assert.strictEqual(eco.business.getIcon(biz.id), null);
});

test("la page de l'usine sait quand recharger le logo", async () => {
    const { eco, biz } = setup();
    const session = openFactorySession({ economy: eco, userId: "boss", businessId: biz.id });
    const version = () => factoryView(session).iconVersion;
    const auto = version();
    assert.strictEqual(version(), auto);
    eco.business.updateProfile("boss", { icon: await normalizeIcon(picture(50, 50)) });
    assert.notStrictEqual(version(), auto);
});

test("recherche par nom et classement", () => {
    const { eco, biz } = setup();
    const names = (q) => eco.business.searchBusinesses(q).map((b) => b.name);
    assert.deepStrictEqual(names("ETOILE"), ["Café Étoile"]);
    assert.deepStrictEqual(names("rien"), []);
    assert.strictEqual(names("").length, 2);
    eco.db.prepare("UPDATE businesses SET totalEarned = 10 WHERE ownerId = 'rival'").run();
    assert.strictEqual(eco.business.businessRank(biz.id), 2);
});

test("/entreprise profil : par nom, par joueur ou la sienne", async () => {
    const { eco, biz } = setup();
    eco.business.hire(biz.id, "w");
    eco.business.updateProfile("boss", { description: "On fait tout.", sector: "industrie" });
    const title = async (userId, values, sub = "profil") => {
        const i = interaction(eco, userId, sub, values);
        await command.execute(i);
        const [reply] = i.replies;
        if (!reply.embeds) return reply.content;
        assert.strictEqual(reply.files[0].attachment.toString("latin1", 1, 4), "PNG");
        return reply.embeds[0].toJSON().title;
    };
    assert.strictEqual(await title("boss"), "🏢 Corp");
    assert.strictEqual(await title("w"), "🏢 Corp");
    assert.strictEqual(await title("x", { joueur: { id: "rival", username: "rival" } }), "🏢 Café Étoile");
    assert.strictEqual(await title("x", { joueur: { id: "w", username: "w" } }, "voir"), "🏢 Corp");
    assert.strictEqual(await title("x", { entreprise: "cafe" }), "🏢 Café Étoile");
    assert.strictEqual(await title("x", { entreprise: `id:${biz.id}` }), "🏢 Corp");
    assert.match(await title("x", { entreprise: "id:999" }), /Aucune entreprise/);
    assert.match(await title("x"), /ni entreprise ni emploi/);
});

test("/entreprise modifier : contrôles, enregistrement et remise à zéro", async () => {
    const { eco, biz } = setup();
    eco.business.hire(biz.id, "w");
    const edit = async (userId, values) => {
        const i = interaction(eco, userId, "modifier", values);
        await command.execute(i);
        return i.replies[0].content;
    };
    assert.match(await edit("w", { nom: "Piraté" }), /Seul le fondateur/);
    assert.match(await edit("boss", {}), /au moins une option/);
    assert.match(await edit("boss", { nom: "   " }), /2 caractères/);
    // Une erreur annule tout : le nom valide n'est pas enregistré
    assert.match(await edit("boss", { nom: "Nouveau", couleur: "arc-en-ciel" }), /Couleur inconnue/);
    assert.strictEqual(eco.business.getBusiness(biz.id).name, "Corp");

    assert.match(await edit("boss", { nom: " Nouveau  nom ", slogan: "Yes", couleur: "or" }), /mis à jour/);
    let saved = eco.business.getBusiness(biz.id);
    assert.deepStrictEqual([saved.name, saved.slogan, saved.color], ["Nouveau nom", "Yes", "#f7c948"]);

    await edit("boss", { reinitialiser: "tout", slogan: "Encore" });
    saved = eco.business.getBusiness(biz.id);
    assert.deepStrictEqual([saved.name, saved.slogan, saved.color], ["Nouveau nom", "Encore", null]);
});

test("suggestions : entreprises et couleurs", async () => {
    const { eco, biz } = setup();
    const suggest = async (name, value) => {
        let choices;
        await command.autocomplete({
            client: { economy: eco },
            options: { getFocused: () => ({ name, value }) },
            respond: async (list) => void (choices = list)
        });
        return choices;
    };
    assert.deepStrictEqual(await suggest("entreprise", "cor"), [{ name: "Corp", value: `id:${biz.id}` }]);
    assert.deepStrictEqual(await suggest("couleur", "viol"), [{ name: "Violet (#a77bf3)", value: "#a77bf3" }]);
});
