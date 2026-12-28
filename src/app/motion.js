// Riftgate — motion. The browser's own View Transitions (built into the
// Chromium inside Riftgate, no library) move things between screens:
//   * pages glide in from the direction you went in the rail
//   * a card's cover grows into the details panel, and back into its place
// and the cards of a row arrive one after another as they're drawn.
// Anyone with "reduce motion" on in Windows (or on the phone) keeps the
// calm version: everything simply appears. styles: src/styles/motion.css

const root = document.documentElement;
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
export const canMorph = () => typeof document.startViewTransition === "function" && !reduced() && !document.hidden;

let running = null;
function transition(kind, update) {
    if (!canMorph()) { update(); return null; }
    if (running) running.skipTransition();
    root.dataset.vt = kind;
    const t = document.startViewTransition(update);
    running = t;
    const end = () => { if (running === t) { running = null; delete root.dataset.vt; } };
    t.finished.then(end, end);
    t.ready.catch(() => { /* skipped: the change still happened */ });
    return t;
}

// ---- Pages -------------------------------------------------------------------------------
// up or down, the way the rail was travelled (+1 = further down the rail)
export function pageChange(direction, update) {
    root.dataset.vtDir = direction < 0 ? "up" : "down";
    return transition("page", update);
}

// ---- A card into its details, and back ---------------------------------------------------------
const NAME = "rg-hero";
let heroFrom = null; // the cover the open details grew from

const coverOf = (card) => card && (card.querySelector(".card-art") || card);
function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
}

// open: the clicked card's cover becomes the poster in the details panel
export function openFrom(card, open, posterSelector = ".detail .detail-poster .card-art") {
    const from = coverOf(card);
    heroFrom = visible(from) ? from : null;
    if (!heroFrom || !canMorph()) { open(); return; }
    heroFrom.style.viewTransitionName = NAME;
    transition("open", () => {
        heroFrom.style.viewTransitionName = "";
        open();
        document.querySelectorAll(".detail, .scrim").forEach((el) => el.classList.add("vt-in"));
        const to = document.querySelector(posterSelector);
        if (to) to.style.viewTransitionName = NAME;
    })?.finished.finally(() => {
        const to = document.querySelector(posterSelector);
        if (to) to.style.viewTransitionName = "";
    });
}

// close: the poster flies back into the card it came from (if it's still on screen)
export function closeTo(close, posterSelector = ".detail .detail-poster .card-art") {
    const back = heroFrom;
    heroFrom = null;
    const poster = document.querySelector(posterSelector);
    if (!canMorph() || !poster) { close(); return; }
    poster.style.viewTransitionName = visible(back) ? NAME : "";
    transition("close", () => {
        close();
        if (visible(back)) back.style.viewTransitionName = NAME;
    })?.finished.finally(() => { if (back) back.style.viewTransitionName = ""; });
}

// ---- Rows arrive card by card --------------------------------------------------------------
// The first time a row fills with real cards, they settle in one after the
// other (--i: their place in the row; the first dozen wait, the rest come with
// the last). Only movement, never from invisible: the real cards replace the
// grey placeholders while the page is still gliding in, and a row that went
// blank there would blink. Later refills of the same row (more details
// arriving, a filter) swap in quietly.
export function watchCards(stage) {
    if (!stage || typeof MutationObserver !== "function") return;
    const mark = (card) => {
        if (card.dataset.in || card.classList.contains("skeleton")) return;
        const track = card.parentElement;
        if (!track || !track.classList.contains("row-track")) return;
        if (track.dataset.settled && track.dataset.settled !== "0") return; // this row already had its entrance
        clearTimeout(track._settle);
        track._settle = setTimeout(() => { track.dataset.settled = "1"; }, 0); // the whole first fill, then never again
        const row = card.parentElement;
        const i = row ? Array.prototype.indexOf.call(row.children, card) : 0;
        card.style.setProperty("--i", String(Math.min(Math.max(i, 0), 12)));
        card.dataset.in = "1";
        card.classList.add("rg-enter");
        card.addEventListener("animationend", () => card.classList.remove("rg-enter"), { once: true });
    };
    new MutationObserver((list) => {
        if (reduced()) return;
        for (const m of list) for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            if (n.classList.contains("card")) mark(n);
            else if (n.querySelectorAll) n.querySelectorAll(".card").forEach(mark);
        }
    }).observe(stage, { childList: true, subtree: true });
}

// ---- Covers turn to the pointer ---------------------------------------------------------------
// The cover under the mouse tilts a few degrees towards it and catches the
// light (--rx, --ry, --mx, --my; gateway.css). One listener for the whole page,
// at most once a frame. Not on touch screens, nor with reduced motion.
export function watchTilt(stage) {
    if (!stage || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let art = null, box = null, x = 0, y = 0, frame = 0;
    const flat = () => { if (art) for (const p of ["--rx", "--ry", "--mx", "--my"]) art.style.removeProperty(p); art = null; };
    const paint = () => {
        frame = 0;
        if (!art) return;
        const px = Math.max(0, Math.min(1, (x - box.left) / box.width)), py = Math.max(0, Math.min(1, (y - box.top) / box.height));
        art.style.setProperty("--rx", `${((.5 - py) * 9).toFixed(2)}deg`);
        art.style.setProperty("--ry", `${((px - .5) * 11).toFixed(2)}deg`);
        art.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
        art.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
    };
    stage.addEventListener("pointermove", (e) => {
        if (reduced()) return;
        const card = e.target.closest && e.target.closest(".card");
        const now = card && !card.classList.contains("skeleton") ? card.querySelector(".card-art") : null;
        if (now !== art) { flat(); art = now; if (art) box = art.getBoundingClientRect(); }
        if (!art) return;
        x = e.clientX; y = e.clientY;
        if (!frame) frame = requestAnimationFrame(paint);
    }, { passive: true });
    stage.addEventListener("pointerleave", flat);
    stage.addEventListener("scroll", flat, { passive: true });
}
