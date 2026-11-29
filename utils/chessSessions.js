const crypto = require("crypto");

const { publicUrl } = require("./drawSessions");

/*
==================================================
ÉCHIQUIER WEB
Chaque joueur humain d'une partie /echecs reçoit un lien secret vers /echecs/<jeton> :
un vrai échiquier où l'on clique (ou glisse) sa pièce puis sa case, comme sur chess.com.
La page lit l'état (view) et envoie ses coups (play) ; la partie Discord suit.
==================================================
*/

const sessions = new Map(); // jeton -> session

const webChessEnabled = () => Boolean(publicUrl());

/**
 * view() : état de la partie vu par ce joueur (objet JSON)
 * play({ from, to, promotion }) : { error } si refusé, sinon { ok: true }
 * act(action) : "resign" | "draw" -> Promise<{ error } | { ok: true }> (absent = spectateur)
 * ttl : durée de vie en ms (prolongée à chaque coup)
 */
function openChessSession({ userId = null, view, play, act = null, ttl = 60 * 60 * 1000 }) {
    const token = crypto.randomBytes(24).toString("base64url");
    const session = {
        token,
        userId,
        view,
        play,
        act,
        ttl,
        expiresAt: Date.now() + ttl,
        url: `${publicUrl()}/echecs/${token}`
    };
    sessions.set(token, session);
    return session;
}

function getChessSession(token, now = Date.now()) {
    const session = typeof token === "string" ? sessions.get(token) : null;
    if (!session) return null;
    if (session.expiresAt <= now) {
        sessions.delete(token);
        return null;
    }
    return session;
}

const SQUARE = /^[a-h][1-8]$/;
const PROMO = /^[qrbn]$/;

// Coup reçu de la page : { status: "expired" | "invalid" } ou { status: "ok" } / { status: "refused", error }
function submitMove(token, body, now = Date.now()) {
    const session = getChessSession(token, now);
    if (!session) return { status: "expired" };
    const { from, to, promotion } = body || {};
    if (!SQUARE.test(from ?? "") || !SQUARE.test(to ?? "") || (promotion != null && !PROMO.test(promotion))) {
        return { status: "invalid" };
    }
    const result = session.play({ from, to, promotion: promotion ?? undefined });
    if (result?.error) return { status: "refused", error: result.error };
    session.expiresAt = now + session.ttl;
    return { status: "ok" };
}

const ACTIONS = new Set(["resign", "draw"]);

// Abandon / nulle demandés par la page : même statuts que submitMove
async function submitAction(token, body, now = Date.now()) {
    const session = getChessSession(token, now);
    if (!session) return { status: "expired" };
    const action = body?.action;
    if (!ACTIONS.has(action)) return { status: "invalid" };
    if (!session.act) return { status: "refused", error: "Tu regardes la partie." };
    const result = await session.act(action);
    if (result?.error) return { status: "refused", error: result.error };
    session.expiresAt = Math.max(session.expiresAt, now + 60 * 1000);
    return { status: "ok" };
}

// Fin de partie : la page reste lisible encore un moment (résultat), puis le lien expire
function expireChessSession(session, delay = 10 * 60 * 1000) {
    if (!session) return;
    session.expiresAt = Math.min(session.expiresAt, Date.now() + delay);
}

setInterval(() => {
    const now = Date.now();
    for (const [token, s] of sessions) if (s.expiresAt <= now) sessions.delete(token);
}, 60 * 1000).unref();

module.exports = {
    openChessSession,
    getChessSession,
    submitMove,
    submitAction,
    expireChessSession,
    webChessEnabled
};
