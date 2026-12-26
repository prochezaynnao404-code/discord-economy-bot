const fs = require("fs");
const path = require("path");
const express = require("express");

const {
    getCitySession,
    cityView,
    submitDonation,
    submitHouse,
    submitWord,
    submitVote
} = require("../utils/citySessions");

/*
==================================================
ROUTES DE LA VILLE DES MONUMENTS
GET  /ville/:jeton        page de la ville (HTML)
GET  /ville3d.js          moteur 3D de la page (fichiers de web/city3d réunis)
GET  /api/ville/:jeton    état de la ville vu par ce joueur
POST /api/ville/:jeton    { amount } : verser au chantier en cours
POST /api/ville/:jeton/maison    { part, item } : changer le style de sa maison
POST /api/ville/:jeton/mot       { text } : son mot du livre d'or ; { remove } : effacer (admin)
POST /api/ville/:jeton/vote      { kind, rank } : voter pour le prochain monument
==================================================
*/

const PAGE = path.join(__dirname, "city.html");

function noStore(res) {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex");
}

// Réunit les fichiers du moteur 3D en un seul script, avec un mini "require" pour le navigateur
function bundle3d() {
    const dir = path.join(__dirname, "city3d");
    const modules = fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(".js"))
        .map((name) => {
            const code = fs.readFileSync(path.join(dir, name), "utf8");
            return `${JSON.stringify("./" + name.slice(0, -3))}: (module, require) => {\n${code}\n}`;
        });
    return `(() => {
"use strict";
const files = {${modules.join(",\n")}};
const loaded = {};
const load = (name) => {
    if (!loaded[name]) files[name]((loaded[name] = { exports: {} }), load);
    return loaded[name].exports;
};
window.createCity3D = load("./main").createCity3D;
window.cityClock = load("./calendar").cityClock;
window.cityPlan = { ...load("./plan"), garlandColors: load("./festivals").garlandColors };
})();`;
}

function mountCityRoutes(app) {
    app.get("/ville/:token", (req, res) => {
        noStore(res);
        res.sendFile(PAGE);
    });

    const engine = bundle3d();
    app.get("/ville3d.js", (req, res) => {
        res.set("Cache-Control", "no-cache");
        res.type("js").send(engine);
    });

    app.get("/api/ville/:token", (req, res) => {
        noStore(res);
        const session = getCitySession(req.params.token);
        if (!session) return res.status(404).json({ error: "expired" });
        res.json(cityView(session));
    });

    app.post("/api/ville/:token", express.json({ limit: "1kb" }), async (req, res, next) => {
        try {
            noStore(res);
            const { status, error, completed, titles } = await submitDonation(req.params.token, req.body);
            if (status === "expired") return res.status(404).json({ error: "expired" });
            if (status === "invalid") return res.status(400).json({ error: "invalid" });
            const session = getCitySession(req.params.token);
            if (!session) return res.status(404).json({ error: "expired" });
            // Même refusé, le don renvoie l'état à jour
            res.status(status === "refused" ? 409 : 200).json({ error, completed, titles, state: cityView(session) });
        } catch (err) {
            next(err);
        }
    });

    for (const [name, submit] of Object.entries({ maison: submitHouse, mot: submitWord, vote: submitVote })) {
        app.post(`/api/ville/:token/${name}`, express.json({ limit: "1kb" }), (req, res) => {
            noStore(res);
            const { status, error, message } = submit(req.params.token, req.body);
            if (status === "expired") return res.status(404).json({ error: "expired" });
            if (status === "invalid") return res.status(400).json({ error: "invalid" });
            const state = cityView(getCitySession(req.params.token));
            res.status(status === "refused" ? 409 : 200).json({ error, message, state });
        });
    }

    app.use("/api/ville", (err, req, res, next) => {
        if (!err) return next();
        if (err.status >= 400 && err.status < 500) return res.status(400).json({ error: "invalid" });
        console.error("❌ Ville web :", err);
        res.status(500).json({ error: "Erreur du serveur." });
    });
}

module.exports = { mountCityRoutes };
