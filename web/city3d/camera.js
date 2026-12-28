/*
==================================================
VILLE 3D : CAMÉRA
Tourne autour d'un point au sol. Glisser : tourner ; clic droit, Maj ou deux
doigts : déplacer ; molette ou pincer : zoomer ; flèches et +/- au clavier.
Les mouvements rejoignent leur but en douceur.
==================================================
*/

const FOV = 0.44;
const [PITCH_MIN, PITCH_MAX] = [0.24, 1.45];
// Vitesse à laquelle la vue rejoint son but : collée à la main, ou en douceur pour un trajet (« Aller chez moi »)
const [FOLLOW_HAND, FOLLOW_TRIP] = [30, 6];
const IDLE_AFTER = 1500; // ms sans geste avant de considérer la vue au repos
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
}

function lookAt(eye, target) {
    const norm = (v) => {
        const l = Math.hypot(...v);
        return v.map((n) => n / l);
    };
    const f = norm(target.map((t, i) => t - eye[i]));
    const s = norm([f[1], -f[0], 0]);
    const u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]];
    const dot = (a) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
    return new Float32Array([
        ...[s[0], u[0], -f[0], 0],
        ...[s[1], u[1], -f[1], 0],
        ...[s[2], u[2], -f[2], 0],
        ...[dot(s), dot(u), -dot(f), 1]
    ]);
}

const ortho = (r, near, far) =>
    new Float32Array([
        1 / r,
        0,
        0,
        0,
        0,
        1 / r,
        0,
        0,
        0,
        0,
        -2 / (far - near),
        0,
        0,
        0,
        -(far + near) / (far - near),
        1
    ]);

function perspective(aspect, near, far) {
    const f = 1 / Math.tan(FOV / 2);
    const d = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * d, -1, 0, 0, 2 * far * near * d, 0]);
}

function invert(m) {
    const out = new Float32Array(16);
    const b = [];
    for (let i = 0; i < 2; i++)
        for (const [p, q] of [
            [0, 1],
            [0, 2],
            [0, 3],
            [1, 2],
            [1, 3],
            [2, 3]
        ])
            b.push(m[i * 8 + p] * m[i * 8 + 4 + q] - m[i * 8 + q] * m[i * 8 + 4 + p]);
    const det = 1 / (b[0] * b[11] - b[1] * b[10] + b[2] * b[9] + b[3] * b[8] - b[4] * b[7] + b[5] * b[6]);
    const at = (a, x, c, y, d, z) => (a * x - c * y + d * z) * det;
    out[0] = at(m[5], b[11], m[6], b[10], m[7], b[9]);
    out[1] = -at(m[1], b[11], m[2], b[10], m[3], b[9]);
    out[2] = at(m[13], b[5], m[14], b[4], m[15], b[3]);
    out[3] = -at(m[9], b[5], m[10], b[4], m[11], b[3]);
    out[4] = -at(m[4], b[11], m[6], b[8], m[7], b[7]);
    out[5] = at(m[0], b[11], m[2], b[8], m[3], b[7]);
    out[6] = -at(m[12], b[5], m[14], b[2], m[15], b[1]);
    out[7] = at(m[8], b[5], m[10], b[2], m[11], b[1]);
    out[8] = at(m[4], b[10], m[5], b[8], m[7], b[6]);
    out[9] = -at(m[0], b[10], m[1], b[8], m[3], b[6]);
    out[10] = at(m[12], b[4], m[13], b[2], m[15], b[0]);
    out[11] = -at(m[8], b[4], m[9], b[2], m[11], b[0]);
    out[12] = -at(m[4], b[9], m[5], b[7], m[6], b[6]);
    out[13] = at(m[0], b[9], m[1], b[7], m[2], b[6]);
    out[14] = -at(m[12], b[3], m[13], b[1], m[14], b[0]);
    out[15] = at(m[8], b[3], m[9], b[1], m[10], b[0]);
    return out;
}

function apply(m, [x, y, z]) {
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [0, 1, 2].map((i) => (m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]) / w);
}

