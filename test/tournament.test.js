const test = require("node:test");
const assert = require("node:assert");

const { Economy } = require("../utils/db");
const tn = require("../utils/tournament");

// Générateur pseudo-aléatoire reproductible
function seeded(seed = 1) {
    let s = seed;
    return () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
    };
}

function playAll(bracket) {
    // Le joueur « a » gagne toujours
    let m;
    while ((m = tn.playableMatches(bracket)[0])) tn.applyResult(bracket, m.a, m.b);
}

test("tournoi : tableau de 8 complet sans exemption", () => {
    const ids = ["1", "2", "3", "4", "5", "6", "7", "8"];
    const b = tn.buildBracket(ids, seeded(3));
    assert.strictEqual(b.rounds.length, 3);
    assert.strictEqual(b.rounds[0].length, 4);
    assert.deepStrictEqual(new Set(b.rounds[0].flatMap((m) => [m.a, m.b])), new Set(ids));
    assert.strictEqual(tn.playableMatches(b).length, 4);
});

test("tournoi : 5 joueurs → 3 exemptions, jamais deux exemptés face à face", () => {
    for (let seed = 1; seed < 30; seed++) {
        const b = tn.buildBracket(["a", "b", "c", "d", "e"], seeded(seed));
        assert.strictEqual(b.rounds[0].length, 4);
        const byes = b.rounds[0].filter((m) => m.b === tn.BYE || m.a === tn.BYE);
        assert.strictEqual(byes.length, 3);
        for (const m of b.rounds[0]) assert.ok(!(m.a === tn.BYE && m.b === tn.BYE));
        // Les exemptés sont déjà qualifiés
        for (const m of byes) assert.ok(m.winner && m.winner !== tn.BYE);
        playAll(b);
        assert.ok(["a", "b", "c", "d", "e"].includes(tn.championOf(b)));
    }
});

test("tournoi : 3 joueurs vont jusqu'au bout", () => {
    const b = tn.buildBracket(["x", "y", "z"], seeded(7));
    playAll(b);
    const p = tn.placements(b);
    assert.ok(p.champion && p.finalist);
    assert.strictEqual(p.semis.length, 1);
});

test("tournoi : un résultat hors tableau est ignoré", () => {
    const b = tn.buildBracket(["1", "2", "3", "4"], seeded(2));
    const [m] = tn.playableMatches(b);
    const other = ["1", "2", "3", "4"].find((id) => id !== m.a && id !== m.b);
    assert.strictEqual(tn.applyResult(b, m.a, other), false);
    assert.strictEqual(tn.applyResult(b, m.b, m.a), true);
    assert.strictEqual(m.winner, m.b);
    // Déjà joué : on ne rejoue pas
    assert.strictEqual(tn.applyResult(b, m.a, m.b), false);
});

test("tournoi : forfait d'un joueur en attente d'adversaire", () => {
    const b = tn.buildBracket(["1", "2", "3", "4"], seeded(5));
    const [m1, m2] = b.rounds[0];
    tn.applyResult(b, m1.a, m1.b); // m1.a attend en finale
    tn.withdraw(b, m1.a);
    assert.strictEqual(tn.championOf(b), null);
    tn.applyResult(b, m2.a, m2.b); // le vainqueur de m2 gagne la finale par forfait
    assert.strictEqual(tn.championOf(b), m2.a);
});

test("tournoi : répartition des gains 60/25/15", () => {
    const b = tn.buildBracket(["1", "2", "3", "4", "5", "6", "7", "8"], seeded(11));
    playAll(b);
    const prizes = tn.computePrizes(100_000, b);
    const { champion, finalist, semis } = tn.placements(b);
    assert.strictEqual(prizes[champion], 60_000);
    assert.strictEqual(prizes[finalist], 25_000);
    assert.deepStrictEqual(
        semis.map((id) => prizes[id]),
        [7_500, 7_500]
    );
    assert.strictEqual(
        Object.values(prizes).reduce((s, v) => s + v, 0),
        100_000
    );
});

