// Riftgate for the web — the ground the engine stands on in a browser tab:
// Node's globals (process, Buffer, global, setImmediate), where the proxy is,
// and the engine's files loaded from this browser's storage (IndexedDB) before
// it starts. web/bridge.js starts it.
"use strict";
(function () {
    const SUPABASE = "https://hblndwtdksnxlzlhiqir.supabase.co";
    globalThis.__RG_WEB = {
        version: "__VERSION__",
        supabase: SUPABASE,
        proxy: SUPABASE + "/functions/v1/web-proxy",
        anon: "sb_publishable_y8RbQHAV0rlHmkOLXz5iUw_5OdyUnpT"
    };
    const timers = new Map();
    let tick = [];
    const process = {
        platform: "web", arch: "web", pid: 1, env: { RIFTGATE_WEB: "1" }, argv: ["riftgate"], execPath: "/app/Riftgate", resourcesPath: "/app", versions: { node: "22.0.0", electron: "web", chrome: (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || "" },
        type: "browser", release: { name: "web" }, cwd: () => "/app", exit() {}, on() { return this; }, once() { return this; }, off() { return this; }, emit() { return false; }, removeListener() { return this; },
        nextTick: (fn, ...a) => { tick.push(() => fn(...a)); if (tick.length === 1) queueMicrotask(() => { const t = tick; tick = []; t.forEach((f) => { try { f(); } catch (e) { console.error(e); } }); }); },
        hrtime: Object.assign((p) => { const t = performance.now(); const s = Math.floor(t / 1000), n = Math.floor((t % 1000) * 1e6); return p ? [s - p[0], n - p[1]] : [s, n]; }, { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }),
        memoryUsage: () => ({ rss: 0, heapUsed: 0, heapTotal: 0 }), uptime: () => performance.now() / 1000, getSystemVersion: () => "", emitWarning() {}
    };
    // Node timers have unref()/ref(): the engine (and only the engine) gets
    // timer ids of that shape; the page keeps the browser's own.
    const _st = globalThis.setTimeout.bind(globalThis), _si = globalThis.setInterval.bind(globalThis), _ct = globalThis.clearTimeout.bind(globalThis), _ci = globalThis.clearInterval.bind(globalThis);
    const wrap = (id) => ({ id, unref() { return this; }, ref() { return this; }, hasRef: () => true, refresh() { return this; }, [Symbol.toPrimitive]() { return id; } });
    const unwrap = (t) => (t && typeof t === "object" ? t.id : t);
    // what every engine module sees as its Node globals (web/build.mjs passes them in)
    globalThis.__RG_NODE = {
        process,
        global: globalThis,
        setTimeout: (fn, ms, ...a) => wrap(_st(fn, ms, ...a)),
        setInterval: (fn, ms, ...a) => wrap(_si(fn, ms, ...a)),
        clearTimeout: (t) => _ct(unwrap(t)),
        clearInterval: (t) => _ci(unwrap(t)),
        setImmediate: (fn, ...a) => wrap(_st(fn, 0, ...a)),
        clearImmediate: (t) => _ct(unwrap(t)),
        Buffer: null
    };
    void timers;

    // The engine's files: one IndexedDB store, loaded whole before the engine starts.
    function openDb() {
        return new Promise((resolve, reject) => {
            const rq = indexedDB.open("riftgate-web", 1);
            rq.onupgradeneeded = () => rq.result.createObjectStore("files");
            rq.onsuccess = () => resolve(rq.result);
            rq.onerror = () => reject(rq.error);
        });
    }
    function readAll(db) {
        return new Promise((resolve, reject) => {
            const out = [], st = db.transaction("files").objectStore("files");
            const rq = st.openCursor();
            rq.onsuccess = () => { const c = rq.result; if (c) { out.push([c.key, c.value]); c.continue(); } else resolve(out); };
            rq.onerror = () => reject(rq.error);
        });
    }
    // The Android app (android/) gives the page a few native helpers through a
    // message channel: requests straight to the sources (no proxy, no CORS),
    // saving files, notifications, opening links. Only for this site's origin.
    if (globalThis.RiftgateAndroid && typeof RiftgateAndroid.postMessage === "function") {
        let seq = 0;
        const waiting = new Map();
        RiftgateAndroid.onmessage = (e) => {
            let m; try { m = JSON.parse(e.data); } catch (x) { return; }
            const w = waiting.get(m.id);
            if (w) { waiting.delete(m.id); w(m); }
        };
        globalThis.__RG_NATIVE = {
            call(msg) { return new Promise((resolve) => { const id = "n" + (++seq); waiting.set(id, resolve); RiftgateAndroid.postMessage(JSON.stringify(Object.assign({ id }, msg))); }); },
            send(msg) { RiftgateAndroid.postMessage(JSON.stringify(msg)); }
        };
    }

    globalThis.__RG_BOOT = async function () {
        const fs = globalThis.__RG_ENGINE.shim("fs");
        globalThis.__RG_NODE.Buffer = globalThis.__RG_ENGINE.shim("buffer").Buffer;
        let db = null, entries = [];
        try { db = await openDb(); entries = await readAll(db); }
        catch (e) { console.warn("[web] this browser won't keep Riftgate's data (private window?)", e); }
        const dirList = (entries.find(([k]) => k === "__dirs__") || [])[1] || [];
        fs.__load(db, entries.filter(([k]) => k !== "__dirs__"), dirList);
        // keep what was written when the tab closes
        addEventListener("pagehide", () => fs.__flush());
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") fs.__flush(); });
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
        globalThis.__RG_ENGINE.start();
    };
})();
