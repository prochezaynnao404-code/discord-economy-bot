const fs = require("fs");
const os = require("os");
const path = require("path");

// Sauvegardes dans un dossier temporaire (avant de charger config : dotenv n'écrase pas une variable déjà définie)
process.env.BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "restore-test-"));

const test = require("node:test");
const assert = require("node:assert");
const { AuditLogEvent, ChannelType, Collection, Events, Routes } = require("discord.js");

const { restoreIncident } = require("../security/restore");
const { startSnapshots } = require("../security/snapshot");

// Faux client : on récupère les écouteurs pour simuler les suppressions capturées en direct
const handlers = {};
startSnapshots({ on: (event, fn) => (handlers[event] = fn), once: () => {} });

let guildSeq = 0;
let clock = 0;
const entry = (action, targetId, changes = [], extra = {}) => ({
    id: String(++clock),
    action,
    at: clock,
    targetId,
    changes,
    ...extra
});
const change = (key, old, nouveau) => ({ key, old, new: nouveau });

// Faux serveur Discord : chaque appel est noté dans `calls` ({ op, ... }), dans l'ordre
function makeGuild({
    channels = [],
    roles = [],
    members = [],
    webhooks = [],
    closedDms = [],
    createChannel = null // (opts) => lève une erreur pour simuler un refus de Discord
} = {}) {
    const calls = [];
    const rec = (op, data = {}) => calls.push({ op, ...data });
    const ids = (r) => (Array.isArray(r) ? r : [r.id]);

    const guild = { id: `g${++guildSeq}`, name: "Serveur test", calls };

    const makeChannel = (d) => {
        const channel = {
            id: d.id,
            name: d.name,
            type: d.type ?? ChannelType.GuildText,
            permissionOverwrites: {
                cache: new Collection(
                    (d.overwrites || []).map((o) => [
                        o.id,
                        { type: o.type, allow: { bitfield: o.allow }, deny: { bitfield: o.deny } }
                    ])
                )
            },
            permissionsFor: () => ({ has: () => d.canInvite ?? true }),
            delete: async () => {
                rec("channel.delete", { id: channel.id });
                guild.channels.cache.delete(channel.id);
            },
            edit: async (opts) => rec("channel.edit", { id: channel.id, opts }),
            createInvite: async (opts) => {
                rec("invite", { id: channel.id, opts });
                return { url: "https://discord.gg/retour" };
            }
        };
        return channel;
    };
    const makeRole = (d) => {
        const role = {
            id: d.id,
            name: d.name,
            delete: async () => {
                rec("role.delete", { id: role.id });
                guild.roles.cache.delete(role.id);
            },
            edit: async (opts) => rec("role.edit", { id: role.id, opts })
        };
        return role;
    };
    const makeMember = (id) => ({
        id,
        ban: async () => rec("member.ban", { id }),
        roles: {
            add: async (r) => rec("member.roles.add", { id, roles: ids(r) }),
            remove: async (r) => rec("member.roles.remove", { id, roles: ids(r) })
        },
        setNickname: async (nick) => rec("member.nick", { id, nick }),
        timeout: async (value) => rec("member.timeout", { id, value })
    });

    guild.channels = {
        cache: new Collection(channels.map((d) => [d.id, makeChannel(d)])),
        create: async (opts) => {
            rec("channel.create", { opts });
            if (createChannel) createChannel(opts);
            const channel = makeChannel({ id: `new-${opts.name}`, name: opts.name, type: opts.type });
            guild.channels.cache.set(channel.id, channel);
            return channel;
        }
    };
    guild.roles = {
        cache: new Collection(roles.map((d) => [d.id, makeRole(d)])),
        create: async (opts) => {
            rec("role.create", { opts });
            const role = makeRole({ id: `new-${opts.name}`, name: opts.name });
            guild.roles.cache.set(role.id, role);
            return role;
        },
        setPositions: async (positions) => rec("role.setPositions", { positions })
    };
    guild.members = {
        me: {},
        fetch: async (id) => {
            if (!members.includes(id)) throw new Error("Unknown Member");
            return makeMember(id);
        },
        unban: async (id) => rec("unban", { id })
    };
    guild.client = {
        fetchWebhook: async (id) => {
            if (!webhooks.includes(id)) throw new Error("Unknown Webhook");
            return { delete: async () => rec("webhook.delete", { id }) };
        },
        rest: {
            delete: async (route) => rec("rest.delete", { route }),
            put: async (route, { body }) => rec("rest.put", { route, body })
        },
        users: {
            fetch: async (id) => ({
                send: async (message) => {
                    if (closedDms.includes(id)) throw new Error("Cannot send messages to this user");
                    rec("dm", { id, message });
                }
            })
        }
    };
    guild.edit = async (opts) => rec("guild.edit", { opts });
    guild.emojis = { create: async (opts) => rec("emoji.create", { opts }) };
    return guild;
}

