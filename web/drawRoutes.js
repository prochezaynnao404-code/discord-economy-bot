const path = require("path");
const express = require("express");

const { SIZE, PALETTE } = require("../utils/drawing");
const { getSession, submitPixels } = require("../utils/drawSessions");

/*
==================================================
ROUTES DU DESSIN À LA MAIN
GET  /dessin/:jeton      page de dessin (HTML)
GET  /api/dessin/:jeton  état de la session (titre, pixels, palette)
POST /api/dessin/:jeton  { pixels } : nouveau dessin
==================================================
*/

const PAGE = path.join(__dirname, "draw.html");

function noStore(res) {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex");
}

function mountDrawRoutes(app) {
    app.get("/dessin/:token", (req, res) => {
        noStore(res);
        res.sendFile(PAGE);
    });

    app.get("/api/dessin/:token", (req, res) => {
        noStore(res);
        const session = getSession(req.params.token);
        if (!session) return res.status(404).json({ error: "expired" });
        res.json({
            title: session.title,
            subtitle: session.subtitle,
            size: SIZE,
            palette: PALETTE.map((c) => ({ name: c.name, hex: c.hex })),
            pixels: session.pixels(),
            expiresAt: session.expiresAt
        });
    });

    app.post("/api/dessin/:token", express.json({ limit: "4kb" }), (req, res) => {
        noStore(res);
        const status = submitPixels(req.params.token, req.body?.pixels);
        if (status === "expired") return res.status(404).json({ error: "expired" });
        if (status === "invalid") return res.status(400).json({ error: "invalid" });
        const session = getSession(req.params.token);
        res.json({ ok: true, expiresAt: session?.expiresAt ?? null });
    });

    // JSON mal formé ou trop gros
    app.use("/api/dessin", (err, req, res, next) => {
        if (!err) return next();
        res.status(400).json({ error: "invalid" });
    });
}

module.exports = { mountDrawRoutes };
