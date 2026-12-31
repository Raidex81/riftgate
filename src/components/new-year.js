// Riftgate — the New Year (season.js): from 31 December to 6 January, a small
// "Happy 2027" by Riftgate's name. No colours change and nothing moves about;
// it comes and goes by itself, and Settings → Seasonal events turns it off.

import { h } from "../app/dom.js";
import * as season from "../app/season.js";

export function mountNewYear() {
    let tag = null;
    const sync = () => {
        const y = season.newYear();
        if (tag && (!y || tag.dataset.year !== String(y))) { tag.remove(); tag = null; }
        // on a phone the title bar shows the gem alone; the wish sits beside it
        const place = document.querySelector(".app > .titlebar");
        if (y && !tag && place) {
            tag = h("span.ny-wish", { dataset: { year: String(y) } }, `Happy ${y}`);
            const word = place.querySelector(".tb-word");
            if (word) word.after(tag); else place.prepend(tag);
        }
    };
    sync();
    setInterval(sync, 600e3);
    window.addEventListener("r2-season-setting", sync);
}
