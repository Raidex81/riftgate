// Riftgate web: opens from this browser's own copy (fast, and works offline);
// a new version is fetched in the background and used from the next visit
// (web/bridge.js switches at once if the new version arrives while the page is
// still starting). Pictures Riftgate saved for you (covers/…) come from this
// browser's storage, like the desktop app's local server serves them from AppData.
"use strict";
const VERSION = "2.0.23-5a2d078ab8";
const CACHE = "riftgate-web-" + VERSION;
const PRECACHE = ["index.html","engine.js","runtime.js","bridge.js","web.css","mobile.css","mobile.js","manifest.webmanifest","web-icons/icon-192.png","src/app/account.js","src/app/achievements.js","src/app/admin.js","src/app/alerts.js","src/app/api.js","src/app/ask.js","src/app/changelog-history.js","src/app/changelog.js","src/app/covers.js","src/app/data.js","src/app/dom.js","src/app/facts.js","src/app/format.js","src/app/foryou.js","src/app/friends.js","src/app/gamepad.js","src/app/i18n.js","src/app/icons.js","src/app/interests.js","src/app/items.js","src/app/landscape.js","src/app/lang/pt.js","src/app/library-tools.js","src/app/look.js","src/app/main.js","src/app/mature.js","src/app/motion.js","src/app/regions.js","src/app/seals.js","src/app/season.js","src/app/secrets.js","src/app/seen.js","src/app/sources.js","src/app/store.js","src/app/suggest-watch.js","src/app/theme.js","src/app/themes-builtin.js","src/components/account.js","src/components/achievements.js","src/components/add-dialog.js","src/components/add-show.js","src/components/advent.js","src/components/ambient.js","src/components/backup.js","src/components/bats.js","src/components/browser.js","src/components/card.js","src/components/close-ask.js","src/components/cover-pick.js","src/components/detail.js","src/components/facts.js","src/components/farewell.js","src/components/friends.js","src/components/game-check.js","src/components/game-guides.js","src/components/game-news.js","src/components/giveaways.js","src/components/hallowed.js","src/components/hero.js","src/components/humbug.js","src/components/import.js","src/components/intro-sound.js","src/components/intro.js","src/components/paged.js","src/components/palette.js","src/components/present-hunt.js","src/components/rewind.js","src/components/rift-scroll.js","src/components/rift.js","src/components/roll.js","src/components/row.js","src/components/seals.js","src/components/shelf.js","src/components/sources-banner.js","src/components/toast.js","src/components/today.js","src/components/tour.js","src/components/trophy-room.js","src/components/videos.js","src/components/welcome.js","src/components/whatsnew.js","src/components/yule-art.js","src/components/yuletide.js","src/styles/account.css","src/styles/base.css","src/styles/christmas.css","src/styles/components.css","src/styles/friends.css","src/styles/layout.css","src/styles/motion.css","src/styles/surfaces.css","src/styles/themes.css","src/styles/tokens.css","src/styles/views.css","src/styles/watch.css","src/views/admin.js","src/views/apps.js","src/views/companion.js","src/views/deals.js","src/views/free.js","src/views/friends.js","src/views/journal.js","src/views/library.js","src/views/nexus.js","src/views/reading.js","src/views/settings.js","src/views/suggestions.js","src/views/theatre.js","src/views/themes.js","src/views/vault.js","src/views/watch.js"].map((u) => new URL(u, self.location).href);

self.addEventListener("install", (e) => e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // in small groups: some networks allow only a few connections at a time
    for (let i = 0; i < PRECACHE.length; i += 12) await c.addAll(PRECACHE.slice(i, i + 12).map((u) => new Request(u, { cache: "reload" })));
})()));
// only Riftgate's own pages may ask the new version to take over
self.addEventListener("message", (e) => { if (e.origin && e.origin !== self.location.origin) return; if (e.data === "riftgate-skip-waiting") self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("riftgate-web-") && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
})()));

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".avif": "image/avif" };
function fromStore(key) {
    return new Promise((resolve) => {
        const rq = indexedDB.open("riftgate-web", 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore("files");
        rq.onerror = () => resolve(null);
        rq.onsuccess = () => {
            try {
                const g = rq.result.transaction("files").objectStore("files").get(key);
                g.onsuccess = () => resolve(g.result || null);
                g.onerror = () => resolve(null);
            } catch (e) { resolve(null); }
        };
    });
}
async function cached(request, key) {
    const c = await caches.open(CACHE);
    const hit = await c.match(key || request, { ignoreSearch: !key });
    if (hit) return hit;
    const r = await fetch(request);
    if (r.ok && r.type === "basic") c.put(key || request, r.clone());
    return r;
}

self.addEventListener("fetch", (e) => {
    const url = new URL(e.request.url);
    if (e.request.method !== "GET" || url.origin !== location.origin) return;
    const scope = new URL(self.registration.scope).pathname;
    if (!url.pathname.startsWith(scope)) return;
    const rel = url.pathname.slice(scope.length);
    if (rel === "version.json") return; // always from the network
    if (rel.startsWith("covers/")) {
        e.respondWith((async () => {
            const name = decodeURIComponent(rel.slice(7));
            const f = !name.includes("..") ? await fromStore("/userData/covers/" + name) : null;
            if (f && f.d) {
                const ext = (name.match(/\.[a-z0-9]+$/i) || [""])[0].toLowerCase();
                // a saved picture is only ever a picture: opened on its own, an SVG can't run script on this origin
                return new Response(f.d, { headers: { "Content-Type": MIME[ext] || "application/octet-stream", "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox", "X-Content-Type-Options": "nosniff" } });
            }
            return cached(e.request);
        })());
        return;
    }
    // the page itself, and every file of this version: from the saved copy
    if (e.request.mode === "navigate") { e.respondWith(cached(e.request, scope + "index.html").catch(() => fetch(e.request))); return; }
    e.respondWith(cached(e.request).catch(() => fetch(e.request)));
});
