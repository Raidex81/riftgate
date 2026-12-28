// Riftgate — the rift scroll. Under every row, a constellation: one star per
// item in the row, joined by a faint line. A lens of light sits over the
// stars you can see right now and follows as the row moves.
//   * hover a star: a small preview of that item (its cover and its name)
//   * click a star: the row glides to it
//   * drag along the constellation: scrub through the row, like a video
//   * wheel over it: the row moves sideways
// And the row itself bends: as it moves, the cards lean into the motion and
// settle back with a little spring, and the cards cut off at either edge
// turn away into the dark, so it reads like a curved strip, not a flat list.
// Decoration on top of the row's own arrows and keyboard/gamepad control,
// which work exactly as before. "Reduce motion": no leaning or bending.

import { h } from "../app/dom.js";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function riftScroll(track) {
    const lens = h("div.rs-lens");
    const stars = h("div.rs-stars");
    const peek = h("div.rs-peek", { "aria-hidden": "true" }, h("img", { alt: "" }), h("b"));
    const scrub = h("div.rs", { "aria-hidden": "true" }, h("div.rs-line"), lens, stars, peek);

    const cards = () => [...track.children].filter((c) => c.classList.contains("card") && !c.hidden);
    let list = [];
    let frame = 0;

    // ---- the constellation ----------------------------------------------------------------
    function build() {
        list = cards();
        const n = list.length;
        stars.textContent = "";
        list.forEach((c, i) => {
            const s = h("i.rs-star", { style: { left: `${n > 1 ? (i / (n - 1)) * 100 : 50}%` } });
            s._card = c;
            if (c.classList.contains("skeleton")) s.classList.add("is-ghost");
            stars.appendChild(s);
        });
        soon();
    }

    function update() {
        frame = 0;
        const max = track.scrollWidth - track.clientWidth;
        const scrollable = max > 8 && list.length > 2;
        scrub.classList.toggle("is-off", !scrollable);
        if (!scrollable) { list.forEach((c) => { c.style.removeProperty("--edge"); c.classList.remove("is-bent"); c._edge = null; }); return; }
        // the lens: what's on screen, as part of the whole row
        const start = track.scrollLeft / track.scrollWidth;
        const span = track.clientWidth / track.scrollWidth;
        lens.style.left = `${start * 100}%`;
        lens.style.width = `${span * 100}%`;
        // each card: how far it's cut off at an edge (-1 left … 0 … 1 right)
        const t = track.getBoundingClientRect();
        const room = 30;
        const calm = reduced();
        const rects = list.map((c) => c.getBoundingClientRect()); // every read before any write
        list.forEach((c, i) => {
            const r = rects[i];
            let edge = 0;
            if (r.left < t.left + room) edge = -clamp((t.left + room - r.left) / r.width, 0, 1);
            else if (r.right > t.right - room) edge = clamp((r.right - (t.right - room)) / r.width, 0, 1);
            if (calm) edge = 0;
            // only a card that's really cut off gets the bend (a flat one costs nothing to draw)
            const e = edge.toFixed(3);
            if (c._edge !== e) { c._edge = e; c.style.setProperty("--edge", e); c.classList.toggle("is-bent", edge !== 0); }
            const s = stars.children[i];
            if (s) s.classList.toggle("is-lit", r.right > t.left + room && r.left < t.right - room);
        });
    }
    // a row far off screen waits until it's near
    let near = true;
    const soon = () => { if (near && !frame) frame = requestAnimationFrame(update); };
    if (typeof IntersectionObserver === "function") new IntersectionObserver(([e]) => { near = e.isIntersecting; if (near) soon(); }, { rootMargin: "300px" }).observe(track);

    // ---- leaning with the motion, settling with a spring ------------------------------------
    let lastX = track.scrollLeft, lastT = performance.now(), lean = 0, vel = 0, springing = 0;
    function onScroll() {
        const now = performance.now();
        const dt = Math.max(8, now - lastT);
        const v = (track.scrollLeft - lastX) / dt; // px per ms
        lastX = track.scrollLeft; lastT = now;
        if (!reduced()) {
            lean = clamp(lean * .6 + -v * 4.5, -10, 10);
            paintLean();
            if (!springing) springing = requestAnimationFrame(settle);
        }
        soon();
    }
    function paintLean() { track.style.setProperty("--lean", lean.toFixed(2)); track.classList.toggle("is-leaning", lean !== 0); }
    // a damped spring back to upright once the row stops
    function settle() {
        const quiet = performance.now() - lastT > 60;
        if (quiet) {
            vel = vel * .78 - lean * .16;
            lean += vel;
            if (Math.abs(lean) < .05 && Math.abs(vel) < .05) { lean = 0; vel = 0; paintLean(); springing = 0; return; }
            paintLean();
        }
        springing = requestAnimationFrame(settle);
    }
    track.addEventListener("scroll", onScroll, { passive: true });

    // ---- hover, click, drag, wheel ----------------------------------------------------------------
    const nearest = (x) => {
        const r = stars.getBoundingClientRect();
        const f = clamp((x - r.left) / r.width, 0, 1);
        return { f, i: Math.round(f * (list.length - 1)) };
    };
    function showPeek(i) {
        const c = list[i];
        if (!c) return;
        const img = c.querySelector(".card-art img");
        const name = c.querySelector(".card-title");
        peek.querySelector("img").src = img && img.currentSrc ? img.currentSrc : "";
        peek.querySelector("img").hidden = !(img && img.currentSrc);
        peek.querySelector("b").textContent = name ? name.textContent : "";
        peek.style.left = stars.children[i] ? stars.children[i].style.left : "50%";
        [...stars.children].forEach((s, k) => s.classList.toggle("is-hot", k === i));
        scrub.classList.add("is-peeking");
    }
    function hidePeek() { scrub.classList.remove("is-peeking"); [...stars.children].forEach((s) => s.classList.remove("is-hot")); }
    function goTo(i, smooth = true) {
        const c = list[i];
        if (!c) return;
        const left = c.offsetLeft - (track.clientWidth - c.offsetWidth) / 2;
        track.scrollTo({ left, behavior: smooth ? "smooth" : "auto" });
    }

    let dragging = false, moved = false;
    scrub.addEventListener("pointermove", (e) => {
        if (scrub.classList.contains("is-off")) return;
        const { f, i } = nearest(e.clientX);
        showPeek(i);
        if (dragging) {
            moved = true;
            track.scrollLeft = f * (track.scrollWidth - track.clientWidth);
        }
    });
    scrub.addEventListener("pointerleave", () => { if (!dragging) hidePeek(); });
    scrub.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || scrub.classList.contains("is-off")) return;
        dragging = true; moved = false;
        scrub.setPointerCapture(e.pointerId);
        track.style.scrollSnapType = "none"; // free scrubbing; snaps back to a card on release
        scrub.classList.add("is-scrubbing");
    });
    const release = (e) => {
        if (!dragging) return;
        dragging = false;
        scrub.classList.remove("is-scrubbing");
        track.style.scrollSnapType = "";
        if (!moved) goTo(nearest(e.clientX).i);
        if (!scrub.matches(":hover")) hidePeek();
    };
    scrub.addEventListener("pointerup", release);
    scrub.addEventListener("pointercancel", release);
    scrub.addEventListener("wheel", (e) => {
        if (scrub.classList.contains("is-off")) return;
        e.preventDefault();
        track.scrollBy({ left: (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * 1.4 });
    }, { passive: false });

    // ---- keep up with the row ------------------------------------------------------------------
    new MutationObserver(build).observe(track, { childList: true });
    if (typeof ResizeObserver === "function") new ResizeObserver(soon).observe(track);
    queueMicrotask(build);
    return scrub;
}
