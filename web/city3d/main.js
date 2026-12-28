/* global document, devicePixelRatio, matchMedia, requestAnimationFrame, HTMLCanvasElement */
const { Mesh, STRIDE, rgb } = require("./mesh");
const model = { ...require("./props"), ...require("./monuments"), ...require("./projects") };
const glsl = require("./shaders");
const { buildCity, createTraffic, SEA } = require("./scene");
const { createCamera, multiply, lookAt, ortho, invert } = require("./camera");
const { createGround } = require("./ground");
const { PIECES, createPeople } = require("./people");

/*
==================================================
VILLE 3D : MOTEUR DE RENDU (WebGL 2, sans bibliothèque)
createCity3D(canvas, { onSelect, onHover, onLost }) renvoie null si l'appareil
ne sait pas faire : la page garde alors son dessin en 2D.
Si l'affichage est lent, la qualité baisse toute seule.
==================================================
*/

const SHADOW_SIZE = 3072;
const SPARKS = 220;
// Fluidité, en ms : durée d'une image
const IDLE_FRAME = 15;
const SLOW_FRAME = 22;
const HOPELESS_FRAME = 90;
const CHECK_EVERY = 600;
const PAUSE = 1500; // au-delà, la page était en arrière-plan
const MAX_LEVEL = 5;
const FIREWORK_COLORS = ["#ffb52e", "#ff3d5a", "#39b8ff", "#a659ff", "#3dea78", "#ffe9b8"];
const linear = (hex) => rgb(hex).map((v) => (v / 255) ** 2.2);

function createProgram(gl, vs, fs) {
    const program = gl.createProgram();
    for (const [type, source] of [
        [gl.VERTEX_SHADER, vs],
        [gl.FRAGMENT_SHADER, fs]
    ]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
        const { name, type } = gl.getActiveUniform(program, i);
        uniforms[name.replace("[0]", "")] = { at: gl.getUniformLocation(program, name), type };
    }
    return { program, uniforms };
}

// Donne aux shaders les valeurs qu'ils utilisent ; les textures sont { texture }
function setUniforms(gl, { program, uniforms }, values) {
    gl.useProgram(program);
    let unit = 0;
    for (const [name, { at, type }] of Object.entries(uniforms)) {
        const v = values[name];
        if (v === undefined) throw new Error("Valeur manquante : " + name);
        if (type === gl.SAMPLER_2D || type === gl.SAMPLER_2D_SHADOW) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, v.texture);
            gl.uniform1i(at, unit++);
        } else if (type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(at, false, v);
        else if (type === gl.FLOAT) gl.uniform1f(at, v);
        else if (type === gl.FLOAT_VEC2) gl.uniform2fv(at, v);
        else if (type === gl.FLOAT_VEC3) gl.uniform3fv(at, v);
        else gl.uniform4fv(at, v);
    }
}

function createGeometry(gl, { buffer, index }, instanced) {
    const vao = gl.createVertexArray();
    const buffers = [gl.createBuffer(), gl.createBuffer()];
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0]);
    gl.bufferData(gl.ARRAY_BUFFER, buffer, gl.STATIC_DRAW);
    [0, 1, 2, 3].forEach((i) => gl.enableVertexAttribArray(i));
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0);
    gl.vertexAttribPointer(1, 3, gl.BYTE, false, STRIDE, 12);
    gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_BYTE, STRIDE, 15);
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, STRIDE, 16);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[1]);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    if (instanced) {
        buffers.push(gl.createBuffer());
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers[2]);
        for (let i = 0; i < 3; i++) {
            gl.enableVertexAttribArray(4 + i);
            gl.vertexAttribPointer(4 + i, 4, gl.FLOAT, false, 48, i * 16);
            gl.vertexAttribDivisor(4 + i, 1);
        }
    }
    gl.bindVertexArray(null);
    return {
        count: 0,
        place(items) {
            const data = new Float32Array(
                items.flatMap((it) => [...it.slice(0, 8), ...rgb(it[8]).map((c) => c / 255), 1])
            );
            gl.bindBuffer(gl.ARRAY_BUFFER, buffers[2]);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
            this.count = items.length;
        },
        draw() {
            if (instanced && !this.count) return;
            gl.bindVertexArray(vao);
            if (instanced) gl.drawElementsInstanced(gl.TRIANGLES, index.length, gl.UNSIGNED_INT, 0, this.count);
            else {
                gl.vertexAttrib4f(4, 0, 0, 0, 1);
                gl.vertexAttrib4f(5, 0, 0, 0, 1);
                gl.vertexAttrib4f(6, 1, 1, 1, 1);
                gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_INT, 0);
            }
        },
        free() {
            buffers.forEach((b) => gl.deleteBuffer(b));
            gl.deleteVertexArray(vao);
        }
    };
}

