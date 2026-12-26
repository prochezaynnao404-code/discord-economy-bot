/*
==================================================
VILLE : PLAN (partagé par la 3D, le dessin 2D de la page et la photo du bot)
Îlots de 3 cases séparés par des rues d'une case, 4 par rangée, en damier
monument / maisons. Les nouveaux monuments s'ajoutent derrière les anciens.
==================================================
*/

const PITCH = 4;
const COLS = 4;
const LOTS = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1]
];

/**
 * state : { monuments, residents, firms }
 * Rangées en damier pour les monuments (8 maisons chacune), puis rangées de quartiers.
 * Les entreprises ont leurs propres îlots, à la suite des maisons.
 */
function layout(state) {
    const mixed = Math.ceil(state.monuments.length / 2);
    const homeBlocks = Math.ceil(state.residents.length / LOTS.length);
    const firmBlocks = Math.ceil(state.firms.length / LOTS.length);
    const rows = mixed + Math.max(0, Math.ceil((homeBlocks + firmBlocks - mixed * 2) / COLS));
    const blocks = [];
    let lots = 0;
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < COLS; col++) {
            const isMonument = row < mixed && (row + col) % 2 === 0;
            const isFirm = !isMonument && lots >= homeBlocks && lots < homeBlocks + firmBlocks;
            blocks.push({
                x: col * PITCH,
                y: -row * PITCH,
                monument: isMonument ? row * 2 + (col >> 1) : null,
                firms: isFirm ? (lots - homeBlocks) * LOTS.length : null,
                homes: isMonument || isFirm ? null : lots * LOTS.length
            });
            if (!isMonument) lots++;
        }
    }
    return { rows, blocks: blocks.sort((a, b) => a.x + a.y - (b.x + b.y)) };
}

// Contour naturel de l'île, agrandi de grow cases
function shoreline(rows, grow) {
    const [hw, hd] = [COLS * 2 + 0.5, rows * 2 + 0.5];
    const [cx, cy] = [hw - 1, 3.95 - hd];
    return Array.from({ length: 96 }, (_, i) => {
        const t = (i / 96) * Math.PI * 2;
        const [c, s] = [Math.cos(t), Math.sin(t)];
        const wobble = 0.32 * Math.sin(t * 3 + 1) + 0.24 * Math.sin(t * 5 + 2) + 0.14 * Math.sin(t * 9);
        const bend = (v) => Math.sign(v) * Math.abs(v) ** 0.25;
        return [cx + bend(c) * (hw * 1.07 + 0.6 + grow + wobble), cy + bend(s) * (hd * 1.07 + 0.6 + grow + wobble)];
    });
}

module.exports = { PITCH, COLS, LOTS, layout, shoreline };
