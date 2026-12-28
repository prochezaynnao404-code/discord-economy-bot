const { MAT } = require("./mesh");

/*
==================================================
VILLE 3D : PROMENEURS
Le personnage du joueur (clavier ou clic sur le sol) et ceux des autres, dont
la position arrive par à-coups et se rejoint en douceur. Un personnage est
fait de morceaux colorés séparément ; il regarde vers +y dans son dessin.
==================================================
*/

const SPEED = 1.15; // cases par seconde
const HIP = 0.088;
const SHOULDER = 0.168;
const LOST = 4; // au-delà, un autre promeneur est replacé d'un coup
const TAU = Math.PI * 2;
const WHITE = "#ffffff";

const ring = (m, points, color, mat = MAT.WALL, z = 0) =>
    m.lathe(0, 0, z, points, color, mat, { seg: 12, smooth: true });

const PIECES = {
    avatarTorso(m) {
        ring(
            m,
            [
                [0.03, HIP - 0.006],
                [0.036, 0.12],
                [0.04, 0.158],
                [0.03, 0.178],
                [0.012, 0.186]
            ],
            WHITE,
            MAT.TINT
        );
    },
    avatarArm: (m) => m.box(-0.0105, -0.0115, -0.078, 0.021, 0.023, 0.082, WHITE, MAT.TINT, 0),
    avatarLeg(m) {
        m.box(-0.0145, -0.016, -0.076, 0.029, 0.032, 0.082, WHITE, MAT.TINT, 0);
        m.box(-0.016, -0.018, -HIP, 0.032, 0.048, 0.018, "#3a2f2a", MAT.WALL, 0);
    },
    avatarHead(m) {
        m.sphere(0, 0, 0.226, 0.045, WHITE, MAT.TINT, { seg: 14, rings: 10 });
        for (const s of [1, -1]) m.sphere(0.017 * s, 0.041, 0.229, 0.0065, "#23211f", MAT.WALL, { seg: 6, rings: 4 });
    },
    avatarHair(m) {
        m.sphere(0, -0.008, 0.238, 0.047, WHITE, MAT.TINT, { seg: 12, rings: 8 });
    },
    hatcasquette(m) {
        ring(
            m,
            [
                [0.051, 0.25],
                [0.047, 0.274],
                [0.026, 0.29],
                [0.004, 0.294]
            ],
            "#d0453a"
        );
        m.box(-0.032, 0.03, 0.25, 0.064, 0.056, 0.007, "#a93a34", MAT.WALL, 0);
    },
    hatbonnet(m) {
        ring(
            m,
            [
                [0.052, 0.246],
                [0.052, 0.262],
                [0.046, 0.284],
                [0.026, 0.302],
                [0.004, 0.306]
            ],
            "#3f6fb5"
        );
        m.sphere(0, 0, 0.314, 0.016, "#f4f1ea", MAT.WALL, { seg: 8, rings: 6 });
    },
    hatpaille(m) {
        ring(
            m,
            [
                [0.092, 0.252],
                [0.09, 0.258],
                [0.048, 0.262]
            ],
            "#e3c277"
        );
        ring(
            m,
            [
                [0.049, 0.26],
                [0.049, 0.272]
            ],
            "#b5532a"
        );
        ring(
            m,
            [
                [0.048, 0.272],
                [0.044, 0.292],
                [0.004, 0.298]
            ],
            "#e3c277"
        );
    },
    hathautdeforme(m) {
        ring(
            m,
            [
                [0.074, 0.256],
                [0.074, 0.262],
                [0.044, 0.264]
            ],
            "#23252e"
        );
        ring(
            m,
            [
                [0.044, 0.262],
                [0.044, 0.28]
            ],
            "#c0392b"
        );
        ring(
            m,
            [
                [0.044, 0.28],
                [0.047, 0.346],
                [0.004, 0.347]
            ],
            "#23252e"
        );
    },
    hatcouronne(m) {
        ring(
            m,
            [
                [0.047, 0.254],
                [0.05, 0.28]
            ],
            "#f7c948",
            MAT.METAL
        );
        for (let i = 0; i < 6; i++) {
            const [x, y] = [Math.cos((i / 6) * TAU) * 0.048, Math.sin((i / 6) * TAU) * 0.048];
            m.lathe(
                x,
                y,
                0.276,
                [
                    [0.012, 0],
                    [0.001, 0.03]
                ],
                "#f7c948",
                MAT.METAL,
                { seg: 6 }
            );
            m.sphere(x, y, 0.308, 0.006, i % 2 ? "#e03131" : "#4dabf7", MAT.WALL, { seg: 6, rings: 4 });
        }
    }
};

