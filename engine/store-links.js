// Getting a free game in the store's own launcher. When Steam or the Epic
// Games Launcher is installed, "Get it free" opens the game's page there
// (where it's added to your account and can be installed straight away)
// instead of in the browser. Any other store, or a launcher that isn't
// installed, opens in the browser as before.
//
// GamerPower giveaway links (gamerpower.com/open/…) only redirect to the
// store page, so the redirect is read first (one request, no page loaded).
//
// Safety: the launcher link is built here from the game's number (Steam) or
// its page name (Epic), checked character by character; nothing from the
// outside URL is passed through as it is. Only links to these launchers are
// ever opened this way, and only when Windows (or macOS) says the launcher
// is installed to handle them.
"use strict";
const { app, shell } = require("electron");
const https = require("https");

const LAUNCHERS = [
    {
        name: "Steam", scheme: "steam",
        link(u) {
            if (u.hostname !== "store.steampowered.com") return null;
            const m = /^\/app\/(\d{1,10})(?:\/|$)/.exec(u.pathname);
            return m ? `steam://store/${m[1]}` : null;
        }
    },
    {
        name: "Epic Games Launcher", scheme: "com.epicgames.launcher",
        link(u) {
            if (u.hostname !== "store.epicgames.com" && u.hostname !== "www.epicgames.com") return null;
            // /p/<page>, /en-US/p/<page>, /store/en-US/p/<page>, /product/<page>
            const m = /^\/(?:store\/)?(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?(?:p|product)\/([a-z0-9][a-z0-9-]{0,119})(?:\/|$)/i.exec(u.pathname);
            return m ? `com.epicgames.launcher://store/p/${m[1].toLowerCase()}` : null;
        }
    },
];

const parse = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } };

// is a launcher installed to open this kind of link?
function installed(scheme) {
    try { return !!app.getApplicationNameForProtocol(`${scheme}://`); } catch { return false; }
}

// where a GamerPower giveaway link leads (up to 3 redirects, 4 s, https only)
function follow(url, hops = 3) {
    return new Promise((resolve) => {
        const u = parse(url);
        if (!u || u.protocol !== "https:" || hops < 0) return resolve(null);
        const req = https.get(u, { headers: { "User-Agent": "RiftgateApp/1.0" }, timeout: 4000 }, (res) => {
            res.resume();
            const to = res.headers.location;
            if (res.statusCode >= 300 && res.statusCode < 400 && to) {
                const next = new URL(to, u).toString();
                const nu = parse(next);
                if (nu && /(^|\.)gamerpower\.com$/.test(nu.hostname)) resolve(follow(next, hops - 1));
                else resolve(nu ? next : null);
            } else resolve(null);
        });
        req.on("timeout", () => req.destroy());
        req.on("error", () => resolve(null));
    });
}

// the launcher link for a store page, when its launcher is installed
async function launcherFor(url) {
    let u = parse(url);
    if (!u) return null;
    if (/(^|\.)gamerpower\.com$/.test(u.hostname) && u.pathname.startsWith("/open/")) {
        const to = await follow(u.toString());
        u = to ? parse(to) : null;
        if (!u) return null;
    }
    for (const l of LAUNCHERS) {
        const link = l.link(u);
        if (link && installed(l.scheme)) return { link, store: l.name, page: u.toString() };
    }
    return null;
}

function register(ipcMain) {
    // { via: "launcher", store, page } or { via: "browser" }
    ipcMain.handle("r2-open-store", async (event, url) => {
        if (typeof url !== "string" || !parse(url)) return { via: "none" };
        const l = await launcherFor(url).catch(() => null);
        if (l) {
            try { await shell.openExternal(l.link); return { via: "launcher", store: l.store, page: l.page }; }
            catch (err) { console.warn("[store-links] launcher didn't open:", err.message || err); }
        }
        await shell.openExternal(parse(url).toString());
        return { via: "browser" };
    });
}

module.exports = { register, launcherFor, LAUNCHERS };