function createPoints(gl, data, sizes) {
    const [vao, buffer] = [gl.createVertexArray(), gl.createBuffer()];
    const stride = sizes.reduce((a, b) => a + b) * 4;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    let offset = 0;
    sizes.forEach((size, i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset);
        offset += size * 4;
    });
    gl.bindVertexArray(null);
    return {
        draw(mode) {
            gl.bindVertexArray(vao);
            gl.drawArrays(mode, 0, (data.length * 4) / stride);
        },
        free() {
            gl.deleteBuffer(buffer);
            gl.deleteVertexArray(vao);
        }
    };
}

function createTexture(gl, w, h, format, { filter = gl.LINEAR, data = null, compare = false } = {}) {
    const [base, type] = {
        [gl.RGBA16F]: [gl.RGBA, gl.HALF_FLOAT],
        [gl.R16F]: [gl.RED, gl.FLOAT],
        [gl.RGBA8]: [gl.RGBA, gl.UNSIGNED_BYTE],
        [gl.DEPTH_COMPONENT24]: [gl.DEPTH_COMPONENT, gl.UNSIGNED_INT]
    }[format];
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (data instanceof HTMLCanvasElement) gl.texImage2D(gl.TEXTURE_2D, 0, format, base, type, data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, base, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (compare) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    return { texture, w, h };
}

function createTarget(gl, color, depth) {
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    if (color) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color.texture, 0);
    if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth.texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Rendu HDR refusé");
    return fbo;
}

// Images intermédiaires, à la taille de l'écran
function createScreen(gl, w, h) {
    const textures = [];
    const layer = (lw, lh, format, depth) => {
        const t = createTexture(gl, Math.max(1, lw), Math.max(1, lh), format, depth ? { filter: gl.NEAREST } : {});
        textures.push(t);
        return t;
    };
    const [color, depth] = [layer(w, h, gl.RGBA16F), layer(w, h, gl.DEPTH_COMPONENT24, true)];
    const samples = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)[0] || 0);
    const buffers = [gl.RGBA16F, gl.DEPTH_COMPONENT24].map((format) => {
        const b = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, b);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
        return b;
    });
    const multi = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, multi);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, buffers[0]);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffers[1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Rendu HDR refusé");
    const withTarget = (t) => ({ ...t, fbo: createTarget(gl, t) });
    const chain = Array.from({ length: 6 }, (_, i) => withTarget(layer(w >> (i + 1), h >> (i + 1), gl.RGBA16F)));
    const ups = chain.slice(0, 5).map((t) => withTarget(layer(t.w, t.h, gl.RGBA16F)));
    const ao = withTarget(layer(w >> 1, h >> 1, gl.RGBA8));
    const single = createTarget(gl, color, depth);
    return {
        ...{ w, h, color, depth, multi, single, chain, ups, ao },
        free() {
            textures.forEach((t) => gl.deleteTexture(t.texture));
            buffers.forEach((b) => gl.deleteRenderbuffer(b));
            [multi, single, ao.fbo, ...chain.map((t) => t.fbo), ...ups.map((t) => t.fbo)].forEach((f) =>
                gl.deleteFramebuffer(f)
            );
        }
    };
}

