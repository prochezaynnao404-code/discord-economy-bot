/*
==================================================
ÉCHIQUIER WEB : ce que voit un joueur, et ses coups
Sans Discord ni Express : la commande /echecs branche ces fonctions sur une session.
state : { chess, whiteIndex, turn, result, lastMove, drawOffer }
players : [{ name, isBot }, ...] ; index : joueur concerné, null = spectateur
==================================================
*/

function checkSquare(chess) {
    if (!chess.inCheck()) return null;
    return (
        chess
            .board()
            .flat()
            .find((p) => p && p.type === "k" && p.color === chess.turn())?.square ?? null
    );
}

function webView(state, index, players, { vsBot = false, level = null, resultText = "" } = {}) {
    const { chess } = state;
    const spectator = index === null || index === undefined;
    // Un spectateur voit l'échiquier côté blancs (côté du joueur humain contre le bot)
    const color = spectator ? (vsBot && state.whiteIndex === 1 ? "b" : "w") : index === state.whiteIndex ? "w" : "b";
    const over = Boolean(state.result);
    const yourTurn = !spectator && !over && state.turn === index;
    const mover = players[state.turn];

    let status;
    if (over) status = resultText;
    else if (yourTurn) status = chess.inCheck() ? "Échec ! À toi de jouer." : "À toi de jouer.";
    else if (mover.isBot) status = "Le bot réfléchit…";
    else status = `Au tour de ${mover.name}${chess.inCheck() ? " (échec !)" : ""}…`;

    const drawOffer = state.drawOffer ?? null;
    let notice = null;
    if (!over && drawOffer !== null) {
        if (spectator || drawOffer !== index) notice = `🤝 ${players[drawOffer].name} propose la nulle.`;
        else notice = "🤝 Tu as proposé la nulle.";
    }
    return {
        spectator,
        you: spectator ? null : players[index].name,
        color,
        canDraw: !spectator && !vsBot && !over,
        drawOffered: !spectator && drawOffer !== null && drawOffer !== index,
        white: players[state.whiteIndex].name,
        black: players[1 - state.whiteIndex].name,
        vsBot,
        botColor: vsBot ? (players[state.whiteIndex].isBot ? "w" : "b") : null,
        level,
        fen: chess.fen(),
        turn: chess.turn(),
        yourTurn,
        moves: yourTurn
            ? chess.moves({ verbose: true }).map((m) => ({
                  from: m.from,
                  to: m.to,
                  promotion: m.promotion ?? null,
                  capture: Boolean(m.captured)
              }))
            : [],
        lastMove: state.lastMove ? { from: state.lastMove.from, to: state.lastMove.to } : null,
        check: checkSquare(chess),
        history: chess.history(),
        status,
        notice,
        over,
        version: `${chess.history().length}:${over ? 1 : 0}:${drawOffer ?? "-"}`
    };
}

// Coup demandé par la page : { error } ou { move } (coup appliqué à state.chess)
function webPlay(state, index, { from, to, promotion }) {
    if (index === null || index === undefined) return { error: "Tu regardes la partie." };
    if (state.result) return { error: "La partie est terminée." };
    if (state.turn !== index) return { error: "Ce n'est pas ton tour." };
    const candidates = state.chess.moves({ verbose: true }).filter((m) => m.from === from && m.to === to);
    if (!candidates.length) return { error: "Coup impossible." };
    const chosen =
        candidates.find((m) => (m.promotion ?? null) === (promotion ?? null)) ??
        (candidates[0].promotion ? null : candidates[0]);
    if (!chosen) return { error: "Choisis la pièce de promotion." };
    return { move: state.chess.move({ from, to, promotion: chosen.promotion }) };
}

module.exports = { webView, webPlay };
