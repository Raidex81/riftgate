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
    // Updates, like Yliop: Riftgate opens from this browser's saved copy and fetches a new version
    // in the background (every 30 minutes, and whenever you come back to it). When one is ready:
    //  - still starting up: it switches at once;
    //  - in use: a small notice offers "Update" (one tap, a second, nothing else changes);
    //  - you leave Riftgate and come back: it updates by itself, silently.
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
        const started = Date.now();
        let switching = false, ready = null, hiddenAt = 0, lastCheck = Date.now(), notice = null;
        const pt = () => (document.documentElement.lang || "").startsWith("pt");
        const apply = () => { if (!ready || switching) return; switching = true; ready.postMessage("riftgate-skip-waiting"); setTimeout(() => location.reload(), 4000); };
        function offer() {
            if (notice || !document.body) return;
            notice = document.createElement("div");
            notice.className = "rg-update";
            notice.setAttribute("role", "status");
            const text = document.createElement("span");
            text.textContent = pt() ? "Há uma versão nova do Riftgate." : "A new version of Riftgate is ready.";
            const go = document.createElement("button");
            go.type = "button"; go.className = "rg-update-go";
            go.textContent = pt() ? "Atualizar" : "Update";
            go.addEventListener("click", apply);
            const later = document.createElement("button");
            later.type = "button"; later.className = "rg-update-later"; later.setAttribute("aria-label", pt() ? "Mais tarde" : "Later");
            later.textContent = "×";
            later.addEventListener("click", () => { notice.remove(); });
            notice.append(text, go, later);
            document.body.appendChild(notice);
        }
        function arrived(sw) {
            if (!sw || !navigator.serviceWorker.controller) return;
            ready = sw;
            if (Date.now() - started < 15000) apply(); else offer();
        }
        navigator.serviceWorker.addEventListener("controllerchange", () => { if (switching) location.reload(); });
        navigator.serviceWorker.register("sw.js").then((reg) => {
            const watch = (w) => { if (!w) return; const check = () => { if (w.state === "installed") arrived(w); }; check(); w.addEventListener("statechange", check); };
            watch(reg.waiting);
            reg.addEventListener("updatefound", () => watch(reg.installing));
            const checkNow = () => { lastCheck = Date.now(); reg.update().catch(() => {}); };
            setInterval(checkNow, 30 * 60 * 1000);
            document.addEventListener("visibilitychange", () => {
                if (document.hidden) { hiddenAt = Date.now(); return; }
                // back after a while: a waiting update is applied now (nothing was in progress)
                if (ready && hiddenAt && Date.now() - hiddenAt > 20000) { apply(); return; }
                if (Date.now() - lastCheck > 5 * 60 * 1000) checkNow();
            });
        }).catch(() => {});
    }
})();
