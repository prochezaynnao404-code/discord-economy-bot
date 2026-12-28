const { GIFEncoder, quantize, applyPalette } = require("gifenc");

/*
==================================================
FABRICATION DE GIF
Une seule palette pour toute l'animation, donc les couleurs ne tremblent pas.
Un point qui n'a pas changé depuis l'image d'avant n'est pas réécrit : le
fichier est bien plus léger.
==================================================
*/

const CLEAR = 255; // dernière couleur de la palette : « ne change rien »
const STEP = 3; // un point sur trois suffit pour choisir les couleurs

const wordsOf = (bytes) => new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);

function paletteOf(images) {
    const parts = images.map((image) => wordsOf(image).filter((_, i) => i % STEP === 0));
    const sample = new Uint32Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const part of parts) {
        sample.set(part, at);
        at += part.length;
    }
    const colors = quantize(new Uint8Array(sample.buffer), CLEAR);
    while (colors.length <= CLEAR) colors.push([0, 0, 0]);
    return colors;
}

/*
draw(i) : points de l'image i (RGBA, un nouveau tableau à chaque fois)
delays : durée de chaque image, en ms
samples : numéros des images qui servent à choisir les couleurs
loop : l'animation recommence sans fin, sinon elle s'arrête sur la dernière image
*/
function makeGif({ width, height, delays, samples, loop, draw }) {
    const palette = paletteOf(samples.map(draw));
    const colors = palette.slice(0, CLEAR);
    const gif = GIFEncoder();
    let before = null;
    for (const [i, delay] of delays.entries()) {
        const image = draw(i);
        const pixels = applyPalette(image, colors);
        const now = wordsOf(image);
        if (before) for (let k = 0; k < now.length; k++) if (now[k] === before[k]) pixels[k] = CLEAR;
        gif.writeFrame(pixels, width, height, {
            ...{ delay, dispose: 1, transparent: i > 0, transparentIndex: CLEAR },
            ...(i ? {} : { palette, repeat: loop ? 0 : -1 })
        });
        before = now;
    }
    gif.finish();
    return Buffer.from(gif.bytes());
}

module.exports = { makeGif };
