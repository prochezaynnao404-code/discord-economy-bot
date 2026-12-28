/* global document, window */

/*
==================================================
VILLE 3D : PROMENADE (page web)
Clavier, gestes, noms au-dessus des têtes, et échange régulier des positions
avec le bot. Les spectateurs voient aussi les promeneurs.
createStroll({ view, labels, send, style, start, onChange })
==================================================
*/

const KEYS = {
    ...{ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" },
    // Position des touches : ZQSD sur un clavier français, WASD sur un clavier anglais
    ...{ KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right" }
};
const RETRY = 4000;
const SHOW_EMOTE = 4000;

function createStroll({ view, labels, send, style, start, onChange }) {
    const tags = new Map(); // promeneur -> { tag, name, bubble }
    const held = new Set();
    let walking = false;
    let wave = null; // geste à envoyer
    let timer = 0;
    let busy = false;
    let closed = false;
    let left = false; // le bot doit encore apprendre le départ
    let myEmote = 0;
    let count = 0;

    function tagFor(id) {
        if (tags.has(id)) return tags.get(id);
        const [tag, name, bubble] = ["div", "span", "b"].map((kind) => document.createElement(kind));
        tag.className = id === null ? "walker me" : "walker";
        tag.append(bubble, name);
        labels.append(tag);
        const made = { tag, name, bubble };
        tags.set(id, made);
        return made;
    }
    function write(id, name, emote) {
        const t = tagFor(id);
        if (t.name.textContent !== name) t.name.textContent = name;
        if (t.bubble.textContent !== (emote ?? "")) t.bubble.textContent = emote ?? "";
        t.bubble.hidden = !emote;
    }
    function keepOnly(ids) {
        for (const [id, { tag }] of tags) {
            if (ids.has(id)) continue;
            tag.remove();
            tags.delete(id);
        }
    }

    // Suit les têtes à l'écran, à chaque image
    function follow(heads) {
        for (const { id, x, y, seen } of heads) {
            const t = tags.get(id);
            if (!t) continue;
            t.tag.hidden = !seen;
            t.tag.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px) translate(-50%,-100%)";
        }
    }

    async function exchange() {
        clearTimeout(timer);
        if (busy || closed) return;
        busy = true;
        let next = RETRY;
        try {
            if (!document.hidden) {
                const me = walking && view.stroll.where();
                const body = me ? { ...me, ...(wave ? { emote: wave } : {}) } : left ? { leave: true } : {};
                [wave, left] = [null, false];
                const data = await send(body);
                if (!data || closed) return (next = 0); // lien expiré, ou 3D arrêtée entre-temps
                view.stroll.setOthers(data.people);
                keepOnly(new Set([...(walking ? [null] : []), ...data.people.map((p) => p.id)]));
                for (const p of data.people) write(p.id, p.name, p.emote);
                next = data.every;
                if (count !== data.people.length) onChange(walking, (count = data.people.length));
            }
        } catch {
            next = RETRY; // le bot ne répond pas : on réessaie plus tard
        } finally {
            busy = false;
            if (next && !closed) timer = setTimeout(exchange, next);
        }
    }

    function steer() {
        const on = (k) => (held.has(k) ? 1 : 0);
        view.stroll.steer(on("right") - on("left"), on("up") - on("down"));
    }
    const typing = (el) => el instanceof window.HTMLElement && el.matches("input, textarea, select");
    // En premier : sinon la caméra tournerait aussi avec les flèches
    window.addEventListener(
        "keydown",
        (e) => {
            const way = KEYS[e.code];
            if (!walking || !way || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
            e.preventDefault();
            e.stopPropagation();
            held.add(way);
            steer();
        },
        true
    );
    window.addEventListener("keyup", (e) => {
        if (held.delete(KEYS[e.code])) steer();
    });
    window.addEventListener("blur", () => {
        held.clear();
        if (walking) steer();
    });
    document.addEventListener("visibilitychange", () => !document.hidden && exchange());

    exchange();
    return {
        follow,
        get walking() {
            return walking;
        },
        toggle() {
            walking = !walking;
            held.clear();
            if (walking) {
                view.stroll.start(start(), style());
                write(null, "Toi");
            } else {
                left = true;
                view.stroll.stop();
                keepOnly(new Set([...tags.keys()].filter((id) => id !== null)));
            }
            onChange(walking, count);
            exchange();
        },
        dress: () => walking && view.stroll.dress(style()),
        emote(symbol) {
            if (!walking) return;
            wave = symbol;
            write(null, "Toi", symbol);
            clearTimeout(myEmote);
            myEmote = setTimeout(() => walking && write(null, "Toi"), SHOW_EMOTE);
            exchange();
        },
        close() {
            clearTimeout(timer);
            closed = true; // la 3D s'est arrêtée : plus d'échange
            walking = false;
            keepOnly(new Set());
        }
    };
}

module.exports = { createStroll };