// cam : { x, y, z, yaw, pitch, dist }
function viewFrom(cam, aspect) {
    const flat = Math.cos(cam.pitch) * cam.dist;
    const eye = [
        cam.x + Math.cos(cam.yaw) * flat,
        cam.y + Math.sin(cam.yaw) * flat,
        cam.z + Math.sin(cam.pitch) * cam.dist
    ];
    const proj = perspective(aspect, Math.max(0.3, cam.dist * 0.08), cam.dist + 330);
    return { eye, proj, matrix: multiply(proj, lookAt(eye, [cam.x, cam.y, cam.z])) };
}

// Plus petite distance d'où tous ces points sont visibles
function fitDistance(cam, aspect, points) {
    let [lo, hi] = [5, 300];
    for (let i = 0; i < 24; i++) {
        const dist = (lo + hi) / 2;
        const { matrix } = viewFrom({ ...cam, dist }, aspect);
        const inside = points.every((p) => {
            const [x, y] = apply(matrix, p);
            return Math.abs(x) < 0.97 && Math.abs(y) < 0.9;
        });
        if (inside) hi = dist;
        else lo = dist;
    }
    return hi;
}

function createCamera(canvas, { calm, onClick, onHover }) {
    const goal = { x: 0, y: 0, z: 0, yaw: Math.PI / 4, pitch: 0.56, dist: 50 };
    const now = { ...goal, yaw: goal.yaw - 0.9, pitch: 1.05, dist: 110 };
    let limits = { center: [0, 0], radius: 12, points: [] };
    let touched = false;
    let follow = FOLLOW_TRIP;
    let lastGesture = 0;
    let walking = false; // la vue suit un promeneur
    const byHand = () => {
        touched = true;
        follow = FOLLOW_HAND;
        lastGesture = performance.now();
    };
    const trip = () => {
        follow = FOLLOW_TRIP;
        lastGesture = performance.now();
    };

    const aspect = () => Math.max(0.2, canvas.clientWidth / Math.max(1, canvas.clientHeight));

    // Plus petite distance d'où toute la ville est visible
    function fit() {
        [goal.x, goal.y] = limits.center;
        Object.assign(goal, {
            z: 0.6,
            yaw: Math.PI / 4 + Math.round((goal.yaw - Math.PI / 4) / (Math.PI * 2)) * Math.PI * 2,
            pitch: 0.56
        });
        goal.dist = fitDistance(goal, aspect(), limits.points);
        touched = false;
        trip();
    }

    // Point du sol sous le pointeur
    function ray(clientX, clientY) {
        const r = canvas.getBoundingClientRect();
        const [x, y] = [((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2];
        const { eye, matrix } = viewFrom(now, aspect());
        const far = apply(invert(matrix), [x, y, 0.9]);
        return { eye, dir: far.map((v, i) => v - eye[i]) };
    }
    function ground(clientX, clientY) {
        const { eye, dir } = ray(clientX, clientY);
        if (dir[2] > -1e-3) return null;
        const t = -eye[2] / dir[2];
        return [eye[0] + dir[0] * t, eye[1] + dir[1] * t];
    }
    function move(x, y) {
        const [dx, dy] = [x - limits.center[0], y - limits.center[1]];
        const k = Math.min(1, limits.radius / Math.max(0.01, Math.hypot(dx, dy)));
        goal.x = limits.center[0] + dx * k;
        goal.y = limits.center[1] + dy * k;
    }
    function zoom(factor, clientX, clientY) {
        const next = clamp(goal.dist / factor, walking ? 2.2 : 6, walking ? 16 : limits.radius * 9);
        const point = walking || clientX === undefined ? null : ground(clientX, clientY);
        const k = 1 - next / goal.dist;
        if (point) move(goal.x + (point[0] - goal.x) * k, goal.y + (point[1] - goal.y) * k);
        goal.dist = next;
        byHand();
    }
    function turn(dx, dy) {
        goal.yaw -= dx;
        goal.pitch = clamp(goal.pitch + dy, PITCH_MIN, PITCH_MAX);
        byHand();
    }
    function pan(dx, dy) {
        if (walking) return turn(dx * 0.0065, dy * 0.005);
        const k = (goal.dist * Math.tan(FOV / 2) * 2) / Math.max(1, canvas.clientHeight);
        const [c, s] = [Math.cos(goal.yaw), Math.sin(goal.yaw)];
        const depth = (dy * k) / Math.max(0.35, Math.sin(goal.pitch));
        move(goal.x + s * dx * k - c * depth, goal.y - c * dx * k - s * depth);
        byHand();
    }

    const pointers = new Map();
    let moved = 0;
    canvas.addEventListener("pointerdown", (e) => {
        if (!pointers.size) moved = 0;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button > 0 || e.shiftKey });
        canvas.setPointerCapture(e.pointerId);
        onHover(null);
    });
    canvas.addEventListener("pointermove", (e) => {
        const prev = pointers.get(e.pointerId);
        if (!prev) return e.pointerType === "mouse" && onHover(ray(e.clientX, e.clientY), e.clientX, e.clientY);
        const [dx, dy] = [e.clientX - prev.x, e.clientY - prev.y];
        moved += Math.hypot(dx, dy);
        const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
        pointers.set(e.pointerId, { ...prev, x: e.clientX, y: e.clientY });
        if (moved < 6) return;
        canvas.classList.add("dragging");
        if (other) {
            const [a, b] = [
                Math.hypot(prev.x - other.x, prev.y - other.y),
                Math.hypot(e.clientX - other.x, e.clientY - other.y)
            ];
            const spin =
                Math.atan2(e.clientY - other.y, e.clientX - other.x) - Math.atan2(prev.y - other.y, prev.x - other.x);
            if (a > 10) zoom(b / a);
            if (Math.abs(spin) < 1) turn(-spin, 0);
            pan(dx / 2, dy / 2);
        } else if (prev.pan) pan(dx, dy);
        else turn(dx * 0.0065, dy * 0.005);
    });
    const release = (e) => {
        const known = pointers.delete(e.pointerId);
        if (pointers.size) return;
        canvas.classList.remove("dragging");
        if (known && e.type === "pointerup" && moved < 6) onClick(ray(e.clientX, e.clientY));
    };
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("pointerleave", () => onHover(null));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener(
        "wheel",
        (e) => {
            e.preventDefault();
            zoom(Math.exp(-clamp(e.deltaY, -200, 200) * 0.0015), e.clientX, e.clientY);
        },
        { passive: false }
    );
    canvas.addEventListener("keydown", (e) => {
        const keys = {
            ArrowLeft: () => turn(0.15, 0),
            ArrowRight: () => turn(-0.15, 0),
            ArrowUp: () => turn(0, 0.1),
            ArrowDown: () => turn(0, -0.1),
            "+": () => zoom(1.2),
            "-": () => zoom(1 / 1.2)
        };
        if (!keys[e.key]) return;
        e.preventDefault();
        keys[e.key]();
    });

    return {
        fit,
        zoom,
        setLimits(next) {
            limits = next;
        },
        // Suit un promeneur
        follow(x, y, z) {
            if (!walking) {
                Object.assign(goal, { dist: 5, pitch: 0.62 });
                trip();
            }
            walking = true;
            Object.assign(goal, { x, y, z });
            touched = true;
        },
        unfollow() {
            walking = false;
        },
        get goal() {
            return goal;
        },
        project(point, matrix) {
            const [x, y, z] = apply(matrix, point);
            const [w, h] = [canvas.clientWidth, canvas.clientHeight];
            const seen = z < 1 && Math.abs(x) < 1.05 && Math.abs(y) < 1.05;
            return { x: ((x + 1) / 2) * w, y: ((1 - y) / 2) * h, seen };
        },
        focus(x, y, h) {
            const near = Math.max(9, h * 3.6 + 5);
            Object.assign(goal, {
                x,
                y,
                z: h * 0.4,
                dist: Math.min(goal.dist, near),
                pitch: clamp(goal.pitch, 0.35, 0.75)
            });
            touched = true;
            trip();
        },
        get touched() {
            return touched;
        },
        get idle() {
            return !pointers.size && performance.now() - lastGesture > IDLE_AFTER;
        },
        update(dt, time) {
            const k = calm ? 1 : 1 - Math.exp(-dt * follow);
            for (const key of Object.keys(goal)) now[key] += (goal[key] - now[key]) * k;
            // Léger balancement tant que personne n'a touché à la vue
            const sway = calm || touched ? 0 : Math.sin(time * 0.12) * dt * 0.012;
            goal.yaw += sway;
            return viewFrom(now, aspect());
        }
    };
}

module.exports = { multiply, lookAt, ortho, invert, apply, viewFrom, fitDistance, createCamera };
