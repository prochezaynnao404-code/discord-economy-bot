const path = require("path");
const express = require("express");

const { getChessSession, submitMove, submitAction } = require("../utils/chessSessions");

/*
==================================================
ROUTES DE L'ÉCHIQUIER WEB
GET  /echecs/:jeton      page de l'échiquier (HTML)
GET  /echecs-pieces.ttf  police des pièces (la même que l'image Discord)
GET  /api/echecs/:jeton  état de la partie vu par ce joueur
POST /api/echecs/:jeton  { from, to, promotion? } : jouer un coup
POST /api/echecs/:jeton/action  { action: "resign" | "draw" } : abandonner, proposer ou accepter la nulle
==================================================
*/

const PAGE = path.join(__dirname, "chess.html");
const FONT = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf");

function noStore(res) {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex");
}

function mountChessRoutes(app) {
    app.get("/echecs-pieces.ttf", (req, res) => {
        res.set("Cache-Control", "public, max-age=604800");
        res.sendFile(FONT);
    });

    app.get("/echecs/:token", (req, res) => {
        noStore(res);
        res.sendFile(PAGE);
    });

    app.get("/api/echecs/:token", (req, res) => {
        noStore(res);
        const session = getChessSession(req.params.token);
        if (!session) return res.status(404).json({ error: "expired" });
        res.json(session.view());
    });

    app.post("/api/echecs/:token", express.json({ limit: "1kb" }), (req, res) => {
        noStore(res);
        const { status, error } = submitMove(req.params.token, req.body);
        if (status === "expired") return res.status(404).json({ error: "expired" });
        if (status === "invalid") return res.status(400).json({ error: "invalid" });
        if (status === "refused") return res.status(409).json({ error });
        res.json(getChessSession(req.params.token)?.view() ?? { ok: true });
    });

    app.post("/api/echecs/:token/action", express.json({ limit: "1kb" }), async (req, res) => {
        noStore(res);
        try {
            const { status, error } = await submitAction(req.params.token, req.body);
            if (status === "expired") return res.status(404).json({ error: "expired" });
            if (status === "invalid") return res.status(400).json({ error: "invalid" });
            if (status === "refused") return res.status(409).json({ error });
            res.json(getChessSession(req.params.token)?.view() ?? { ok: true });
        } catch (err) {
            console.error("❌ Échiquier web :", err);
            res.status(500).json({ error: "Erreur du serveur." });
        }
    });

    app.use("/api/echecs", (err, req, res, next) => {
        if (!err) return next();
        res.status(400).json({ error: "invalid" });
    });
}

module.exports = { mountChessRoutes };