test("tournoi : la part d'un forfait revient au vainqueur", () => {
    const b = tn.buildBracket(["1", "2", "3", "4"], seeded(9));
    const [m1, m2] = b.rounds[0];
    tn.applyResult(b, m1.a, m1.b);
    tn.applyResult(b, m2.a, m2.b);
    tn.withdraw(b, m2.a); // le finaliste abandonne
    const prizes = tn.computePrizes(1000, b);
    assert.strictEqual(prizes[m2.a], undefined);
    assert.strictEqual(
        Object.values(prizes).reduce((s, v) => s + v, 0),
        1000
    );
});

test("tournoi : inscriptions, cagnotte et remboursement en base", () => {
    const eco = new Economy(":memory:");
    for (const id of ["o", "a", "b", "c"]) eco.addMoney(id, 10_000);
    const r = eco.tournaments.create({
        guildId: "g",
        channelId: "ch",
        game: "morpion",
        fee: 1_000,
        bonus: 5_000,
        size: 4,
        organizerId: "o"
    });
    assert.ok(r.ok);
    assert.strictEqual(eco.getUser("o").money, 5_000);
    assert.deepStrictEqual(
        eco.tournaments.create({
            guildId: "g",
            channelId: "ch",
            game: "pfc",
            fee: 0,
            bonus: 0,
            size: 4,
            organizerId: "a"
        }),
        { ok: false, error: "active" }
    );
    assert.strictEqual(eco.tournaments.join(r.id, "a"), "ok");
    assert.strictEqual(eco.tournaments.join(r.id, "a"), "already");
    assert.strictEqual(eco.tournaments.join(r.id, "b"), "ok");
    assert.strictEqual(eco.getUser("a").money, 9_000);
    assert.strictEqual(eco.tournaments.leave(r.id, "b"), "ok");
    assert.strictEqual(eco.getUser("b").money, 10_000);
    eco.addMoney("c", -10_000);
    assert.strictEqual(eco.tournaments.join(r.id, "c"), "money");

    assert.ok(eco.tournaments.cancel(r.id));
    assert.strictEqual(eco.getUser("a").money, 10_000);
    assert.strictEqual(eco.getUser("o").money, 10_000);
    assert.strictEqual(eco.tournaments.cancel(r.id), false);
    eco.close();
});

test("tournoi : un résultat de partie fait avancer le tableau et paie le vainqueur", async () => {
    const eco = new Economy(":memory:");
    const ids = ["p1", "p2", "p3", "p4"];
    for (const id of ids) eco.addMoney(id, 1_000);
    const { id } = eco.tournaments.create({
        guildId: "g",
        channelId: "ch",
        game: "puissance4",
        fee: 1_000,
        bonus: 0,
        size: 4,
        organizerId: "p1"
    });
    for (const p of ids) eco.tournaments.join(id, p);
    eco.tournaments.start(id, tn.buildBracket(ids, seeded(4)));

    const client = { channels: { fetch: async () => null } }; // pas de Discord : les annonces sont ignorées
    const play = async (winner, loser, extra = {}) =>
        tn.onResult(client, eco, {
            game: "puissance4",
            vsBot: false,
            players: [winner, loser],
            winnerId: winner,
            ...extra
        });

    // Partie contre le bot ou autre jeu : ignorée
    const [m] = tn.playableMatches(eco.tournaments.get(id).bracket);
    await play(m.a, m.b, { vsBot: true });
    await tn.onResult(client, eco, { game: "morpion", vsBot: false, players: [m.a, m.b], winnerId: m.a });
    assert.strictEqual(tn.playableMatches(eco.tournaments.get(id).bracket).length, 2);

    let t;
    while ((t = eco.tournaments.get(id)).status === "en_cours") {
        const next = tn.playableMatches(t.bracket)[0];
        await play(next.a, next.b);
    }
    assert.strictEqual(t.status, "termine");
    assert.strictEqual(eco.getUser(t.winnerId).money, 2_400); // 60 % de 4 000
    assert.strictEqual(eco.tournaments.winsOf(t.winnerId), 1);
    assert.strictEqual(
        ids.reduce((s, p) => s + eco.getUser(p).money, 0),
        4_000
    );
    assert.strictEqual(eco.tournaments.topChampions()[0].userId, t.winnerId);
    eco.close();
});
