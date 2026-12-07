// Riftgate on a phone: the bottom bar (Nexus, Watch, Deals, Theatre, More) and
// the "More" sheet with every section (the desktop side menu, restyled by
// web/mobile.css). Works with whatever sections the person has: the bar's
// sections come from the menu itself, so a hidden section isn't offered.
"use strict";
(function () {
    const PHONE = matchMedia("(max-width: 760px)");
    const ANDROID = /RiftgateAndroid\//.test(navigator.userAgent);
    if (ANDROID) document.documentElement.classList.add("rg-android");
    const MAIN = ["nexus", "watch", "deals", "theatre"];
    const MORE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>';

    let bar = null, scrim = null;
    const app = () => document.getElementById("app");
    const rail = () => document.getElementById("rail");
    const current = () => (location.hash.replace(/^#/, "").split(/[/?]/)[0] || "nexus");
    const setMore = (open) => { const a = app(); if (a) a.classList.toggle("rg-more-open", !!open); };

    function build() {
        const a = app(), r = rail();
        if (!a || !r || !r.querySelector(".nav-item[data-view]")) return false;
        if (!bar) {
            bar = document.createElement("nav");
            bar.className = "rg-tabbar";
            bar.setAttribute("aria-label", "Sections");
            a.appendChild(bar);
            scrim = document.createElement("div");
            scrim.className = "rg-scrim";
            scrim.addEventListener("click", () => setMore(false));
            a.appendChild(scrim);
            // choosing anything in the sheet closes it
            r.addEventListener("click", (e) => { if (e.target.closest("a[href^='#'], button")) setTimeout(() => setMore(false), 60); });
        }
        // the sections the menu shows now, in the person's own order
        const items = [...r.querySelectorAll(".nav-item[data-view]")];
        const pick = MAIN.map((id) => items.find((x) => x.dataset.view === id)).filter(Boolean);
        for (const x of items) if (pick.length < 4 && !pick.includes(x)) pick.push(x);
        bar.innerHTML = "";
        for (const src of pick.slice(0, 4)) {
            const t = document.createElement("a");
            t.className = "rg-tab"; t.href = "#" + src.dataset.view; t.dataset.view = src.dataset.view;
            const svg = src.querySelector("svg");
            if (svg) t.appendChild(svg.cloneNode(true));
            const label = document.createElement("span");
            label.textContent = (src.querySelector("span") || src).textContent.trim();
            t.appendChild(label);
            if (src.querySelector(".nav-badge")) { const d = document.createElement("i"); d.className = "rg-dot"; t.appendChild(d); }
            t.addEventListener("click", () => setMore(false));
            bar.appendChild(t);
        }
        const more = document.createElement("button");
        more.type = "button"; more.className = "rg-tab rg-more";
        more.innerHTML = MORE_ICON + "<span></span>";
        more.querySelector("span").textContent = document.documentElement.lang === "pt" ? "Mais" : "More";
        more.addEventListener("click", () => setMore(!app().classList.contains("rg-more-open")));
        bar.appendChild(more);
        mark();
        return true;
    }
    function mark() {
        if (!bar) return;
        const cur = current();
        let inBar = false;
        for (const t of bar.querySelectorAll(".rg-tab[data-view]")) { const on = t.dataset.view === cur; t.toggleAttribute("aria-current", false); if (on) { t.setAttribute("aria-current", "page"); inBar = true; } }
        const more = bar.querySelector(".rg-more");
        if (more) { if (!inBar) more.setAttribute("aria-current", "page"); else more.removeAttribute("aria-current"); }
    }

    // the menu is drawn (and redrawn when sections or the language change) by the app
    let pending = null;
    const watch = new MutationObserver(() => { clearTimeout(pending); pending = setTimeout(build, 80); });
    function start() {
        const r = rail();
        if (!r) return setTimeout(start, 100);
        watch.observe(r, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-current", "class"] });
        watch.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
        build();
    }
    addEventListener("hashchange", () => { setMore(false); mark(); });
    addEventListener("keydown", (e) => { if (e.key === "Escape") setMore(false); });
    PHONE.addEventListener("change", () => { if (!PHONE.matches) setMore(false); });
    // Android's back button closes the sheet first (the app asks the page before going back)
    window.__rgBack = () => { const a = app(); if (a && a.classList.contains("rg-more-open")) { setMore(false); return true; } return false; };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
