// Riftgate — the rift thread: the page's own scrollbar. A thin seam of light
// down the right edge; the bright part is what you can see. It widens under
// the pointer and shows a crystal for every section of the page: point at one
// to read its name, click to go there. Drag it to scroll. The faster the page
// moves, the brighter it burns. Wheel, keyboard and controller scroll the page
// as they always did.

import { h, clear } from "../app/dom.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function mountPageScroll(app, stage) {
    if (!app || !stage) return;
    const thumb = h("div.pt-thumb");
    const marks = h("div.pt-marks");
    const el = h("div.page-thread", { "aria-hidden": "true" }, h("div.pt-line"), marks, thumb);
    app.appendChild(el);

    let max = 0, view = 0, track = 0, size = 0, frame = 0, quiet = null, last = 0, dragging = null;

    function paint() {
        frame = 0;
        const top = stage.scrollTop;
        app.classList.toggle("is-scrolled", top > 70); // the title bar steps back (gateway.css)
        const speed = Math.min(1, Math.abs(top - last) / 90);
        last = top;
        thumb.style.transform = `translateY(${max > 0 ? (top / max) * (track - size) : 0}px)`;
        el.style.setProperty("--burn", speed.toFixed(2));
        // the section you're in
        let on = null;
        for (const m of marks.children) if (m._at <= top + view * .35) on = m;
        for (const m of marks.children) m.classList.toggle("is-on", m === on);
        clearTimeout(quiet);
        el.classList.add("is-moving");
        quiet = setTimeout(() => { el.classList.remove("is-moving"); el.style.setProperty("--burn", "0"); }, 700);
    }
    const soon = () => { if (!frame) frame = requestAnimationFrame(paint); };

    function measure() {
        const full = stage.scrollHeight;
        view = stage.clientHeight; track = el.clientHeight; max = full - view;
        el.classList.toggle("is-off", max < 24);
        if (max < 24) return;
        size = clamp((view / full) * track, 44, track);
        thumb.style.height = `${size}px`;
        const base = stage.getBoundingClientRect().top - stage.scrollTop;
        const heads = [...stage.querySelectorAll("section h2, .row-head h2")].filter((x) => x.offsetParent);
        clear(marks);
        let prev = -99;
        for (const x of heads.slice(0, 40)) {
            const at = x.getBoundingClientRect().top - base - 24;
            const y = clamp(at / max, 0, 1) * (track - size) + size / 2;
            if (y - prev < 16) continue; // too close to the one above to point at
            prev = y;
            const m = h("i.pt-mark", { style: { top: `${y}px` } }, h("b", null, x.textContent.trim()));
            m._at = at;
            marks.appendChild(m);
        }
        soon();
    }
    let due = null;
    const later = () => { clearTimeout(due); due = setTimeout(measure, 160); };

    stage.addEventListener("scroll", soon, { passive: true });
    new ResizeObserver(later).observe(stage);
    new MutationObserver(later).observe(stage, { childList: true, subtree: true });

    const jump = (top, smooth) => stage.scrollTo({ top, behavior: smooth ? "smooth" : "instant" });
    el.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const y = e.clientY - el.getBoundingClientRect().top;
        const mark = e.target.closest(".pt-mark");
        if (mark) { jump(mark._at, true); return; }
        const at = max > 0 ? (stage.scrollTop / max) * (track - size) : 0;
        const onThumb = y >= at && y <= at + size;
        dragging = { off: onThumb ? y - at : size / 2 };
        el.setPointerCapture(e.pointerId);
        el.classList.add("is-dragging");
        if (!onThumb) jump(((y - size / 2) / Math.max(1, track - size)) * max, true);
    });
    el.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const y = e.clientY - el.getBoundingClientRect().top;
        jump(((y - dragging.off) / Math.max(1, track - size)) * max, false);
    });
    const drop = () => { dragging = null; el.classList.remove("is-dragging"); };
    el.addEventListener("pointerup", drop);
    el.addEventListener("pointercancel", drop);
    el.addEventListener("wheel", (e) => { stage.scrollBy({ top: e.deltaY, behavior: "instant" }); }, { passive: true });
    measure();
}
