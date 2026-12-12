/*
==================================================
CHANCE (boost 🍀 donné avec /boost)
Un tirage perdant est relancé une fois avec une probabilité égale
au bonus de chance : +50 % de chance = une relance une fois sur deux.
==================================================
*/

function luckOf(economy, userId, now = Date.now()) {
    return economy?.boosts?.total(userId, "chance", now) || 0;
}

// draw() : fait un tirage ; isWin(résultat) : true si le joueur gagne
function luckyDraw(luck, draw, isWin, rng = Math.random) {
    const first = draw();
    if (luck <= 0 || isWin(first)) return first;
    return rng() < Math.min(1, luck) ? draw() : first;
}

const luckyFor = (economy, userId, draw, isWin) => luckyDraw(luckOf(economy, userId), draw, isWin);

module.exports = { luckOf, luckyDraw, luckyFor };