const opsOf = (guild, op) => guild.calls.filter((c) => c.op === op);
const resultOf = (results, label) => {
    const r = results.find((x) => x.label === label);
    assert.ok(r, `résultat « ${label} » absent : ${results.map((x) => x.label).join(", ")}`);
    return r;
};
const writeBackup = (guild, backup) => {
    const dir = path.join(process.env.BACKUP_DIR, "guilds");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${guild.id}.json`), JSON.stringify({ roles: [], channels: [], ...backup }));
};

test("1. supprime ce que l'attaquant a créé : salons avant catégories, rôles, webhooks, bots bannis", async () => {
    const guild = makeGuild({
        channels: [
            { id: "cat", name: "spam-cat", type: ChannelType.GuildCategory },
            { id: "spam", name: "spam" }
        ],
        roles: [{ id: "r1", name: "Pirate" }],
        members: ["bot1"],
        webhooks: ["w1"]
    });
    const { results } = await restoreIncident(guild, [
        entry(AuditLogEvent.ChannelCreate, "cat", [change("type", undefined, ChannelType.GuildCategory)], {
            targetName: "spam-cat"
        }),
        entry(AuditLogEvent.ChannelCreate, "spam", [], { targetName: "spam" }),
        entry(AuditLogEvent.ChannelCreate, "gone", [], { targetName: "gone" }),
        entry(AuditLogEvent.RoleCreate, "r1", [], { targetName: "Pirate" }),
        entry(AuditLogEvent.WebhookCreate, "w1", [], { targetName: "hook" }),
        entry(AuditLogEvent.WebhookCreate, "w2", [], { targetName: "hook2" }),
        entry(AuditLogEvent.BotAdd, "bot1", [], { targetName: "Nuker" })
    ]);

    assert.deepStrictEqual(
        opsOf(guild, "channel.delete").map((c) => c.id),
        ["spam", "cat"]
    );
    assert.deepStrictEqual(
        opsOf(guild, "role.delete").map((c) => c.id),
        ["r1"]
    );
    assert.deepStrictEqual(
        opsOf(guild, "webhook.delete").map((c) => c.id),
        ["w1"]
    );
    assert.deepStrictEqual(
        opsOf(guild, "member.ban").map((c) => c.id),
        ["bot1"]
    );
    assert.strictEqual(resultOf(results, "#gone").detail, "déjà supprimé");
    assert.strictEqual(resultOf(results, "hook2").detail, "déjà supprimé");
    assert.ok(results.every((r) => r.ok));
});

test("2 + 9. débannit les bannis ; bannis et expulsés reçoivent une invitation en MP", async () => {
    const guild = makeGuild({ channels: [{ id: "general", name: "général" }], closedDms: ["u2"] });
    const { results } = await restoreIncident(guild, [
        entry(AuditLogEvent.MemberBanAdd, "u1", [], { targetName: "alice" }),
        entry(AuditLogEvent.MemberKick, "u2", [], { targetName: "bob" })
    ]);

    assert.deepStrictEqual(
        opsOf(guild, "unban").map((c) => c.id),
        ["u1"]
    );
    const [invite] = opsOf(guild, "invite");
    assert.strictEqual(invite.id, "general");
    assert.strictEqual(invite.opts.maxUses, 4);
    const dms = opsOf(guild, "dm");
    assert.deepStrictEqual(
        dms.map((d) => d.id),
        ["u1"]
    );
    assert.match(dms[0].message, /banni de \*\*Serveur test\*\*/);
    assert.match(dms[0].message, /discord\.gg\/retour/);
    assert.match(resultOf(results, "2 membre(s) expulsé(s)/banni(s)").detail, /1\/2$/);
});

test("9. sans salon où créer une invitation : échec noté", async () => {
    const guild = makeGuild({ channels: [{ id: "lecture", name: "lecture", canInvite: false }] });
    const { results } = await restoreIncident(guild, [entry(AuditLogEvent.MemberKick, "u1")]);
    const r = resultOf(results, "1 membre(s) expulsé(s)/banni(s)");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.detail, "aucun salon pour créer une invitation");
});

test("3. recrée un rôle capturé en direct, le rend à ses membres et le replace", async () => {
    const guild = makeGuild({ members: ["m1"] });
    handlers[Events.GuildRoleDelete]({
        id: "mod",
        guild: {
            id: guild.id,
            members: {
                cache: new Collection([
                    ["m1", { id: "m1", _roles: ["mod"] }],
                    ["m2", { id: "m2", _roles: [] }]
                ])
            }
        },
        managed: false,
        name: "Modo",
        color: 5,
        hoist: true,
        position: 3,
        mentionable: false,
        permissions: { bitfield: 8n },
        unicodeEmoji: null
    });

    const { results, roleMap } = await restoreIncident(guild, [entry(AuditLogEvent.RoleDelete, "mod")]);

    const [created] = opsOf(guild, "role.create");
    assert.strictEqual(created.opts.name, "Modo");
    assert.strictEqual(created.opts.color, 5);
    assert.strictEqual(created.opts.hoist, true);
    assert.strictEqual(created.opts.permissions, 8n);
    assert.deepStrictEqual(opsOf(guild, "member.roles.add"), [
        { op: "member.roles.add", id: "m1", roles: ["new-Modo"] }
    ]);
    assert.deepStrictEqual(opsOf(guild, "role.setPositions")[0].positions, [{ role: "new-Modo", position: 3 }]);
    assert.strictEqual(roleMap.get("mod"), "new-Modo");
    assert.strictEqual(resultOf(results, "@Modo").detail, "rendu à 1/1 membre(s)");
});

test("3. rôle sans capture : sauvegarde, puis journal d'audit, sinon échec ; du plus haut au plus bas", async () => {
    const guild = makeGuild();
    writeBackup(guild, {
        roles: [
            { id: "saved", name: "Sauvé", color: 0, hoist: false, mentionable: false, permissions: "0", position: 2 }
        ]
    });
    const { results } = await restoreIncident(guild, [
        entry(AuditLogEvent.RoleDelete, "audit", [change("name", "Audit"), change("permissions", "1024")]),
        entry(AuditLogEvent.RoleDelete, "saved"),
        entry(AuditLogEvent.RoleDelete, "none")
    ]);

    assert.deepStrictEqual(
        opsOf(guild, "role.create").map((c) => c.opts.name),
        ["Sauvé", "Audit"]
    );
    assert.strictEqual(opsOf(guild, "role.create")[1].opts.permissions, 1024n);
    const r = resultOf(results, "@none");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.detail, "données du rôle introuvables");
});

test("4. recrée les salons : catégorie d'abord, parent et permissions remappés vers les rôles recréés", async () => {
    const guild = makeGuild();
    const overwrite = (id, type, allow, deny) => [
        id,
        { id, type, allow: { bitfield: allow }, deny: { bitfield: deny } }
    ];
    handlers[Events.ChannelDelete]({
        id: "txt",
        name: "annonces",
        type: ChannelType.GuildText,
        parentId: "cat",
        rawPosition: 1,
        topic: "infos",
        guild: { id: guild.id },
        permissionOverwrites: {
            cache: new Collection([
                overwrite("mod", 0, 1024n, 0n),
                overwrite("fantome", 0, 0n, 0n),
                overwrite("u9", 1, 0n, 2048n)
            ])
        }
    });
    handlers[Events.ChannelDelete]({
        id: "cat",
        name: "Infos",
        type: ChannelType.GuildCategory,
        rawPosition: 0,
        guild: { id: guild.id },
        permissionOverwrites: { cache: new Collection() }
    });

    const { channelMap } = await restoreIncident(guild, [
        entry(AuditLogEvent.ChannelDelete, "txt"),
        entry(AuditLogEvent.ChannelDelete, "cat"),
        entry(AuditLogEvent.RoleDelete, "mod", [change("name", "Modo")])
    ]);

    const creates = opsOf(guild, "channel.create");
    assert.deepStrictEqual(
        creates.map((c) => c.opts.name),
        ["Infos", "annonces"]
    );
    const annonces = creates[1].opts;
    assert.strictEqual(annonces.parent, "new-Infos");
    assert.strictEqual(annonces.topic, "infos");
    // Le rôle recréé remplace l'ancien ; un rôle disparu est ignoré ; un membre est gardé tel quel
    assert.deepStrictEqual(annonces.permissionOverwrites, [
        { id: "new-Modo", type: 0, allow: 1024n, deny: 0n },
        { id: "u9", type: 1, allow: 0n, deny: 2048n }
    ]);
    assert.strictEqual(channelMap.get("cat"), "new-Infos");
    assert.strictEqual(channelMap.get("txt"), "new-annonces");
});

test("4. si Discord refuse la création complète (ex. débit audio), réessaie avec le minimum", async () => {
    const guild = makeGuild({
        createChannel: (opts) => {
            if (opts.bitrate !== undefined) throw new Error("Invalid bitrate");
        }
    });
    writeBackup(guild, {
        channels: [
            {
                id: "voc",
                name: "Vocal",
                type: ChannelType.GuildVoice,
                parentId: null,
                position: 0,
                bitrate: 384000,
                userLimit: 5,
                permissionOverwrites: []
            }
        ]
    });
    const { results } = await restoreIncident(guild, [entry(AuditLogEvent.ChannelDelete, "voc")]);

    const creates = opsOf(guild, "channel.create");
    assert.strictEqual(creates.length, 2);
    assert.strictEqual(creates[0].opts.bitrate, 384000);
    assert.ok(!("bitrate" in creates[1].opts));
    assert.ok(resultOf(results, "#Vocal").ok);
});

test("4. salon introuvable partout : échec noté", async () => {
    const guild = makeGuild();
    const { results } = await restoreIncident(guild, [entry(AuditLogEvent.ChannelDelete, "x")]);
    const r = resultOf(results, "#x");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.detail, "données du salon introuvables");
});

test("5. annule les modifications, de la plus récente à la plus ancienne", async () => {
    const guild = makeGuild({
        roles: [
            { id: "r1", name: "Hacked" },
            { id: "r2", name: "Membre" }
        ],
        channels: [{ id: "c1", name: "pwned" }],
        members: ["m1"]
    });
    const { results } = await restoreIncident(guild, [
        entry(AuditLogEvent.RoleUpdate, "r1", [change("name", "Membres", "Hacked"), change("permissions", "0", "8")]),
        entry(AuditLogEvent.ChannelUpdate, "c1", [change("name", "général", "pwned"), change("topic", null, "x")]),
        entry(AuditLogEvent.ChannelOverwriteCreate, "c1", [], { extra: { id: "r1", type: "0" } }),
        entry(AuditLogEvent.ChannelOverwriteUpdate, "c1", [change("allow", "0", "8"), change("deny", "1024", "0")], {
            extra: { id: "u5", type: 1 }
        }),
        entry(AuditLogEvent.MemberRoleUpdate, "m1", [
            change("$add", undefined, [{ id: "r1" }]),
            change("$remove", undefined, [{ id: "r2" }])
        ]),
        entry(AuditLogEvent.MemberUpdate, "m1", [
            change("nick", "Bob", "lol"),
            change("communication_disabled_until", null, "2099-01-01T00:00:00Z")
        ])
    ]);

    assert.deepStrictEqual(
        guild.calls.map((c) => c.op),
        [
            "member.nick",
            "member.timeout",
            "member.roles.remove",
            "member.roles.add",
            "rest.put",
            "rest.delete",
            "channel.edit",
            "role.edit"
        ]
    );
    const [roleEdit] = opsOf(guild, "role.edit");
    assert.strictEqual(roleEdit.opts.name, "Membres");
    assert.strictEqual(roleEdit.opts.permissions, 0n);
    const [channelEdit] = opsOf(guild, "channel.edit");
    assert.strictEqual(channelEdit.opts.name, "général");
    assert.strictEqual(channelEdit.opts.topic, null);
    assert.strictEqual(opsOf(guild, "rest.delete")[0].route, Routes.channelPermission("c1", "r1"));
    assert.deepStrictEqual(opsOf(guild, "rest.put")[0], {
        op: "rest.put",
        route: Routes.channelPermission("c1", "u5"),
        body: { type: 1, allow: "0", deny: "1024" }
    });
    assert.deepStrictEqual(opsOf(guild, "member.roles.remove")[0].roles, ["r1"]);
    assert.deepStrictEqual(opsOf(guild, "member.roles.add")[0].roles, ["r2"]);
    assert.strictEqual(opsOf(guild, "member.nick")[0].nick, "Bob");
    assert.strictEqual(opsOf(guild, "member.timeout")[0].value, null);
    assert.ok(results.every((r) => r.ok));
});

test("5. une modification impossible est notée sans arrêter la suite", async () => {
    const guild = makeGuild({ channels: [{ id: "c1", name: "ok" }] });
    const { results } = await restoreIncident(guild, [
        entry(AuditLogEvent.ChannelUpdate, "c1", [change("name", "avant", "après")], { targetName: "ok" }),
        entry(AuditLogEvent.RoleUpdate, "absent", [change("name", "A", "B")], { targetName: "absent" }),
        entry(AuditLogEvent.ChannelUpdate, "disparu", [change("name", "X", "Y")], { targetName: "disparu" }),
        entry(AuditLogEvent.MemberUpdate, "parti", [change("nick", "a", "b")], { targetName: "parti" })
    ]);

    assert.strictEqual(resultOf(results, "Membre parti").detail, "membre parti");
    assert.deepStrictEqual(resultOf(results, "Salon #disparu"), {
        category: "updates",
        label: "Salon #disparu",
        ok: false,
        detail: "salon introuvable"
    });
    assert.strictEqual(resultOf(results, "Rôle @absent").detail, "rôle introuvable");
    assert.strictEqual(opsOf(guild, "channel.edit")[0].opts.name, "avant");
});

test("6–8. paramètres du serveur, emojis, et ce qui ne peut pas être annulé", async () => {
    const guild = makeGuild();
    handlers[Events.GuildEmojiDelete]({
        id: "e1",
        name: "pog",
        animated: false,
        guild: { id: guild.id },
        imageURL: () => "https://cdn.example/e1.png"
    });
    const { results } = await restoreIncident(guild, [
        entry(AuditLogEvent.GuildUpdate, guild.id, [
            change("name", "Mon serveur", "PWNED"),
            change("system_channel_id", "c1", null),
            change("icon_hash", "a", "b")
        ]),
        entry(AuditLogEvent.EmojiDelete, "e1"),
        entry(AuditLogEvent.EmojiDelete, "e2", [change("name", "kek")]),
        entry(AuditLogEvent.MemberPrune, guild.id, [], { extra: { removed: 12 } })
    ]);

    const [edit] = opsOf(guild, "guild.edit");
    assert.strictEqual(edit.opts.name, "Mon serveur");
    assert.strictEqual(edit.opts.systemChannel, "c1");
    assert.deepStrictEqual(opsOf(guild, "emoji.create")[0].opts, {
        attachment: "https://cdn.example/e1.png",
        name: "pog",
        reason: "Irisiabot Anti-Nuke : restauration après attaque"
    });
    assert.strictEqual(resultOf(results, ":kek:").detail, "image de l'emoji introuvable");
    assert.strictEqual(resultOf(results, "Serveur : icon_hash").category, "irreversible");
    assert.strictEqual(resultOf(results, "Purge de 12 membre(s)").category, "irreversible");
});
