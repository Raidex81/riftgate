// window.riftgate for the web: the same API preload.js gives the desktop app's
// interface (invoke / invokeMeta / on / send / writeText / pathForFile), but
// the engine runs in this same tab (web/runtime.js + engine.js), so a call
// goes straight to its ipcMain handler instead of across processes.
"use strict";
(function () {
    const E = () => globalThis.__RG_ENGINE.shim("electron");
    const ready = globalThis.__RG_BOOT().catch((e) => { console.error("[web] Riftgate's engine didn't start", e); throw e; });
    const META = "__riftgateMeta";
    const split = (res) => (res && typeof res === "object" && !Array.isArray(res) && Object.prototype.hasOwnProperty.call(res, META)) ? { value: res.value, meta: res[META] } : { value: res, meta: null };
    const event = () => { const e = E(); const wc = (e.BrowserWindow.getAllWindows()[0] || {}).webContents || { getURL: () => e.__pageUrl, send() {} }; return { sender: wc, senderFrame: { url: e.__pageUrl }, reply: (ch, ...a) => wc.send(ch, ...a), returnValue: undefined }; };

    // a handler is registered when its section of the engine has started; give it a moment
    async function handlerFor(channel) {
        await ready;
        const h = E().ipcMain.__handlers;
        for (let i = 0; i < 100 && !h.has(channel); i++) await new Promise((r) => setTimeout(r, 100));
        const fn = h.get(channel);
        if (!fn) throw new Error(`"${channel}" isn't available in the web version`);
        return fn;
    }
    async function call(channel, args) {
        const fn = await handlerFor(channel);
        return split(await fn(event(), ...args));
    }
    const messages = new Map(); // channel -> Set(callback)
    ready.then(() => E().__toPage.on("message", (ch, args) => { for (const cb of messages.get(ch) || []) { try { cb(...args); } catch (e) { console.error(e); } } }));

    window.riftgate = {
        web: true,
        invoke: (channel, ...args) => call(channel, args).then((r) => r.value),
        invokeMeta: (channel, ...args) => call(channel, args),
        on(channel, callback) {
            if (!messages.has(channel)) messages.set(channel, new Set());
            messages.get(channel).add(callback);
            return () => messages.get(channel).delete(callback);
        },
        send(channel, ...args) { ready.then(() => E().ipcMain.__listeners.emit(channel, event(), ...args)); },
        writeText: (text) => { if (navigator.clipboard) navigator.clipboard.writeText(String(text)).catch(() => {}); },
        pathForFile: () => null
    };

    // Pictures from a server that never answers (some networks block a few image
    // servers) would hold the browser's connections and stop every other picture
    // from loading. Any picture still loading 8 s after it came on screen is
    // stopped, and its server is skipped for the rest of the visit
    // (src/app/dom.js looks for another cover instead).
    const slow = globalThis.__RG_SLOW_HOSTS = new Set();
    const since = new WeakMap();
    setInterval(() => {
        const now = Date.now();
        for (const img of document.images) {
            const src = img.currentSrc || img.src;
            if (!src || img.complete || !/^https?:/.test(src)) { since.delete(img); continue; }
            const r = img.getBoundingClientRect();
            if (r.bottom < -300 || r.top > innerHeight + 300 || r.width === 0) continue;
            if (!since.has(img)) { since.set(img, now); continue; }
            if (now - since.get(img) < 8000) continue;
            try { const host = new URL(src).host; if (host !== location.host) slow.add(host); } catch (e) { /* not a URL */ }
            since.delete(img);
            img.removeAttribute("src");
            img.dispatchEvent(new Event("error"));
        }
    }, 2000);

    // the page works offline once loaded, and installs like an app
    // Riftgate opens from this browser's saved copy; a new version is fetched in the
    // background. If it arrives while the page is still starting, switch to it at
    // once; otherwise it is used from the next visit (never in the middle of one).
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
        const started = Date.now();
        let switching = false;
        const useNow = (sw) => { if (!sw || switching || Date.now() - started > 15000 || !navigator.serviceWorker.controller) return; switching = true; sw.postMessage("riftgate-skip-waiting"); };
        navigator.serviceWorker.addEventListener("controllerchange", () => { if (switching) location.reload(); });
        navigator.serviceWorker.register("sw.js").then((reg) => {
            if (reg.waiting) useNow(reg.waiting);
            reg.addEventListener("updatefound", () => { const nw = reg.installing; if (nw) nw.addEventListener("statechange", () => { if (nw.state === "installed") useNow(nw); }); });
        }).catch(() => {});
    }
})();
