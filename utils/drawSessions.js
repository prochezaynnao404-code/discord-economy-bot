const crypto = require("crypto");

const { isValidPixels } = require("./drawing");

/*
==================================================
DESSIN À LA MAIN (page web)
Un éditeur Discord (atelier ou pinceau du jeu) ouvre une session : un lien secret
et temporaire vers la page /dessin/<jeton>. La page renvoie les pixels au fil des
traits ; la session prévient l'éditeur (onChange) qui met Discord à jour.
==================================================
*/

const sessions = new Map(); // jeton -> session

function publicUrl() {
    const base = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "";
    return base.replace(/\/+$/, "");
}

// Le dessin à la main n'est proposé que si le bot a une adresse publique
const webDrawingEnabled = () => Boolean(publicUrl());

/**
 * userId : seul joueur concerné (affiché sur la page)
 * pixels() : pixels actuels (texte de 256 caractères) ; onChange(pixels) : nouveau dessin reçu
 * title / subtitle : affichés sur la page ; ttl : durée de vie en ms (prolongée à chaque envoi)
 */
function openSession({ userId, title, subtitle = "", pixels, onChange, ttl = 15 * 60 * 1000 }) {
    const token = crypto.randomBytes(24).toString("base64url");
    const session = {
        token,
        userId,
        title,
        subtitle,
        pixels,
        onChange,
        ttl,
        expiresAt: Date.now() + ttl,
        closed: false,
        url: `${publicUrl()}/dessin/${token}`
    };
    sessions.set(token, session);
    return session;
}

function getSession(token, now = Date.now()) {
    const session = typeof token === "string" ? sessions.get(token) : null;
    if (!session) return null;
    if (session.closed || session.expiresAt <= now) {
        sessions.delete(token);
        return null;
    }
    return session;
}

// Dessin reçu de la page : "ok" | "invalid" | "expired"
function submitPixels(token, pixels, now = Date.now()) {
    const session = getSession(token, now);
    if (!session) return "expired";
    if (!isValidPixels(pixels)) return "invalid";
    session.expiresAt = now + session.ttl;
    if (pixels !== session.pixels()) session.onChange(pixels);
    return "ok";
}

function closeSession(session) {
    if (!session) return;
    session.closed = true;
    sessions.delete(session.token);
}

// Ménage des sessions expirées
setInterval(() => {
    const now = Date.now();
    for (const [token, s] of sessions) if (s.closed || s.expiresAt <= now) sessions.delete(token);
}, 60 * 1000).unref();

module.exports = { openSession, getSession, submitPixels, closeSession, webDrawingEnabled, publicUrl };