// Lumières de nuit peintes sur un plan de la ville
function lampMap(gl, lights, [x0, y0, size]) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1024;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.globalCompositeOperation = "lighter";
    const k = 1024 / size;
    for (const [x, y, r, color, power] of lights) {
        const [cx, cy, cr] = [(x - x0) * k, (y - y0) * k, r * k];
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr);
        const tint = rgb(color).join(",");
        [
            [0, 1],
            [0.35, 0.55],
            [0.7, 0.16],
            [1, 0]
        ].forEach(([at, a]) => g.addColorStop(at, "rgba(" + tint + "," + a * power + ")"));
        ctx.fillStyle = g;
        ctx.fillRect(cx - cr, cy - cr, cr * 2, cr * 2);
    }
    return createTexture(gl, 1024, 1024, gl.RGBA8, { data: canvas });
}

// Distance de chaque point de la mer à la plage
function shoreMap(gl, outline, [x0, y0, size]) {
    const n = 192;
    const data = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            const [x, y] = [x0 + ((i + 0.5) / n) * size, y0 + ((j + 0.5) / n) * size];
            let [best, inside] = [1e9, false];
            outline.forEach(([ax, ay], k) => {
                const [bx, by] = outline[(k + 1) % outline.length];
                const [ex, ey] = [bx - ax, by - ay];
                const t = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
                best = Math.min(best, Math.hypot(x - ax - ex * t, y - ay - ey * t));
                if (ay > y !== by > y && x < (ex * (y - ay)) / ey + ax) inside = !inside;
            });
            data[j * n + i] = inside ? -best : best;
        }
    }
    return createTexture(gl, n, n, gl.R16F, { data });
}

const MOVING = {
    car: model.car,
    walker: model.walker,
    boat: model.boat,
    cloud: model.cloud,
    bird: model.bird,
    crane: model.craneJib,
    wheel: model.wheel,
    frame: model.frame,
    ...PIECES
};
const shape = (draw) => {
    const m = new Mesh();
    draw(m);
    return m.finish();
};

function sunLight(n) {
    const day = Math.max(0, 1 - n * 2);
    const moon = Math.max(0, n * 2 - 1);
    const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    const dir = n < 0.5 ? mix([0.85, -0.22, 0.72], [0.95, -0.3, 0.1], n * 2) : [-0.25, 0.75, 0.8];
    const l = Math.hypot(...dir);
    const color =
        n < 0.5
            ? mix([3.1, 2.75, 2.15], [3.4, 1.3, 0.4], n * 2).map((v) => v * Math.sqrt(day))
            : [0.13, 0.19, 0.36].map((v) => v * moon);
    return { uSunDir: dir.map((v) => v / l), uSunCol: color };
}

// Premier bâtiment touché par un rayon
function firstHit(plots, { eye, dir }) {
    let [best, found] = [Infinity, null];
    for (const p of plots) {
        const [lo, hi] = [
            [p.x, p.y, 0],
            [p.x + p.s, p.y + p.s, p.h]
        ];
        let [near, far] = [0, Infinity];
        for (let i = 0; i < 3; i++) {
            const [a, b] = [(lo[i] - eye[i]) / dir[i], (hi[i] - eye[i]) / dir[i]];
            near = Math.max(near, Math.min(a, b));
            far = Math.min(far, Math.max(a, b));
        }
        if (near < far && near < best) [best, found] = [near, p.id];
    }
    return found;
}

