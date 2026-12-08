const path = require("path");
const express = require("express");

const { getBossSession, bossView, submitBossAction } = require("../utils/bossSessions");

/*
==================================================
ROUTES DE L'ARÈNE (boss de serveur)
GET  /arene/:jeton        page du combat (HTML)
GET  /api/arene/:jeton    état du combat vu par ce joueur
POST /api/arene/:jeton    { type: "click", clicks } | { type: "upgrade", key }
==================================================
*/

const PAGE = path.join(__dirname, "boss.html");

function noStore(res) {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex");
}

function mountBossRoutes(app) {
    app.get("/arene/:token", (req, res) => {
        noStore(res);
        res.sendFile(PAGE);
    });

    app.get("/api/arene/:token", (req, res) => {
        noStore(res);
        const session = getBossSession(req.params.token);
        if (!session) return res.status(404).json({ error: "expired" });
        res.json(bossView(session));
    });

    app.post("/api/arene/:token", express.json({ limit: "1kb" }), async (req, res, next) => {
        try {
            noStore(res);
            const { status, error, hit } = await submitBossAction(req.params.token, req.body);
            if (status === "expired") return res.status(404).json({ error: "expired" });
            if (status === "invalid") return res.status(400).json({ error: "invalid" });
            const session = getBossSession(req.params.token);
            if (!session) return res.status(404).json({ error: "expired" });
            // Même refusée, l'action renvoie l'état à jour
            res.status(status === "refused" ? 409 : 200).json({ error, hit, state: bossView(session) });
        } catch (err) {
            next(err);
        }
    });

    app.use("/api/arene", (err, req, res, next) => {
        if (!err) return next();
        if (err.status >= 400 && err.status < 500) return res.status(400).json({ error: "invalid" });
        console.error("❌ Arène web :", err);
        res.status(500).json({ error: "Erreur du serveur." });
    });
}

module.exports = { mountBossRoutes };
