// Riftgate — the Nexus hero: a featured item's art and words, and the rift
// beside them as a gateway to the next one. Rotates through a few highlights.

import { h, icon, clear, coverSrc } from "../app/dom.js";
import { Rift } from "./rift.js";
import { createIntroSound } from "./intro-sound.js";
import { settings } from "../app/api.js";
import { openDetail } from "./detail.js";
import * as journal from "../app/store.js";
import { ambient } from "./ambient.js";
import { flag } from "../app/seals.js";
import { toast } from "./toast.js";
import { lanterns } from "./hallowed.js";
import { yuleScene } from "./yuletide.js";

// slides: [{ item, kicker, kickerIcon, action: { label, icon, run } }]
//
// The gateway: the banner is one world, and the ring is a window onto the
// next. When the banner moves on (every 9 s, a dot, or a click in the ring)
// you travel through it: the window opens over the whole banner, the ring
// rushes past, and a new one opens on the world after that.
const STAY = 9000, TRAVEL = 950, OPEN = 620;
const PHONE = "(max-width: 760px)";

export function hero(slidesPromise) {
    const canvas = h("canvas", { "aria-hidden": "true" });
    const base = h("div.hero-art");
    const beyond = h("div.hero-beyond-art");
    const portal = h("div.hero-beyond", { "aria-hidden": "true" }, beyond);
    const kicker = h("div.hero-kicker");
    const title = h("h1.hero-title", null, "All your worlds.");
    const desc = h("p.hero-desc", null, "One gateway to your games, films, series, anime and books: what's free, what's on sale, what's showing and what's next.");
    const actions = h("div.hero-actions");
    const dots = h("div.hero-dots", { role: "tablist", "aria-label": "Highlights" });
    const copy = h("div.hero-copy", null, kicker, title, desc, actions);
    const el = h("section.hero", { "aria-label": "Highlights" }, base, portal, canvas, lanterns(), yuleScene(), copy, dots);

    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || typeof base.animate !== "function";
    const phone = matchMedia(PHONE);
    // beside the words on a computer, above them on a phone
    const place = () => (phone.matches ? { cx: .5, cy: .36, scale: .8, fit: .3 } : { cx: .74, cy: .385, scale: innerHeight < 800 ? .58 : .66, fit: .2 });
    let ring = { x: 0, y: 0, r: 0 };
    const circle = (r) => `circle(${Math.max(0, r).toFixed(1)}px at ${ring.x.toFixed(1)}px ${ring.y.toFixed(1)}px)`;
    function layout(r) {
        ring = { x: r.cxPx, y: r.hgt * r.o.cy, r: r.R * 1.11 };
        beyond.style.transformOrigin = canvas.style.transformOrigin = `${ring.x}px ${ring.y}px`;
        if (!moving) portal.style.clipPath = circle(next ? ring.r : 0);
    }

    let rift = null, slides = [], i = 0, timer = null, moving = false, next = null, queued = null;
    requestAnimationFrame(() => { rift = new Rift(canvas, { portal: true, intensity: .8, ...place(), onLayout: layout }); rift.setRelics(relics()); });
    const onPhone = () => { if (rift) { Object.assign(rift.o, place()); rift.resize(); } };
    phone.addEventListener("change", onPhone);
    // your rift grows: everything you finish becomes a relic orbiting it
    const offJournal = journal.subscribe((k) => { if (rift && !String(k).startsWith("pref:")) rift.setRelics(relics()); });
    // the old code (secrets.js): a golden storm
    const onSecret = (e) => {
        if (!rift || !el.isConnected || !e.detail || e.detail.id !== "old-code") return;
        let n = 0; const storm = setInterval(() => { if (!el.isConnected || ++n > 14) return clearInterval(storm); rift.strikeNow({ golden: true }); if (n % 3 === 1) zap(); }, 380);
    };
    window.addEventListener("r2-secret", onSecret);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (window.__pendingStorm) { window.__pendingStorm = false; setTimeout(() => onSecret({ detail: { id: "old-code" } }), 700); } }));

    // wide pictures only (see landscape.js); decoded before they're needed, so nothing flashes
    const picture = (s) => (s && s.item.backdrop ? coverSrc(s.item.backdrop) : null);
    const paint = (node, src) => { node.style.backgroundImage = src ? `url("${src}")` : "none"; };
    const ready = (src) => { if (!src) return Promise.resolve(); const im = new Image(); im.src = src; return Promise.race([im.decode().catch(() => {}), new Promise((r) => setTimeout(r, 2500))]); };
    const after = (n) => slides[(n + 1) % slides.length];

    function words(s) {
        clear(kicker).append(icon(s.kickerIcon || "sparkles"), s.kicker);
        title.textContent = s.item.title;
        title.setAttribute("translate", "no"); desc.setAttribute("translate", "no"); // a title and its description, as their source writes them
        desc.textContent = s.item.desc || s.item.sub || "";
        clear(actions).append(
            s.action ? h("button.btn.primary.lg", { type: "button", onclick: s.action.run }, icon(s.action.icon || "play"), s.action.label) : null,
            h("button.btn.lg", { type: "button", onclick: () => openDetail(s.item) }, "Details"));
    }
    function mark() { [...dots.children].forEach((d, k) => d.setAttribute("aria-current", String(k === i))); }

    // the window opens onto the world after this one
    async function openWindow() {
        next = slides.length > 1 ? after(i) : null;
        const src = picture(next);
        await ready(src);
        paint(beyond, src);
        if (calm || !src) { portal.style.clipPath = circle(src ? ring.r : 0); return; }
        portal.animate([{ clipPath: circle(0) }, { clipPath: circle(ring.r) }], { duration: OPEN, easing: "cubic-bezier(.22, 1.18, .36, 1)" });
        portal.style.clipPath = circle(ring.r);
    }

    async function show(n) {
        if (!slides.length) return;
        if (moving) { queued = n; return; }
        const first = !el.classList.contains("is-on");
        i = (n + slides.length) % slides.length;
        const s = slides[i], src = picture(s);
        ambient(s.item, { now: true }); // the whole page takes this world's light
        moving = true;
        try {
            await ready(src);
            if (!el.isConnected && !first) return;
            mark();
            if (first || calm || !src || !ring.r) {
                paint(base, src); words(s); el.classList.add("is-on");
            } else {
                // through the ring: whichever world was picked shows in the window first
                paint(beyond, src);
                const far = Math.hypot(Math.max(ring.x, canvas.clientWidth - ring.x), Math.max(ring.y, canvas.clientHeight - ring.y)) + 20;
                const ease = "cubic-bezier(.62, .02, .2, 1)";
                const go = { duration: TRAVEL, easing: ease, fill: "forwards" };
                const moves = [
                    portal.animate([{ clipPath: circle(ring.r) }, { clipPath: circle(far) }], go),
                    beyond.animate([{ transform: "scale(.86)" }, { transform: "scale(1)" }], { ...go, duration: TRAVEL * .5, easing: "cubic-bezier(.3, 0, .3, 1)" }),
                    base.animate([{ transform: "none", filter: "brightness(1)" }, { transform: "scale(1.12)", filter: "brightness(.5)" }], { ...go, fill: "none" }),
                    canvas.animate([{ transform: "none", opacity: 1 }, { transform: `scale(${(far / ring.r).toFixed(2)})`, opacity: 0 }], go)
                ];
                copy.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-28px)" }], { duration: 260, easing: "ease-in", fill: "forwards" }).finished
                    .then((a) => { words(s); a.cancel(); copy.animate([{ opacity: 0, transform: "translateX(36px)" }, { opacity: 1, transform: "none" }], { duration: 620, delay: 240, easing: "cubic-bezier(.16, 1, .3, 1)", fill: "backwards" }); }, () => {});
                await Promise.all(moves.map((m) => m.finished)).catch(() => {});
                paint(base, src);
                portal.style.clipPath = circle(0);
                moves.forEach((m) => m.cancel());
                canvas.animate([{ transform: "scale(.72)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: OPEN, easing: "cubic-bezier(.22, 1.18, .36, 1)" });
            }
            openWindow();
        } finally {
            moving = false;
            if (queued !== null) { const q = queued; queued = null; show(q); }
        }
    }
    function auto() {
        clearInterval(timer);
        timer = setInterval(() => { if (!el.isConnected) clearInterval(timer); else if (!document.hidden) show(i + 1); }, STAY);
    }
    const pick = (n) => { show(n); auto(); };

    Promise.resolve(slidesPromise).then((list) => {
        slides = (list || []).filter((s) => s && s.item);
        if (!slides.length) return;
        clear(dots);
        slides.forEach((s, k) => dots.appendChild(h("button", { type: "button", role: "tab", "aria-label": s.item.title, onclick: () => pick(k) }, h("i"))));
        pick(0);
    });

    // Click the gem: it strikes, with the opening's lightning sound.
    // Click the window: travel through it.
    const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let lastZap = 0;
    el.addEventListener("pointermove", (e) => {
        if (!rift || moving) return;
        const p = local(e);
        el.classList.toggle("gem-hover", rift.hitGem(...p) || (!!next && rift.hitPortal(...p)));
        el.classList.toggle("portal-hover", !!next && rift.hitPortal(...p));
    });
    el.addEventListener("pointerleave", () => el.classList.remove("gem-hover", "portal-hover"));
    el.addEventListener("click", (e) => {
        if (!rift || e.target.closest("button, a")) return;
        const p = local(e);
        if (next && !moving && rift.hitPortal(...p)) { pick(i + 1); return; }
        if (!rift.hitGem(...p)) return;
        if (performance.now() - lastZap < 220) return;
        lastZap = performance.now();
        // one strike in forty is golden (a secret Seal)
        const golden = Math.random() < 1 / 40;
        rift.strikeNow({ golden });
        zap();
        if (golden) { flag("golden"); toast("A golden strike. One in forty."); }
    });

    el.destroy = () => { clearInterval(timer); offJournal(); phone.removeEventListener("change", onPhone); window.removeEventListener("r2-secret", onSecret); rift && rift.destroy(); };
    return el;
}

// Relics: one per thing you've completed, in its kind's colour, oldest first
function relics() {
    return journal.entries().filter((e) => e.status === "completed" && e.item).sort((a, b) => (a.completedAt || a.updatedAt || 0) - (b.completedAt || b.updatedAt || 0))
        .map((e) => ({ type: e.item.type || "game", at: e.completedAt || e.updatedAt || 0 }));
}

// The opening's thunder, on one shared audio context (made on the
// first click; silent when the opening is set to play without sound)
let sound = null;
function zap() {
    settings().then((s) => {
        if (s.startupSound === false) return;
        if (!sound) { const AC = window.AudioContext || window.webkitAudioContext; sound = createIntroSound(new AC({ latencyHint: "interactive" }), { volume: .25 }); }
        sound.cue("thunder");
    }).catch(() => { /* no sound */ });
}
