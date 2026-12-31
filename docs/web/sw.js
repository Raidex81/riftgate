// Riftgate web: opens from this browser's own copy (fast, and works offline);
// a new version is fetched in the background and used from the next visit
// (web/bridge.js switches at once if the new version arrives while the page is
// still starting). Pictures Riftgate saved for you (covers/…) come from this
// browser's storage, like the desktop app's local server serves them from AppData.
"use strict";
const VERSION = "2.0.24-7c37d550b1";
const CACHE = "riftgate-web-" + VERSION;
const PRECACHE = ["index.html","engine.js","runtime.js","bridge.js","web.css","mobile.css","mobile.js","manifest.webmanifest","web-icons/icon-192.png","src/fonts/saira-latin-ext-wdth-normal.woff2","src/fonts/saira-latin-wdth-normal.woff2","src/app/main.js","src/app/pack-NIE5KXJL.js","src/app/pack-E6W63VHE.js","src/app/pack-SCDOZUQY.js","src/app/pack-63AIZZLX.js","src/app/pack-CUXCFHSU.js","src/app/pack-NKS7B5BY.js","src/app/pack-YGWGT2LR.js","src/app/pack-2JCWMGWF.js","src/app/pack-WDW3FVXE.js","src/app/pack-SLDHVBB7.js","src/app/pack-OMLZDG6Z.js","src/styles/all.css"].map((u) => new URL(u, self.location).href);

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
