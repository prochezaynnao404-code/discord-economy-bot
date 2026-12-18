const path = require("path");
const express = require("express");

const { getFactorySession, submitAction, factoryView, sessionIcon } = require("../utils/factorySessions");

/*
==================================================
ROUTES DE L'USINE (jeu de clics des entreprises)
GET  /usine/:jeton            page du jeu (HTML)
GET  /api/usine/:jeton        état de l'usine vu par ce joueur
GET  /api/usine/:jeton/logo   logo de l'entreprise (PNG)
POST /api/usine/:jeton        { type: "click" | "buy" | "sell" | "delocalize" | "expand" | "contract" | "build" | "ship", … } : voir submitAction
==================================================
*/

const PAGE = path.join(__dirname, "factory.html");

function noStore(res) {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex");
}

function mountFactoryRoutes(app) {
    app.get("/usine/:token", (req, res) => {
        noStore(res);
        res.sendFile(PAGE);
    });

    app.get("/api/usine/:token", (req, res) => {
        noStore(res);
        const session = getFactorySession(req.params.token);
        if (!session) return res.status(404).json({ error: "expired" });
        res.json(factoryView(session));
    });

    app.get("/api/usine/:token/logo", async (req, res) => {
        noStore(res);
        const session = getFactorySession(req.params.token);
        if (!session) return res.status(404).json({ error: "expired" });
        res.set("X-Content-Type-Options", "nosniff");
        res.type("png").send(await sessionIcon(session));
    });

    app.post("/api/usine/:token", express.json({ limit: "1kb" }), (req, res) => {
        noStore(res);
        const { status, error, ...done } = submitAction(req.params.token, req.body);
        if (status === "expired") return res.status(404).json({ error: "expired" });
        if (status === "invalid") return res.status(400).json({ error: "invalid" });
        const session = getFactorySession(req.params.token);
        if (!session) return res.status(404).json({ error: "expired" });
        // Même refusée (prix qui a changé…), l'action renvoie l'état à jour
        const { sold, stars, complexLevel, perk, shipped, contract, titles } = done;
        res.status(status === "refused" ? 409 : 200).json({
            error,
            sold,
            stars,
            complexLevel,
            perk,
            shipped,
            contract,
            titles,
            state: factoryView(session)
        });
    });

    app.use("/api/usine", (err, req, res, next) => {
        if (!err) return next();
        // Erreur de lecture du JSON (4xx) ou erreur interne
        if (err.status >= 400 && err.status < 500) return res.status(400).json({ error: "invalid" });
        console.error("❌ Usine web :", err);
        res.status(500).json({ error: "Erreur du serveur." });
    });
}

module.exports = { mountFactoryRoutes };