function start(gl, canvas, { onSelect, onHover, onLost, onPeople }) {
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const programs = {
        scene: createProgram(gl, glsl.sceneVS, glsl.sceneFS),
        shadow: createProgram(gl, glsl.sceneVS, glsl.shadowFS),
        water: createProgram(gl, glsl.waterVS, glsl.waterFS),
        sky: createProgram(gl, glsl.screenVS, glsl.skyFS),
        particles: createProgram(gl, glsl.particleVS, glsl.particleFS),
        fireworks: createProgram(gl, glsl.fireworkVS, glsl.sparkFS),
        ao: createProgram(gl, glsl.screenVS, glsl.aoFS),
        down: createProgram(gl, glsl.screenVS, glsl.downFS),
        up: createProgram(gl, glsl.screenVS, glsl.upFS),
        final: createProgram(gl, glsl.screenVS, glsl.finalFS)
    };
    const moving = Object.fromEntries(
        Object.entries(MOVING).map(([k, draw]) => [k, createGeometry(gl, shape(draw), true)])
    );
    const quad = createPoints(gl, [-1, -1, 1, -1, -1, 1, 1, 1], [2]);
    const sparks = createPoints(
        gl,
        Array.from({ length: SPARKS }, (_, i) => {
            const z = 1 - (2 * (i + 0.5)) / SPARKS;
            const [a, r, k] = [i * 2.39996, Math.sqrt(1 - z * z), 0.82 + Math.random() * 0.18];
            return [Math.cos(a) * r * k, Math.sin(a) * r * k, z * k, Math.random()];
        }).flat(),
        [4]
    );
    const shadowMap = createTexture(gl, SHADOW_SIZE, SHADOW_SIZE, gl.DEPTH_COMPONENT24, { compare: true });
    const shadowTarget = createTarget(gl, null, shadowMap);

    let city = null; // géométrie et textures de la ville affichée
    let screen = null;
    let selected = null;
    let traffic = null;
    let [night, nightGoal] = [0, 0];
    let bursts = [];
    let clock = 0;
    let born = null; // début de l'apparition de la ville
    let [ratio, level, slow, frames] = [1, 0, 0, 0];
    let stopped = false;

    const people = createPeople();
    let ground = null; // où l'on peut marcher

    const pick = (ray) => (city && ray ? firstHit(city.plots, ray) : null);
    // En promenade, un clic mène à cet endroit
    function walkTo(id, { eye, dir }) {
        const p = id && city.plots.find((q) => q.id === id);
        if (p) return people.goTo(ground, [p.x + p.s / 2, p.y + p.s + 0.1]);
        if (dir[2] < -1e-3)
            people.goTo(ground, [eye[0] - (dir[0] * eye[2]) / dir[2], eye[1] - (dir[1] * eye[2]) / dir[2]]);
    }
    const camera = createCamera(canvas, {
        calm,
        onClick: (ray) => {
            const id = pick(ray);
            if (people.me) walkTo(id, ray);
            if (id) onSelect(id);
        },
        onHover: (ray, x, y) => {
            const id = pick(ray);
            canvas.style.cursor = id ? "pointer" : "";
            onHover(id, x, y);
        }
    });

    function build(data, fresh = []) {
        const built = buildCity(data);
        const { center, radius } = built;
        const size = radius * 2 + 6;
        const area = [center[0] - size / 2, center[1] - size / 2, size];
        const wide = [center[0] - size, center[1] - size, size * 2];
        const seeds = built.emitters.flatMap(([x, y, z, kind, count, angle = 0]) =>
            Array.from({ length: count }, (_, i) => [
                x,
                y,
                z,
                kind,
                i / count,
                Math.random(),
                Math.random(),
                angle
            ]).flat()
        );
        city?.free();
        const parts = [
            createGeometry(gl, built.solid),
            createGeometry(gl, built.site),
            createPoints(gl, seeds, [4, 4])
        ];
        const maps = [lampMap(gl, built.lights, area), shoreMap(gl, data.shoreline(data.rows, 0.78), wide)];
        city = {
            ...built,
            snow: data.season === "hiver" ? 1 : 0,
            solid: parts[0],
            site: built.siteInfo && parts[1],
            particles: parts[2],
            lamps: maps[0],
            shore: maps[1],
            area: [area[0], area[1], 1 / size, 1 / size],
            shoreArea: [wide[0], wide[1], 1 / wide[2], 1 / wide[2]],
            free() {
                parts.forEach((p) => p.free());
                maps.forEach((t) => gl.deleteTexture(t.texture));
            }
        };
        traffic = createTraffic(data, center, radius);
        ground = createGround(data, built.plots);
        people.settle(ground);
        const edge = data.shoreline(data.rows, 0.9).map(([x, y]) => [x, y, SEA]);
        const tops = built.plots.map((p) => [p.x + p.s / 2, p.y + p.s / 2, p.h + 0.4]);
        camera.setLimits({ center, radius, points: [...edge, ...tops] });
        fresh.forEach((i) => celebrate("m" + i, 9));
    }

    function celebrate(id, count) {
        const p = city?.plots.find((q) => q.id === id);
        if (!p || calm) return;
        for (let i = 0; i < count; i++) {
            const pickColor = () => linear(FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)]);
            bursts.push({
                at: [
                    p.x + p.s / 2 + (Math.random() - 0.5) * 5,
                    p.y + p.s / 2 + (Math.random() - 0.5) * 5,
                    p.h + 2.6 + Math.random() * 2.2
                ],
                start: clock + 1 + i * 0.42 + Math.random() * 0.2,
                colors: [pickColor(), pickColor()]
            });
        }
    }

    function resize() {
        const [cw, ch] = [canvas.clientWidth, canvas.clientHeight];
        const wanted = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.2e6 / Math.max(1, cw * ch))) * ratio;
        const [w, h] = [Math.max(16, Math.round(cw * wanted)), Math.max(16, Math.round(ch * wanted))];
        if (screen?.w === w && screen.h === h) return;
        screen?.free();
        [canvas.width, canvas.height] = [w, h];
        screen = createScreen(gl, w, h);
    }

    // Baisse la qualité si l'appareil n'arrive pas à suivre, vite s'il en est loin.
    // Encore très lent au plus bas : la page reprend son dessin en 2D
    function adapt(ms) {
        if (document.hidden || ms > PAUSE) return;
        slow += ms;
        frames++;
        if (slow < CHECK_EVERY) return;
        const average = slow / frames;
        [slow, frames] = [0, 0];
        if (average < SLOW_FRAME) return;
        if (level >= MAX_LEVEL) {
            if (average > HOPELESS_FRAME) giveUp();
            return;
        }
        const steps = Math.min(MAX_LEVEL - level, average > SLOW_FRAME * 2 ? 2 : 1);
        level += steps;
        ratio *= 0.8 ** steps;
    }
    function giveUp() {
        stopped = true;
        onLost();
    }

    function drawObjects(program, common) {
        setUniforms(gl, program, { ...common, uCut: 1e3, uGhost: 0, uGrow: common.uGrow });
        city.solid.draw();
        const still = { ...common, uGrow: [0, 0, 1], uCut: 1e3, uGhost: 0 };
        setUniforms(gl, program, { ...still, uSnow: 0 }); // pas de neige sur ce qui bouge
        for (const g of Object.values(moving)) g.draw();
        if (!city.site) return;
        setUniforms(gl, program, { ...still, uCut: city.siteInfo.cut });
        city.site.draw();
    }
    const flush = (program, target, values, w, h) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.viewport(0, 0, w, h);
        setUniforms(gl, program, values);
        quad.draw(gl.TRIANGLE_STRIP);
    };

    function drawShadows(common, uShadowMat) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
        gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 2);
        // Les nuages ont leur propre ombre, plus douce, dans le shader
        const clouds = moving.cloud.count;
        moving.cloud.count = 0;
        drawObjects(programs.shadow, { ...common, uView: uShadowMat });
        moving.cloud.count = clouds;
        gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    function drawScene(common) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, screen.multi);
        gl.viewport(0, 0, screen.w, screen.h);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        setUniforms(gl, programs.sky, common);
        quad.draw(gl.TRIANGLE_STRIP);
        gl.enable(gl.DEPTH_TEST);
        drawObjects(programs.scene, common);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        setUniforms(gl, programs.water, {
            ...common,
            uCenter: city.center,
            uLevel: SEA,
            uShore: city.shore,
            uShoreArea: city.shoreArea
        });
        quad.draw(gl.TRIANGLE_STRIP);
        gl.depthMask(false);
        if (city.site) {
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
            setUniforms(gl, programs.scene, { ...common, uGrow: [0, 0, 1], uCut: city.siteInfo.cut, uGhost: 1 });
            city.site.draw();
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        }
        setUniforms(gl, programs.particles, common);
        city.particles.draw(gl.POINTS);
        gl.blendFunc(gl.ONE, gl.ONE);
        for (const b of bursts) {
            if (clock < b.start - 1.1) continue;
            const [c1, c2] = b.colors;
            // Chaque étincelle est redessinée un peu en retard et plus pâle : elle laisse une traînée
            for (let k = 0; k < (level < 2 ? 7 : 1); k++) {
                const t = clock - b.start - k * 0.035;
                if (k && t < 0) break;
                setUniforms(gl, programs.fireworks, {
                    ...common,
                    uBurst: [...b.at, t],
                    uColor: [...c1, 0.62 ** k],
                    uColor2: [...c2, 1]
                });
                sparks.draw(gl.POINTS);
            }
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, screen.multi);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, screen.single);
        const box = [0, 0, screen.w, screen.h];
        gl.blitFramebuffer(...box, ...box, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    }

    function compose(common, proj) {
        const { color, depth, chain, ups, ao, w, h } = screen;
        gl.disable(gl.DEPTH_TEST);
        if (level < 3)
            flush(
                programs.ao,
                ao.fbo,
                { uDepth: depth, uProjInv: invert(proj), uProj: [proj[0], proj[5]] },
                ao.w,
                ao.h
            );
        else {
            gl.bindFramebuffer(gl.FRAMEBUFFER, ao.fbo);
            gl.clearColor(1, 1, 1, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
        let from = color;
        for (const t of chain) {
            flush(programs.down, t.fbo, { uImage: from }, t.w, t.h);
            from = t;
        }
        // Halos : chaque étage reçoit l'étage plus flou, additionné
        const blur = ups[0];
        flush(programs.up, blur.fbo, { uImage: chain[1] }, blur.w, blur.h);
        for (let i = 4; i >= 1; i--) {
            flush(programs.up, ups[i].fbo, { uImage: from }, ups[i].w, ups[i].h);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            flush(programs.up, ups[i].fbo, { uImage: chain[i] }, ups[i].w, ups[i].h);
            gl.disable(gl.BLEND);
            from = ups[i];
        }
        flush(programs.final, null, { ...common, uImage: color, uBlur: blur, uBloom: from, uAo: ao, uTilt: 0.6 }, w, h);
    }

    let last = performance.now();
    let lastCall = last;
    let tick = 0;
    let shadowMatrix = null;
    function frame(now) {
        if (stopped) return;
        requestAnimationFrame(frame);
        const interval = now - lastCall;
        lastCall = now;
        const ms = now - last;
        // Vue au repos : inutile d'occuper toute la carte graphique d'un écran rapide
        if (camera.idle && !people.me && !bursts.length && ms < IDLE_FRAME) return;
        last = now;
        if (!city || gl.isContextLost() || !canvas.clientWidth) return;
        const dt = Math.min(0.1, ms / 1000);
        clock += dt;
        born ??= clock;
        if (clock - born > 1) adapt(interval);
        if (stopped) return;
        resize();
        const step = calm ? 1 : dt * 0.55;
        night += Math.max(-step, Math.min(step, nightGoal - night));

        const time = calm ? 20 : clock;
        const walkers = people.update(ground, camera.goal.yaw, dt);
        if (people.me) {
            const { x, y } = people.me;
            camera.follow(x, y, ground.height(x, y) + 0.15);
        }
        const { eye, proj, matrix } = camera.update(dt, time);
        onPeople?.(walkers.heads.map(({ id, at }) => ({ id, ...camera.project(at, matrix) })));
        const { beams, ...items } = traffic(time);
        // Un nuage qui passerait devant la vue s'efface
        const reach = Math.hypot(eye[0] - city.center[0], eye[1] - city.center[1], eye[2]);
        items.cloud = items.cloud.map(([x, y, z, scale, ...rest]) => {
            const near = Math.hypot(eye[0] - x, eye[1] - y, eye[2] - z) / reach;
            return [x, y, z, scale * Math.min(1, Math.max(0, (near - 0.85) * 5)), ...rest];
        });
        for (const [name, list] of Object.entries({ ...items, ...walkers.items })) moving[name].place(list);
        const { crane } = city;
        moving.crane.place(
            crane ? [[crane.x, crane.y, crane.z, 1, 0.9 + Math.sin(time * 0.17) * 0.8, 0, 0, 1, "#ffffff"]] : []
        );
        moving.wheel.place(city.wheels.map((at) => [...at, 1, 0, time * 0.12, 0, 1, "#ffffff"]));
        const p = city.plots.find((q) => q.id === selected);
        const pulse = 0.06 + 0.03 * Math.sin(time * 3);
        moving.frame.place(
            p ? [[p.x - pulse, p.y - pulse, model.GROUND + 0.01, p.s + pulse * 2, 0, 0, 0, 1, "#ffffff"]] : []
        );

        bursts = bursts.filter((b) => clock - b.start < 2.6);
        const flash = [0, 0, 0];
        for (const b of bursts) {
            const t = clock - b.start;
            if (t > 0) b.colors[0].forEach((c, i) => (flash[i] += c * Math.exp(-t * 2.4) * 0.16));
        }
        const sun = sunLight(night);
        const [cx, cy] = city.center;
        const far = city.radius * 2;
        if (!shadowMatrix || level < 2 || tick++ % 3 === 0) {
            const from = [cx + sun.uSunDir[0] * far, cy + sun.uSunDir[1] * far, sun.uSunDir[2] * far];
            shadowMatrix = multiply(ortho(city.radius * 1.02, 0.5, far * 2), lookAt(from, [cx, cy, 0]));
            sun.fresh = true;
        }
        const common = {
            ...{ uView: matrix, uTime: time, uNight: night, uEye: eye, uInverse: invert(matrix), ...sun },
            ...{ uShadow: shadowMap, uShadowMat: shadowMatrix, uLamps: city.lamps, uArea: city.area },
            // Les murs entre la vue et le promeneur s'effacent autour de lui
            uPeek: people.me ? [people.me.x, people.me.y, 0.25, 1] : [0, 0, 0, 0],
            uGrow: [cx, cy, calm ? 1 : Math.min(1, (clock - born) / 2.6)],
            uFlash: [...flash, 1],
            uSnow: city.snow,
            uCars: beams.flat(),
            uPixel: screen.h * proj[5] * 0.5
        };
        if (sun.fresh) drawShadows(common, shadowMatrix);
        drawScene(common);
        compose(common, proj);
    }
    requestAnimationFrame(frame);

    return {
        build,
        celebrate,
        fit: camera.fit,
        zoom: camera.zoom,
        get touched() {
            return camera.touched;
        },
        stroll: {
            // Commence devant ce bâtiment, ou au milieu de la ville
            start(id, style) {
                const p = city?.plots.find((q) => q.id === id);
                people.enter(ground.nearest(...(p ? [p.x + p.s / 2, p.y + p.s + 0.1] : [3.5, 1.5])), style);
            },
            stop() {
                people.leave();
                camera.unfollow();
            },
            // Position à envoyer aux autres
            where: () => people.me && { x: people.me.x, y: people.me.y, dir: people.me.dir },
            steer: people.steer,
            dress: people.dress,
            setOthers: people.setOthers
        },
        randomPlot: () => city?.plots[Math.floor(Math.random() * city.plots.length)]?.id,
        // 0 : plein jour, 0.5 : soleil couchant, 1 : nuit
        setNight: (value) => (nightGoal = value),
        select(id, move) {
            selected = id;
            const p = city?.plots.find((q) => q.id === id);
            if (p && move && people.me) people.goTo(ground, [p.x + p.s / 2, p.y + p.s + 0.1]);
            else if (p && move) camera.focus(p.x + p.s / 2, p.y + p.s / 2, p.h);
        }
    };
}

function createCity3D(canvas, handlers) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) return null;
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) return null;
    canvas.addEventListener("webglcontextlost", () => handlers.onLost());
    try {
        return start(gl, canvas, handlers);
    } catch (err) {
        console.error("Ville 3D indisponible :", err);
        return null;
    }
}

module.exports = { createCity3D };
