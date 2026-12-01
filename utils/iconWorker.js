const { createCanvas, loadImage } = require("@napi-rs/canvas");

/*
==================================================
CONVERSION D'UN LOGO IMPORTÉ (processus séparé)
Lancé par normalizeIcon (utils/businessProfile.js) : image sur stdin, PNG carré sur stdout.
Une image corrompue peut faire planter le décodeur natif (segfault), ce qu'aucun
try/catch ne rattrape : ici, seul ce petit processus s'arrête, pas le bot.
==================================================
*/

async function main(size) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const image = await loadImage(Buffer.concat(chunks));
    const side = Math.min(image.width, image.height);
    if (!side) throw new Error("image vide");

    // Carré centré : les bords qui dépassent sont coupés
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
    process.stdout.write(await canvas.encode("png"));
}

main(Number(process.argv[2])).catch(() => {
    process.exitCode = 1;
});