// Place les morceaux d'un personnage : [x, y, z, échelle, cap, roulis, 0, 1, couleur]
function pose(out, { x, y, dir, phase, stride, style }, z) {
    const heading = dir - Math.PI / 2;
    const swing = Math.sin(phase) * 0.75 * stride;
    const top = z + Math.abs(Math.cos(phase)) * 0.008 * stride;
    const [c, s] = [Math.cos(heading), Math.sin(heading)];
    const put = (piece, side, height, roll, color) =>
        out[piece].push([x + c * side, y + s * side, height, 1, heading, roll, 0, 1, color]);
    put("avatarTorso", 0, top, 0, style.shirt);
    put("avatarHead", 0, top, 0, style.skin);
    put("avatarHair", 0, top, 0, style.hair);
    for (const side of [1, -1]) {
        put("avatarLeg", 0.017 * side, z + HIP, swing * side, style.pants);
        put("avatarArm", 0.049 * side, top + SHOULDER, -swing * side, style.shirt);
    }
    const hat = "hat" + style.hat;
    if (Object.hasOwn(PIECES, hat)) put(hat, 0, top, 0, WHITE);
}

const turnTo = (from, to, k) => from + (((((to - from + Math.PI) % TAU) + TAU) % TAU) - Math.PI) * k;

function createPeople() {
    let me = null;
    let others = new Map();
    let input = [0, 0]; // clavier : [droite, avant], vu depuis la caméra
    let path = [];

    function animate(p, moved, dt) {
        const walking = moved > dt * 0.1;
        p.stride += ((walking ? 1 : 0) - p.stride) * Math.min(1, dt * 10);
        p.phase += moved * 22;
    }

    // yaw : direction de la caméra autour du personnage
    function moveMe(ground, yaw, dt) {
        let [dx, dy] = [0, 0];
        const reach = SPEED * dt;
        const [right, ahead] = input;
        if (right || ahead) {
            path = [];
            const l = Math.hypot(right, ahead);
            dx = ((-Math.sin(yaw) * right - Math.cos(yaw) * ahead) / l) * reach;
            dy = ((Math.cos(yaw) * right - Math.sin(yaw) * ahead) / l) * reach;
        } else if (path.length) {
            const [tx, ty] = [path[0][0] - me.x, path[0][1] - me.y];
            const far = Math.hypot(tx, ty);
            const k = Math.min(1, reach / Math.max(1e-6, far));
            [dx, dy] = [tx * k, ty * k];
            if (k === 1) path = path.slice(1);
        }
        const [x, y] = ground.step([me.x, me.y], dx, dy);
        const moved = Math.hypot(x - me.x, y - me.y);
        if (dx || dy) me.dir = turnTo(me.dir, Math.atan2(dy, dx), Math.min(1, dt * 12));
        if (path.length && moved < reach * 0.05) path = []; // coincé
        [me.x, me.y] = [x, y];
        animate(me, moved, dt);
    }

    function moveOther(p, dt) {
        const [dx, dy] = [p.goal.x - p.x, p.goal.y - p.y];
        const far = Math.hypot(dx, dy);
        // Va un peu plus vite s'il a pris du retard
        const k = far > LOST ? 1 : Math.min(1, (SPEED * dt * Math.max(0.9, far * 2.4)) / Math.max(1e-6, far));
        p.x += dx * k;
        p.y += dy * k;
        const dir = far > 0.03 ? Math.atan2(dy, dx) : p.goal.dir;
        p.dir = turnTo(p.dir, dir, Math.min(1, dt * 9));
        animate(p, far > LOST ? 0 : far * k, dt);
    }

    return {
        get me() {
            return me;
        },
        enter([x, y], style) {
            me = { x, y, dir: -Math.PI / 4, phase: 0, stride: 0, style };
            path = [];
        },
        leave() {
            me = null;
            [path, input] = [[], [0, 0]];
        },
        dress(style) {
            if (me) me.style = style;
        },
        steer(right, ahead) {
            input = [right, ahead];
        },
        goTo(ground, target) {
            if (me) path = ground.path([me.x, me.y], target);
        },
        // La ville a changé : le personnage ne doit pas se retrouver dans un mur
        settle(ground) {
            path = [];
            if (me) [me.x, me.y] = ground.nearest(me.x, me.y);
        },
        setOthers(list) {
            others = new Map(
                list.map((p) => {
                    const known = others.get(p.id) ?? { x: p.x, y: p.y, dir: p.dir, phase: 0, stride: 0 };
                    return [p.id, { ...known, id: p.id, style: p.style, goal: { x: p.x, y: p.y, dir: p.dir } }];
                })
            );
        },
        // Fait avancer tout le monde. { items, heads: [{ id, at }] } ; id null pour le joueur
        update(ground, yaw, dt) {
            if (me) moveMe(ground, yaw, dt);
            for (const p of others.values()) moveOther(p, dt);
            const items = Object.fromEntries(Object.keys(PIECES).map((k) => [k, []]));
            const heads = [];
            for (const p of [...(me ? [me] : []), ...others.values()]) {
                const z = ground.height(p.x, p.y);
                pose(items, p, z);
                heads.push({ id: p.id ?? null, at: [p.x, p.y, z + 0.4] });
            }
            return { items, heads };
        }
    };
}

module.exports = { PIECES, createPeople };
