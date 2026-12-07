// Riftgate web: works offline once opened, and pictures Riftgate saved for you
// (covers in /covers/…) come from this browser's own storage, like the desktop
// app's local server serves them from AppData.
"use strict";
const VERSION = "2.0.10-1d7a1e6458";
const CACHE = "riftgate-web-" + VERSION;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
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

self.addEventListener("fetch", (e) => {
    const url = new URL(e.request.url);
    if (e.request.method !== "GET" || url.origin !== location.origin) return;
    const scope = new URL(self.registration.scope).pathname;
    const rel = url.pathname.startsWith(scope) ? url.pathname.slice(scope.length) : null;
    if (rel === null) return;
    if (rel.startsWith("covers/")) {
        e.respondWith((async () => {
            const name = decodeURIComponent(rel.slice(7));
            const f = !name.includes("..") ? await fromStore("/userData/covers/" + name) : null;
            if (f && f.d) {
                const ext = (name.match(/\.[a-z0-9]+$/i) || [""])[0].toLowerCase();
                return new Response(typeof f.d === "string" ? f.d : f.d, { headers: { "Content-Type": MIME[ext] || "application/octet-stream" } });
            }
            return fetch(e.request).catch(() => caches.match(e.request));
        })());
        return;
    }
    // the app itself: newest from the network, the saved copy when offline
    e.respondWith((async () => {
        try {
            const r = await fetch(e.request, { cache: "no-cache" });
            if (r.ok) { const c = await caches.open(CACHE); c.put(e.request, r.clone()); }
            return r;
        } catch (err) {
            const hit = await caches.match(e.request);
            if (hit) return hit;
            throw err;
        }
    })());
});
