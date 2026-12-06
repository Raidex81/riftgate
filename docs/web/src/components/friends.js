// Riftgate — Nexus's "Your friends right now": what your friends are playing,
// watching and reading (only friends who share; nothing shows when you have
// none, aren't signed in, or the server doesn't have Friends yet).

import { h, icon, clear } from "../app/dom.js";
import * as account from "../app/account.js";
import * as friends from "../app/friends.js";
import { openPalette } from "./palette.js";

const NOW_LABEL = { game: "Playing", film: "Watching", series: "Watching", anime: "Watching", book: "Reading", app: "Using" };

export function friendsStrip() {
    const tiles = h("div.fr-tiles");
    const el = h("section.nx-friends", { hidden: true },
        h("div.wt-rowhead", null, h("div", null, h("h2", null, icon("users"), h("span", null, "Your friends right now")), h("p.muted", null, "What they're playing, watching and reading.")),
            h("div.actions", null, h("button.btn.ghost", { type: "button", onclick: () => { location.hash = "friends"; } }, "Friends", icon("right")))),
        tiles);
    account.ready().then(() => (account.current().signedIn ? friends.get() : null)).then((r) => {
        if (!r || !r.ok) return;
        const list = (r.friends || []).filter((f) => f.sharing && f.shelf).flatMap((f) => (f.shelf.now || []).slice(0, 4).map((x) => ({ ...x, who: f.username, at: f.updated_at })))
            .sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))).slice(0, 20);
        if (!list.length) return;
        clear(tiles).append(...list.map((x) => h("button.fr-tile", { type: "button", title: x.title, onclick: () => openPalette(x.title) },
            h("span.fr-pic", null, x.image ? h("img", { src: x.image, alt: "", loading: "lazy", onerror: (e) => { e.target.remove(); } }) : null, h("span.fr-type", null, NOW_LABEL[x.type] || "In progress")),
            h("span.fr-title", { translate: "no" }, x.title),
            h("span.fr-who", null, h("span.fr-avatar", null, x.who[0].toUpperCase()), h("span", { translate: "no" }, x.who)))));
        el.hidden = false;
    }).catch(() => { /* no row */ });
    return el;
}
