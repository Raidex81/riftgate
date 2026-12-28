// Riftgate — the masthead: every section opens on a world of its own. The
// first title it lists with a picture lends its artwork to the top of the page
// (sharp when it's a wide picture, a soft wash of colour when it's a cover),
// and its light to the page behind. A section with no pictures stays plain.

import { h, coverSrc } from "../app/dom.js";
import { ambient } from "./ambient.js";

export function masthead(root) {
    const head = root.querySelector(":scope > .view-head");
    if (!head) return;
    const art = h("div.mast-art", { "aria-hidden": "true" });
    root.prepend(art);
    root.classList.add("has-mast");

    const pick = () => {
        const items = [...root.querySelectorAll(".card:not(.skeleton)")].filter((c) => !c.hidden && c._item).slice(0, 12).map((c) => c._item);
        return items.find((i) => i.backdrop && i.backdrop !== i.image) || items.find((i) => i.image) || null;
    };
    const use = (item) => {
        const wide = item.backdrop && item.backdrop !== item.image;
        const src = coverSrc(wide ? item.backdrop : item.image);
        const img = new Image();
        img.onload = () => {
            if (!root.isConnected) return;
            art.style.backgroundImage = `url("${src}")`;
            art.classList.toggle("is-wash", !wide);
            art.classList.add("on");
            ambient(item, { now: true });
        };
        img.src = src;
    };
    const now = pick();
    if (now) { use(now); return; }
    // its rows are still loading: the first picture that arrives, or none
    const watch = new MutationObserver(() => { const i = pick(); if (i) { stop(); use(i); } });
    const stop = () => { watch.disconnect(); clearTimeout(timer); };
    const timer = setTimeout(stop, 12000);
    watch.observe(root, { childList: true, subtree: true });
}
