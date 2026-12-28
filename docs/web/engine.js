/* Riftgate engine for the web — built by web/build.mjs from main.js, engine/ and services/ (v2.0.24). */
(function () {
const __defs = [], __cache = [], __builtins = {"electron":1,"electron-updater":6,"adm-zip":10,"fs":4,"fs/promises":4,"path":3,"https":7,"http":8,"crypto":9,"os":44,"child_process":50,"zlib":45,"net":28,"dns":29,"async_hooks":14,"events":2,"buffer":5};
function __req(id) { if (__cache[id]) return __cache[id].exports; const d = __defs[id]; const module = { exports: {} }; __cache[id] = module; const N = globalThis.__RG_NODE; d.fn.call(module.exports, (s) => { if (!(s in d.deps)) { if (s === "process") return N.process; if (s in __builtins) return __req(__builtins[s]); throw new Error("web: can't load " + s + " from " + d.file); } return __req(d.deps[s]); }, module, module.exports, d.file, d.file.replace(/\/[^/]*$/, ""), N.process, N.Buffer, N.global, N.setTimeout, N.setInterval, N.clearTimeout, N.clearInterval, N.setImmediate, N.clearImmediate); return module.exports; }
__defs[0] = { file: "/app/main.js", deps: {"electron":1,"electron-updater":6,"fs":4,"path":3,"https":7,"http":8,"crypto":9,"adm-zip":10,"./services/supabase":11,"./services/platform":12,"./engine/providers":13,"./engine/core/window":15,"./services/http":16,"./services/tvmaze":17,"./services/github":18,"./services/books":19,"./services/gutenberg":21,"./services/applebooks":22,"./services/content-filters":20,"./services/steam":23,"./services/free-games":24,"./services/tmdb":25,"./engine/core/settings":26,"net":28,"dns":29,"./engine/cinemas":30,"./engine/install-watch":32,"./engine/alerts":33,"./engine/pictures":35,"./engine/social":36,"./engine/usage":38,"./engine/store-links":39,"./engine/achievements":40,"./engine/content":41,"./engine/game-saves":43,"./engine/backup":47,"./engine/prices":48,"./engine/pc-check":49,"./engine/game-guides":52,"./engine/videos":54,"./engine/companions":56,"./engine/suggestions":57,"./engine/imports":58,"./engine/core/session":37,"./engine/apps":59,"./engine/account":60,"./engine/themes":61,"./services/r2-store":62,"./engine/sync":63}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage, safeStorage, protocol, session } = require("electron");
const { autoUpdater } = require("electron-updater");
const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");
const crypto = require("crypto");
const AdmZip = require("adm-zip");
const {
    supabaseRequest,
    supabaseSignedUpload,
    callAdminRpc,
    mediaProxyGetJson: _mediaProxyGetJson,
    mediaProxyGetJsonPlain: _mediaProxyGetJsonPlain,
    sendVerificationEmail,
    sendPasswordResetEmail,
    callEdgeFunction
} = require("./services/supabase");
const platform = require("./services/platform");
// Every outside request is watched from here on: which provider it belongs
// to, provider health, backing off one that keeps failing, and telling the
// interface when a source failed or a saved copy was used (engine/providers.js).
const providers = require("./engine/providers");
const windowRef = require("./engine/core/window");
providers.install({
    dir: app.getPath("userData"),
    onChange: (status) => windowRef.send("r2-provider-status-changed", status)
});

// --- Per-vendor API usage tracking (local, best-effort) ---------------------
// Riftgate has no way to see a vendor's real account-level quota or reset
// date -- those only exist on the vendor's own site (e.g. rawg.io's account
// page). This just counts requests RIFTGATE ITSELF has made in roughly the
// last month, and remembers the first time a response looked like a
// monthly-limit error, so that error can come with some context ("this has
// been happening since X, here's about how many requests we've made")
// instead of a bare "no results". It rolls over to a fresh count/window on
// its own after ~30 days, since there's no way to know the vendor's actual
// billing-cycle anchor date.
const API_USAGE_FILE = "cache-api-usage.json";
const API_USAGE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function recordVendorRequest(vendor) {
    try {
        const usage = loadDataCache(API_USAGE_FILE) || {};
        const now = Date.now();
        if (!usage[vendor] || (now - usage[vendor].since) > API_USAGE_WINDOW_MS) {
            usage[vendor] = { count: 0, since: now };
        }
        usage[vendor].count += 1;
        saveDataCache(API_USAGE_FILE, usage);
    } catch (err) {
        // usage tracking is best-effort -- never worth failing a real request over
    }
}

function recordVendorQuotaHit(vendor, message) {
    try {
        const usage = loadDataCache(API_USAGE_FILE) || {};
        if (!usage[vendor]) usage[vendor] = { count: 0, since: Date.now() };
        if (!usage[vendor].quotaFirstSeenAt) usage[vendor].quotaFirstSeenAt = Date.now();
        usage[vendor].quotaLastSeenAt = Date.now();
        usage[vendor].quotaMessage = message;
        saveDataCache(API_USAGE_FILE, usage);
    } catch (err) {
        // best-effort
    }
}

function getVendorUsage(vendor) {
    try {
        const usage = loadDataCache(API_USAGE_FILE) || {};
        return usage[vendor] || null;
    } catch (err) {
        return null;
    }
}

// Builds the user-facing message for a confirmed monthly-limit hit.
// Deliberately never guesses a reset date: a vendor's real renewal date
// depends on when THAT ACCOUNT was created/last billed, which Riftgate has
// no way to know (the API's error response carries no such field, only a
// plain message) -- an estimate based on "first noticed + ~30 days" was
// tried and, confirmed in practice, was simply wrong. Better to say
// plainly that only the vendor's own dashboard has the real date than to
// state a guess that reads as a fact.
function vendorQuotaMessage(vendor) {
    const usage = getVendorUsage(vendor) || {};
    const label = vendor.toUpperCase();
    const parts = [`${label}'s monthly API limit has been reached.`];

    if (usage.count) {
        const since = usage.since ? new Date(usage.since).toLocaleDateString() : null;
        parts.push(`Riftgate has made about ${usage.count.toLocaleString()} ${label} request${usage.count === 1 ? "" : "s"}${since ? ` since ${since}` : ""} (this only counts Riftgate's own calls -- it can't see usage from anywhere else on the same key).`);
    }

    if (usage.quotaFirstSeenAt) {
        const firstSeen = new Date(usage.quotaFirstSeenAt);
        parts.push(`First noticed ${firstSeen.toLocaleDateString()}.`);
    }

    parts.push(`These limits renew monthly, but only your ${label} account dashboard has the actual renewal date -- Riftgate has no way to see or predict it.`);
    return parts.join(" ");
}

async function mediaProxyGetJson(vendor, proxyPath, query) {
    recordVendorRequest(vendor);
    return providers.track(vendor, _mediaProxyGetJson(vendor, proxyPath, query));
}

async function mediaProxyGetJsonPlain(vendor, proxyPath, query) {
    recordVendorRequest(vendor);
    try {
        return await providers.track(vendor, _mediaProxyGetJsonPlain(vendor, proxyPath, query));
    } catch (err) {
        if (err && err.quotaExceeded) recordVendorQuotaHit(err.vendor || vendor, err.message);
        throw err;
    }
}

// --- "At most once a day" list refresh, app-wide -----------------------
// Alfredo asked for every list-type fetch (RAWG, TMDB, Open Library,
// Gutenberg -- everything that backs a "browse this" row) to only ever
// hit the network once every 24 hours, persisted to disk so it survives
// closing and reopening the app, not just staying alive for one running
// session. Free Games and Store Deals already had their own version of
// this (24h and 6h respectively -- Store Deals stays shorter since prices
// and time-limited deals genuinely go stale faster than "what's upcoming"
// content does); everything below extends the same idea to the rest.
const LIST_REFRESH_MIN_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
// Books (Buy Books, Recommended Books, Manga, Comics, Discover Online's
// Gutenberg lists) change far less often day to day than a release
// calendar does, so Alfredo asked for these specifically to only refresh
// once a week instead of once a day.
const BOOKS_REFRESH_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 1 week

function readListRefreshMeta(name) {
    return loadDataCache(`cache-last-refresh-${name}.json`) || {};
}

function markListRefreshed(name, scope) {
    saveDataCache(`cache-last-refresh-${name}.json`, { lastRefreshedAt: Date.now(), scope: scope === undefined ? null : scope });
}

// True only when this list was refreshed within the window AND (for a
// list whose content depends on something like a country code) for that
// same scope -- a changed scope always forces a real fetch regardless of
// how recently the old scope's list was refreshed. ttlMs defaults to the
// standard 24h window; books-related callers pass BOOKS_REFRESH_MIN_AGE_MS.
function isListFresh(name, scope, ttlMs = LIST_REFRESH_MIN_AGE_MS) {
    const meta = readListRefreshMeta(name);
    if (!meta.lastRefreshedAt) return false;
    if (scope !== undefined && meta.scope !== scope) return false;
    return (Date.now() - meta.lastRefreshedAt) < ttlMs;
}

// Prints exactly when a list is served from disk with zero network
// activity, and how much longer that'll keep being true -- visible,
// checkable proof in the terminal that a fresh-enough list truly never
// makes a request, rather than just taking that on faith.
function logListCacheHit(name, scope, ttlMs = LIST_REFRESH_MIN_AGE_MS) {
    const meta = readListRefreshMeta(name);
    const ageMs = Date.now() - (meta.lastRefreshedAt || 0);
    const hoursLeft = Math.max(0, Math.ceil((ttlMs - ageMs) / (60 * 60 * 1000)));
    const remaining = hoursLeft >= 24 ? `${Math.ceil(hoursLeft / 24)}d` : `${hoursLeft}h`;
    console.log(`[list] "${name}"${scope ? ` (${scope})` : ""} served from cache, no request made -- refreshes again in ~${remaining}`);
}

// For the many handlers here that already return { success, books, error }
// (or the same shape under a different key) and already save their own
// result to `cacheFileName` on success: skips calling `fetchFn` at all
// when a fresh-enough cache exists, and falls back to serving a stale
// cache (never marking it as freshly refreshed, so the next load tries
// again for real) rather than an error when a due refresh fails but
// something is still on disk from before -- a day-old list beats an
// empty one or a scary error.
async function withDailyRefresh(name, cacheFileName, fetchFn, resultKey, scope, ttlMs = LIST_REFRESH_MIN_AGE_MS) {
    const cached = loadDataCache(cacheFileName);
    const hasCached = Array.isArray(cached) && cached.length > 0;
    if (hasCached && isListFresh(name, scope, ttlMs)) {
        logListCacheHit(name, scope, ttlMs);
        return { success: true, [resultKey]: cached };
    }
    const result = await fetchFn();
    if (result && result.success) {
        markListRefreshed(name, scope);
        return result;
    }
    // A confirmed monthly-limit hit is worth showing plainly even when a
    // stale cache exists to fall back on instead -- that's the whole point
    // of that message, so it wins here rather than being silently masked
    // by yesterday's list. Any OTHER failure (a network blip, a vendor
    // hiccup) still falls back to the stale cache quietly, since serving
    // slightly-old data is more resilient than alarming the user over
    // something transient.
    if (hasCached && !(result && result.quotaExceeded)) {
        providers.servedSaved(readListRefreshMeta(name).lastRefreshedAt);
        return { success: true, [resultKey]: cached };
    }
    return result;
}

// Same idea, for the handful of older handlers that just return a plain
// array (no {success,...} wrapper) and never cached themselves to disk at
// all before now -- "came back non-empty" stands in for success here.
async function withDailyRefreshArray(name, cacheFileName, fetchFn, scope, ttlMs = LIST_REFRESH_MIN_AGE_MS) {
    const cached = loadDataCache(cacheFileName) || [];
    if (cached.length > 0 && isListFresh(name, scope, ttlMs)) {
        logListCacheHit(name, scope, ttlMs);
        return cached;
    }
    try {
        const fresh = await fetchFn();
        if (fresh && fresh.length > 0) {
            saveDataCache(cacheFileName, fresh);
            markListRefreshed(name, scope);
            return fresh;
        }
        if (cached.length > 0) providers.servedSaved(readListRefreshMeta(name).lastRefreshedAt);
        return cached.length > 0 ? cached : fresh;
    } catch (err) {
        console.error(`[list] ${name} refresh failed:`, err.message || err);
        if (cached.length > 0) providers.servedSaved(readListRefreshMeta(name).lastRefreshedAt);
        return cached;
    }
}

// Only one Riftgate may run at a time: two copies would read and rewrite
// the same library/settings files underneath each other. A second launch
// just brings the existing window forward (see "second-instance" below).
if (!app.requestSingleInstanceLock()) {
    app.exit(0);
}

// Riftgate 2.0 is "Riftgate": it uses the same data folder as Riftgate 1.x,
// so installing it over 1.x keeps everyone's library, shows, books and
// settings. Anyone who tried the preview (which ran as "Riftgate 2", with its
// own folder) brings that newer data along once: the preview's files are
// copied in, any 1.x file they replace is first saved to a backup folder, and
// the preview's folder is left as it was.
(function bringOverPreviewData() {
    try {
        const dest = app.getPath("userData");
        const src = path.join(app.getPath("appData"), "Riftgate 2");
        const marker = path.join(dest, "r2-preview-merged.json");
        if (path.resolve(src).toLowerCase() === path.resolve(dest).toLowerCase()) return;
        if (!fs.existsSync(path.join(src, "r2-data.json")) || fs.existsSync(marker) || fs.existsSync(path.join(dest, "r2-data.json"))) return;
        fs.mkdirSync(dest, { recursive: true });
        const backup = path.join(dest, `backup-before-2.0-${new Date().toISOString().slice(0, 10)}`);
        const skip = /^(Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|Local Storage|Session Storage|Network|Shared Dictionary|blob_storage|Crashpad|SingletonLock|SingletonCookie|SingletonSocket|lockfile|Preferences|Local State|logs)$/i;
        const copied = [];
        for (const name of fs.readdirSync(src)) {
            if (skip.test(name)) continue;
            const from = path.join(src, name), to = path.join(dest, name);
            if (fs.existsSync(to)) {
                fs.mkdirSync(backup, { recursive: true });
                fs.cpSync(to, path.join(backup, name), { recursive: true });
            }
            fs.cpSync(from, to, { recursive: true, force: true });
            copied.push(name);
        }
        fs.writeFileSync(marker, JSON.stringify({ at: Date.now(), from: src, copied, backup: fs.existsSync(backup) ? backup : null }));
    } catch (err) {
        console.error("[data] bringing over the preview's data failed:", err.message || err);
    }
})();

// The window only ever shows Riftgate's own page. Anything that tries to
// navigate it elsewhere (a stray link, injected markup) is blocked, and
// new-window requests (target=_blank, window.open — e.g. "Watch on YouTube"
// inside a trailer) open in the user's browser instead, https only.
function isAppPageUrl(url) {
    return localServerPort !== null && typeof url === "string"
        && url.startsWith(`http://127.0.0.1:${localServerPort}/`);
}

// A YouTube video page (not the embedded player): "Watch on YouTube" inside a
// trailer that can't play here tries to open one of these in the window itself
const isYouTubeWatchUrl = (url) => /^https:\/\/(www\.|m\.)?(youtube\.com\/(watch|shorts\/)|youtu\.be\/)/i.test(String(url || ""));

app.on("web-contents-created", (event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
        if (/^https:\/\//i.test(url)) shell.openExternal(url);
        return { action: "deny" };
    });
    const blockOffAppNavigation = (navEvent, url) => {
        if (isAppPageUrl(url)) return;
        navEvent.preventDefault();
        if (isYouTubeWatchUrl(url)) shell.openExternal(url); // into the browser, where it plays
    };
    contents.on("will-navigate", blockOffAppNavigation);
    contents.on("will-redirect", blockOffAppNavigation);
    // the same link aimed at the trailer's own frame (YouTube won't show its
    // video page inside another app, so it would just go blank)
    contents.on("will-frame-navigate", (navEvent) => {
        if (navEvent.isMainFrame || !isYouTubeWatchUrl(navEvent.url)) return;
        navEvent.preventDefault();
        shell.openExternal(navEvent.url);
    });
});
const {
    httpsGetJson,
    httpsGetJsonPlain,
    httpsGetTextPlain,
    httpsPostJsonRaw,
    runWithConcurrencyLimit,
    fetchWithRetry
} = require("./services/http");
const tvmaze = require("./services/tvmaze");
const github = require("./services/github");
const booksApi = require("./services/books");
const gutenbergApi = require("./services/gutenberg");
const appleBooks = require("./services/applebooks");
const { textContainsMatureKeyword } = require("./services/content-filters");
const steam = require("./services/steam");
// (cinemas: engine/cinemas.js)
const {
    fetchEpicFreeGames,
    fetchGogFreeGames,
    fetchGamerPowerFreeGames,
    fetchItchFreeGames,
    fetchItchVrFreeGames,
    fetchItchFreeGamesFromPage,
    getCuratedAlwaysFreeGames,
    fetchCuratedAlwaysFreeGames,
    normalizeGameName,
    dedupeCuratedAgainstLive,
    liveWithoutCuratedDuplicates
} = require("./services/free-games");
const {
    TMDB_LANGUAGE_BY_COUNTRY,
    fetchFallbackPoster,
    pickBestYoutubeTrailer,
    mapProviderMovie,
    mapProviderShow
} = require("./services/tmdb");

// Registering a custom scheme's privileges must happen before the app is
// "ready" — Electron ignores registerSchemesAsPrivileged calls made any
// later, so this has to sit at module load time rather than inside
// initUserData()/app.whenReady() alongside the rest of this cache's setup.
// "standard"+"supportFetchAPI" let it behave like a normal origin (so an
// <img src="covercache://..."> loads exactly like any other image URL);
// "corsEnabled" avoids a same-origin surprise since the covers grid mixes
// this scheme with genuine https:// URLs.
protocol.registerSchemesAsPrivileged([
    { scheme: "covercache", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

// The local http://127.0.0.1:<port> server (see startLocalServer()) is the
// ONLY page this app ever loads, and its port is randomized per launch —
// set once createWindow() knows it. Every ipcMain handler below is wrapped
// to reject any call whose sender frame isn't that exact origin, so even a
// hypothetical XSS or a stray window/frame can't reach into main-process
// IPC just because it shares a process with the real window.
let localServerPort = null;

function isTrustedIpcSender(event) {
    try {
        const senderURL = new URL(
            event.senderFrame ? event.senderFrame.url : event.sender.getURL()
        );
        return (
            senderURL.protocol === "http:" &&
            senderURL.hostname === "127.0.0.1" &&
            localServerPort !== null &&
            senderURL.port === String(localServerPort)
        );
    } catch (err) {
        return false;
    }
}

const _ipcMainHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => {
    _ipcMainHandle(channel, (event, ...args) => {
        if (!isTrustedIpcSender(event)) {
            const from = event.senderFrame ? event.senderFrame.url : event.sender.getURL();
            console.warn(`[ipc] blocked "${channel}" from untrusted sender: ${from}`);
            throw new Error("Untrusted IPC sender");
        }
        return providers.runCall(() => listener(event, ...args));
    });
};

const _ipcMainOn = ipcMain.on.bind(ipcMain);
ipcMain.on = (channel, listener) => {
    _ipcMainOn(channel, (event, ...args) => {
        if (!isTrustedIpcSender(event)) {
            const from = event.senderFrame ? event.senderFrame.url : event.sender.getURL();
            console.warn(`[ipc] blocked "${channel}" from untrusted sender: ${from}`);
            return;
        }
        return listener(event, ...args);
    });
};

const _ipcMainOnce = ipcMain.once.bind(ipcMain);
ipcMain.once = (channel, listener) => {
    _ipcMainOnce(channel, (event, ...args) => {
        if (!isTrustedIpcSender(event)) {
            const from = event.senderFrame ? event.senderFrame.url : event.sender.getURL();
            console.warn(`[ipc] blocked "${channel}" from untrusted sender: ${from}`);
            return;
        }
        return listener(event, ...args);
    });
};

// GAMES_FILE, COVERS_FOLDER and SETTINGS_FILE point into the user's writable
// AppData folder, not the app's own install directory (which is read-only
// once installed via the Windows installer). Assigned in initUserData().
let GAMES_FILE;
let COVERS_FOLDER;
let SETTINGS_FILE;
let OVERRIDES_FILE;
let WATCHLIST_FILE;
let FREEGAMES_SEEN_FILE;
let FREEGAMES_UNAVAILABLE_FILE;
let FREEGAMES_VERIFIED_FILE;
let FREEGAMES_VR_FILE;
let FREEGAMES_LAST_REFRESH_FILE;
let FREEGAMES_BULK_SEARCH_DONE_FILE;
let TRAILER_CACHE_FILE;
let SESSION_FILE;
let EBOOKS_FILE;
let EBOOKS_DROPZONE_FOLDER;
let FREEGAMES_COVER_CACHE_FOLDER;
let STORE_DEALS_LAST_REFRESH_FILE;
let STORE_SEEN_FILE;

// --- Generic on-disk cache for online data (Free Games, Discover Online,
// Buy Books) — so the app can show the last successful result instantly
// on launch instead of an empty section while a fresh fetch is still in
// flight, and never blanks out to "nothing" just because one refresh
// attempt happened to fail.
function loadDataCache(cacheFileName) {
    const cachePath = path.join(app.getPath("userData"), cacheFileName);
    if (!fs.existsSync(cachePath)) return null;
    try {
        return JSON.parse(fs.readFileSync(cachePath, "utf8"));
    } catch (err) {
        return null;
    }
}

function saveDataCache(cacheFileName, data) {
    const cachePath = path.join(app.getPath("userData"), cacheFileName);
    try {
        fs.writeFileSync(cachePath, JSON.stringify(data, null, 2));
    } catch (err) {
        console.error(`[cache] failed to save ${cacheFileName}:`, err.message || err);
    }
}

let tray = null;
let runInBackgroundSetting = false;
let isQuitting = false;

// What every new install starts with: engine/core/settings.js
const { DEFAULT_SETTINGS } = require("./engine/core/settings");

// Tracks currently-running launched processes so the UI can show
// "Running" instead of "Launch", and flips back when the process exits.
const runningProcesses = new Map();

// SteamGridDB / YouTube / TMDB / RAWG keys used to live here (loaded from
// secrets.local.js), which meant they shipped in plain text inside every
// packaged .exe — anyone could unzip the installer and read them straight
// out. They now live as Supabase secrets on the media-proxy Edge Function
// (see mediaProxyGetJson/mediaProxyGetJsonPlain below): this app only ever
// holds the public Supabase URL + publishable key, which are meant to be
// public — Supabase's security model protects data with RLS policies, not
// by keeping that key secret.


// ISO 4217 currency for each of the same countries above -- drives Store
// pricing (see fetchSteamDeals/performStoreDealsRefresh) so a deal's
// price is shown in the currency of the country the user actually picked,
// not always USD.
const CURRENCY_BY_COUNTRY = {
    US: "USD", GB: "GBP", PT: "EUR", CA: "CAD", AU: "AUD",
    DE: "EUR", FR: "EUR", ES: "EUR", BR: "BRL", IT: "EUR",
    NL: "EUR", BE: "EUR", IE: "EUR", CH: "CHF", AT: "EUR",
    MX: "MXN", AR: "ARS", CL: "CLP", CO: "COP", JP: "JPY",
    KR: "KRW", CN: "CNY", HK: "HKD", TW: "TWD", IN: "INR",
    RU: "RUB", SE: "SEK", NO: "NOK", DK: "DKK", FI: "EUR",
    PL: "PLN", TR: "TRY", GR: "EUR", CZ: "CZK", HU: "HUF",
    RO: "RON", ZA: "ZAR", NZ: "NZD", PH: "PHP", ID: "IDR",
    MY: "MYR", SG: "SGD", TH: "THB", VN: "VND", SA: "SAR",
    AE: "AED", EG: "EGP", IL: "ILS", UA: "UAH"
};

function downloadImage(url, destPath) {
    return new Promise((resolve, reject) => {
        const file = fs.createWriteStream(destPath);
        https.get(url, (res) => {
            if (res.statusCode !== 200) {
                file.close();
                fs.unlink(destPath, () => {});
                reject(new Error(`Failed to download image: ${res.statusCode}`));
                return;
            }
            res.pipe(file);
            file.on("finish", () => file.close(resolve));
        }).on("error", (err) => {
            file.close();
            fs.unlink(destPath, () => {});
            reject(err);
        });
    });
}

// Same shape as downloadImage but follows redirects — Gutenberg's actual
// EPUB download links commonly redirect at least once before reaching
// the real file.
function downloadFileFollowingRedirects(url, destPath, redirectsLeft = 5) {
    return new Promise((resolve, reject) => {
        https.get(url, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
                res.resume();
                downloadFileFollowingRedirects(res.headers.location, destPath, redirectsLeft - 1)
                    .then(resolve)
                    .catch(reject);
                return;
            }
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error(`Download failed: ${res.statusCode}`));
                return;
            }
            const file = fs.createWriteStream(destPath);
            res.pipe(file);
            file.on("finish", () => file.close(resolve));
            file.on("error", (err) => {
                fs.unlink(destPath, () => {});
                reject(err);
            });
        }).on("error", reject);
    });
}

function safeFileName(name) {
    return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// --- Free Games cover image cache -----------------------------------------
// Free Games can show thousands of cover images (Steam alone verifies
// 4000+ titles), all re-fetched from their original CDN on every single
// visit since renderer.js used to point <img>/background-image straight at
// the remote URL — slow every time, even though a given game's box art
// never changes. Covers now load through this custom "covercache://"
// protocol instead: the first request for a given URL fetches it and saves
// it to disk under the app's userData folder, and every request after that
// (including on the next app launch) is served straight from disk.
function freeGamesCoverCachePathFor(realUrl) {
    const hash = crypto.createHash("sha1").update(realUrl).digest("hex");
    const extMatch = realUrl.match(/\.(jpg|jpeg|png|webp|gif)(?:[?#]|$)/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : "jpg";
    return path.join(FREEGAMES_COVER_CACHE_FOLDER, `${hash}.${ext}`);
}

function freeGamesCoverMimeFor(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".png") return "image/png";
    if (ext === ".webp") return "image/webp";
    if (ext === ".gif") return "image/gif";
    return "image/jpeg";
}

// The renderer can ask covercache:// for ANY URL, so the fetch below must not
// become a way to reach things on this computer or the local network (the
// app's own 127.0.0.1 server, a router admin page, cloud metadata at
// 169.254.169.254, ...). Every hop — redirects included — must be http(s),
// must resolve only to public addresses (checked at connect time, so a DNS
// name that points at 127.0.0.1 is refused too), must answer with an image,
// and may not exceed a size cap.
const net = require("net");
const dns = require("dns");
const MAX_COVER_BYTES = 15 * 1024 * 1024;

function isNonPublicAddress(address) {
    if (net.isIPv4(address)) {
        const [a, b] = address.split(".").map(Number);
        return a === 0 || a === 10 || a === 127 || a >= 224 ||
            (a === 100 && b >= 64 && b <= 127) ||
            (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 192 && b === 0) ||
            (a === 198 && (b === 18 || b === 19));
    }
    if (net.isIPv6(address)) {
        const lower = address.toLowerCase();
        const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
        if (mapped) return isNonPublicAddress(mapped[1]);
        return lower === "::" || lower === "::1" ||
            /^f[cd]/.test(lower) ||          // fc00::/7 unique-local
            /^fe[89ab]/.test(lower) ||       // fe80::/10 link-local
            /^ff/.test(lower);               // multicast
    }
    return true;
}

function publicOnlyLookup(hostname, options, callback) {
    dns.lookup(hostname, options, (err, address, family) => {
        if (err) return callback(err);
        const all = Array.isArray(address) ? address : [{ address, family }];
        if (all.length === 0 || all.some((entry) => isNonPublicAddress(entry.address))) {
            return callback(new Error("Cover host is not a public address"));
        }
        callback(null, address, family);
    });
}

function isAllowedCoverUrl(url) {
    try {
        const parsed = new URL(url);
        return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password;
    } catch (err) {
        return false;
    }
}

// Same shape as downloadFileFollowingRedirects, but resolves with the image
// bytes in memory instead of writing straight to a known destination path —
// this cache doesn't know the right on-disk filename (extension included)
// until it sees where a redirect chain actually ends up.
function fetchBufferFollowingRedirects(url, redirectsLeft = 5) {
    return new Promise((resolve, reject) => {
        if (!isAllowedCoverUrl(url)) {
            reject(new Error("Cover URL not allowed"));
            return;
        }
        const client = url.startsWith("http://") ? http : https;
        const req = client.get(url, { headers: { "User-Agent": "RiftgateApp/1.0" }, lookup: publicOnlyLookup, timeout: 20000 }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
                res.resume();
                let nextUrl;
                try {
                    nextUrl = new URL(res.headers.location, url).toString();
                } catch (err) {
                    reject(new Error("Bad cover redirect"));
                    return;
                }
                fetchBufferFollowingRedirects(nextUrl, redirectsLeft - 1).then(resolve).catch(reject);
                return;
            }
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error(`Cover fetch failed: ${res.statusCode}`));
                return;
            }
            const type = String(res.headers["content-type"] || "").toLowerCase();
            if (type && !type.startsWith("image/") && !type.startsWith("application/octet-stream") && !type.startsWith("binary/octet-stream")) {
                res.resume();
                reject(new Error("Cover response is not an image"));
                return;
            }
            if (Number(res.headers["content-length"] || 0) > MAX_COVER_BYTES) {
                res.destroy();
                reject(new Error("Cover image too large"));
                return;
            }
            const chunks = [];
            let total = 0;
            res.on("data", (chunk) => {
                total += chunk.length;
                if (total > MAX_COVER_BYTES) {
                    res.destroy(new Error("Cover image too large"));
                    return;
                }
                chunks.push(chunk);
            });
            res.on("end", () => resolve(Buffer.concat(chunks)));
            res.on("error", reject);
        });
        req.on("timeout", () => req.destroy(new Error("Cover fetch timed out")));
        req.on("error", reject);
    });
}

// Every Free Games card now paints TWO images from the same cover URL — the
// sharp foreground <img> and the .cover-bg-img backdrop behind it (see
// renderer.js's buildFreeGameCard) — and a grid can have hundreds of cards
// with covers loading around the same time even with loading="lazy" (the
// browser starts a generous margin of them ahead of the actual viewport).
// Without anything here, that's two independent cache-miss requests per
// card hitting Steam's CDN at once, and thousands of cards' worth of these
// bursting out together with no cap at all — which is exactly the kind of
// load that gets connections reset/timed out partway through, showing up as
// MORE covers failing to load (including the foreground one, which used to
// load fine on its own before the backdrop started requesting the same URL
// alongside it) rather than fewer. Two fixes below address this together:
// requests for the same not-yet-cached URL that arrive close together now
// share one real fetch instead of issuing two, and real network fetches
// (cache hits still return immediately, uncapped) are capped to a small
// number running at once, queueing the rest instead of firing them all
// simultaneously — roughly mirroring how a browser limits connections per
// host on its own.
const inFlightCoverFetches = new Map(); // cachePath -> Promise<Buffer>
const MAX_CONCURRENT_COVER_FETCHES = 6;
let activeCoverFetchCount = 0;
const coverFetchQueue = [];

function runNextQueuedCoverFetch() {
    if (activeCoverFetchCount >= MAX_CONCURRENT_COVER_FETCHES) return;
    const next = coverFetchQueue.shift();
    if (!next) return;
    activeCoverFetchCount++;
    fetchBufferFollowingRedirects(next.url)
        .then(next.resolve, next.reject)
        .finally(() => {
            activeCoverFetchCount--;
            runNextQueuedCoverFetch();
        });
}

function queuedFetchBuffer(url) {
    return new Promise((resolve, reject) => {
        coverFetchQueue.push({ url, resolve, reject });
        runNextQueuedCoverFetch();
    });
}

// Registered once, in app.whenReady() before the window is created, so the
// scheme is already live by the time index.html's first cover image asks
// for it. Requests look like covercache://cover?u=<encodeURIComponent(url)>
// — the encoded original URL rides along as a query param rather than the
// path so it survives untouched (encodeURIComponent already escapes any
// "/" it contains, but keeping it out of the path sidesteps ever having to
// think about that).
// The cover cache now holds every cover shown anywhere in the app (games,
// films, series, books), so it gets a size limit: at start-up, when it's
// over COVER_CACHE_MAX_BYTES, the covers used longest ago are removed until
// it's back under COVER_CACHE_TARGET_BYTES. Runs in the background.
const COVER_CACHE_MAX_BYTES = 800 * 1024 * 1024;
const COVER_CACHE_TARGET_BYTES = 600 * 1024 * 1024;
async function pruneCoverCache() {
    try {
        const names = await fs.promises.readdir(FREEGAMES_COVER_CACHE_FOLDER);
        const files = [];
        let total = 0;
        for (const name of names) {
            const filePath = path.join(FREEGAMES_COVER_CACHE_FOLDER, name);
            try {
                const stat = await fs.promises.stat(filePath);
                if (!stat.isFile()) continue;
                files.push({ filePath, size: stat.size, used: stat.mtimeMs });
                total += stat.size;
            } catch {
                // vanished meanwhile
            }
        }
        if (total <= COVER_CACHE_MAX_BYTES) return;
        files.sort((a, b) => a.used - b.used);
        for (const file of files) {
            if (total <= COVER_CACHE_TARGET_BYTES) break;
            try {
                await fs.promises.unlink(file.filePath);
                total -= file.size;
            } catch {
                // in use or already gone
            }
        }
    } catch (err) {
        console.error("[covers] cache clean-up failed:", err.message || err);
    }
}

function registerFreeGamesCoverCacheProtocol() {
    protocol.handle("covercache", async (request) => {
        let realUrl;
        try {
            // searchParams.get() already percent-decodes the query value
            // once (that's what turns the renderer's encodeURIComponent
            // back into the real cover URL) — an extra decodeURIComponent
            // on top of that used to double-decode it. Harmless for a URL
            // with nothing else percent-encoded in it (Steam/Epic/GOG
            // covers), but itch.io's own CDN URLs (img.itch.zone) contain a
            // pre-encoded "%23" in their path — after surviving the first
            // decode intact, the second decode turned that into a literal
            // "#", which the HTTP request then read as a URL fragment and
            // silently chopped off everything after it, turning a real
            // image URL into one that resolves to nothing. That's why every
            // itch.io cover (and only itch.io's) was falling back to the
            // "no cover" placeholder.
            realUrl = new URL(request.url).searchParams.get("u") || "";
        } catch (err) {
            realUrl = "";
        }
        if (!realUrl || realUrl.length > 2048 || !isAllowedCoverUrl(realUrl)) {
            return new Response(null, { status: 400 });
        }

        const cachePath = freeGamesCoverCachePathFor(realUrl);
        // Cached responses are content-hashed and never change in place, so
        // the renderer/Chromium's own HTTP cache is safe to lean on too —
        // this cuts out a second round trip through this handler entirely
        // for the common case of the foreground and backdrop images on one
        // card requesting the exact same URL.
        const cacheHeaders = { "Cache-Control": "public, max-age=31536000, immutable" };

        if (fs.existsSync(cachePath)) {
            try {
                const data = fs.readFileSync(cachePath);
                // Marks it as recently used, so the size limit (see
                // pruneCoverCache) removes covers nobody has looked at first.
                const now = new Date();
                fs.utimes(cachePath, now, now, () => {});
                return new Response(data, { headers: { "Content-Type": freeGamesCoverMimeFor(cachePath), ...cacheHeaders } });
            } catch (err) {
                // Fall through and re-fetch — a corrupt/half-written cache
                // file shouldn't permanently break this one cover.
            }
        }

        try {
            // Share one in-flight fetch across every request that lands
            // while it's still running, instead of letting each kick off
            // its own — this is what actually stops the foreground and
            // backdrop images (or several cards' worth of duplicate URLs)
            // from doubling up on the same network request and disk write.
            let bufferPromise = inFlightCoverFetches.get(cachePath);
            if (!bufferPromise) {
                bufferPromise = queuedFetchBuffer(realUrl).finally(() => {
                    inFlightCoverFetches.delete(cachePath);
                });
                inFlightCoverFetches.set(cachePath, bufferPromise);
            }
            const buffer = await bufferPromise;
            // Best-effort write: a failed disk write still lets this one
            // request succeed from the buffer already in hand, it just
            // won't be cached for next time.
            try {
                fs.writeFileSync(cachePath, buffer);
            } catch (err) {
                // Ignore — see above.
            }
            return new Response(buffer, { headers: { "Content-Type": freeGamesCoverMimeFor(cachePath), ...cacheHeaders } });
        } catch (err) {
            return new Response(null, { status: 502 });
        }
    });
}

// --- Detecting installed games from Steam / Epic ---------------------------


// Store-manifest scanning (Steam, Epic on Windows) and the generic
// installed-apps sweep (Start Menu shortcuts on Windows, /Applications on
// Mac) both live in services/platform/{windows,mac}.js now, behind
// platform.scanStoreManifests() / platform.scanGenericApps() /
// platform.isSteamAppStillInstalled() — this is the same logic that used
// to be inline here, just split per-OS so a Mac build isn't stuck running
// PowerShell/tasklist calls that don't exist on that platform.
// Steam/Epic manifests only cover those two stores — anything installed
// through a different launcher (Battle.net, Ubisoft Connect, GOG Galaxy,
// EA App, Riot, Wargaming Game Center, Rockstar Games Launcher, ...) or as
// a plain standalone install has no manifest for scanSteamGames/
// scanEpicGames to read, so it only turns up via the Start Menu shortcut
// sweep below. This combined list is deliberately used ONLY by the manual,
// user-initiated "Scan for Apps & Games" button (scan-all-installed) — the
// shortcut sweep finds literally every piece of software already sitting
// on the computer, and running it automatically at startup meant Riftgate
// asked, one at a time, "Add X to Riftgate?" for every pre-existing
// Windows app it had never seen before, not just genuinely new installs.
// The automatic startup check (scan-new-games, below) intentionally stays
// narrower — Steam/Epic only, the "outside" stores Riftgate actually
// watches for new installs — so a game like World of Tanks or any other
// shortcut-only software is still fully discoverable, just through the
// manual scan the user opens on their own rather than an unprompted popup.
async function findAllInstalledCandidates() {
    const storeGames = platform.scanStoreManifests();
    const shortcutApps = await platform.scanGenericApps();

    const combined = [...storeGames, ...shortcutApps];

    // De-dupe by resolved path + name — the same install can turn up both
    // as a store manifest entry and a Start Menu shortcut. Name is part of
    // the key (not path alone) for the same reason scanStartMenuShortcuts
    // includes it above: several distinct shortcut-only games can share
    // one launcher .exe as their path (every Battle.net title, for one),
    // and deduping by path alone would collapse all of them into one.
    const seenPaths = new Set();
    const deduped = [];
    for (const item of combined) {
        const key = item.path.toLowerCase() + "|" + item.name.toLowerCase();
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);
        deduped.push(item);
    }

    return deduped;
}

// Automatic startup check — deliberately limited to Steam/Epic store
// detections ("outside apps"), not the full Start Menu shortcut sweep
// findAllInstalledCandidates() also does. Sweeping every already-installed
// piece of Windows software into this automatic, one-at-a-time prompt was
// too noisy: it re-litigated the user's entire existing software library
// instead of only flagging genuinely new installs. Anything shortcut-only
// (World of Tanks, other launchers, regular desktop apps) is still fully
// reachable — just through the manual "Scan for Apps & Games" button
// (scan-all-installed below), which the user opens on their own terms.
ipcMain.handle("scan-new-games", async () => {

    try {
        const existingGames = fs.existsSync(GAMES_FILE)
            ? JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"))
            : [];

        const existingPaths = new Set(existingGames.map((g) => g.path));

        let dismissed = [];
        if (fs.existsSync(SETTINGS_FILE)) {
            const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
            dismissed = s.dismissedImports || [];
        }
        const dismissedSet = new Set(dismissed);

        const found = platform.scanStoreManifests();

        return found.filter((g) => !existingPaths.has(g.path) && !dismissedSet.has(g.path));

    } catch (err) {
        console.error("[import] scan-new-games failed:", err.message || err);
        return [];
    }
});


// A Start Menu shortcut (Windows) / .app bundle (Mac) alone can't tell a game from any other desktop
// software — that's exactly why every shortcut-only find (GOG Galaxy,
// Battle.net, Ubisoft Connect, itch.io, a standalone indie install, ...)
// used to get lumped in as a plain "app" here, with only Steam/Epic
// manifest entries ever counted as "game". Checking each shortcut's name
// against SteamGridDB — a database of games, not general software — gives
// a real signal instead of guessing from the source alone, so an indie or
// GOG/Battle.net title now gets recognized as a game just like a Steam
// one would. Steam/Epic entries are always real games regardless and skip
// the lookup entirely. Runs with limited concurrency (a full scan can
// easily turn up 100+ shortcuts) so this doesn't hammer the proxy or take
// forever; anything inconclusive (lookup failed, or genuinely no match)
// safely falls back to "app" — worse case, that title just isn't
// pre-selected under "Games only" and the user can still switch to "Both".
async function classifyScanCandidates(items) {
    const CONCURRENCY = 5;
    const results = new Array(items.length);
    let nextIndex = 0;

    async function worker() {
        while (nextIndex < items.length) {
            const index = nextIndex++;
            const item = items[index];

            if (item.source !== "Detected") {
                results[index] = { ...item, category: "game" };
                continue;
            }

            let isGame = false;
            try {
                for (const variant of generateNameVariants(item.name)) {
                    if (await searchSteamGridDb(variant)) {
                        isGame = true;
                        break;
                    }
                }
            } catch (err) {
                // Lookup failed (network hiccup, proxy issue) — fall back
                // to "app" rather than letting one failure abort the scan.
            }

            results[index] = { ...item, category: isGame ? "game" : "app" };
        }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
    return results;
}

// Manual, on-demand version of the automatic Steam/Epic-only scan-new-games
// above — also sweeps Start Menu shortcuts to catch launchers and regular
// software scan-new-games never looked at. Meant to back a "Scan for Apps &
// Games" button that shows everything found as a checklist, rather than
// prompting one at a time.
ipcMain.handle("scan-all-installed", async () => {
    try {
        const existingGames = fs.existsSync(GAMES_FILE)
            ? JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"))
            : [];
        const existingPaths = new Set(existingGames.map((g) => g.path));

        // Deliberately NOT filtering out dismissedImports here, unlike
        // scan-new-games above — dismissing the automatic one-at-a-time
        // prompt only means "stop asking me about this automatically," not
        // "hide it from me forever." The manual scan is exactly where a
        // dismissed item should still be reachable, so the user can add it
        // later if they change their mind. Only things already in the
        // library are excluded here.
        const found = await findAllInstalledCandidates();
        const newOnly = found.filter((g) => !existingPaths.has(g.path));

        return await classifyScanCandidates(newOnly);
    } catch (err) {
        console.error("[import] scan-all-installed failed:", err.message || err);
        return [];
    }
});

ipcMain.handle("dismiss-import", async (event, gamePath) => {

    let current = { ...DEFAULT_SETTINGS };

    if (fs.existsSync(SETTINGS_FILE)) {
        try {
            current = { ...current, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) };
        } catch (err) {
            // fall back to defaults
        }
    }

    const dismissedImports = current.dismissedImports || [];

    if (!dismissedImports.includes(gamePath)) {
        dismissedImports.push(gamePath);
    }

    const updated = { ...current, dismissedImports };

    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(updated, null, 2));

    return true;
});

// Cover/trailer overrides are keyed by normalized name and stored separate
// from games.json, so a manual correction survives removing and later
// re-adding the same game (e.g. after uninstalling and reinstalling it).
function normalizeOverrideName(name) {
    return name.toLowerCase().trim();
}

function readOverrides() {
    try {
        return JSON.parse(fs.readFileSync(OVERRIDES_FILE, "utf8"));
    } catch (err) {
        return {};
    }
}

ipcMain.handle("get-override", async (event, name) => {
    const overrides = readOverrides();
    return overrides[normalizeOverrideName(name)] || null;
});

ipcMain.handle("save-override", async (event, { name, image, trailerId }) => {
    const overrides = readOverrides();
    const key = normalizeOverrideName(name);

    overrides[key] = { ...(overrides[key] || {}) };
    if (image !== undefined) overrides[key].image = image;
    if (trailerId !== undefined) overrides[key].trailerId = trailerId;

    fs.writeFileSync(OVERRIDES_FILE, JSON.stringify(overrides, null, 2));
    return true;
});

// Resolves short names/abbreviations (e.g. "bf6") to a game's full official
// title (e.g. "Battlefield 6") using SteamGridDB's fuzzy game search.
// The fuller name SteamGridDB knows a title by. Its search is fuzzy, and the
// shorter variants it's asked (the first word, the initials) can land on a
// different game altogether: "GrooVR Air Drumming (Oculus Quest)" came back
// as "iCarly: Groovy Foodie!", whose trailer then played instead. A name is
// only taken when it's plainly the same title: it shares the title's first
// real word and at least half of its words, or its first word is the other's
// initials ("GTA V" is "Grand Theft Auto V").
function isSameTitle(searchName, matchName) {
    const all = (s) => (s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    const a = all(searchName).filter((w) => w.length > 2), m = all(matchName), b = new Set(m.filter((w) => w.length > 2));
    if (!a.length || !b.size) return false;
    const shared = a.filter((w) => b.has(w)).length;
    if (b.has(a[0]) && shared >= Math.ceil(a.length / 2)) return true;
    const initials = m.map((w) => w[0]).join("");
    return a[0].length >= 2 && /^[a-z]+$/.test(a[0]) && initials.startsWith(a[0]) && a[0] !== m[0];
}

async function resolveCanonicalName(gameName) {

    try {
        for (const variant of generateNameVariants(gameName)) {
            const match = await searchSteamGridDb(variant);
            if (match && match.name && isSameTitle(gameName, match.name)) return match.name;
        }
        return null;

    } catch (err) {
        return null;
    }
}

// What a Wikipedia page has to say about itself for it to count as a
// library item's (game, app, VR title) or a TV show's description. A bare
// name can land on an unrelated article -- "Rust" is the iron oxide, not
// the game -- so the page's short description (e.g. "2018 video game",
// "Type of iron oxide") plus its opening lines must read like the right
// kind of thing.
const WIKI_LIBRARY_ITEM_RE = /\b(video ?games?|games?|gaming|software|applications?|apps?|programs?|platforms?|services?|clients?|launchers?|browsers?|emulators?|engines?|players?|editors?|tools?|utilit(?:y|ies)|operating systems?|virtual reality|VR|mods?|messaging|VoIP|streaming|file (?:archiver|manager|sharing|synchroni[sz]ation)|archivers?|open[- ]source|freeware|shareware|proprietary|cross-platform|digital distribution|developed by|published by|Windows|macOS|Linux|Android|iOS)\b/i;
const WIKI_SHOW_RE = /\b(television|TV|series|anime|sitcom|miniseries|drama|animated|streaming|episodes?|season)\b/i;

function wikiPageMatchesKind(page, kind) {
    const text = `${page.description || ""} ${(page.extract || "").slice(0, 300)}`;
    return (kind === "show" ? WIKI_SHOW_RE : WIKI_LIBRARY_ITEM_RE).test(text);
}

async function getWikipediaPage(title) {
    try {
        const encodedTitle = encodeURIComponent(title.trim());
        const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodedTitle}`;
        const summary = await httpsGetJson(url, {
            "User-Agent": "GameLauncherApp/1.0 (personal desktop app)"
        });
        if (!summary || summary.type === "disambiguation" || !summary.extract) return null;
        return { title: summary.title || title, description: summary.description || "", extract: summary.extract.trim() };
    } catch (err) {
        return null;
    }
}

// The most specific page first ("Rust (video game)", "Dark (TV series)"),
// then the plain name -- each only if it reads like the right kind of
// thing (see wikiPageMatchesKind).
async function findWikipediaDescription(name, kind) {
    const candidates = kind === "show"
        ? [`${name} (TV series)`, `${name} (anime)`, name]
        : [`${name} (video game)`, `${name} (software)`, name];
    for (const title of candidates) {
        const page = await getWikipediaPage(title);
        if (page && wikiPageMatchesKind(page, kind)) return page.extract;
    }
    return null;
}

let win;

const MIME_TYPES = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".mjs": "text/javascript",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg"
};

// Electron's default file:// loading breaks YouTube embeds (their player
// rejects the origin, producing error 153). Serving the app over a local
// http:// server instead gives the page a real origin YouTube accepts.
//
// Cover images are served from the writable COVERS_FOLDER (AppData), since
// new covers get downloaded/saved there at runtime. Everything else (html,
// js, css) is served from the app's own bundled, read-only install folder.
function startLocalServer() {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {

            let urlPath = decodeURIComponent(req.url.split("?")[0]);

            if (urlPath === "/") {
                urlPath = "/index.html";
            }

            // Reject anything trying to climb out of its root (../, a
            // smuggled Windows drive letter, or backslashes) before it ever
            // touches the filesystem — this server only ever needs to serve
            // files that live directly under one of the two roots below.
            if (urlPath.includes("..") || urlPath.includes("\\") || /^\/[a-zA-Z]:/.test(urlPath)) {
                res.writeHead(400);
                res.end("Bad request");
                return;
            }

            let root;
            let relativePath;

            if (urlPath.startsWith("/covers/")) {
                root = COVERS_FOLDER;
                relativePath = urlPath.replace("/covers/", "");

                // Runtime-downloaded covers (Steam/Epic/etc., fetched on
                // demand) live here, in the writable AppData folder. But
                // some entries ship their cover art bundled with the app
                // itself instead — e.g. the locally-cropped Meta Quest
                // covers, which have no live source to download from at
                // runtime — and those live read-only under the app's own
                // covers/ folder, never copied into AppData. Fall back to
                // that bundled copy whenever AppData doesn't have the file.
                if (!fs.existsSync(path.resolve(path.join(root, relativePath)))) {
                    root = path.join(__dirname, "covers");
                }
            } else {
                root = __dirname;
                relativePath = urlPath;
            }

            const resolvedRoot = path.resolve(root) + path.sep;
            const resolvedFile = path.resolve(path.join(root, relativePath));

            // Belt-and-braces: even after the check above, confirm the
            // resolved path is still inside its root before reading it.
            if (!resolvedFile.startsWith(resolvedRoot)) {
                res.writeHead(403);
                res.end("Forbidden");
                return;
            }

            fs.readFile(resolvedFile, (err, data) => {
                if (err) {
                    res.writeHead(404);
                    res.end("Not found");
                    return;
                }

                const ext = path.extname(resolvedFile).toLowerCase();

                res.writeHead(200, {
                    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
                    // Chromium (this is what actually renders the window)
                    // will otherwise cache these on disk and keep serving
                    // stale HTML/CSS/JS/images after an update, even across
                    // a full app restart — every file this server hands out
                    // is local and can change at any time, so never let the
                    // browser cache it.
                    "Cache-Control": "no-store"
                });

                res.end(data);
            });
        });

        server.listen(0, "127.0.0.1", () => {
            resolve(server.address().port);
        });
    });
}

// Descriptions saved before 1.8.3 came from a plain-name Wikipedia lookup
// that could land on the wrong article ("Rust" -> iron oxide). Once, drop
// any saved library description that doesn't read like a game or app, so
// the card fetches it again with the checked lookup above.
function clearUnrelatedDescriptionsOnce(userDataDir) {
    const marker = path.join(userDataDir, "descriptions-checked-v1.json");
    if (fs.existsSync(marker)) return;
    try {
        if (fs.existsSync(GAMES_FILE)) {
            const games = JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"));
            let cleared = 0;
            games.forEach((g) => {
                if (g && typeof g.description === "string" && g.description !== "No description available."
                    && !WIKI_LIBRARY_ITEM_RE.test(g.description.slice(0, 300))) {
                    delete g.description;
                    cleared++;
                }
            });
            if (cleared > 0) fs.writeFileSync(GAMES_FILE, JSON.stringify(games, null, 2));
            console.log(`[desc] Cleared ${cleared} unrelated description(s) for a fresh lookup.`);
        }
        fs.writeFileSync(marker, JSON.stringify({ checkedAt: new Date().toISOString() }));
    } catch (err) {
        console.error("[desc] description check failed:", err.message || err);
    }
}

// Sets up (or reuses) a writable data folder in the OS's per-user AppData
// area. This is what makes the installed app work: Program Files is
// read-only for a normal user, so games.json and downloaded covers can't
// live there. A brand-new install starts with an empty library, which is
// exactly what the intro screen is for.
function initUserData() {

    const userDataDir = app.getPath("userData");

    GAMES_FILE = path.join(userDataDir, "games.json");
    COVERS_FOLDER = path.join(userDataDir, "covers");
    SETTINGS_FILE = path.join(userDataDir, "settings.json");
    OVERRIDES_FILE = path.join(userDataDir, "overrides.json");
    WATCHLIST_FILE = path.join(userDataDir, "watchlist.json");
    FREEGAMES_SEEN_FILE = path.join(userDataDir, "freegames-seen.json");
    FREEGAMES_UNAVAILABLE_FILE = path.join(userDataDir, "freegames-unavailable.json");
    FREEGAMES_VERIFIED_FILE = path.join(userDataDir, "freegames-verified.json");
    FREEGAMES_VR_FILE = path.join(userDataDir, "freegames-vr.json");
    FREEGAMES_LAST_REFRESH_FILE = path.join(userDataDir, "freegames-last-refresh.json");
    STORE_DEALS_LAST_REFRESH_FILE = path.join(userDataDir, "store-deals-last-refresh.json");
    STORE_SEEN_FILE = path.join(userDataDir, "store-deals-seen.json");
    FREEGAMES_BULK_SEARCH_DONE_FILE = path.join(userDataDir, "freegames-bulk-search-done.json");
    TRAILER_CACHE_FILE = path.join(userDataDir, "trailer-cache.json");
    SESSION_FILE = path.join(userDataDir, "session.dat");
    EBOOKS_FILE = path.join(userDataDir, "ebooks.json");
    EBOOKS_DROPZONE_FOLDER = path.join(userDataDir, "Reading Room Dropzone");
    FREEGAMES_COVER_CACHE_FOLDER = path.join(userDataDir, "freegames-cover-cache");

    if (!fs.existsSync(EBOOKS_DROPZONE_FOLDER)) {
        fs.mkdirSync(EBOOKS_DROPZONE_FOLDER, { recursive: true });
    }

    if (!fs.existsSync(COVERS_FOLDER)) {
        fs.mkdirSync(COVERS_FOLDER, { recursive: true });
    }

    clearUnrelatedDescriptionsOnce(userDataDir);

    if (!fs.existsSync(FREEGAMES_COVER_CACHE_FOLDER)) {
        fs.mkdirSync(FREEGAMES_COVER_CACHE_FOLDER, { recursive: true });
    }

    // Seed the placeholder covers once, copied from the app's bundled assets
    const seedDefault = path.join(__dirname, "covers", "default.jpg");
    const userDefault = path.join(COVERS_FOLDER, "default.jpg");

    if (!fs.existsSync(userDefault) && fs.existsSync(seedDefault)) {
        fs.copyFileSync(seedDefault, userDefault);
    }

    const seedNoCover = path.join(__dirname, "covers", "no-cover-book.jpg");
    const userNoCover = path.join(COVERS_FOLDER, "no-cover-book.jpg");

    if (!fs.existsSync(userNoCover) && fs.existsSync(seedNoCover)) {
        fs.copyFileSync(seedNoCover, userNoCover);
    }

    const seedToolDefault = path.join(__dirname, "covers", "windows-tool-default.jpg");
    const userToolDefault = path.join(COVERS_FOLDER, "windows-tool-default.jpg");

    if (!fs.existsSync(userToolDefault) && fs.existsSync(seedToolDefault)) {
        fs.copyFileSync(seedToolDefault, userToolDefault);
    }

    if (!fs.existsSync(GAMES_FILE)) {
        fs.writeFileSync(GAMES_FILE, "[]");
    }

    if (!fs.existsSync(SETTINGS_FILE)) {
        fs.writeFileSync(SETTINGS_FILE, JSON.stringify(DEFAULT_SETTINGS, null, 2));
    }

    if (!fs.existsSync(TRAILER_CACHE_FILE)) {
        fs.writeFileSync(TRAILER_CACHE_FILE, "{}");
    }

    // One-time cleanup: any Store trailer cached before Steam's own
    // official trailer became available as a source (see
    // fetchSteamOfficialTrailerUrl) may have locked in a wrong YouTube
    // search result for an ambiguous title. Drop just those entries so
    // they get looked up fresh, this time preferring the unambiguous
    // Steam source when one exists -- everything else in the cache
    // (Installed Games, My Shows, etc.) is untouched.
    try {
        const trailerCache = JSON.parse(fs.readFileSync(TRAILER_CACHE_FILE, "utf8"));
        if (!trailerCache.__storeTrailerCacheMigrated) {
            let purged = 0;
            for (const key of Object.keys(trailerCache)) {
                if (key.startsWith("steam-") || key.startsWith("cheapshark-")) {
                    delete trailerCache[key];
                    purged++;
                }
            }
            trailerCache.__storeTrailerCacheMigrated = true;
            fs.writeFileSync(TRAILER_CACHE_FILE, JSON.stringify(trailerCache, null, 2));
            if (purged > 0) {
                console.log(`[trailer] One-time cleanup: cleared ${purged} previously-cached Store trailer(s) so they re-resolve with Steam's official source when available.`);
            }
        }
    } catch (err) {
        console.error("[trailer] Store trailer cache migration failed:", err.message || err);
    }

    // Second one-time cleanup: the YouTube-search relevance check used to
    // accept a substring match ("black" inside "blackwood"), which could
    // lock in a wrong trailer for a title sharing a word-fragment with an
    // unrelated video (reported case: "The Black Within" resolved to a
    // trailer for a different game, "Blackwood"). Now that the check
    // requires a real whole-word match (see resultLooksRelevant), purge
    // Store's cache again so anything cached under the old, looser check
    // gets a chance to re-resolve correctly.
    try {
        const trailerCache = JSON.parse(fs.readFileSync(TRAILER_CACHE_FILE, "utf8"));
        if (!trailerCache.__storeTrailerCacheMigrated2) {
            let purged = 0;
            for (const key of Object.keys(trailerCache)) {
                if (key.startsWith("steam-") || key.startsWith("cheapshark-")) {
                    delete trailerCache[key];
                    purged++;
                }
            }
            trailerCache.__storeTrailerCacheMigrated2 = true;
            fs.writeFileSync(TRAILER_CACHE_FILE, JSON.stringify(trailerCache, null, 2));
            if (purged > 0) {
                console.log(`[trailer] One-time cleanup: cleared ${purged} previously-cached Store trailer(s) so they re-resolve under the stricter whole-word relevance check.`);
            }
        }
    } catch (err) {
        console.error("[trailer] Store trailer cache migration (2) failed:", err.message || err);
    }

    // Third one-time cleanup: neither migration above helps a non-Store
    // free game (GamerPower, itch.io, GOG, a curated DRM-Free listing,
    // etc.) that was cached under fetch-trailer's old YouTube-only guess
    // -- fetch-trailer now also tries resolving a matching Steam listing
    // by exact name first (see resolveSteamAppIdByExactName), but a cache
    // hit returns immediately, before that new logic ever gets a chance
    // to run (reported case: a one-word DRM-Free giveaway, "Leaper",
    // locked in an unrelated YouTube result). Any cached entry that ISN'T
    // already a full https:// URL is necessarily a bare YouTube video id
    // from that old guess-only path, so purge just those -- a Steam
    // trailer URL, once found for a specific appid, is never wrong and is
    // left alone -- and let every one of them get a fresh chance at the
    // deterministic Steam source.
    try {
        const trailerCache = JSON.parse(fs.readFileSync(TRAILER_CACHE_FILE, "utf8"));
        if (!trailerCache.__storeTrailerCacheMigrated3) {
            let purged = 0;
            for (const key of Object.keys(trailerCache)) {
                if (key.startsWith("__")) continue;
                const value = trailerCache[key];
                if (typeof value === "string" && !value.startsWith("http")) {
                    delete trailerCache[key];
                    purged++;
                }
            }
            trailerCache.__storeTrailerCacheMigrated3 = true;
            fs.writeFileSync(TRAILER_CACHE_FILE, JSON.stringify(trailerCache, null, 2));
            if (purged > 0) {
                console.log(`[trailer] One-time cleanup: cleared ${purged} previously YouTube-guessed trailer(s) so they get a chance to resolve to an exact-match Steam trailer instead.`);
            }
        }
    } catch (err) {
        console.error("[trailer] Trailer cache migration (3) failed:", err.message || err);
    }

    if (!fs.existsSync(OVERRIDES_FILE)) {
        fs.writeFileSync(OVERRIDES_FILE, "{}");
    }

    if (!fs.existsSync(WATCHLIST_FILE)) {
        fs.writeFileSync(WATCHLIST_FILE, "[]");
    }

    if (!fs.existsSync(FREEGAMES_SEEN_FILE)) {
        fs.writeFileSync(FREEGAMES_SEEN_FILE, "{}");
    }

    if (!fs.existsSync(STORE_SEEN_FILE)) {
        fs.writeFileSync(STORE_SEEN_FILE, "{}");
    }

    if (!fs.existsSync(FREEGAMES_UNAVAILABLE_FILE)) {
        fs.writeFileSync(FREEGAMES_UNAVAILABLE_FILE, "{}");
    }

    if (!fs.existsSync(FREEGAMES_VERIFIED_FILE)) {
        fs.writeFileSync(FREEGAMES_VERIFIED_FILE, "{}");
    }

    if (!fs.existsSync(FREEGAMES_VR_FILE)) {
        fs.writeFileSync(FREEGAMES_VR_FILE, "{}");
    }

    if (!fs.existsSync(FREEGAMES_LAST_REFRESH_FILE)) {
        fs.writeFileSync(FREEGAMES_LAST_REFRESH_FILE, "{}");
    }
}

// One-time-only marker: the very first Steam free-games pass for a
// brand-new install uses a fast bulk search instead of the normal
// verify-one-by-one approach (see fetchSteamFreeGames) — per your own
// instruction, this must never repeat itself on later runs unless you
// specifically ask for it again, so it's tracked with its own
// persisted flag rather than inferred from the verified cache being
// empty (which could also happen for other reasons, like a corrupted
// file, and shouldn't silently re-trigger this).
function hasBulkSearchRunBefore() {
    try {
        return fs.existsSync(FREEGAMES_BULK_SEARCH_DONE_FILE)
            && JSON.parse(fs.readFileSync(FREEGAMES_BULK_SEARCH_DONE_FILE, "utf8")).done === true;
    } catch (err) {
        return false;
    }
}

function markBulkSearchDone() {
    try {
        fs.writeFileSync(FREEGAMES_BULK_SEARCH_DONE_FILE, JSON.stringify({ done: true, at: Date.now() }, null, 2));
    } catch (err) {
        console.error("[free-games] failed to save bulk-search-done marker:", err.message || err);
    }
}

async function createWindow() {

    initUserData();

    // Keep the OS's own startup-item setting in sync with what the user
    // last chose in the sidebar, in case it drifted (e.g. removed via
    // Windows' own Startup Apps settings).
    try {
        if (fs.existsSync(SETTINGS_FILE)) {
            const savedSettings = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
            app.setLoginItemSettings({ openAtLogin: !!savedSettings.launchAtStartup });
        }
    } catch (err) {
        console.error("[startup] failed to sync launch-at-startup setting:", err.message || err);
    }

    const port = await startLocalServer();
    localServerPort = port;

    win = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 1000,
        minHeight: 700,
        title: "Riftgate",
        autoHideMenuBar: true,
        frame: false,
        // Opening hidden and only showing once maximized (see the
        // ready-to-show handler below) avoids a visible "small window
        // that suddenly snaps to full size" flash a plain win.maximize()
        // right here would cause -- this way the very first frame the
        // user sees is already the maximized one.
        show: false,
        // Paints the window the opening animation's own near-black from its
        // very first frame. Without it Chromium's default white shows for a
        // moment while the window appears and is maximized (the page, whose
        // overlay is this same colour, hasn't painted the new size yet).
        backgroundColor: "#050308",
        // Without this, Windows falls back to the .exe's own embedded icon
        // for the taskbar/alt-tab entry — correct for a packaged build, but
        // in dev mode ("electron .") that .exe is just Electron's own
        // generic one, so the taskbar icon would never match the app icon
        // this file actually sets everywhere else (Tray, theme switching).
        icon: resolveIconPath("icon.ico"),
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            preload: path.join(__dirname, "preload.js"),
            // the opening's sound plays as Riftgate starts, before any click
            autoplayPolicy: "no-user-gesture-required"
        }
    });
    windowRef.set(win); // for the engine sections that talk to the window (engine/core/window.js)

    // width/height above (1400x900) is only ever the UN-maximized restore
    // size (what the window returns to if the user later unmaximizes it) --
    // the actual window a user sees on first launch is maximized to
    // whichever monitor and resolution they're actually using, exactly
    // like every other properly screen-size-aware desktop app. Without
    // this, Riftgate always opened at that fixed 1400x900 regardless of
    // the user's real screen size, which is what made carousels and grids
    // look like they were clipping content on a larger display: not a bug
    // in the row-fitting logic itself (fitHscrollTrack already sizes cards
    // to whatever width it's actually given), just a window that was
    // never given the screen's real width to fit to in the first place.
    // Shown once the first frame is painted; the timer is a safety net so
    // the window can never stay hidden (tray icon only) if that event is
    // ever missed.
    let windowShown = false;
    const showMainWindow = () => {
        if (windowShown || !win || win.isDestroyed()) return;
        windowShown = true;
        win.maximize();
        win.show();
        if (pendingZoomFactor !== null) applyZoomFactor(pendingZoomFactor);
    };
    win.once("ready-to-show", showMainWindow);
    setTimeout(showMainWindow, 4000);
    // TV mode changed while the window was hidden in the tray: apply it now.
    // (The value is read when the callback runs: showMainWindow may have
    // applied it already and cleared it, and then there's nothing to do.)
    win.on("show", () => {
        setImmediate(() => {
            if (pendingZoomFactor !== null) applyZoomFactor(pendingZoomFactor);
        });
    });

    win.loadURL(`http://127.0.0.1:${port}`);

    // RG_SMOKE=1 (the weekly security check on GitHub): open the real packed app, check the
    // interface drew and nothing crashed, then quit (exit code 1 if anything went wrong).
    if (process.env.RG_SMOKE) {
        const errors = [];
        win.webContents.on("did-fail-load", (_e, code, desc, url) => errors.push(`page did not load: ${code} ${desc} ${url}`));
        win.webContents.on("render-process-gone", () => errors.push("the page crashed"));
        win.webContents.on("preload-error", (_e, p, err) => errors.push(`preload failed: ${err && err.message}`));
        win.webContents.once("did-finish-load", () => setTimeout(async () => {
            const ok = await win.webContents.executeJavaScript("document.body && document.body.children.length > 0 && typeof window.riftgate !== 'undefined'").catch(() => false);
            if (!ok) errors.push("the interface did not draw, or the bridge is missing");
            console.log(errors.length ? `SMOKE FAILED\n${errors.join("\n")}` : "SMOKE OK: Riftgate opened without an error");
            app.exit(errors.length ? 1 : 0);
        }, 8000));
    }

    win.on("enter-full-screen", () => {
        win.webContents.send("fullscreen-changed", true);
    });

    win.on("leave-full-screen", () => {
        win.webContents.send("fullscreen-changed", false);
    });

    win.on("maximize", () => {
        win.webContents.send("maximize-changed", true);
    });

    win.on("unmaximize", () => {
        win.webContents.send("maximize-changed", false);
    });

    win.on("close", (event) => {
        if (!runInBackgroundSetting || isQuitting) {
            // closing for good: the farewell first, then close for real
            if (wantsFarewell()) {
                event.preventDefault();
                isQuitting = true;
                playFarewell(() => { if (win && !win.isDestroyed()) win.close(); else app.quit(); });
            } else if (farewellState === "playing") {
                event.preventDefault();
            }
            return;
        }

        event.preventDefault();
        askHowToClose();
    });

    // The tray icon is always present while Riftgate is running, so there's
    // always a right-click way to quit — regardless of the "run in
    // background" setting, which only controls what closing the window does.
    //
    // Wrapped on purpose: a Tray icon failing to load must never be able
    // to take the rest of startup down with it. It did exactly that
    // before this was added — createTray() threw, createWindow() (async)
    // turned that into a rejected promise, and the unguarded
    // "await createWindow()" in app.whenReady() meant everything after
    // it — startDropzoneWatcher() and the entire automatic update-check
    // setup — silently never ran. No tray icon is a cosmetic loss; no
    // update checks or dropzone watching is not.
    try {
        createTray();
    } catch (err) {
        console.error("[startup] tray icon failed to load — continuing without one:", err.message || err);
    }

    // Apply the saved "run in background" preference at startup
    try {
        if (fs.existsSync(SETTINGS_FILE)) {
            const savedSettings = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
            runInBackgroundSetting = !!savedSettings.runInBackground;
        }
    } catch (err) {
        console.error("[startup] failed to apply run-in-background setting:", err.message || err);
    }
}

// Native icon-loading (Tray, BrowserWindow#setIcon) reads straight off
// disk and can't see inside app.asar — only Node's own fs module gets
// Electron's transparent asar passthrough. So packaged builds need the
// *unpacked* copy electron-builder places next to app.asar (see
// asarUnpack in package.json); dev mode has no asar at all and just uses
// the plain path.
function resolveIconPath(...segments) {
    // icons/ is a normal shipped folder (unlike build/, electron-builder's
    // reserved buildResources dir, which never makes it into the packaged
    // app at all) — see asarUnpack in package.json for why packaged
    // builds still need the *unpacked* copy specifically.
    const base = app.isPackaged
        ? path.join(process.resourcesPath, "app.asar.unpacked")
        : __dirname;
    return path.join(base, "icons", ...segments);
}

function createTray() {
    if (tray) return;

    // macOS can't read .ico files, and its menu bar expects a small
    // black-and-transparent "template" image that it recolours itself for
    // light and dark menu bars (trayTemplate@2x.png is picked up
    // automatically on Retina screens).
    let trayImage = resolveIconPath("icon.ico");
    if (process.platform === "darwin") {
        trayImage = nativeImage.createFromPath(resolveIconPath("trayTemplate.png"));
        if (trayImage.isEmpty()) throw new Error("trayTemplate.png could not be loaded");
        trayImage.setTemplateImage(true);
    }

    tray = new Tray(trayImage);
    tray.setToolTip("Riftgate");

    const menu = Menu.buildFromTemplate([
        { label: "Show Riftgate", click: () => { win.show(); } },
        { type: "separator" },
        { label: "Quit", click: () => { isQuitting = true; app.quit(); } }
    ]);

    tray.setContextMenu(menu);
    tray.on("click", () => win.show());
}

function destroyTray() {
    if (tray) {
        tray.destroy();
        tray = null;
    }
}

ipcMain.handle("set-run-in-background", async (event, enabled) => {
    // The tray icon itself always stays — this setting only controls
    // whether closing the window asks to minimize vs. quit outright.
    runInBackgroundSetting = enabled;
    return true;
});

// Recolors the running app's icon (taskbar, title bar, alt-tab) to match
// the chosen theme. This can only change the icon WHILE the app is
// running — the static .exe file's own icon (what you see in Explorer
// before launching it) is baked into the binary at build time and can't
// be rewritten by the app itself.
const THEME_ICON_NAMES = new Set(["riftgate", "cyberpunk", "emerald", "crimson", "ocean", "gold", "red", "frost", "venom"]);

ipcMain.handle("set-app-icon", async (event, themeName) => {
    if (!THEME_ICON_NAMES.has(themeName)) return false;
    // macOS has no per-window icon (the Dock always shows the app bundle's
    // own icon) and can't read .ico files, and the menu-bar icon has to stay
    // the monochrome template image, so there's nothing to change there.
    if (process.platform === "darwin") return true;
    try {
        const iconPath = resolveIconPath(`${themeName}.ico`);
        if (fs.existsSync(iconPath) && win && !win.isDestroyed()) {
            win.setIcon(iconPath);
            if (tray) tray.setImage(iconPath);
        }
        return true;
    } catch (err) {
        console.error("[icon] failed to set theme icon:", err.message || err);
        return false;
    }
});

ipcMain.handle("toggle-fullscreen", async () => {
    win.setFullScreen(!win.isFullScreen());
    return win.isFullScreen();
});

// Frameless windows have no OS-drawn title bar, so these back a custom
// one built in the UI (minimize/maximize/close buttons + a drag region).
ipcMain.handle("window-minimize", async () => {
    win.minimize();
});

ipcMain.handle("window-maximize-toggle", async () => {
    if (win.isMaximized()) {
        win.unmaximize();
    } else {
        win.maximize();
    }
    return win.isMaximized();
});

// Closing the window with "run in background" on: Riftgate asks in its own
// window (src/components/close-ask.js), silently and in its own style, instead
// of a Windows dialog with its system sound. The window answers "shown" at
// once, then "background", "quit" or "cancel". If it can't answer (crashed or
// frozen), the plain Windows question is the fallback, so the window can
// always be closed.
let closeAsk = null; // { timer } while the question is on screen
function closeChoice(choice) {
    if (!win || win.isDestroyed()) return;
    if (choice === "background") win.hide();
    else if (choice === "quit") { isQuitting = true; app.quit(); }
    // "cancel": stay open
}
function askNatively() {
    const choice = dialog.showMessageBoxSync(win, {
        type: "question",
        buttons: ["Minimize to Background", "Close Completely", "Cancel"],
        defaultId: 0,
        cancelId: 2,
        title: "Close Riftgate",
        message: "Keep Riftgate running in the background, or close it completely?"
    });
    closeChoice(["background", "quit", "cancel"][choice] || "cancel");
}
function askHowToClose() {
    if (!win || win.isDestroyed()) return;
    if (closeAsk) { win.show(); win.focus(); return; } // already asking
    if (win.webContents.isCrashed() || win.webContents.isLoading()) { askNatively(); return; }
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    closeAsk = { timer: setTimeout(() => { closeAsk = null; askNatively(); }, 1500) };
    win.webContents.send("r2-close-ask");
}
ipcMain.on("r2-close-choice", (_event, choice) => {
    if (!closeAsk) return;
    if (choice === "shown") { clearTimeout(closeAsk.timer); closeAsk.timer = null; return; }
    if (!["background", "quit", "cancel"].includes(choice)) return;
    clearTimeout(closeAsk.timer);
    closeAsk = null;
    closeChoice(choice);
});

ipcMain.handle("window-close", async () => {
    win.close();
});

ipcMain.handle("get-app-version", async () => {
    return app.getVersion();
});

ipcMain.handle("set-launch-at-startup", async (event, enabled) => {
    app.setLoginItemSettings({ openAtLogin: enabled });
    return true;
});

ipcMain.handle("open-external", async (event, url) => {
    // Only ever hand off real web links (plus mailto:, for the "Suggest
    // an App" button) here — shell.openExternal will happily open
    // file:// URLs or custom protocol URIs too, which is far more
    // capability than any "visit this website" / "watch trailer" /
    // "email us" button needs, and safer if a poisoned third-party API
    // response (a game/movie/book link) ever slipped through with
    // something unexpected in its url field.
    const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
    try {
        const parsed = new URL(url);
        if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
            console.warn("[open-external] blocked disallowed URL:", url);
            return false;
        }
    } catch (err) {
        console.warn("[open-external] blocked malformed URL:", url);
        return false;
    }
    shell.openExternal(url);
    return true;
});

// Resolves a Windows .lnk shortcut to its real target executable, so a
// shortcut dragged in from the desktop/Start Menu works the same as
// dragging the actual .exe. Non-shortcut paths pass through unchanged.
ipcMain.handle("resolve-shortcut", async (event, filePath) => {
    return platform.resolveShortcut(filePath);
});


ipcMain.handle("search-tv-shows", async (event, query) => {
    try {
        const results = await tvmaze.searchShows(query);

        return results.slice(0, 10).map((r) => ({
            id: r.show.id,
            name: r.show.name,
            image: r.show.image ? r.show.image.medium : null,
            premiered: r.show.premiered,
            network: (r.show.network && r.show.network.name) || (r.show.webChannel && r.show.webChannel.name) || null,
            status: r.show.status || null,
            rating: r.show.rating && typeof r.show.rating.average === "number" ? r.show.rating.average : null,
            genres: Array.isArray(r.show.genres) ? r.show.genres.slice(0, 3) : [],
            isMature: textContainsMatureKeyword(r.show.name)
                || textContainsMatureKeyword(r.show.summary)
                || (Array.isArray(r.show.genres) && r.show.genres.some((g) => textContainsMatureKeyword(g)))
        }));
    } catch (err) {
        console.error("[tv] search failed:", err.message || err);
        return [];
    }
});

function readWatchlist() {
    try {
        return JSON.parse(fs.readFileSync(WATCHLIST_FILE, "utf8"));
    } catch (err) {
        return [];
    }
}

function writeWatchlist(list) {
    fs.writeFileSync(WATCHLIST_FILE, JSON.stringify(list, null, 2));
}

// My shows' ratings (TVmaze's community score, out of 10), shown on their
// cards like every other film and series. A show added from the search
// already has it; one without it is looked up once (four at a time) before
// the list is handed over, and a rating older than two weeks is refreshed
// afterwards in the background, so opening the Theatre never waits for that.
const WATCHLIST_RATING_TTL_MS = 14 * 24 * 3600 * 1000;
async function rateWatchlist(list, shows) {
    const queue = shows.slice();
    let changed = false;
    const worker = async () => {
        while (queue.length) {
            const show = queue.shift();
            try {
                const d = await tvmaze.getShowWithNextEpisode(show.id);
                const r = d && d.rating && typeof d.rating.average === "number" ? d.rating.average : null;
                const entry = list.find((x) => x.id === show.id);
                if (entry) { entry.rating = r; entry.ratingAt = Date.now(); changed = true; }
            } catch (err) { /* TVmaze didn't answer: tried again next time */ }
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (!changed) return list;
    // write onto what's on disk now, so a show added or removed meanwhile stays that way
    const now = readWatchlist();
    for (const e of now) { const r = list.find((x) => x.id === e.id); if (r && r.ratingAt) { e.rating = r.rating; e.ratingAt = r.ratingAt; } }
    writeWatchlist(now);
    return now;
}
let watchlistRating = null;
ipcMain.handle("get-watchlist", async () => {
    let list = readWatchlist();
    const never = list.filter((s) => s && s.id && !("ratingAt" in s) && typeof s.rating !== "number");
    if (never.length) list = await rateWatchlist(list, never);
    const stale = list.filter((s) => s && s.id && Date.now() - (s.ratingAt || 0) > WATCHLIST_RATING_TTL_MS);
    if (stale.length && !watchlistRating) watchlistRating = rateWatchlist(list, stale).finally(() => { watchlistRating = null; });
    return list;
});

ipcMain.handle("add-to-watchlist", async (event, show) => {
    const list = readWatchlist();

    if (!list.some((s) => s.id === show.id)) {
        list.push({ ...show, addedAt: Date.now(), lastSeenAirstamp: null, ...(typeof show.rating === "number" ? { ratingAt: Date.now() } : {}) });
        writeWatchlist(list);
    }

    return list;
});

ipcMain.handle("remove-from-watchlist", async (event, showId) => {
    const list = readWatchlist().filter((s) => s.id !== showId);
    writeWatchlist(list);
    return list;
});

ipcMain.handle("update-watchlist-item", async (event, { id, description, trailerId }) => {
    const list = readWatchlist();
    const show = list.find((s) => s.id === id);

    if (show) {
        if (description !== undefined) show.description = description;
        if (trailerId !== undefined) show.trailerId = trailerId;
        writeWatchlist(list);
    }

    return list;
});

// Shows the latest AIRED episode for every tracked show — a persistent
// status view. (An earlier "new since last visit" notification handler,
// check-new-episodes, was superseded by this and removed — it was never
// actually called from the renderer.)
// each show's episode list is kept on disk for 6 hours (episodes
// air at most daily), fetched four shows at a time; every entry also carries
// the next scheduled episode, so countdowns cost no extra request.
const R2_EPISODES_FILE = "cache-r2-episodes.json";
const R2_EPISODES_TTL_MS = 6 * 3600 * 1000;
ipcMain.handle("get-latest-episodes", async () => r2LatestEpisodes());
async function r2LatestEpisodes() {
    const list = readWatchlist();
    const cache = loadDataCache(R2_EPISODES_FILE) || {};
    let dirty = false;
    const episodesOf = async (show) => {
        const hit = cache[show.id];
        if (hit && Date.now() - (hit.at || 0) < R2_EPISODES_TTL_MS) return hit.eps;
        let fetched;
        try {
            fetched = await tvmaze.getShowEpisodes(show.id);
        } catch (err) {
            // TVmaze didn't answer: the episodes Riftgate already knew still count
            if (hit && Array.isArray(hit.eps)) { providers.servedSaved(hit.at); return hit.eps; }
            throw err;
        }
        const eps = (fetched || []).map((e) => ({ season: e.season, number: e.number, name: e.name, airstamp: e.airstamp, airdate: e.airdate }));
        cache[show.id] = { at: Date.now(), eps }; dirty = true;
        return eps;
    };
    const latest = [];
    const queue = list.slice();
    const worker = async () => {
        while (queue.length) {
            const show = queue.shift();
            try {
                const episodes = await episodesOf(show);
                const now = Date.now();
                const aired = episodes.filter((ep) => ep.airstamp && new Date(ep.airstamp).getTime() <= now);
                const upcoming = episodes.filter((ep) => ep.airstamp && new Date(ep.airstamp).getTime() > now)
                    .sort((x, y) => new Date(x.airstamp) - new Date(y.airstamp))[0] || null;
                if (aired.length === 0) continue;
                const latestEp = aired.reduce((x, y) => (new Date(x.airstamp) > new Date(y.airstamp) ? x : y));
                latest.push({
                    showId: show.id,
                    showName: show.name,
                    showImage: show.image,
                    season: latestEp.season,
                    number: latestEp.number,
                    episodeName: latestEp.name,
                    airdate: latestEp.airdate,
                    next: upcoming ? { season: upcoming.season, number: upcoming.number, name: upcoming.name, airstamp: upcoming.airstamp } : null
                });
            } catch (err) {
                console.error(`[tv] latest episode fetch failed for "${show.name}":`, err.message || err);
            }
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (dirty) {
        const keep = new Set(list.map((sh) => String(sh.id)));
        Object.keys(cache).forEach((k) => { if (!keep.has(String(k))) delete cache[k]; });
        saveDataCache(R2_EPISODES_FILE, cache);
    }
    latest.sort((x, y) => new Date(y.airdate) - new Date(x.airdate));
    return latest;
}

// Lightweight per-show metadata (genre type, community rating, next
// scheduled episode) that powers the type/rating badges and "Next: ..."
// countdown on Recently Released and My Shows cards. Fetched lazily, one
// show at a time, the first time a given card is rendered (see
// applyShowMeta in renderer.js) rather than prefetched for the whole
// watchlist up front — keeps opening Theatre fast regardless of how many
// shows are tracked.
ipcMain.handle("get-show-meta", async (event, showId) => {
    try {
        const detail = await tvmaze.getShowWithNextEpisode(showId);
        const next = detail._embedded && detail._embedded.nextepisode;

        return {
            type: detail.type || null,
            rating: (detail.rating && typeof detail.rating.average === "number") ? detail.rating.average : null,
            nextEpisode: next ? {
                season: next.season,
                number: next.number,
                name: next.name,
                airdate: next.airdate,
                airstamp: next.airstamp
            } : null
        };
    } catch (err) {
        console.error(`[tv] show meta fetch failed for show ${showId}:`, err.message || err);
        return null;
    }
});

// Reads the embedded FileDescription from an .exe's Windows version info
// (e.g. chrome.exe's real description is "Google Chrome", not "Chrome") —
// this is what fixes wrong covers/descriptions/trailers caused by using
// just the filename.
ipcMain.handle("get-exe-description", async (event, exePath) => {
    return platform.getExeDescription(exePath);
});

// MyMemory is a free, public, keyless translation API — used only for
// translating dynamic content (descriptions pulled from external sources),
// since Riftgate's own UI text is translated from the static dictionary
// in renderer.js instead.

// Specific genres to cross-reference against the free-to-play set, so
// categories are real genres (RTS, MMORPG, etc.) instead of a single
// generic bucket. Each lookup has its own timeout and is wrapped in
// Promise.allSettled below — a slow or failed genre lookup can only ever
// cost that one genre's labels, never the actual game list.
const STEAM_GENRE_TAGS = [
    "MMORPG", "MMO", "RTS", "FPS", "Battle Royale", "Survival",
    "Strategy", "Action", "Adventure", "RPG"
];

// SteamSpy's community tagging also covers VR directly ("VR Only" and the
// broader "VR" tag), which lets VR status be filled in for EVERY free
// Steam game right away, from this same bulk tag fetch -- instead of only
// ever learning it from checkSteamAppAvailability's per-appid appdetails
// check, which is capped at MAX_STEAM_CHECKS_PER_REFRESH per refresh (see
// its own comment above). On a free-to-play list running into the
// thousands, that cap meant a newly-free VR title could sit with
// vr: null -- and so be invisible to the VR row/filter entirely -- for
// days or weeks until its individual turn came up. This tag-based guess
// is only ever a stand-in: the real appdetails category (vrCache, once
// populated) always takes priority over it below.
const STEAM_VR_TAGS = ["VR Only", "VR"];

// How long a Steam appid's "still available" verification is trusted
// before fetchSteamFreeGames bothers re-checking it — see the availability
// section below for why this exists (keeping the per-refresh check list
// small is what makes it safe to check that small list slowly enough to
// never trip Steam's rate limiting).
// A confirmed-available Steam game stays trusted for a week before it's
// ever re-checked. SteamSpy's "Free to Play" tag alone runs to ~5,000
// titles, so re-checking everyone every single day (this used to be set
// to just under 24h, on the theory that it would keep the list maximally
// fresh) meant, in practice, checking all ~5,000 of them every day —
// well over an hour of real work, every day, forever. A week-long trust
// window plus MAX_STEAM_CHECKS_PER_REFRESH below (which caps how much of
// that gets done in any one pass) spreads that same work out to a small,
// fast slice each day instead.
const FREEGAMES_VERIFIED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// Hard ceiling on how many Steam games get a live availability check in
// any single refresh — regardless of how many are actually due. Without
// this, a large backlog (a first-ever run, or the app not being opened
// for a while) would still try to check everyone at once. Genuinely new
// entrants to the free-to-play list are checked first (see needsCheck
// below), so a brand-new giveaway is never the thing left waiting behind
// a backlog of routine re-checks.
//
// Each check below is actually two sequential requests (appdetails JSON,
// then the store page HTML), so at the 1200ms-per-item pacing this is
// still several minutes even capped — that's fine for the silent startup
// pass, but it's also what the manual Refresh button waits on, so this is
// kept well under the old 4900+-item runs (which took over an hour) even
// though it means clearing a first-run backlog takes several days.
const MAX_STEAM_CHECKS_PER_REFRESH = 200;

// SteamSpy aggregates public Steam catalog data specifically for bulk
// tag-based queries like this — unlike Steam's own storesearch (which is a
// search-box autocomplete API, not a catalog browser, and only ever
// returned a handful of results for an empty search term).
async function fetchSteamFreeGames(forceFullCheck) {
    try {
        // Only the very first run the app has EVER had uses Steam's own
        // live search (see steam.fetchSteamFreeGamesBulkSearch above) instead of
        // the normal SteamSpy-tag path — it's a one-time thing specifically
        // to avoid a first-time verification backlog of thousands of
        // games; every run after that goes back to the regular path below
        // unless told again to redo the bulk search.
        const isFirstEverRun = !hasBulkSearchRunBefore();
        let entries;
        let usedBulkSearch = false;

        if (isFirstEverRun) {
            console.log("[free-games] First run ever — using Steam's own live search (price filter) instead of the SteamSpy tag list, so nothing needs one-by-one verification.");
            const bulkResults = await steam.fetchSteamFreeGamesBulkSearch();
            if (bulkResults.length > 0) {
                entries = bulkResults;
                usedBulkSearch = true;
            } else {
                console.log("[free-games] Bulk Steam search returned nothing usable — falling back to the normal SteamSpy-based check this run.");
                const data = await httpsGetJsonPlain(
                    "https://steamspy.com/api.php?request=tag&tag=Free+to+Play", 10000
                );
                entries = Object.values(data || {}).filter((item) => item.name);
            }
        } else {
            const data = await httpsGetJsonPlain(
                "https://steamspy.com/api.php?request=tag&tag=Free+to+Play", 10000
            );
            entries = Object.values(data || {}).filter((item) => item.name);
        }

        // SteamSpy's "Free to Play" tag can include games that AREN'T
        // actually priced at $0 right now (community tagging drifts, or the
        // tag reflects a base game that has paid DLC) — cross-check against
        // SteamSpy's own live price field so "free" is actually accurate.
        // The bulk search path skips this: Steam's own maxprice=free filter
        // already guarantees it.
        const genuinelyFree = usedBulkSearch
            ? entries
            : entries.filter((item) => {
                const price = parseInt(item.price, 10);
                return !isNaN(price) && price === 0;
            });

        console.log(usedBulkSearch
            ? `[free-games] Bulk Steam search: ${genuinelyFree.length} free game(s) found directly.`
            : `[free-games] SteamSpy: ${entries.length} tagged free, ${genuinelyFree.length} confirmed $0 right now.`);

        // Games already confirmed delisted in a past run are dropped
        // immediately, with no new network check spent on them — this also
        // means a game we've already caught can never quietly reappear just
        // because a later availability check happens to fail and falls back
        // to "keep" (see below).
        const knownUnavailable = readFreeGamesUnavailableCache();
        const stillListed = genuinelyFree.filter((item) => !knownUnavailable[String(item.appid)]);

        const freeIds = new Set(stillListed.map((item) => String(item.appid)));
        const genreMap = {};
        const vrTagMap = {};

        // Best-effort genre + VR categorization — allSettled means one slow
        // or failing tag can only ever cost that one tag's labels, never
        // the actual game list (a genre tag failing leaves those games as
        // "Other"; a VR tag failing just leaves vr guessed as null until
        // real verification catches up).
        try {
            const [genreResults, vrTagResults] = await Promise.all([
                Promise.allSettled(
                    STEAM_GENRE_TAGS.map((tag) =>
                        httpsGetJsonPlain(`https://steamspy.com/api.php?request=tag&tag=${encodeURIComponent(tag)}`, 6000)
                            .then((genreData) => ({ tag, genreData }))
                    )
                ),
                Promise.allSettled(
                    STEAM_VR_TAGS.map((tag) =>
                        httpsGetJsonPlain(`https://steamspy.com/api.php?request=tag&tag=${encodeURIComponent(tag)}`, 6000)
                            .then((vrData) => ({ tag, vrData }))
                    )
                )
            ]);

            genreResults.forEach((result) => {
                if (result.status !== "fulfilled") return;
                const { tag, genreData } = result.value;
                Object.values(genreData || {}).forEach((item) => {
                    const idStr = String(item.appid);
                    if (freeIds.has(idStr) && !genreMap[idStr]) {
                        genreMap[idStr] = tag;
                    }
                });
            });

            // STEAM_VR_TAGS is processed in order ("VR Only" before "VR"),
            // so a title tagged both ways always ends up "native" — the
            // more specific claim wins, matching categorizeSteamVrSupport's
            // own "VR Only" > "VR Supported" priority for the real
            // appdetails data this is standing in for.
            vrTagResults.forEach((result) => {
                if (result.status !== "fulfilled") return;
                const { tag, vrData } = result.value;
                const guessed = tag === "VR Only" ? "native" : "adapted";
                Object.values(vrData || {}).forEach((item) => {
                    const idStr = String(item.appid);
                    if (!freeIds.has(idStr)) return;
                    if (guessed === "native" || !vrTagMap[idStr]) {
                        vrTagMap[idStr] = guessed;
                    }
                });
            });
        } catch (err) {
            console.error("[free-games] Steam genre/VR-tag lookup failed entirely:", err.message || err);
        }

        // Verify each remaining game is still actually available on the
        // store — SteamSpy's data can lag behind a title that's since been
        // delisted (editions and re-releases especially: a base game stays
        // up while a "Special Edition"/"GOTY" SKU quietly gets pulled,
        // "Notice: X is no longer available on the Steam store."). This
        // used to run every item through a concurrency-limited batch each
        // refresh, but even a limit of 5 was still enough total requests
        // to trip Steam's appdetails rate limiting on a large list — and
        // since a check that fails (rate-limited or not) falls back to
        // "keep" (a network hiccup shouldn't remove a game that's
        // genuinely fine), that rate limiting was quietly defeating this
        // whole filter for most of the list, letting delisted
        // editions/games slip through instead of just an occasional
        // unlucky one.
        //
        // Fixed at the root instead of just re-tuning the concurrency
        // number: a game confirmed available stays trusted for
        // FREEGAMES_VERIFIED_MAX_AGE_MS before it's ever checked again, so
        // on any given refresh only genuinely NEW entrants to the
        // free-to-play list (plus anything overdue for re-verification)
        // need an actual request — usually a handful, not hundreds. That
        // small remainder is then checked fully sequentially with a real
        // pause between each request, deliberately slow enough to never
        // approach Steam's rate limit in the first place, rather than
        // hoping a concurrency cap keeps it under some limit that isn't
        // precisely documented.
        const verified = readFreeGamesVerifiedCache();
        const vrCache = readFreeGamesVrCache();

        // Bulk-search results already reflect Steam's current live price —
        // that's the entire point of using that endpoint on a first run —
        // so none of them need the one-by-one verification pass below at
        // all. Mark every one of them verified right away, remember this
        // one-time search has now run (so it's never repeated on later
        // launches), and return straight away.
        if (usedBulkSearch) {
            stillListed.forEach((item) => {
                verified[String(item.appid)] = Date.now();
            });
            saveFreeGamesVerifiedCache(verified);
            markBulkSearchDone();
            console.log(`[free-games] First-run bulk search complete — ${stillListed.length} free Steam game(s) ready, no verification needed.`);

            // No appdetails categories were fetched on this path (the bulk
            // search endpoint doesn't return them), so VR status is
            // unknown for all of these until a later refresh's normal
            // verification pass checks each one individually.
            return stillListed.map((item) => ({
                id: `steam-${item.appid}`,
                name: item.name,
                description: null,
                // The portrait "library capsule" (2:3, same shape Steam's
                // own library grid uses) instead of the old landscape
                // header.jpg (460x215) — a portrait cover-wrap box (see
                // #freeGamesContainer .cover-wrap in style.css) fits this
                // shape almost exactly, instead of needing to shrink a
                // wide banner down to a sliver and pad the rest. Not every
                // appid has this asset (very old/obscure titles sometimes
                // don't), so fallbackImage carries the old header.jpg for
                // the renderer to fall back to on a load error.
                image: `https://cdn.akamai.steamstatic.com/steam/apps/${item.appid}/library_600x900.jpg`,
                fallbackImage: `https://cdn.akamai.steamstatic.com/steam/apps/${item.appid}/header.jpg`,
                url: `https://store.steampowered.com/app/${item.appid}`,
                source: "Steam",
                tags: [genreMap[String(item.appid)] || "Other"],
                // No appdetails check has run yet on this first-run path —
                // SteamSpy's own VR/"VR Only" community tags (see
                // STEAM_VR_TAGS above) stand in as a best guess until a
                // later refresh's real verification confirms it.
                vr: vrTagMap[String(item.appid)] || null,
                releaseDate: null,
                // Steam's live search (this first-run-only path) doesn't
                // return review counts the way the normal SteamSpy tag path
                // does — unknown until a later refresh re-fetches this game
                // through that path.
                rating: null
            }));
        }

        const eligibleForCheck = forceFullCheck
            ? stillListed
            : stillListed.filter((item) => {
                const lastVerified = verified[String(item.appid)];
                return !lastVerified || (Date.now() - lastVerified) > FREEGAMES_VERIFIED_MAX_AGE_MS;
            });

        // New entrants (never verified at all, lastVerified undefined/0)
        // sort first — a fresh giveaway should never be stuck waiting
        // behind a backlog of routine re-checks. Beyond that, the
        // longest-overdue ones go next. Then MAX_STEAM_CHECKS_PER_REFRESH
        // caps the actual work done this cycle; anything past the cap
        // simply keeps its existing status until it's due again on a
        // later refresh. A forced full check (the manual Refresh button)
        // skips the cap entirely instead — the whole point of clicking it
        // is an up-to-date list right now, not a partially-stale one.
        eligibleForCheck.sort((a, b) => {
            const aVerified = verified[String(a.appid)] || 0;
            const bVerified = verified[String(b.appid)] || 0;
            return aVerified - bVerified;
        });

        const needsCheck = forceFullCheck ? eligibleForCheck : eligibleForCheck.slice(0, MAX_STEAM_CHECKS_PER_REFRESH);
        const deferredCount = eligibleForCheck.length - needsCheck.length;

        if (needsCheck.length > 0) {
            console.log(`[free-games] Verifying availability of ${needsCheck.length} Steam game(s)${forceFullCheck ? " (forced full check)" : ""} (${stillListed.length - eligibleForCheck.length} already verified recently${deferredCount > 0 ? `, ${deferredCount} more due but deferred to a later refresh` : ""}).`);
        }

        // A forced full check on a catalog this size (the SteamSpy
        // "Free to Play" tag alone is several thousand games) is far too
        // much to run one request at a time with a 1.2s gap between each
        // — that's well over an hour before anything is ever saved, which
        // looked exactly like "nothing is happening" even though it was
        // working the whole time. Small batches of concurrent requests,
        // with a real pause between batches (not between every single
        // request), cuts that down to a few minutes while still never
        // hammering Steam continuously the way plain concurrency did
        // before (see runWithConcurrencyLimit's comment — that's what
        // tripped rate limiting previously). Progress is also saved after
        // every batch instead of only once at the very end, so closing
        // Riftgate partway through a big catch-up run keeps whatever was
        // already verified instead of losing all of it and starting over.
        const STEAM_CHECK_BATCH_SIZE = 5;
        const STEAM_CHECK_BATCH_DELAY_MS = 700;

        // Delisted (the store listing itself is gone) is permanent — that
        // appid goes on the standing blacklist and is never checked again.
        // "Not free right now" (still a real listing, just currently
        // priced above $0) only excludes it from THIS pass's output —
        // never the permanent blacklist — since the same title can
        // legitimately go free again on a future promo.
        const newlyDelisted = [];
        const newlyNotFree = [];
        let verifiedChanged = false;
        let checkedCount = 0;

        for (let i = 0; i < needsCheck.length; i += STEAM_CHECK_BATCH_SIZE) {
            if (i > 0) {
                await new Promise((resolve) => setTimeout(resolve, STEAM_CHECK_BATCH_DELAY_MS));
            }

            const batch = needsCheck.slice(i, i + STEAM_CHECK_BATCH_SIZE);
            const batchResults = await Promise.allSettled(
                batch.map((item) =>
                    steam.checkSteamAppAvailability(item.appid).then((result) => ({ appid: item.appid, result }))
                )
            );

            let batchHasNewDelisted = false;
            let vrChanged = false;
            batchResults.forEach((res) => {
                checkedCount++;
                if (res.status !== "fulfilled") return; // network hiccup — leave unverified, retried next refresh
                const appid = String(res.value.appid);
                const { show, delisted, vr, releaseDate } = res.value.result;

                // Learned independently of show/delisted/free status below —
                // a game's VR support/release date don't change just
                // because it's temporarily not free, so both are recorded
                // whenever appdetails actually returned data at all. Cache
                // entries here are {vr, releaseDate} objects; steam.getSteamVr/
                // steam.getSteamReleaseDate below also accept the older plain-
                // string shape this cache used before releaseDate existed.
                const prevEntry = vrCache[appid];
                const prevVr = steam.getSteamVr(prevEntry);
                const prevReleaseDate = steam.getSteamReleaseDate(prevEntry);
                const nextVr = vr || prevVr;
                const nextReleaseDate = releaseDate || prevReleaseDate;
                if (nextVr !== prevVr || nextReleaseDate !== prevReleaseDate) {
                    vrCache[appid] = { vr: nextVr || null, releaseDate: nextReleaseDate || null };
                    vrChanged = true;
                }

                if (show) {
                    verified[appid] = Date.now();
                    verifiedChanged = true;
                } else if (delisted) {
                    newlyDelisted.push(appid);
                    knownUnavailable[appid] = Date.now();
                    delete verified[appid];
                    verifiedChanged = true;
                    batchHasNewDelisted = true;
                } else {
                    newlyNotFree.push(appid);
                    delete verified[appid];
                    verifiedChanged = true;
                }
            });

            if (verifiedChanged) saveFreeGamesVerifiedCache(verified);
            if (batchHasNewDelisted) saveFreeGamesUnavailableCache(knownUnavailable);
            if (vrChanged) saveFreeGamesVrCache(vrCache);

            if (needsCheck.length > 200 && (checkedCount % 500 < STEAM_CHECK_BATCH_SIZE || checkedCount === needsCheck.length)) {
                console.log(`[free-games] Verified ${checkedCount}/${needsCheck.length} Steam games so far...`);
            }
        }

        if (newlyDelisted.length > 0) {
            console.log(`[free-games] Excluding ${newlyDelisted.length} newly-delisted Steam game(s).`);
        }
        if (newlyNotFree.length > 0) {
            console.log(`[free-games] Excluding ${newlyNotFree.length} Steam game(s) no longer priced at $0 (may return if free again later).`);
        }

        const unavailableIds = new Set([...newlyDelisted, ...newlyNotFree]);

        return stillListed
            .filter((item) => !unavailableIds.has(String(item.appid)))
            .map((item) => ({
                id: `steam-${item.appid}`,
                name: item.name,
                description: null,
                image: `https://cdn.akamai.steamstatic.com/steam/apps/${item.appid}/library_600x900.jpg`,
                fallbackImage: `https://cdn.akamai.steamstatic.com/steam/apps/${item.appid}/header.jpg`,
                url: `https://store.steampowered.com/app/${item.appid}`,
                source: "Steam",
                tags: [genreMap[String(item.appid)] || "Other"],
                // From vrCache, not the (possibly stale/unchecked-this-run)
                // result above — a game not due for re-verification this
                // refresh still keeps whatever VR status/release date was
                // learned the last time it WAS checked, instead of
                // resetting to "unknown" every run. A game that has NEVER
                // been individually verified at all falls back to the
                // SteamSpy tag-based guess (vrTagMap) instead of sitting on
                // null indefinitely -- see STEAM_VR_TAGS above for why.
                vr: steam.getSteamVr(vrCache[String(item.appid)]) || vrTagMap[String(item.appid)] || null,
                releaseDate: steam.getSteamReleaseDate(vrCache[String(item.appid)]),
                // SteamSpy's tag response already carries each game's
                // positive/negative review counts — no extra request needed.
                // Only Steam has this data of the free-game sources Riftgate
                // pulls from (Epic/GOG/GamerPower/itch.io/the curated
                // platforms don't expose per-title review data at all), so
                // this stays null for everything else and the badge just
                // doesn't render there — see steam.computeSteamSpyRating.
                rating: steam.computeSteamSpyRating(item),
                // Total review count — the popularity signal used to rank
                // Free Games rows (see freeGamePopularity in renderer.js).
                reviewCount: ((Number(item.positive) || 0) + (Number(item.negative) || 0)) || null
            }));
    } catch (err) {
        console.error("[free-games] SteamSpy fetch failed:", err.message || err);
        return [];
    }
}


function readFreeGamesSeenCache() {
    try {
        return JSON.parse(fs.readFileSync(FREEGAMES_SEEN_FILE, "utf8"));
    } catch (err) {
        return {};
    }
}

// Appids Steam has confirmed as delisted, keyed to when that was first
// confirmed — kept independently of the regular free-games cache so a
// delisted game stays excluded permanently, not just until the next
// refresh, and doesn't depend on every future fetch successfully
// re-checking it (see fetchSteamFreeGames).
function readFreeGamesUnavailableCache() {
    try {
        return JSON.parse(fs.readFileSync(FREEGAMES_UNAVAILABLE_FILE, "utf8"));
    } catch (err) {
        return {};
    }
}

function saveFreeGamesUnavailableCache(data) {
    try {
        fs.writeFileSync(FREEGAMES_UNAVAILABLE_FILE, JSON.stringify(data, null, 2));
    } catch (err) {
        console.error("[free-games] failed to save unavailable-games cache:", err.message || err);
    }
}

// Appids Steam has confirmed as STILL available, keyed to when that was
// last confirmed — this is what lets fetchSteamFreeGames skip re-checking
// most of the list on every refresh (see FREEGAMES_VERIFIED_MAX_AGE_MS),
// so the small number of checks it actually does each run can afford to
// go slowly enough to never trip Steam's rate limiting in the first
// place, rather than firing a full-list burst and hoping enough of it
// gets through before getting throttled.
function readFreeGamesVerifiedCache() {
    try {
        return JSON.parse(fs.readFileSync(FREEGAMES_VERIFIED_FILE, "utf8"));
    } catch (err) {
        return {};
    }
}

function saveFreeGamesVerifiedCache(data) {
    try {
        fs.writeFileSync(FREEGAMES_VERIFIED_FILE, JSON.stringify(data, null, 2));
    } catch (err) {
        console.error("[free-games] failed to save verified-games cache:", err.message || err);
    }
}

// Which Steam appids are known to be VR games ("native" = VR Only, "adapted"
// = a flatscreen game that also supports VR), keyed by appid. This is
// learned as a side effect of the availability check every Steam game
// already goes through (see steam.checkSteamAppAvailability/steam.categorizeSteamVrSupport)
// — no extra requests — but since only a capped subset of games gets
// checked on any single refresh (see MAX_STEAM_CHECKS_PER_REFRESH), this
// cache is what lets a game's VR status, once learned, keep applying on
// every later refresh instead of resetting to "unknown" the moment it's
// not due for re-verification.
function readFreeGamesVrCache() {
    try {
        return JSON.parse(fs.readFileSync(FREEGAMES_VR_FILE, "utf8"));
    } catch (err) {
        return {};
    }
}

function saveFreeGamesVrCache(data) {
    try {
        fs.writeFileSync(FREEGAMES_VR_FILE, JSON.stringify(data, null, 2));
    } catch (err) {
        console.error("[free-games] failed to save VR-games cache:", err.message || err);
    }
}

// The whole point of this file: get-free-games used to redo the entire
// Steam/Epic/GOG fetch-and-verify pass every single time the Free Games
// section was opened, even seconds after the last one finished. This is
// the timestamp that lets it skip straight to "just hand back what's
// already cached" instead, and only pay for a real refresh once every
// FREEGAMES_FULL_REFRESH_MIN_AGE_MS.
function readFreeGamesLastRefresh() {
    try {
        const data = JSON.parse(fs.readFileSync(FREEGAMES_LAST_REFRESH_FILE, "utf8"));
        return data.lastRefreshedAt || 0;
    } catch (err) {
        return 0;
    }
}

function saveFreeGamesLastRefresh(timestamp) {
    try {
        fs.writeFileSync(FREEGAMES_LAST_REFRESH_FILE, JSON.stringify({ lastRefreshedAt: timestamp }, null, 2));
    } catch (err) {
        console.error("[free-games] failed to save last-refresh timestamp:", err.message || err);
    }
}

// At least once every 24 hours, per your own requirement, so the list
// itself (which games are free at all, not just whether each one is
// still available) never goes stale for more than a day. Individual
// games' own "last verified available" stamps last much longer than this
// (see FREEGAMES_VERIFIED_MAX_AGE_MS below) — that's deliberate, so most
// daily refreshes only add/remove games and re-check a small slice of
// the rest, instead of re-verifying everyone every day.
const FREEGAMES_FULL_REFRESH_MIN_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

// The actual Steam/Epic/GOG fetch-and-verify pass — shared by the normal
// (gated) get-free-games below and force-refresh-free-games, which skips
// the gate entirely for a manual "give me a fresh list right now" click.
// The startup auto-refresh and a renderer-triggered refresh can both see
// "this is due" within the same instant (e.g. right when the app opens
// straight into the Free Games section), which used to kick off two full
// fetch-and-verify passes at once — doubling every request to Steam/Epic/
// GOG for no reason. freeGamesRefreshPromise makes every caller that
// arrives while a pass is already running just await that same in-flight
// promise instead of starting a second one.
let freeGamesRefreshPromise = null;
let freeGamesRefreshIsFull = false;

// forceFullCheck bypasses BOTH the per-list 24h gate (handled by the
// caller, get-free-games vs force-refresh-free-games) AND the per-game
// 7-day trust window / MAX_STEAM_CHECKS_PER_REFRESH cap inside
// fetchSteamFreeGames — without this, clicking the manual Refresh button
// re-fetched the SteamSpy/Epic/GOG lists but still only re-verified a
// capped slice of already-cached-as-available Steam games, so a title
// that flipped from free back to paid within the last 7 days could stay
// listed even right after an explicit "give me a fresh list" click.
async function performFreeGamesRefresh(forceFullCheck) {
    console.log("[performFreeGamesRefresh] Started, forceFullCheck:", forceFullCheck);
    if (freeGamesRefreshPromise) {
        if (!forceFullCheck || freeGamesRefreshIsFull) {
            return freeGamesRefreshPromise;
        }
        // A weaker (capped) refresh is already in flight, but this call
        // explicitly wants a real full check — wait for the weaker one to
        // finish (so the two never run concurrently and double up on
        // requests to Steam/Epic/GOG), then run a genuine full check right
        // after, instead of silently downgrading this explicit request.
        await freeGamesRefreshPromise.catch(() => {});
    }

    freeGamesRefreshIsFull = !!forceFullCheck;
    freeGamesRefreshPromise = runFreeGamesRefresh(forceFullCheck).finally(() => {
        freeGamesRefreshPromise = null;
        freeGamesRefreshIsFull = false;
    });
    return freeGamesRefreshPromise;
}


// The curated list (getCuratedAlwaysFreeGames) is hand-edited code, not a
// live fetch — so unlike Steam/Epic/GOG/etc., it never needs a real
// network round-trip to be "fresh". Baking it in only during a full
// runFreeGamesRefresh means any code change to it (a new cover image, a
// newly added platform, a corrected link) sits invisible in the already-
// cached data for up to 24h until the user manually hits Refresh. This
// re-stamps whatever's in cache with the current curated list on every
// get-free-games call — cheap and synchronous — so curated data is always
// current even when the rest of the cache is still within its window.
function mergeFreshCuratedGames(cachedGames) {
    const curatedGames = getCuratedAlwaysFreeGames();
    const seenCache = readFreeGamesSeenCache();
    // Whatever's already in cache with a non-curated id is a live listing
    // (Steam, Epic, GOG, GamerPower, itch.io) — leave it alone. Re-run the
    // same live-vs-curated dedup runFreeGamesRefresh uses, so a curated
    // entry doesn't get re-added as a duplicate of a live one that's
    // already sitting in cache representing the same game.
    // A live listing of a game that has its own curated entry (Steam's copy
    // of The Sims 4, War Thunder...) gives way to that entry, so the game
    // shows once, in its publisher's row (see liveWithoutCuratedDuplicates).
    const liveGames = liveWithoutCuratedDuplicates(
        (cachedGames || []).filter((g) => !String(g.id).startsWith("curated-")),
        curatedGames
    );
    const curatedGamesDeduped = dedupeCuratedAgainstLive(curatedGames, liveGames);
    const freshCurated = curatedGamesDeduped.map((g) => ({
        ...g,
        firstSeenAt: seenCache[g.id] || Date.now()
    }));
    return [...liveGames, ...freshCurated];
}

async function runFreeGamesRefresh(forceFullCheck) {
    console.log("[runFreeGamesRefresh] Starting full refresh, forceFullCheck:", forceFullCheck);
    // allSettled instead of all — one store's fetch failing outright must
    // never take the others down with it.
    const results = await Promise.allSettled([
        fetchEpicFreeGames(),
        fetchSteamFreeGames(forceFullCheck),
        fetchGogFreeGames(),
        fetchGamerPowerFreeGames(),
        fetchItchFreeGames(),
        fetchItchVrFreeGames(),
        fetchCuratedAlwaysFreeGames(),
        fetchCheapSharkFreeGames()
    ]);

    console.log("[runFreeGamesRefresh] All store fetches completed");
    results.forEach((r, i) => {
        if (r.status === "rejected") {
            const storeName = ["Epic", "Steam", "GOG", "GamerPower", "itch.io", "itch.io VR", "Curated", "CheapShark"][i];
            console.error(`[free-games] ${storeName} fetch rejected entirely:`, r.reason);
        }
    });

    const [epicGames, steamGames, gogGames, gamerPowerGames, itchGamesRaw, itchVrGames, curatedGames, cheapSharkFreeGamesRaw] = results.map((r) =>
        r.status === "fulfilled" ? r.value : []
    );

    // itch.io's VR tag listing (fetchItchVrFreeGames) is a separate page
    // from its general new-and-popular listing (fetchItchFreeGames) — the
    // same game can appear on both, so this merges them by id instead of
    // just concatenating: anything already found by the general listing
    // keeps its place but picks up the "native" VR tag, and only genuinely
    // new titles (VR games popular enough to be missed by "new and
    // popular" — mostly older/niche ones) get appended.
    const itchIds = new Set(itchGamesRaw.map((g) => g.id));
    const itchVrById = new Map(itchVrGames.map((g) => [g.id, g.vr]));
    itchGamesRaw.forEach((g) => {
        if (itchVrById.has(g.id)) g.vr = itchVrById.get(g.id);
    });
    const itchGames = [...itchGamesRaw, ...itchVrGames.filter((g) => !itchIds.has(g.id))];

    // The curated always-free list (see getCuratedAlwaysFreeGames) is a
    // manually-maintained fallback for platforms with no live "what's free
    // right now" API — but several of those same titles ARE also
    // discoverable live (e.g. Apex Legends and Rainbow Six Siege both also
    // list on Steam). Without this check they'd show up twice, once per
    // source. A live source's own listing is always preferred (it has a
    // real, currently-verified image and up-to-date data), so any curated
    // entry whose name matches something a live source already found gets
    // dropped here rather than shown as a duplicate card.
    // Same name-based dedup the curated list gets below, applied first:
    // a 100%-off CheapShark listing that's really the same game one of
    // the dedicated live sources (most often Epic's own official feed)
    // already found is dropped here, before curatedGames even gets a
    // chance to compare against it -- otherwise the same giveaway could
    // theoretically show up under two different `source` labels.
    const dedicatedLiveGames = [...epicGames, ...steamGames, ...gogGames, ...gamerPowerGames, ...itchGames];
    const dedicatedLiveNames = new Set(dedicatedLiveGames.map((g) => normalizeGameName(g.name)));
    const cheapSharkFreeGames = cheapSharkFreeGamesRaw.filter((g) => !dedicatedLiveNames.has(normalizeGameName(g.name)));
    const cheapSharkDupCount = cheapSharkFreeGamesRaw.length - cheapSharkFreeGames.length;
    if (cheapSharkDupCount > 0) {
        console.log(`[free-games] Skipped ${cheapSharkDupCount} CheapShark 100%-off entr${cheapSharkDupCount === 1 ? "y" : "ies"} already found by a dedicated source.`);
    }

    const liveGames = [...dedicatedLiveGames, ...cheapSharkFreeGames];
    const curatedGamesDeduped = dedupeCuratedAgainstLive(curatedGames, liveGames);
    const dedupedCount = curatedGames.length - curatedGamesDeduped.length;
    if (dedupedCount > 0) {
        console.log(`[free-games] Skipped ${dedupedCount} curated entr${dedupedCount === 1 ? "y" : "ies"} already found live by another source.`);
    }

    const allFree = [...liveGames, ...curatedGamesDeduped];

    // All three stores returning zero results at once basically never
    // happens legitimately — it means the fetches failed (network down,
    // blocked endpoint, temporary rate limit, etc). Previously this wrote
    // an empty list straight to cache-free-games.json, which permanently
    // wiped out the Free Games section for that user until a fetch
    // eventually succeeded again. Instead, fall back to whatever was last
    // cached and leave that cache file (and the last-refresh timestamp)
    // untouched, so a bad fetch cycle never overwrites good data and gets
    // retried for real next time instead of waiting out the full 24h.
    if (allFree.length === 0) {
        console.error("[free-games] All stores returned zero results — treating as a failed fetch, keeping previous cache.");
        const previous = loadDataCache("cache-free-games.json") || [];
        if (previous.length) providers.servedSaved(readFreeGamesLastRefresh());
        return previous;
    }

    // Track when Riftgate first saw each one, so the "Newly Added" row can
    // show items discovered within the last 7 days, regardless of the
    // store's own promotion dates. Anything no longer in the current
    // fetch has either stopped being free or been delisted — its entry is
    // dropped here so this file doesn't grow forever with stale games
    // that will never be shown again.
    const seenCache = readFreeGamesSeenCache();
    const now = Date.now();
    const currentIds = new Set(allFree.map((g) => g.id));
    const prunedCache = {};

    allFree.forEach((game) => {
        if (!seenCache[game.id]) {
            seenCache[game.id] = now;
        }
        game.firstSeenAt = seenCache[game.id];
        prunedCache[game.id] = seenCache[game.id];
    });

    const removedCount = Object.keys(seenCache).filter((id) => !currentIds.has(id)).length;
    if (removedCount > 0) {
        console.log(`[free-games] Pruned ${removedCount} game(s) no longer free from the "first seen" cache.`);
    }

    console.log("[runFreeGamesRefresh] About to save", allFree.length, "games to cache");
    fs.writeFileSync(FREEGAMES_SEEN_FILE, JSON.stringify(prunedCache, null, 2));
    saveDataCache("cache-free-games.json", allFree);
    console.log("[runFreeGamesRefresh] Saved cache successfully, returning", allFree.length, "games");
    saveFreeGamesLastRefresh(Date.now());

    return allFree;
}

// Every "platform" a single-platform Refresh can be scoped to falls into
// one of two buckets: Steam/Epic Games/GOG/itch.io each have their own
// dedicated live fetcher above, while everything else (Battle.net, EA,
// Riot Games, Ubisoft Connect, Wargaming.net, Gaijin.net, Grinding Gear
// Games, or any platform GamerPower starts covering later) only ever gets
// live entries through fetchGamerPowerFreeGames's giveaway feed — see its
// own COVERED_PLATFORMS list, which deliberately excludes those four so
// they're never double-fetched. That split is what lets a scoped refresh
// know exactly which network call(s) a given platform actually needs,
// without a hardcoded per-platform table that would silently go stale the
// day a fifth dedicated fetcher gets added.
//
// Same in-flight-sharing idea as freeGamesRefreshPromise above, but keyed
// per platform — clicking Refresh twice in a row while viewing "Steam"
// shouldn't fire two overlapping Steam fetches, but a scoped refresh for
// one platform is free to run alongside one for another (or a full
// all-platforms refresh) instead of waiting on it.
const freeGamesPlatformRefreshPromises = new Map();

// Refreshes only what the currently-displayed platform (or the VR lens)
// actually needs, instead of every source — backs the manual Refresh
// button when the Free Games view is scoped to one platform, so clicking
// it doesn't also re-hit Steam/Epic/GOG/itch.io/GamerPower for stores the
// user isn't even looking at right now. Everything already cached for
// every OTHER platform is left completely untouched: no re-fetch, no
// re-verification, and nothing disappears from it even if this pass fails.
// A game a dedicated store feed already lists shouldn't come back a second
// time from CheapShark's deals feed (same rule the full refresh applies).
function withoutCheapSharkDuplicates(cheapSharkGames, dedicatedGames) {
    const dedicatedNames = new Set(dedicatedGames.map((g) => normalizeGameName(g.name)));
    return cheapSharkGames.filter((g) => !dedicatedNames.has(normalizeGameName(g.name)));
}

async function runFreeGamesRefreshForPlatform(platform) {
    const cached = loadDataCache("cache-free-games.json") || [];
    console.log("[get-free-games] Loaded cached games:", cached.length, "items");

    const isTouched = platform === "VR" ? (g) => !!g.vr : (g) => g.source === platform;
    const untouched = cached.filter((g) => !isTouched(g));
    const liveElsewhere = untouched.filter((g) => !String(g.id).startsWith("curated-"));

    let freshLive;
    try {
        if (platform === "VR") {
            // The VR lens spans whichever live sources can actually carry a
            // vr tag today (itch.io's dedicated VR listing, and any
            // GamerPower giveaway itself tagged VR) — curated entries never
            // carry one, so there's nothing curated to fold in here.
            const [itchVr, gamerPower] = await Promise.all([fetchItchVrFreeGames(), fetchGamerPowerFreeGames()]);
            freshLive = [...itchVr, ...gamerPower.filter((g) => g.vr)];
        } else if (platform === "Steam") {
            const [steam, cheapSharkFree] = await Promise.all([fetchSteamFreeGames(true), fetchCheapSharkFreeGames()]);
            freshLive = [...steam, ...withoutCheapSharkDuplicates(cheapSharkFree.filter((g) => g.source === "Steam"), steam)];
        } else if (platform === "Epic Games") {
            // CheapShark's general deals feed catches indie-run 100%-off
            // promos on the Epic store that Epic's own dedicated
            // freeGamesPromotions endpoint (fetchEpicFreeGames) never
            // covers -- it only reports Epic's own official "this week's
            // free game" slot. Without this, a scoped refresh here would
            // silently be narrower than a full all-platforms refresh.
            const [epic, cheapSharkFree] = await Promise.all([fetchEpicFreeGames(), fetchCheapSharkFreeGames()]);
            freshLive = [...epic, ...withoutCheapSharkDuplicates(cheapSharkFree.filter((g) => g.source === "Epic Games"), epic)];
        } else if (platform === "GOG") {
            const [gog, cheapSharkFree] = await Promise.all([fetchGogFreeGames(), fetchCheapSharkFreeGames()]);
            freshLive = [...gog, ...withoutCheapSharkDuplicates(cheapSharkFree.filter((g) => g.source === "GOG"), gog)];
        } else if (platform === "itch.io") {
            const [general, vr] = await Promise.all([fetchItchFreeGames(), fetchItchVrFreeGames()]);
            const generalIds = new Set(general.map((g) => g.id));
            const vrById = new Map(vr.map((g) => [g.id, g.vr]));
            general.forEach((g) => {
                if (vrById.has(g.id)) g.vr = vrById.get(g.id);
            });
            freshLive = [...general, ...vr.filter((g) => !generalIds.has(g.id))];
        } else {
            // Covers both GamerPower-tracked platforms (Battle.net, Riot,
            // etc.) AND any CheapShark-only store (Fanatical, GameBillet,
            // WinGameStore, GreenManGaming, Gamesplanet, IndieGala, Loaded)
            // -- without the CheapShark half here, a scoped refresh for one
            // of those platforms would find nothing and wipe its entries
            // from cache instead of leaving them alone (see `untouched`
            // above: this platform's existing entries are already excluded
            // from it, so an empty freshLive here would delete them, not
            // just fail to update them).
            const [gamerPower, cheapSharkFree] = await Promise.all([fetchGamerPowerFreeGames(), fetchCheapSharkFreeGames()]);
            const gamerPowerForPlatform = gamerPower.filter((g) => g.source === platform);
            freshLive = [
                ...gamerPowerForPlatform,
                ...withoutCheapSharkDuplicates(cheapSharkFree.filter((g) => g.source === platform), gamerPowerForPlatform)
            ];
        }
    } catch (err) {
        console.error(`[free-games] Scoped refresh for "${platform}" failed:`, err.message || err);
        // Never overwrite the cache over a single failed fetch — just hand
        // back what was already there (still re-stamped with any curated
        // edits, same as a normal get-free-games read).
        return mergeFreshCuratedGames(cached);
    }

    // Curated entries belonging to this platform get the same live-vs-
    // curated dedup a full refresh runs — checked against this platform's
    // fresh live results plus whatever's already cached for every OTHER
    // platform. (The Steam copy of a curated EA/Ubisoft/Gaijin title is then
    // left out by mergeFreshCuratedGames, which every result goes through,
    // so the game shows once, in its publisher's row.)
    const curatedForPlatform = platform === "VR"
        ? []
        : getCuratedAlwaysFreeGames().filter((g) => g.source === platform);
    const curatedDeduped = dedupeCuratedAgainstLive(curatedForPlatform, [...freshLive, ...liveElsewhere]);

    const seenCache = readFreeGamesSeenCache();
    const now = Date.now();
    [...freshLive, ...curatedDeduped].forEach((game) => {
        if (!seenCache[game.id]) {
            seenCache[game.id] = now;
        }
        game.firstSeenAt = seenCache[game.id];
    });

    const merged = [...untouched, ...freshLive, ...curatedDeduped];

    // Only prune "first seen" entries that actually belonged to this
    // platform and are genuinely gone now — everything untouched keeps its
    // existing entry exactly as it was.
    const mergedIds = new Set(merged.map((g) => g.id));
    const prunedSeenCache = {};
    Object.keys(seenCache).forEach((id) => {
        if (mergedIds.has(id)) prunedSeenCache[id] = seenCache[id];
    });

    fs.writeFileSync(FREEGAMES_SEEN_FILE, JSON.stringify(prunedSeenCache, null, 2));
    saveDataCache("cache-free-games.json", merged);
    // Deliberately NOT calling saveFreeGamesLastRefresh here — this was a
    // scoped, single-platform pass, not a real full refresh, so the normal
    // 24h auto-refresh gate for every other platform stays exactly as it
    // was before this click.

    return merged;
}

async function performFreeGamesRefreshForPlatform(platform) {
    if (freeGamesPlatformRefreshPromises.has(platform)) {
        return freeGamesPlatformRefreshPromises.get(platform);
    }
    const promise = runFreeGamesRefreshForPlatform(platform).finally(() => {
        freeGamesPlatformRefreshPromises.delete(platform);
    });
    freeGamesPlatformRefreshPromises.set(platform, promise);
    return promise;
}

ipcMain.handle("get-free-games", async () => {
    console.log("[get-free-games] Handler invoked");
    // Riftgate already has last run's list on disk (cache-free-games.json)
    // — there's no reason to re-hit Steam/Epic/GOG (and re-verify every
    // Steam game) every single time this section is opened. Only do that
    // real work if it's actually been at least a day since the last one;
    // otherwise just hand back what's already there, unchanged.
    const cached = loadDataCache("cache-free-games.json") || [];
    console.log("[get-free-games] Loaded cached games:", cached.length, "items");
    const lastRefreshedAt = readFreeGamesLastRefresh();
    const ageMs = Date.now() - lastRefreshedAt;
    console.log("[get-free-games] Last refresh was", Math.round(ageMs / 1000 / 60), "minutes ago, min age:", Math.round(FREEGAMES_FULL_REFRESH_MIN_AGE_MS / 1000 / 60), "minutes");

    if (cached.length > 0 && (Date.now() - lastRefreshedAt) < FREEGAMES_FULL_REFRESH_MIN_AGE_MS) {
        console.log("[get-free-games] Cache is fresh, returning cached:", cached.length, "games");
        return mergeFreshCuratedGames(cached);
    }

    console.log("[get-free-games] Cache missing or stale, triggering refresh...");
    const result = await performFreeGamesRefresh();
    console.log("[get-free-games] Refresh complete, got", result.length, "games");
    return mergeFreshCuratedGames(result);
});

// Backs the manual "Refresh" button in Free Games — always does a real
// fetch-and-verify pass regardless of how recently the last one ran, for
// when the user specifically wants an up-to-date list right now rather
// than waiting out the rest of the 24h window.
ipcMain.handle("force-refresh-free-games", async () => mergeFreshCuratedGames(await performFreeGamesRefresh(true)));

// Backs the same manual Refresh button, but for when the Free Games view
// is scoped to one platform (or the VR lens) — only that platform's live
// source gets hit, every other platform's cached entries are left exactly
// as they were. Falls back to a real full refresh if the renderer somehow
// calls this without a valid platform string.
ipcMain.handle("force-refresh-free-games-platform", async (event, platform) => {
    if (typeof platform !== "string" || !platform || platform === "all") {
        return mergeFreshCuratedGames(await performFreeGamesRefresh(true));
    }
    return mergeFreshCuratedGames(await performFreeGamesRefreshForPlatform(platform));
});

// Instant retrieval of the last successfully fetched Free Games list —
// same "show something immediately, refresh quietly after" pattern as
// the book sections, so this section isn't empty on launch either.
ipcMain.handle("get-cached-free-games", async () => mergeFreshCuratedGames(loadDataCache("cache-free-games.json") || []));

// --- Store: currently-discounted games worth buying, not just free ones.
//
// Deliberately much simpler than the Free Games machinery above — a
// price/discount either holds right now or it doesn't, so there's no
// need for Free Games' per-game "still available" trust window or
// verification passes. Every refresh just asks each storefront what's
// on sale right now and replaces the cached list outright.
//
// Steam is fetched directly (a stable, documented public endpoint).
// Everything else goes through CheapShark, a free deals-aggregator that
// covers GOG, Epic, Humble, Fanatical, GreenManGaming, and ~30 more
// stores in one call -- see fetchCheapSharkDeals below for why (two
// earlier attempts at calling GOG's and Epic's own APIs directly came
// back empty in practice, despite matching documented/observed shapes).

// Steam's official featuredcategories endpoint — cc=us/l=english pins
// the response to USD/English regardless of this machine's own locale,
// matching how Free Games' Steam fetch already treats pricing/region.
// Steam's own featuredcategories feed (used below) carries no review
// data at all, unlike CheapShark's deals (which do, when they've
// resolved a Steam match -- see the ratingText/ratingPercent fields in
// fetchCheapSharkDeals). This is Steam's separate, unauthenticated
// per-app review summary endpoint, used to backfill the same rating
// (and a real review count to rank by) for Store's native Steam specials
// so both "halves" of the Store tab show the same ranking info.
async function fetchSteamAppReviewSummary(appId) {
    try {
        const data = await httpsGetJsonPlain(
            `https://store.steampowered.com/appreviews/${appId}?json=1&num_per_page=0&language=all&purchase_type=all`,
            8000
        );
        const summary = data && data.query_summary;
        if (!summary || !summary.total_reviews) return null;
        const percent = Math.round((summary.total_positive / summary.total_reviews) * 100);
        return {
            ratingText: summary.review_score_desc || null,
            ratingPercent: isNaN(percent) ? null : percent,
            ratingCount: summary.total_reviews
        };
    } catch (err) {
        return null;
    }
}

async function fetchSteamDeals(countryCode) {
    try {
        const cc = (countryCode || "US").toLowerCase();
        const data = await httpsGetJsonPlain(`https://store.steampowered.com/api/featuredcategories?cc=${cc}&l=english`, 10000);
        const items = (data.specials && data.specials.items) || [];

        const mapped = items
            // Steam's specials feed is discounted-but-still-paid games, not
            // giveaways -- a 100%-off item belongs in Free Games instead
            // (see fetchCheapSharkFreeGames), same reasoning as the
            // identical exclusion in fetchCheapSharkDeals below.
            .filter((it) => it && typeof it.discount_percent === "number" && it.discount_percent > 0 && it.discount_percent < 100)
            .map((it) => ({
                id: `steam-${it.id}`,
                steamAppId: String(it.id),
                name: it.name,
                // The portrait "library capsule" (2:3, same shape/CDN
                // pattern already used for Free Games' Steam covers --
                // see fetchSteamFreeGames above) reads much better in a
                // uniform grid than the landscape capsule this used to
                // point at. Not every appid has that asset though, so the
                // old landscape image rides along as fallbackImage (used
                // by renderer.js if the portrait one 404s).
                image: `https://cdn.akamai.steamstatic.com/steam/apps/${it.id}/library_600x900.jpg`,
                fallbackImage: it.large_capsule_image || it.header_image || it.small_capsule_image || null,
                url: `https://store.steampowered.com/app/${it.id}`,
                source: "Steam",
                discountPercent: it.discount_percent,
                finalPrice: typeof it.final_price === "number" ? it.final_price / 100 : null,
                originalPrice: typeof it.original_price === "number" ? it.original_price / 100 : null,
                currency: it.currency || "USD",
                // Backfilled just below via appreviews -- this endpoint
                // itself has no review-count field to rank by.
                popularity: null,
                ratingText: null,
                ratingPercent: null,
                metacriticScore: null
            }));

        // Bounded concurrency (6 at a time) rather than firing every
        // request at once -- same reasoning as every other
        // runWithConcurrencyLimit use in this app: a batch this size
        // hitting an external API in one burst risks tripping its rate
        // limiting. This only runs on the same 6-hour-throttled Store
        // refresh as everything else here, so the extra round trip per
        // item is a non-issue in practice.
        await runWithConcurrencyLimit(mapped, 6, async (deal) => {
            const summary = await fetchSteamAppReviewSummary(deal.steamAppId);
            if (summary) {
                deal.ratingText = summary.ratingText;
                deal.ratingPercent = summary.ratingPercent;
                deal.popularity = summary.ratingCount;
            }
        });

        return mapped;
    } catch (err) {
        console.error("[store] Steam deals fetch failed:", err.message || err);
        return [];
    }
}

// CheapShark's own deal listing -- see the module comment above for why
// this replaced calling GOG/Epic directly. Each deal that CheapShark can
// tie to a Steam release includes steamAppID; when present that's used
// to point image at the same reliable portrait "library capsule" Steam
// deals use above (see fetchSteamDeals) instead of CheapShark's own
// thumb, which is a small landscape crop that looks inconsistent in a
// portrait grid. thumb still rides along as fallbackImage either way.
// Loaded (formerly CDKeys) isn't one of CheapShark's tracked stores (no
// "Loaded"/"CDKeys" entry ever showed up in a live refresh's per-store
// breakdown -- confirmed against the running app, not guessed), and it
// has no public API of its own -- it's a Magento 2 storefront (Hyva
// theme), so this scrapes its own deals page instead.
//
// IMPORTANT caveat, in keeping with this file's other scraped/unverified
// sources: this was written without ever seeing loaded.com's actual raw
// HTML -- only an AI-summarized/markdown rendering of it, which strips
// exact tag/class names. Rather than match a specific class name (which
// could easily be wrong and match nothing, the same failure GOG's first
// attempt hit), this looks for the things that rendering DID confirm
// exist verbatim on the page: a product-page link on this domain, an
// <img> with a real alt attribute (the product name), a "$X.XX" price,
// and an "NN% Off" badge, all close together. That's more forgiving of
// markup details it can't see, at the cost of being more likely to
// false-positive on some unrelated snippet that happens to contain all
// of those nearby. If this comes back empty or wrong, that's the first
// thing to check against the page's real HTML.
// The Free Games half of the split described above fetchCheapSharkDeals --
// only the entries CheapShark reports as 100% off, mapped into Free
// Games' own game shape (id/name/description/image/url/source/tags/vr)
// instead of Store's deal shape. Deduped against every other live source
// by normalized name in runFreeGamesRefresh below, same as the curated
// list is deduped against live sources -- a promo CheapShark surfaces
// that Epic's own dedicated feed (or Steam's, or GOG's) ALSO already
// found shouldn't show up as two separate cards for the same game.
async function fetchCheapSharkFreeGames() {
    try {
        const { storeNames, deals } = await fetchCheapSharkRawDeals();

        const mapped = deals
            .map((d) => {
                const discountPercent = Math.round(parseFloat(d.savings));
                if (discountPercent < 100) return null;

                const storeNameRaw = storeNames[d.storeID] || `Store ${d.storeID}`;
                // CheapShark calls Epic's storefront "Epic Games Store";
                // fetchEpicFreeGames above uses "Epic Games" as its own
                // source string. Normalized to match so the name-based
                // dedup step actually recognizes the same game found by
                // both sources as one game, not two differently-sourced
                // ones.
                const source = storeNameRaw === "Epic Games Store" ? "Epic Games" : storeNameRaw;

                const steamAppId = d.steamAppID && /^\d+$/.test(String(d.steamAppID)) ? d.steamAppID : null;

                return {
                    id: `cheapshark-free-${d.dealID}`,
                    name: d.title,
                    description: null,
                    image: steamAppId
                        ? `https://cdn.akamai.steamstatic.com/steam/apps/${steamAppId}/library_600x900.jpg`
                        : (d.thumb || null),
                    fallbackImage: steamAppId ? (d.thumb || null) : null,
                    url: `https://www.cheapshark.com/redirect?dealID=${d.dealID}`,
                    source,
                    tags: [],
                    vr: null,
                    __unverifiedSteamAppId: steamAppId // checked just below, then discarded
                };
            })
            .filter(Boolean);

        // Same CheapShark cross-reference check fetchCheapSharkDeals runs
        // for Store -- see verifySteamAppIdMatchesName's comment above.
        await runWithConcurrencyLimit(mapped, 6, async (game) => {
            const steamAppId = game.__unverifiedSteamAppId;
            if (!steamAppId) return;
            const verified = await verifySteamAppIdMatchesName(steamAppId, game.name);
            if (!verified) {
                console.log(`[free-games] Dropping unverified Steam appid ${steamAppId} for "${game.name}" -- CheapShark's cross-reference didn't match Steam's own name for that appid.`);
                game.image = game.fallbackImage || game.image;
                game.fallbackImage = null;
            }
        });
        mapped.forEach((game) => { delete game.__unverifiedSteamAppId; });

        return mapped;
    } catch (err) {
        console.error("[free-games] CheapShark fetch failed:", err.message || err);
        return [];
    }
}

async function fetchLoadedDeals() {
    // DISABLED -- confirmed dead end, not a guess. The debug dump this
    // function briefly wrote to disk (see git history) turned out to be
    // Cloudflare's own bot-challenge page ("Just a moment...", the same
    // interstitial a browser solves silently before the real page loads)
    // instead of any real deal data. That's a wall a plain server-side
    // request can never get past on its own, no matter how the scraper
    // below is tuned -- it would need a real browser (something like
    // Puppeteer/Playwright driving an actual Chromium instance) to solve
    // that challenge first, which is a much heavier dependency than
    // anything else this app pulls in for a single deals source. Same
    // fundamental failure mode as GOG's catalog API earlier, just
    // confirmed with real evidence this time instead of inferred from
    // empty results.
    //
    // The scraper logic below is left in place, unused, in case a future
    // headless-browser-based fetch wants to reuse its extraction rules
    // once something can actually get past the challenge page first.
    return [];

    // eslint-disable-next-line no-unreachable
    try {
        const page = await httpsGetTextPlain("https://www.loaded.com/cdkeys-deals", 12000);
        if (page.statusCode !== 200) {
            throw new Error(`HTTP ${page.statusCode}`);
        }

        // One chunk per product link on the domain (excluding the deals
        // page itself linking to itself in nav/breadcrumbs) -- everything
        // about that one product (its image, price, discount badge)
        // reliably follows its own opening <a href> in a normal product
        // tile, so splitting right before each such anchor keeps each
        // product's own data together in one chunk instead of spread
        // across chunk boundaries.
        const chunks = page.body.split(/(?=<a[^>]+href="https:\/\/www\.loaded\.com\/(?!cdkeys-deals"|affiliate-program)[a-z0-9-]+"[^>]*>)/i);

        const deals = [];
        const seenIds = new Set();

        for (const chunk of chunks) {
            const hrefMatch = chunk.match(/^<a[^>]+href="(https:\/\/www\.loaded\.com\/[a-z0-9-]+)"/i);
            if (!hrefMatch) continue;

            // Looked for in whatever order they appear -- src-then-alt and
            // alt-then-src both turn up across different Magento themes.
            const imgMatch = chunk.match(/<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"/i)
                || chunk.match(/<img[^>]+alt="([^"]*)"[^>]*src="([^"]+)"/i);
            if (!imgMatch) continue;
            const isFirstGroupUrl = /^https?:\/\//i.test(imgMatch[1]);
            const image = isFirstGroupUrl ? imgMatch[1] : imgMatch[2];
            const name = (isFirstGroupUrl ? imgMatch[2] : imgMatch[1]).trim();
            if (!name || !/^https?:\/\//i.test(image)) continue;

            const discountMatch = chunk.match(/(\d{1,3})\s*%\s*Off/i);
            const priceMatch = chunk.match(/\$([\d,]+\.\d{2})/);
            if (!discountMatch || !priceMatch) continue;

            const discountPercent = parseInt(discountMatch[1], 10);
            const finalPrice = parseFloat(priceMatch[1].replace(/,/g, ""));
            if (!discountPercent || discountPercent <= 0 || discountPercent >= 100 || isNaN(finalPrice)) continue;

            const url = hrefMatch[1];
            const id = `loaded-${url.replace(/^https?:\/\//, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
            if (seenIds.has(id)) continue; // a tile can legitimately contain more than one link to itself
            seenIds.add(id);

            // The listing page only shows the sale price and a discount
            // badge, not a separate struck-through original price to
            // parse -- derived algebraically instead, same as GOG's
            // base/final fallback above does when a field's missing.
            const originalPrice = Math.round((finalPrice / (1 - discountPercent / 100)) * 100) / 100;

            deals.push({
                id,
                name,
                image,
                fallbackImage: null,
                url,
                source: "Loaded (CDKeys)",
                discountPercent,
                finalPrice,
                originalPrice,
                currency: "USD",
                popularity: null
            });
        }

        return deals;
    } catch (err) {
        console.error("[store] Loaded (CDKeys) deals fetch failed:", err.message || err);
        return [];
    }
}

// Shared by fetchCheapSharkDeals (Store, below) and fetchCheapSharkFreeGames
// (Free Games, further below) -- same underlying feed, split into "real
// discounts" and "100% off, i.e. actually free" by the two callers, each
// doing its own independent fetch on its own section's refresh schedule.
async function fetchCheapSharkRawDeals() {
    const [storesRaw, dealsRaw] = await Promise.all([
        httpsGetJsonPlain("https://www.cheapshark.com/api/1.0/stores", 10000),
        httpsGetJsonPlain("https://www.cheapshark.com/api/1.0/deals?pageSize=60&sortBy=Savings&onSale=true", 10000)
    ]);

    const storeNames = {};
    (Array.isArray(storesRaw) ? storesRaw : []).forEach((s) => {
        if (s && s.storeID) storeNames[s.storeID] = s.storeName;
    });

    return { storeNames, deals: Array.isArray(dealsRaw) ? dealsRaw : [] };
}

// A 100%-off CheapShark listing is a free game, not a discount -- Free
// Games is where that belongs (fetchCheapSharkFreeGames below), not here,
// so the exact same giveaway doesn't end up shown twice, once per
// section. This surfaced real gaps in Free Games' own coverage: Epic's
// dedicated freeGamesPromotions endpoint (fetchEpicFreeGames above) only
// covers Epic's own official "this week's free game" slot, not every
// indie dev running their own temporary 100%-off promo through the Epic
// store -- CheapShark's general deals feed catches those too.
async function fetchCheapSharkDeals() {
    try {
        const { storeNames, deals } = await fetchCheapSharkRawDeals();

        const mapped = deals
            .map((d) => {
                const storeName = storeNames[d.storeID] || `Store ${d.storeID}`;
                // Steam is already covered directly (and more completely)
                // by fetchSteamDeals above -- skip it here to avoid dupes.
                if (storeName === "Steam") return null;

                const finalPrice = parseFloat(d.salePrice);
                const originalPrice = parseFloat(d.normalPrice);
                const discountPercent = Math.round(parseFloat(d.savings));
                if (!discountPercent || discountPercent <= 0 || discountPercent >= 100) return null;

                const steamAppId = d.steamAppID && /^\d+$/.test(String(d.steamAppID)) ? d.steamAppID : null;

                // steamRatingCount -- how many Steam reviews the game has --
                // is used as a popularity proxy (dealRating is a 0-10 "how
                // good is THIS deal" score, not how popular the game is, so
                // it isn't what "sort by popularity" should mean here).
                // Only set when CheapShark actually resolved a Steam
                // match; parseInt on undefined/"" correctly yields NaN,
                // normalized to null below.
                const popularity = parseInt(d.steamRatingCount, 10);

                // Ranking display: Steam's own rating when CheapShark has
                // resolved one ("94" + "Very Positive"), Metacritic as the
                // fallback for titles with no Steam match. CheapShark
                // returns "0"/null for "no data" here, not a real score of
                // zero, so those are normalized to null rather than shown
                // as a 0% rating.
                const steamRatingPercentNum = parseInt(d.steamRatingPercent, 10);
                const metacriticScoreNum = parseInt(d.metacriticScore, 10);

                return {
                    id: `cheapshark-${d.dealID}`,
                    // CheapShark's own cross-store identifier for "this is
                    // the same underlying game" -- used just below to
                    // collapse duplicate listings from different resellers.
                    gameId: d.gameID || null,
                    // When CheapShark has resolved a Steam match for this
                    // title, renderer.js passes it back into fetch-trailer
                    // so Steam's own official trailer can be used instead
                    // of an ambiguous YouTube text search -- see
                    // fetchSteamOfficialTrailerUrl.
                    steamAppId,
                    name: d.title,
                    image: steamAppId
                        ? `https://cdn.akamai.steamstatic.com/steam/apps/${steamAppId}/library_600x900.jpg`
                        : (d.thumb || null),
                    fallbackImage: steamAppId ? (d.thumb || null) : null,
                    url: `https://www.cheapshark.com/redirect?dealID=${d.dealID}`,
                    source: storeName,
                    discountPercent,
                    finalPrice: isNaN(finalPrice) ? null : finalPrice,
                    originalPrice: isNaN(originalPrice) ? null : originalPrice,
                    currency: "USD",
                    popularity: isNaN(popularity) ? null : popularity,
                    ratingText: d.steamRatingText || null,
                    ratingPercent: !isNaN(steamRatingPercentNum) && steamRatingPercentNum > 0 ? steamRatingPercentNum : null,
                    metacriticScore: !isNaN(metacriticScoreNum) && metacriticScoreNum > 0 ? metacriticScoreNum : null
                };
            })
            .filter(Boolean);

        // CheapShark's steamAppID is its own crowdsourced cross-reference,
        // not something Steam confirms -- verify each one against Steam's
        // own name for that appid before trusting it for cover art or a
        // trailer (see verifySteamAppIdMatchesName's comment above). Only
        // deals that actually resolved one need checking; bounded to 6 at
        // once, same as fetchSteamDeals' review-summary pass, since this
        // only runs on the same 6-hour-throttled Store refresh as that.
        await runWithConcurrencyLimit(mapped, 6, async (deal) => {
            if (!deal.steamAppId) return;
            const verified = await verifySteamAppIdMatchesName(deal.steamAppId, deal.name);
            if (!verified) {
                console.log(`[store] Dropping unverified Steam appid ${deal.steamAppId} for "${deal.name}" -- CheapShark's cross-reference didn't match Steam's own name for that appid.`);
                deal.steamAppId = null;
                deal.image = deal.fallbackImage || deal.image;
                deal.fallbackImage = null;
            }
        });

        // Multiple resellers (e.g. GameBillet and Gamesplanet) frequently
        // list the exact same game at different prices -- CheapShark's
        // gameID is the same for all of them, so it's the correct key to
        // group by. Keep only the cheapest listing per game; deals with no
        // resolvable gameID (rare) are left alone rather than merged away.
        const cheapestByGame = new Map();
        const noGameId = [];
        for (const deal of mapped) {
            if (!deal.gameId) {
                noGameId.push(deal);
                continue;
            }
            const existing = cheapestByGame.get(deal.gameId);
            const dealIsCheaper = deal.finalPrice != null && (existing?.finalPrice == null || deal.finalPrice < existing.finalPrice);
            if (!existing || dealIsCheaper) {
                cheapestByGame.set(deal.gameId, deal);
            }
        }

        return [...cheapestByGame.values(), ...noGameId];
    } catch (err) {
        console.error("[store] CheapShark deals fetch failed:", err.message || err);
        return [];
    }
}

// Prices/discounts move faster than the free-games list (which only
// needs to catch a game newly going free or newly stopping), so this is
// a much shorter gate — 6 hours rather than 24.
const STORE_DEALS_REFRESH_MIN_AGE_MS = 6 * 60 * 60 * 1000;

function readStoreDealsLastRefresh() {
    try {
        const data = JSON.parse(fs.readFileSync(STORE_DEALS_LAST_REFRESH_FILE, "utf8"));
        return data.lastRefreshedAt || 0;
    } catch (err) {
        return 0;
    }
}

function readStoreDealsLastCountry() {
    try {
        const data = JSON.parse(fs.readFileSync(STORE_DEALS_LAST_REFRESH_FILE, "utf8"));
        return data.countryCode || null;
    } catch (err) {
        return null;
    }
}

// sourceCounts rides alongside the timestamp — per-platform result
// counts from the last refresh, so a "why is one platform missing/empty"
// question can be answered from inside the app itself (Store's result
// count line shows it, see renderer.js), rather than needing console/log
// access that isn't normally reachable once the app is packaged.
function saveStoreDealsLastRefresh(timestamp, sourceCounts, countryCode) {
    try {
        fs.writeFileSync(STORE_DEALS_LAST_REFRESH_FILE, JSON.stringify({ lastRefreshedAt: timestamp, sourceCounts: sourceCounts || {}, countryCode: countryCode || "US" }));
    } catch (err) {
        console.error("[store] failed to save last-refresh timestamp:", err.message || err);
    }
}

function readStoreDealsSourceCounts() {
    try {
        const data = JSON.parse(fs.readFileSync(STORE_DEALS_LAST_REFRESH_FILE, "utf8"));
        return data.sourceCounts || {};
    } catch (err) {
        return {};
    }
}

function readStoreSeenCache() {
    try {
        return JSON.parse(fs.readFileSync(STORE_SEEN_FILE, "utf8"));
    } catch (err) {
        return {};
    }
}

// A deal's own id (cheapshark-<dealID>) churns every time its price or
// discount changes even slightly -- useless as a "have we seen this
// before" key, since the same game would look "new" again on every
// refresh. gameId (CheapShark's cross-store game identifier, see
// fetchCheapSharkDeals) is stable across those changes, so it's preferred;
// a direct Steam deal has no gameId but its steamAppId never changes
// either. Only as a last resort (no gameId or steamAppId at all) does
// this fall back to the normalized name, which is the least stable of
// the three but still far better than the raw deal id.
function storeSeenKey(deal) {
    if (deal.gameId) return `game-${deal.gameId}`;
    if (deal.steamAppId) return `steam-${deal.steamAppId}`;
    return `name-${normalizeGameName(deal.name)}`;
}

// CheapShark (all ~30 non-Steam stores in Store) has no country/currency
// parameter at all -- it only ever returns US-dollar prices, no matter
// what region the request is "for". This is the only way to still show
// something other than USD for those listings: convert the number with a
// live exchange rate. open.er-api.com is free, keyless, and covers every
// currency CURRENCY_BY_COUNTRY above can name. Best-effort -- if this
// fails (offline, rate-limited, etc.), those deals just stay in USD
// rather than the whole Store refresh failing over a pricing nicety.
async function fetchUsdToTargetRate(targetCurrency) {
    if (!targetCurrency || targetCurrency === "USD") return 1;
    try {
        const data = await httpsGetJsonPlain("https://open.er-api.com/v6/latest/USD", 10000);
        const rate = data && data.rates && data.rates[targetCurrency];
        return typeof rate === "number" && rate > 0 ? rate : null;
    } catch (err) {
        console.error("[store] exchange rate fetch failed:", err.message || err);
        return null;
    }
}

// Same in-flight-promise dedupe as performFreeGamesRefresh above, so a
// renderer refresh landing at the same instant as the startup auto-check
// doesn't double up on requests to Steam/CheapShark.
let storeDealsRefreshPromise = null;

async function performStoreDealsRefresh(countryCode) {
    if (storeDealsRefreshPromise) return storeDealsRefreshPromise;

    storeDealsRefreshPromise = (async () => {
        // fetchLoadedDeals is disabled (Cloudflare blocks it outright --
        // see its own comment) and deliberately left out of this list
        // rather than called for a guaranteed-empty result every refresh.
        const [steamDeals, cheapSharkDeals] = await Promise.all([fetchSteamDeals(countryCode), fetchCheapSharkDeals()]);
        let deals = [...steamDeals, ...cheapSharkDeals].sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));

        // Both stores answering with nothing means both failed (offline, a
        // store down): keep the last list and its date rather than saving an
        // empty one over it, so Deals isn't wiped until a fetch works again.
        if (deals.length === 0) {
            const previous = loadDataCache("cache-store-deals.json") || [];
            console.error(`[store] no deals from any store — keeping the previous ${previous.length}.`);
            if (previous.length) providers.servedSaved(readStoreDealsLastRefresh());
            return previous;
        }

        // Deduplicate deals: the same game can appear from multiple sources
        // or multiple resellers. Keep only the cheapest deal per game using
        // the same grouping logic as the CheapShark-only dedup (gameID,
        // steamAppId, or normalized name). This ensures users see each game
        // once at its best price.
        const bestDealByGame = new Map();
        for (const deal of deals) {
            const key = storeSeenKey(deal);
            const existing = bestDealByGame.get(key);
            // Keep the cheaper deal (lower finalPrice wins)
            const dealIsCheaper = deal.finalPrice != null && (existing?.finalPrice == null || deal.finalPrice < existing.finalPrice);
            if (!existing || dealIsCheaper) {
                bestDealByGame.set(key, deal);
            }
        }
        deals = Array.from(bestDealByGame.values()).sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));

        // Steam already comes back priced in the target currency (via its
        // own cc= region param above); anything still priced in a
        // different currency at this point is CheapShark-sourced and
        // needs converting to match. Fetched once per refresh, not once
        // per deal.
        const targetCurrency = CURRENCY_BY_COUNTRY[countryCode] || "USD";
        const needsConversion = deals.some((d) => d.currency && d.currency !== targetCurrency);
        const rate = needsConversion ? await fetchUsdToTargetRate(targetCurrency) : 1;
        deals.forEach((deal) => {
            if (deal.currency && deal.currency !== targetCurrency && typeof rate === "number") {
                if (typeof deal.finalPrice === "number") deal.finalPrice = Math.round(deal.finalPrice * rate * 100) / 100;
                if (typeof deal.originalPrice === "number") deal.originalPrice = Math.round(deal.originalPrice * rate * 100) / 100;
                deal.currency = targetCurrency;
                deal.priceIsConverted = true;
            }
        });

        // Tallied from whichever source names actually turned up this
        // refresh, rather than a fixed list -- CheapShark can surface
        // dozens of different stores, not a set known in advance.
        const sourceCounts = {};
        for (const deal of deals) {
            sourceCounts[deal.source] = (sourceCounts[deal.source] || 0) + 1;
        }

        // Tracks when Riftgate first saw each deal (by its stable
        // storeSeenKey, not its churny id) so the Store UI can show a
        // "Newly Added" row, the same way Free Games already does for
        // itself -- see runFreeGamesRefresh's own firstSeenAt tracking.
        // A deal no longer present this refresh has either expired or
        // dropped in discount below the threshold; its entry is pruned so
        // this file doesn't grow forever with stale, never-shown-again keys.
        const seenCache = readStoreSeenCache();
        const now = Date.now();
        const currentKeys = new Set();
        deals.forEach((deal) => {
            const key = storeSeenKey(deal);
            currentKeys.add(key);
            if (!seenCache[key]) seenCache[key] = now;
            deal.firstSeenAt = seenCache[key];
        });
        const prunedSeenCache = {};
        currentKeys.forEach((key) => { prunedSeenCache[key] = seenCache[key]; });
        fs.writeFileSync(STORE_SEEN_FILE, JSON.stringify(prunedSeenCache, null, 2));

        saveDataCache("cache-store-deals.json", deals);
        saveStoreDealsLastRefresh(Date.now(), sourceCounts, countryCode);
        console.log(`[store] refreshed: ${deals.length} deal(s) across ${Object.keys(sourceCounts).length} store(s).`);
        return deals;
    })().finally(() => {
        storeDealsRefreshPromise = null;
    });

    return storeDealsRefreshPromise;
}

// Same "cached instantly, real refresh only once it's actually due"
// pattern as get-free-games above -- except the cache is also considered
// stale the instant the requested country doesn't match whichever
// country it was built for, so switching your region in Options doesn't
// keep showing the old region's prices/currency for up to 6 hours.
ipcMain.handle("get-store-deals", async (event, countryCode) => {
    const cached = loadDataCache("cache-store-deals.json") || [];
    const lastRefreshedAt = readStoreDealsLastRefresh();
    const lastCountry = readStoreDealsLastCountry();
    const country = countryCode || "US";

    if (cached.length > 0 && lastCountry === country && (Date.now() - lastRefreshedAt) < STORE_DEALS_REFRESH_MIN_AGE_MS) {
        return cached;
    }
    return performStoreDealsRefresh(country);
});

// Backs the manual Refresh button — always does a real fetch regardless
// of the 6h gate.
ipcMain.handle("force-refresh-store-deals", async (event, countryCode) => performStoreDealsRefresh(countryCode || "US"));

// Instant retrieval of the last successfully fetched list, for showing
// something immediately on section open while a real refresh (if due)
// runs quietly in the background — same pattern as get-cached-free-games.
ipcMain.handle("get-cached-store-deals", async () => loadDataCache("cache-store-deals.json") || []);

// Backs the small per-platform count line in the Store section's UI —
// see the comment on saveStoreDealsLastRefresh above for why this exists.
ipcMain.handle("get-store-source-counts", async () => readStoreDealsSourceCounts());

// --- Movies currently in theaters (TMDB — free public movie database) ---


ipcMain.handle("get-now-playing-movies", async (event, countryCode) => withDailyRefreshArray("now-playing-movies", "cache-now-playing-movies.json", async () => {

    try {
        // Always English for the main listing — titles/descriptions are
        // far more completely translated in TMDB's English data than in
        // most other locales, and switching this to match the region
        // caused descriptions to go missing for titles without a
        // Portuguese (or other) overview populated yet.
        const data = await mediaProxyGetJsonPlain("tmdb", "/movie/now_playing", {
            region: countryCode,
            language: "en-US",
            page: "1"
        });
        const results = data.results || [];

        const tmdbLanguage = TMDB_LANGUAGE_BY_COUNTRY[countryCode] || "en-US";
        const mapped = await Promise.all(results.map(async (m) => {
            let poster = m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null;
            if (!poster) {
                poster = await fetchFallbackPoster("movie", m.id, tmdbLanguage);
            }
            return {
                id: m.id,
                title: m.title,
                description: m.overview,
                poster,
                backdrop: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : null,
                releaseDate: m.release_date,
                popularity: m.popularity || 0,
                rating: typeof m.vote_average === "number" && m.vote_average > 0 ? m.vote_average : null,
                votes: typeof m.vote_count === "number" ? m.vote_count : null,
                genreIds: Array.isArray(m.genre_ids) ? m.genre_ids.slice(0, 6) : [],
                isMature: !!m.adult || textContainsMatureKeyword(m.title) || textContainsMatureKeyword(m.overview)
            };
        }));

        mapped.sort((a, b) => b.popularity - a.popularity);
        return mapped;
    } catch (err) {
        console.error("[movies] now_playing fetch failed:", err.message || err);
        return [];
    }
}, countryCode || "US"));


ipcMain.handle("get-movie-trailer", async (event, movieId) => {

    try {
        const data = await mediaProxyGetJsonPlain("tmdb", `/movie/${movieId}/videos`, {});
        return pickBestYoutubeTrailer(data.results);
    } catch (err) {
        console.error("[movies] trailer fetch failed:", err.message || err);
        return null;
    }
});

// TV shows in My Shows previously fell back to a generic YouTube text
// search (the same one used for games/apps), which isn't tied to any
// verified database entry — a show sharing a name with (or based on) a
// game could easily pull back that game's trailer instead, especially
// if the game's video is more popular. This looks the show up in TMDB's
// own TV database first and uses its curated video data instead, the
// same reliable, ID-based approach movies already use.
ipcMain.handle("get-show-trailer", async (event, showName) => {

    try {
        const searchData = await mediaProxyGetJsonPlain("tmdb", "/search/tv", { query: showName });
        const results = searchData.results || [];
        if (results.length === 0) return null;

        const lowerName = String(showName || "").toLowerCase();
        const match = results.find((r) => (r.name || "").toLowerCase() === lowerName) || results[0];

        const videoData = await mediaProxyGetJsonPlain("tmdb", `/tv/${match.id}/videos`, {});
        return pickBestYoutubeTrailer(videoData.results);
    } catch (err) {
        console.error("[shows] trailer fetch failed:", err.message || err);
        return null;
    }
});

// --- Streaming Providers (Theatre) ---------------------------------------
//
// TMDB doesn't publish a stable, hand-maintainable list of provider IDs
// (they get added/renumbered over time), so provider IDs are resolved
// live from TMDB's own /watch/providers list and matched by name instead
// of hardcoded. Cached per media type + region for a day since the
// provider catalog itself barely changes.
const watchProvidersListCache = new Map(); // key: `${mediaType}:${countryCode}` -> { list, fetchedAt }
const WATCH_PROVIDERS_CACHE_MS = 24 * 60 * 60 * 1000;

const PRIORITY_PROVIDER_NAMES = [
    "Netflix", "Amazon Prime Video", "Disney Plus", "Max", "Hulu",
    "Apple TV Plus", "Paramount Plus", "Peacock", "Crunchyroll"
];

async function getWatchProvidersList(mediaType, countryCode) {
    const cacheKey = `${mediaType}:${countryCode}`;
    const cached = watchProvidersListCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < WATCH_PROVIDERS_CACHE_MS) {
        return cached.list;
    }
    const data = await mediaProxyGetJsonPlain("tmdb", `/watch/providers/${mediaType}`, {
        language: "en-US",
        watch_region: countryCode
    });
    const list = (data.results || []).map((p) => ({
        id: p.provider_id,
        name: p.provider_name,
        logo: p.logo_path ? `https://image.tmdb.org/t/p/w92${p.logo_path}` : null
    }));
    watchProvidersListCache.set(cacheKey, { list, fetchedAt: Date.now() });
    return list;
}

// Combined movie+TV provider list for the dropdown -- most big names
// (Netflix, Max, etc) carry both, but this also covers TV-only or
// movie-only services, deduped by name.
ipcMain.handle("get-watch-providers", async (event, countryCode) => {
    try {
        const [movieList, tvList] = await Promise.all([
            getWatchProvidersList("movie", countryCode),
            getWatchProvidersList("tv", countryCode)
        ]);
        const byName = new Map();
        [...movieList, ...tvList].forEach((p) => {
            if (!byName.has(p.name)) byName.set(p.name, p);
        });
        const combined = Array.from(byName.values());
        combined.sort((a, b) => {
            const aPriority = PRIORITY_PROVIDER_NAMES.indexOf(a.name);
            const bPriority = PRIORITY_PROVIDER_NAMES.indexOf(b.name);
            if (aPriority === -1 && bPriority === -1) return a.name.localeCompare(b.name);
            if (aPriority === -1) return 1;
            if (bPriority === -1) return -1;
            return aPriority - bPriority;
        });
        return combined;
    } catch (err) {
        console.error("[theatre] watch providers list fetch failed:", err.message || err);
        return [];
    }
});


// Trending row for one specific provider -- "flatrate" (subscription
// streaming) only, not rent/buy, since that's what "what's on Netflix
// right now" actually means.
// each service's trending list is kept for 12 hours (it barely
// moves within a day, and building it takes dozens of TMDB requests).
const R2_TRENDING_FILE = "cache-r2-trending-by-provider.json";
const R2_TRENDING_TTL_MS = 12 * 3600 * 1000;
ipcMain.handle("get-trending-by-provider", async (event, args = {}) => {
    const key = `${args.providerName}|${args.countryCode}`;
    const cache = loadDataCache(R2_TRENDING_FILE) || {};
    const hit = cache[key];
    if (hit && Array.isArray(hit.list) && hit.list.length && Date.now() - (hit.at || 0) < R2_TRENDING_TTL_MS) return hit.list;
    const list = await r2TrendingByProvider(args);
    if (Array.isArray(list) && list.length) {
        cache[key] = { at: Date.now(), list };
        Object.keys(cache).forEach((k) => { if (Date.now() - (cache[k].at || 0) > 7 * R2_TRENDING_TTL_MS) delete cache[k]; });
        saveDataCache(R2_TRENDING_FILE, cache);
        return list;
    }
    // TMDB didn't answer: the last list for this service beats an empty row
    if (hit && Array.isArray(hit.list) && hit.list.length) {
        providers.servedSaved(hit.at);
        return hit.list;
    }
    return list;
});
async function r2TrendingByProvider({ providerName, countryCode } = {}) {
    try {
        const [movieList, tvList] = await Promise.all([
            getWatchProvidersList("movie", countryCode),
            getWatchProvidersList("tv", countryCode)
        ]);
        const movieProvider = movieList.find((p) => p.name === providerName);
        const tvProvider = tvList.find((p) => p.name === providerName);
        if (!movieProvider && !tvProvider) return [];

        const tmdbLanguage = TMDB_LANGUAGE_BY_COUNTRY[countryCode] || "en-US";

        const [movieData, tvData] = await Promise.all([
            movieProvider
                ? mediaProxyGetJsonPlain("tmdb", "/discover/movie", {
                    sort_by: "popularity.desc",
                    watch_region: countryCode,
                    with_watch_providers: String(movieProvider.id),
                    with_watch_monetization_types: "flatrate",
                    language: "en-US",
                    page: "1"
                })
                : Promise.resolve({ results: [] }),
            tvProvider
                ? mediaProxyGetJsonPlain("tmdb", "/discover/tv", {
                    sort_by: "popularity.desc",
                    watch_region: countryCode,
                    with_watch_providers: String(tvProvider.id),
                    with_watch_monetization_types: "flatrate",
                    language: "en-US",
                    page: "1"
                })
                : Promise.resolve({ results: [] })
        ]);

        const mapped = await Promise.all([
            ...(movieData.results || []).slice(0, 20).map((m) => mapProviderMovie(m, tmdbLanguage)),
            ...(tvData.results || []).slice(0, 20).map((s) => mapProviderShow(s, tmdbLanguage))
        ]);
        mapped.sort((a, b) => b.popularity - a.popularity);
        return mapped.slice(0, 24);
    } catch (err) {
        console.error("[theatre] trending-by-provider fetch failed:", err.message || err);
        return [];
    }
}

// Searches ANY title (not just what's trending on a provider in the
// dropdown above) and reports every provider it's actually streaming on
// in this region -- this is what satisfies "the search should find any
// [provider] even if not displayed inside Riftgate". TMDB's /search/multi
// covers movies + TV in one call; each hit's own /watch/providers is then
// checked individually.
ipcMain.handle("search-watch-providers", async (event, { query, countryCode } = {}) => {
    try {
        const trimmed = String(query || "").trim();
        if (!trimmed) return [];

        const searchData = await mediaProxyGetJsonPlain("tmdb", "/search/multi", {
            query: trimmed,
            language: "en-US",
            page: "1"
        });

        const candidates = (searchData.results || [])
            .filter((r) => r.media_type === "movie" || r.media_type === "tv")
            .slice(0, 10);

        const results = await Promise.all(candidates.map(async (r) => {
            try {
                const providersData = await mediaProxyGetJsonPlain(
                    "tmdb",
                    `/${r.media_type}/${r.id}/watch/providers`,
                    {}
                );
                const regionData = (providersData.results || {})[countryCode] || {};
                const flatrate = regionData.flatrate || [];
                if (flatrate.length === 0) return null;

                const title = r.media_type === "movie" ? r.title : r.name;
                const releaseDate = r.media_type === "movie" ? r.release_date : r.first_air_date;
                const poster = r.poster_path ? `https://image.tmdb.org/t/p/w200${r.poster_path}` : null;

                return {
                    id: r.id,
                    mediaType: r.media_type,
                    name: title,
                    image: poster,
                    releaseDate,
                    isMature: !!r.adult || textContainsMatureKeyword(title) || textContainsMatureKeyword(r.overview),
                    providers: flatrate
                        .map((p) => ({
                            name: p.provider_name,
                            logo: p.logo_path ? `https://image.tmdb.org/t/p/w92${p.logo_path}` : null
                        }))
                        .sort((a, b) => a.name.localeCompare(b.name))
                };
            } catch (err) {
                return null;
            }
        }));

        return results.filter(Boolean);
    } catch (err) {
        console.error("[theatre] search-watch-providers failed:", err.message || err);
        return [];
    }
});

// --- "See all" full lists -------------------------------------------------
//
// Rows on the New tab and in Theatre show a capped selection; their "See
// all" button opens a panel that pages through the complete list from the
// same source, one page per call. Every fetcher below returns
// { items, page, totalPages, totalResults } (totalResults may be null when
// the source doesn't say).

const FULL_LIST_MAX_PAGE = 500; // TMDB refuses anything past page 500

function isoDate(d) {
    return d.toISOString().slice(0, 10);
}

function dedupeById(items) {
    const seen = new Set();
    return items.filter((it) => {
        if (!it || seen.has(it.id)) return false;
        seen.add(it.id);
        return true;
    });
}

async function mapTmdbMovieListing(m, tmdbLanguage) {
    let poster = m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null;
    if (!poster) poster = await fetchFallbackPoster("movie", m.id, tmdbLanguage);
    return {
        id: m.id,
        title: m.title,
        description: m.overview,
        poster,
        backdrop: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : null,
        releaseDate: m.release_date,
        popularity: m.popularity || 0,
        rating: typeof m.vote_average === "number" && m.vote_average > 0 ? m.vote_average : null,
        votes: typeof m.vote_count === "number" ? m.vote_count : null,
        genreIds: Array.isArray(m.genre_ids) ? m.genre_ids.slice(0, 6) : [],
        isMature: !!m.adult || textContainsMatureKeyword(m.title) || textContainsMatureKeyword(m.overview)
    };
}

async function mapTmdbShowListing(s, tmdbLanguage) {
    let image = s.poster_path ? `https://image.tmdb.org/t/p/w500${s.poster_path}` : null;
    if (!image) image = await fetchFallbackPoster("tv", s.id, tmdbLanguage);
    return {
        id: s.id,
        name: s.name,
        description: s.overview,
        image,
        backdrop: s.backdrop_path ? `https://image.tmdb.org/t/p/w1280${s.backdrop_path}` : null,
        firstAirDate: s.first_air_date,
        popularity: s.popularity || 0,
        rating: typeof s.vote_average === "number" && s.vote_average > 0 ? s.vote_average : null,
        votes: typeof s.vote_count === "number" ? s.vote_count : null,
        genreIds: Array.isArray(s.genre_ids) ? s.genre_ids.slice(0, 6) : [],
        isMature: textContainsMatureKeyword(s.name) || textContainsMatureKeyword(s.overview)
    };
}

function tmdbPageInfo(data, page) {
    return {
        page,
        totalPages: Math.min(FULL_LIST_MAX_PAGE, data.total_pages || 1),
        totalResults: typeof data.total_results === "number" ? data.total_results : null
    };
}

// Every film with a cinema release in this country over the next 12
// months, most popular first. TMDB applies the date window to the
// country's own release dates; titles whose main release date is already
// past (re-releases of old films, mostly) are left out.
async function fetchUpcomingMoviesPage(countryCode, page) {
    const today = new Date();
    const yearOut = new Date(today);
    yearOut.setFullYear(yearOut.getFullYear() + 1);
    const data = await mediaProxyGetJsonPlain("tmdb", "/discover/movie", {
        region: countryCode,
        with_release_type: "2|3",
        "release_date.gte": isoDate(today),
        "release_date.lte": isoDate(yearOut),
        sort_by: "popularity.desc",
        language: "en-US",
        page: String(page)
    });
    const todayStr = isoDate(today);
    const tmdbLanguage = TMDB_LANGUAGE_BY_COUNTRY[countryCode] || "en-US";
    const results = (data.results || []).filter((m) => !m.release_date || m.release_date >= todayStr);
    const items = await Promise.all(results.map((m) => mapTmdbMovieListing(m, tmdbLanguage)));
    return { items, ...tmdbPageInfo(data, page) };
}

async function fetchNowPlayingPage(countryCode, page) {
    const data = await mediaProxyGetJsonPlain("tmdb", "/movie/now_playing", {
        region: countryCode,
        language: "en-US",
        page: String(page)
    });
    const tmdbLanguage = TMDB_LANGUAGE_BY_COUNTRY[countryCode] || "en-US";
    const items = await Promise.all((data.results || []).map((m) => mapTmdbMovieListing(m, tmdbLanguage)));
    return { items, ...tmdbPageInfo(data, page) };
}

// New Series / New Anime: shows whose first season started in the last
// ~90 days, most popular first (see get-new-tv-shows / get-new-anime).
async function fetchNewShowsPage(countryCode, page, animeOnly) {
    const today = new Date();
    const ninetyDaysAgo = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000);
    const query = {
        sort_by: "popularity.desc",
        "first_air_date.gte": isoDate(ninetyDaysAgo),
        "air_date.lte": isoDate(today),
        "vote_count.gte": "5",
        language: "en-US",
        page: String(page)
    };
    if (animeOnly) {
        query.with_genres = "16";
        query.with_origin_country = "JP";
    }
    const data = await mediaProxyGetJsonPlain("tmdb", "/discover/tv", query);
    const tmdbLanguage = TMDB_LANGUAGE_BY_COUNTRY[countryCode] || "en-US";
    let results = data.results || [];
    if (animeOnly) results = results.filter((s) => !looksLikeSequelSeason(s.name));
    const items = await Promise.all(results.map((s) => mapTmdbShowListing(s, tmdbLanguage)));
    return { items, ...tmdbPageInfo(data, page) };
}

// Everything a streaming service carries in this country (films and
// series together), most popular first.
async function fetchProviderCatalogPage(providerName, countryCode, page) {
    const [movieList, tvList] = await Promise.all([
        getWatchProvidersList("movie", countryCode),
        getWatchProvidersList("tv", countryCode)
    ]);
    const movieProvider = movieList.find((p) => p.name === providerName);
    const tvProvider = tvList.find((p) => p.name === providerName);
    if (!movieProvider && !tvProvider) return { items: [], page, totalPages: 0, totalResults: 0 };

    const discover = (mediaType, provider) => provider
        ? mediaProxyGetJsonPlain("tmdb", `/discover/${mediaType}`, {
            sort_by: "popularity.desc",
            watch_region: countryCode,
            with_watch_providers: String(provider.id),
            with_watch_monetization_types: "flatrate",
            language: "en-US",
            page: String(page)
        })
        : Promise.resolve({ results: [], total_pages: 0, total_results: 0 });

    const [movieData, tvData] = await Promise.all([discover("movie", movieProvider), discover("tv", tvProvider)]);
    const tmdbLanguage = TMDB_LANGUAGE_BY_COUNTRY[countryCode] || "en-US";
    const items = await Promise.all([
        ...(movieData.results || []).map((m) => mapProviderMovie(m, tmdbLanguage)),
        ...(tvData.results || []).map((s) => mapProviderShow(s, tmdbLanguage))
    ]);
    items.sort((a, b) => b.popularity - a.popularity);
    return {
        items,
        page,
        totalPages: Math.min(FULL_LIST_MAX_PAGE, Math.max(movieData.total_pages || 0, tvData.total_pages || 0)),
        totalResults: (movieData.total_results || 0) + (tvData.total_results || 0)
    };
}

function mapRawgUpcomingGame(g) {
    return {
        id: `rawg-${g.id}`,
        name: g.name,
        image: g.background_image || null,
        url: `https://rawg.io/games/${g.slug}`,
        releaseDate: g.released || null,
        platforms: (g.platforms || [])
            .map((p) => p.platform && p.platform.name)
            .filter(Boolean)
    };
}

// Every game with a release date in the next 12 months that RAWG knows
// about, most anticipated first.
async function fetchUpcomingGamesPage(page) {
    const PAGE_SIZE = 40;
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const yearOut = new Date(today);
    yearOut.setFullYear(yearOut.getFullYear() + 1);
    const data = await mediaProxyGetJsonPlain("rawg", "/games", {
        dates: `${isoDate(tomorrow)},${isoDate(yearOut)}`,
        ordering: "-added",
        page_size: String(PAGE_SIZE),
        page: String(page)
    });
    const items = (data.results || [])
        .filter((g) => !g.tba && (g.ratings_count || 0) < UPCOMING_GAMES_MAX_RATINGS_COUNT)
        .map(mapRawgUpcomingGame);
    const total = typeof data.count === "number" ? data.count : null;
    return {
        items,
        page,
        totalPages: total !== null ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : (data.next ? page + 1 : page),
        totalResults: total
    };
}

// itch.io lists well over a million free games, so there is no "total
// pages" to load up front; the panel keeps asking for the next page while
// the user scrolls, the same way itch.io's own site does.
async function fetchItchFreePage(page) {
    const url = page > 1
        ? `https://itch.io/games/new-and-popular/free?page=${page}`
        : "https://itch.io/games/new-and-popular/free";
    const items = await fetchItchFreeGamesFromPage(url, null);
    return { items, page, totalPages: items.length > 0 ? page + 1 : page, totalResults: null };
}

// Buy Books' Most Popular / Best Seller / New Releases rows are each
// capped at 40 -- these three back their "See all" panels the same way
// upcoming games/movies etc. do above, just against Open Library instead
// of RAWG/TMDB.
const BUY_BOOKS_PAGE_SIZE = 40;

async function fetchBuyBooksPopularPage(page) {
    const { items, totalPages, totalResults } = await booksApi.fetchOpenLibraryBooksPage("fiction", "rating", page, BUY_BOOKS_PAGE_SIZE);
    return { items, page, totalPages, totalResults };
}

async function fetchBuyBooksBestSellerPage(page) {
    const { items, totalPages, totalResults } = await booksApi.fetchOpenLibraryBooksPage("bestseller", null, page, BUY_BOOKS_PAGE_SIZE);
    return { items, page, totalPages, totalResults };
}

async function fetchBuyBooksNewReleasesPage(page) {
    const { items, totalPages } = await booksApi.fetchOpenLibraryNewReleasesPage(page, BUY_BOOKS_PAGE_SIZE);
    return { items, page, totalPages, totalResults: null };
}

// Recommended Books (My Library) -- same paginator as the other three,
// against whichever author/fallback query getLibraryRecommendationBasis()
// currently resolves to, with owned titles filtered out of every page.
async function fetchLibraryRecommendedPage(page) {
    const { query, sort, owned } = libraryRecommendationQuery();
    const { items, totalPages, totalResults } = await booksApi.fetchOpenLibraryBooksPage(query, sort, page, BUY_BOOKS_PAGE_SIZE);
    const filtered = items.filter((b) => !owned.has((b.title || "").trim().toLowerCase()));
    return { items: filtered, page, totalPages, totalResults };
}

// Manga/Comics -- same three-subsection shape as Buy Books (Most Popular /
// Best Seller / New Releases), just against subject:manga / subject:comics
// with the same cover-art filtering the old single-grid version already
// used for ALL its results (manga/comics have a much worse cover hit rate
// than general fiction -- see services/books.js), applied here to every
// subsection, not only "New Releases". Open Library has no real
// "bestseller" signal for either, so that subsection uses sort=editions
// (how many separate editions a work has -- a reasonable stand-in for
// "stayed popular/kept getting reprinted" when there's no real sales data
// to rank by).
const MANGA_FILTER = { excludeKeyword: null, requireKeywords: booksApi.openLibraryDocHasSpecificManga, minYear: 1950 };
const COMICS_FILTER = { excludeKeyword: "manga", requireKeywords: ["comic", "graphic novel"], minYear: 1930 };

async function fetchGenreSubsectionPage(subjectQuery, sort, page, filter) {
    const { items, totalPages, totalResults } = await booksApi.fetchOpenLibraryBooksWithCoversPage(
        subjectQuery, sort, page, BUY_BOOKS_PAGE_SIZE, filter.excludeKeyword, filter.requireKeywords, filter.minYear
    );
    return { items, page, totalPages, totalResults };
}

async function fetchMangaPopularPage(page) { return fetchGenreSubsectionPage("subject:manga", "rating", page, MANGA_FILTER); }
async function fetchMangaBestSellerPage(page) { return fetchGenreSubsectionPage("subject:manga", "editions", page, MANGA_FILTER); }
async function fetchMangaNewReleasesPage(page) { return fetchGenreSubsectionPage("subject:manga", "new", page, MANGA_FILTER); }
async function fetchComicsPopularPage(page) { return fetchGenreSubsectionPage("subject:comics", "rating", page, COMICS_FILTER); }
async function fetchComicsBestSellerPage(page) { return fetchGenreSubsectionPage("subject:comics", "editions", page, COMICS_FILTER); }
async function fetchComicsNewReleasesPage(page) { return fetchGenreSubsectionPage("subject:comics", "new", page, COMICS_FILTER); }

// Free classics (Project Gutenberg, most downloaded first), one page at a
// time, for "See all": Gutenberg's own catalogue, Gutendex as backup.
async function fetchClassicsPage(page) {
    const data = await gutenbergApi.books({ sort: "popular", page });
    const results = (data && Array.isArray(data.results)) ? data.results : [];
    const items = results.filter((b) => b.formats && b.formats["application/epub+zip"]).map(booksApi.mapGutenbergBook);
    const total = data && typeof data.count === "number" ? data.count : null;
    return {
        items,
        page,
        totalPages: total !== null ? Math.min(FULL_LIST_MAX_PAGE, Math.max(1, Math.ceil(total / 32))) : (data && data.next ? page + 1 : page),
        totalResults: total
    };
}

const FULL_LIST_KINDS = new Set([
    "upcoming-movies", "now-playing", "new-series", "new-anime", "provider", "upcoming-games", "itch",
    "buy-books-popular", "buy-books-bestseller", "buy-books-new-releases", "library-recommended",
    "manga-popular", "manga-bestseller", "manga-new-releases",
    "comics-popular", "comics-bestseller", "comics-new-releases", "classics"
]);

// Same set of "book" kinds as elsewhere -- these refresh weekly instead of
// daily, so their "See all" panel pages need the longer TTL too.
const BOOK_FULL_LIST_KINDS = new Set([
    "buy-books-popular", "buy-books-bestseller", "buy-books-new-releases", "library-recommended",
    "manga-popular", "manga-bestseller", "manga-new-releases",
    "comics-popular", "comics-bestseller", "comics-new-releases", "classics"
]);

// "See all" panels can page through dozens of pages of a vendor's list --
// each already-fetched (kind, scope, page) is cached for the same 24h
// window as every other list here, so reopening a panel you've already
// paged through (even after fully closing and reopening the app) serves
// what's on disk instead of re-fetching page 1 (and every page after it)
// all over again. Paging further into an already-open list only ever
// costs whatever page hasn't been seen yet, not the ones already shown.
// A failed page is deliberately never cached -- a quota hit should keep
// retrying on the next attempt, not stay stuck showing that error for a
// full day after the vendor's own limit has already lifted.
function fullListCacheFile(kind) {
    // manga lists were re-filtered in 2.0 (only real manga): fresh caches
    return /^manga-/.test(kind) ? `cache-full-list-${kind}-v2.json` : `cache-full-list-${kind}.json`;
}

function readFullListCache(kind, scope, ttlMs = LIST_REFRESH_MIN_AGE_MS) {
    const stored = loadDataCache(fullListCacheFile(kind));
    if (!stored) return null;
    if (stored.scope !== scope) return null;
    if ((Date.now() - (stored.cachedAt || 0)) >= ttlMs) return null;
    return stored;
}

function getFullListCachedPage(kind, scope, page, ttlMs = LIST_REFRESH_MIN_AGE_MS) {
    const stored = readFullListCache(kind, scope, ttlMs);
    const found = stored && stored.pages ? stored.pages[page] : undefined;
    if (found) {
        const ageMs = Date.now() - stored.cachedAt;
        const hoursLeft = Math.max(0, Math.ceil((ttlMs - ageMs) / (60 * 60 * 1000)));
        const remaining = hoursLeft >= 24 ? `${Math.ceil(hoursLeft / 24)}d` : `${hoursLeft}h`;
        console.log(`[full-list] "${kind}" page ${page}${scope ? ` (${scope})` : ""} served from cache, no request made -- refreshes again in ~${remaining}`);
    }
    return found;
}

function saveFullListCachedPage(kind, scope, page, result, ttlMs = LIST_REFRESH_MIN_AGE_MS) {
    let stored = readFullListCache(kind, scope, ttlMs);
    if (!stored) stored = { scope, cachedAt: Date.now(), pages: {} };
    stored.pages[page] = result;
    saveDataCache(fullListCacheFile(kind), stored);
}

ipcMain.handle("get-full-list", async (event, { kind, page, countryCode, providerName, platformName } = {}) => {
    if (!FULL_LIST_KINDS.has(kind)) return { items: [], page: 1, totalPages: 0, totalResults: 0, error: "Unknown list" };
    const pageNum = Math.max(1, Math.min(FULL_LIST_MAX_PAGE, parseInt(page, 10) || 1));
    const cc = typeof countryCode === "string" && /^[A-Z]{2}$/.test(countryCode) ? countryCode : "US";
    const scope = kind === "provider" ? `${cc}:${providerName || ""}` : cc;

    const ttlMs = BOOK_FULL_LIST_KINDS.has(kind) ? BOOKS_REFRESH_MIN_AGE_MS : LIST_REFRESH_MIN_AGE_MS;
    const cachedPage = getFullListCachedPage(kind, scope, pageNum, ttlMs);
    if (cachedPage) return cachedPage;

    try {
        let result = null;
        switch (kind) {
            case "upcoming-movies": result = await fetchUpcomingMoviesPage(cc, pageNum); break;
            case "now-playing": result = await fetchNowPlayingPage(cc, pageNum); break;
            case "new-series": result = await fetchNewShowsPage(cc, pageNum, false); break;
            case "new-anime": result = await fetchNewShowsPage(cc, pageNum, true); break;
            case "upcoming-games": result = await fetchUpcomingGamesPage(pageNum); break;
            case "itch": result = await fetchItchFreePage(pageNum); break;
            case "provider":
                if (typeof providerName !== "string" || providerName.length > 80) {
                    return { items: [], page: pageNum, totalPages: 0, totalResults: 0 };
                }
                result = await fetchProviderCatalogPage(providerName, cc, pageNum);
                break;
            case "buy-books-popular": result = await fetchBuyBooksPopularPage(pageNum); break;
            case "buy-books-bestseller": result = await fetchBuyBooksBestSellerPage(pageNum); break;
            case "buy-books-new-releases": result = await fetchBuyBooksNewReleasesPage(pageNum); break;
            case "library-recommended": result = await fetchLibraryRecommendedPage(pageNum); break;
            case "manga-popular": result = await fetchMangaPopularPage(pageNum); break;
            case "manga-bestseller": result = await fetchMangaBestSellerPage(pageNum); break;
            case "manga-new-releases": result = await fetchMangaNewReleasesPage(pageNum); break;
            case "comics-popular": result = await fetchComicsPopularPage(pageNum); break;
            case "comics-bestseller": result = await fetchComicsBestSellerPage(pageNum); break;
            case "comics-new-releases": result = await fetchComicsNewReleasesPage(pageNum); break;
            case "classics": result = await fetchClassicsPage(pageNum); break;
        }
        if (result) {
            saveFullListCachedPage(kind, scope, pageNum, result, ttlMs);
            return result;
        }
    } catch (err) {
        console.error(`[full-list] ${kind} page ${pageNum} failed:`, err.message || err);
        const error = err && err.quotaExceeded
            ? vendorQuotaMessage(err.vendor || kind)
            : "Couldn't load this page — try again in a moment.";
        return { items: [], page: pageNum, totalPages: pageNum, totalResults: null, error };
    }
    return { items: [], page: pageNum, totalPages: 0, totalResults: 0 };
});

// --- Game covers (portrait box art) for any game card ------------------------
// Upcoming games only come with a wide screenshot (or nothing) from RAWG,
// and plenty of other listings too. The box art is looked up by name:
//   1. Steam's own store search — its vertical "library" cover exists for
//      most games on Steam, released or still to come;
//   2. SteamGridDB (fetchOnlineCover), for everything else.
// Answers are remembered on disk: a found cover for a month, "none found"
// for three days (announced games often get their art later).
const GAME_COVERS_CACHE_FILE = "cache-game-covers.json";
const GAME_COVER_HIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const GAME_COVER_MISS_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const gameCoverInFlight = new Map();

function coverNameKey(name) {
    return String(name || "")
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[™®©]/g, "")
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function headOk(url) {
    return new Promise((resolve) => {
        try {
            const req = https.request(url, { method: "HEAD", headers: { "User-Agent": "RiftgateApp/1.0" } }, (res) => {
                res.resume();
                resolve(res.statusCode >= 200 && res.statusCode < 300 && /^image\//.test(res.headers["content-type"] || ""));
            });
            req.on("error", () => resolve(false));
            req.setTimeout(8000, () => req.destroy());
            req.end();
        } catch {
            resolve(false);
        }
    });
}

async function findSteamPortraitCover(gameName) {
    const wanted = coverNameKey(gameName);
    if (!wanted) return null;
    const data = await fetchWithRetry(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(gameName)}&cc=us&l=en`, 8000, 1);
    const items = (data && Array.isArray(data.items)) ? data.items : [];
    // Same game only: the exact name, or the name followed by more words
    // ("Crimson Desert" → "Crimson Desert Enhanced") — never a different
    // game that merely starts alike ("Grand Theft Auto VI" ≠ "… Vice City").
    const exact = items.filter((it) => coverNameKey(it.name) === wanted);
    const longer = items.filter((it) => coverNameKey(it.name).startsWith(`${wanted} `));
    for (const item of [...exact, ...longer].slice(0, 3)) {
        for (const file of ["library_600x900_2x.jpg", "library_600x900.jpg"]) {
            const url = `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${item.id}/${file}`;
            if (await headOk(url)) return url;
        }
    }
    return null;
}

ipcMain.handle("find-game-cover", async (event, gameName) => {
    if (typeof gameName !== "string" || !gameName.trim() || gameName.length > 200) return null;
    const key = coverNameKey(gameName);
    const cache = loadDataCache(GAME_COVERS_CACHE_FILE) || {};
    const cached = cache[key];
    if (cached) {
        const ttl = cached.url ? GAME_COVER_HIT_TTL_MS : GAME_COVER_MISS_TTL_MS;
        if (Date.now() - (cached.at || 0) < ttl) return cached.url || null;
    }
    if (!gameCoverInFlight.has(key)) {
        const job = (async () => {
            let url = null;
            try {
                url = await findSteamPortraitCover(gameName);
            } catch (err) {
                console.error(`[cover] Steam lookup failed for "${gameName}":`, err.message || err);
            }
            if (!url) url = await fetchOnlineCover(gameName);
            const fresh = loadDataCache(GAME_COVERS_CACHE_FILE) || {};
            fresh[key] = { url: url || null, at: Date.now() };
            // Keep the file bounded: the 3,000 most recent answers.
            const keys = Object.keys(fresh);
            if (keys.length > 3000) {
                keys.sort((a, b) => (fresh[a].at || 0) - (fresh[b].at || 0)).slice(0, keys.length - 3000).forEach((k) => delete fresh[k]);
            }
            saveDataCache(GAME_COVERS_CACHE_FILE, fresh);
            return url || null;
        })().finally(() => gameCoverInFlight.delete(key));
        gameCoverInFlight.set(key, job);
    }
    return gameCoverInFlight.get(key);
});

// --- "Star on GitHub" button: the repo's real star count --------------------
// GitHub's public API (no key; 60 requests an hour per connection), so the
// count is kept for 10 minutes, and the last one is saved on disk to show
// straight away on the next start (or offline).
const GITHUB_REPO = "Raidex81/Riftgate";
const GITHUB_STARS_CACHE_FILE = "cache-github-stars.json";
const GITHUB_STARS_TTL_MS = 10 * 60 * 1000;
let githubStarsInFlight = null;

ipcMain.handle("get-github-stars", async (event, { fresh } = {}) => {
    const cached = loadDataCache(GITHUB_STARS_CACHE_FILE);
    const cachedStars = cached && Number.isFinite(cached.stars) ? cached.stars : null;
    // "fresh" (the window came back into focus, maybe after starring)
    // still waits a minute between asks.
    const maxAge = fresh ? 60 * 1000 : GITHUB_STARS_TTL_MS;
    if (cachedStars !== null && Date.now() - (cached.savedAt || 0) < maxAge) {
        return { stars: cachedStars, url: `https://github.com/${GITHUB_REPO}` };
    }
    if (!githubStarsInFlight) {
        githubStarsInFlight = fetchWithRetry(`https://api.github.com/repos/${GITHUB_REPO}`, 8000, 1)
            .then((data) => {
                const stars = data && Number.isFinite(data.stargazers_count) ? data.stargazers_count : null;
                if (stars !== null) saveDataCache(GITHUB_STARS_CACHE_FILE, { stars, savedAt: Date.now() });
                return stars;
            })
            .catch((err) => {
                console.error("[github] star count failed:", err.message || err);
                return null;
            })
            .finally(() => { githubStarsInFlight = null; });
    }
    const stars = await githubStarsInFlight;
    return { stars: stars !== null ? stars : cachedStars, url: `https://github.com/${GITHUB_REPO}` };
});

// --- TV mode: the whole interface a size bigger ---------------------------
// Zooming the page (rather than restyling it) keeps every layout rule
// working: the page simply sees a smaller viewport and fits cards to it.
//
// Electron 40+ never fires "ready-to-show" if setZoomFactor is called on a
// window that is still hidden (electron/electron#51972) — the window then
// stayed invisible, only the tray icon showing. So the zoom is only applied
// once the window is on screen (pendingZoomFactor holds it until then), and
// only when it actually changes.
const TV_MODE_ZOOM = 1.3;
let pendingZoomFactor = null;
function applyZoomFactor(factor) {
    if (typeof factor !== "number" || !Number.isFinite(factor)) return;
    if (!win || win.isDestroyed()) return;
    if (!win.isVisible()) {
        pendingZoomFactor = factor;
        return;
    }
    pendingZoomFactor = null;
    if (Math.abs(win.webContents.getZoomFactor() - factor) > 0.001) win.webContents.setZoomFactor(factor);
}
ipcMain.handle("set-tv-mode", (event, on) => {
    if (!win || win.isDestroyed()) return false;
    applyZoomFactor(on === true ? TV_MODE_ZOOM : 1);
    return true;
});

// --- Cinemas near the chosen city: engine/cinemas.js ------------------------------
require("./engine/cinemas").register(ipcMain);

// --- "NEW" section: upcoming movies, new TV shows, upcoming games ---------

ipcMain.handle("get-upcoming-movies", async (event, countryCode) => withDailyRefreshArray("upcoming-movies", "cache-upcoming-movies.json", async () => {
    try {
        // The row shows the most popular upcoming films (first 2 pages of
        // the same list "See all" pages through). TMDB's own /movie/upcoming
        // only covers the next ~3 weeks, which for smaller countries
        // (Portugal: 12 films) was far from everything actually coming.
        const items = [];
        for (let page = 1; page <= 2; page++) {
            const result = await fetchUpcomingMoviesPage(countryCode, page);
            items.push(...result.items);
            if (page >= result.totalPages) break;
        }
        return dedupeById(items);
    } catch (err) {
        console.error("[new] upcoming movies fetch failed:", err.message || err);
        return [];
    }
}, countryCode || "US"));

ipcMain.handle("get-new-tv-shows", async (event, countryCode) => withDailyRefreshArray("new-tv-shows", "cache-new-tv-shows.json", async () => {
    try {
        // "air_date.lte: today" only ever excluded shows that haven't
        // aired yet — it never had a LOWER bound, so sorting the entire
        // rest of TMDB's catalog by popularity.desc surfaced whatever's
        // most popular all-time (Breaking Bad, Game of Thrones, ...),
        // not anything actually new. first_air_date.gte adds that lower
        // bound: only shows whose first season started within the last
        // ~90 days (long enough to cover a full weekly-release season)
        // are eligible at all, so "New Series" only ever shows what its
        // name says, most popular among those first.
        const today = new Date();
        const ninetyDaysAgo = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000);
        const data = await mediaProxyGetJsonPlain("tmdb", "/discover/tv", {
            sort_by: "popularity.desc",
            "first_air_date.gte": ninetyDaysAgo.toISOString().slice(0, 10),
            "air_date.lte": today.toISOString().slice(0, 10),
            "vote_count.gte": "5",
            language: "en-US",
            page: "1"
        });

        // Same reasoning as the movie listings above: this comes back in
        // English regardless of the show's own country, so a show without
        // an English-tagged poster used to get no cover at all — a
        // targeted per-show fallback fixes that without touching the
        // (reliably-translated) English titles/descriptions.
        const tmdbLanguage = TMDB_LANGUAGE_BY_COUNTRY[countryCode] || "en-US";
        const mapped = await Promise.all((data.results || []).map(async (s) => {
            let image = s.poster_path ? `https://image.tmdb.org/t/p/w500${s.poster_path}` : null;
            if (!image) {
                image = await fetchFallbackPoster("tv", s.id, tmdbLanguage);
            }
            return {
                id: s.id,
                name: s.name,
                description: s.overview,
                image,
                backdrop: s.backdrop_path ? `https://image.tmdb.org/t/p/w1280${s.backdrop_path}` : null,
                firstAirDate: s.first_air_date,
                rating: typeof s.vote_average === "number" && s.vote_average > 0 ? s.vote_average : null,
                votes: typeof s.vote_count === "number" ? s.vote_count : null,
                genreIds: Array.isArray(s.genre_ids) ? s.genre_ids.slice(0, 6) : [],
                isMature: textContainsMatureKeyword(s.name) || textContainsMatureKeyword(s.overview)
            };
        }));

        return mapped;
    } catch (err) {
        console.error("[new] new TV shows fetch failed:", err.message || err);
        return [];
    }
}, countryCode || "US"));

// Anime is very often catalogued on TMDB as a brand-new show entry per
// SEASON (its own id, its own "first_air_date" set to when that season
// started airing) rather than as one show with multiple seasons the way
// Western TV almost always is -- so the first_air_date.gte filter below,
// which correctly keeps get-new-tv-shows above to real new shows, lets a
// returning anime's new season right back in too, since as far as TMDB's
// data is concerned it genuinely is a "new" entry. There's no reliable
// flag for this, so this catches it the same way a person would: by the
// title itself almost always saying "Season 2", "3rd Season", "Part 2",
// "Final Season", trailing " II"/" III", etc. for a continuing show.
const SEQUEL_SEASON_NAME_PATTERNS = [
    /\bseasons?\s*\d+\b/i,
    /\b\d+(st|nd|rd|th)\s*season\b/i,
    /\bfinal\s*season\b/i,
    /\bpart\s*\d+\b/i,
    /\bcour\s*\d+\b/i,
    /\b(ii|iii|iv|v|vi|vii)$/i
];

function looksLikeSequelSeason(name) {
    if (!name) return false;
    return SEQUEL_SEASON_NAME_PATTERNS.some((pattern) => pattern.test(name));
}

// TMDB has no dedicated "this is anime" flag -- Animation (genre 16) +
// origin country Japan is the standard proxy every app built on TMDB
// uses for this, since virtually everything that combination returns
// genuinely is anime, and it needs no extra API beyond what
// get-new-tv-shows above already uses. Same 90-day "actually new" window
// and popularity ordering as that handler, just scoped further.
ipcMain.handle("get-new-anime", async (event, countryCode) => withDailyRefreshArray("new-anime", "cache-new-anime.json", async () => {
    try {
        const today = new Date();
        const ninetyDaysAgo = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000);
        const data = await mediaProxyGetJsonPlain("tmdb", "/discover/tv", {
            sort_by: "popularity.desc",
            "first_air_date.gte": ninetyDaysAgo.toISOString().slice(0, 10),
            "air_date.lte": today.toISOString().slice(0, 10),
            "vote_count.gte": "5",
            with_genres: "16",
            with_origin_country: "JP",
            language: "en-US",
            page: "1"
        });


        const tmdbLanguage = TMDB_LANGUAGE_BY_COUNTRY[countryCode] || "en-US";
        const genuinelyNew = (data.results || []).filter((s) => !looksLikeSequelSeason(s.name));
        const mapped = await Promise.all(genuinelyNew.map(async (s) => {
            let image = s.poster_path ? `https://image.tmdb.org/t/p/w500${s.poster_path}` : null;
            if (!image) {
                image = await fetchFallbackPoster("tv", s.id, tmdbLanguage);
            }
            return {
                id: s.id,
                name: s.name,
                description: s.overview,
                image,
                backdrop: s.backdrop_path ? `https://image.tmdb.org/t/p/w1280${s.backdrop_path}` : null,
                firstAirDate: s.first_air_date,
                rating: typeof s.vote_average === "number" && s.vote_average > 0 ? s.vote_average : null,
                votes: typeof s.vote_count === "number" ? s.vote_count : null,
                genreIds: Array.isArray(s.genre_ids) ? s.genre_ids.slice(0, 6) : [],
                isMature: textContainsMatureKeyword(s.name) || textContainsMatureKeyword(s.overview)
            };
        }));

        return mapped;
    } catch (err) {
        console.error("[new] new anime fetch failed:", err.message || err);
        return [];
    }
}, countryCode || "US"));

ipcMain.handle("get-tv-show-trailer", async (event, tmdbId) => {
    try {
        const data = await mediaProxyGetJsonPlain("tmdb", `/tv/${tmdbId}/videos`, {});
        return pickBestYoutubeTrailer(data.results);
    } catch (err) {
        console.error("[new] TV trailer fetch failed:", err.message || err);
        return null;
    }
});

// Used to source Steam's own "coming_soon" bucket, but that's only ever
// PC games sold on Steam, and only whatever Valve's storefront happens
// to be featuring that day — not necessarily what's actually most
// anticipated. RAWG aggregates across every platform, and ordering by
// "added" (how many RAWG users have put a game on their own list) is the
// closest free equivalent to "what people are talking about most" —
// covering both the "any platform" and "most talked about" parts of
// what this list is supposed to show.
// Once a game's own release date arrives it stops matching the "still
// upcoming" date filter below and would otherwise just vanish from the
// list the instant that happens — instead it stays visible for a short
// grace window after release, and gets backfilled with a newly-anticipated
// game once that window closes, via a small persisted cache of whatever
// was shown last time (see below).
const UPCOMING_GAMES_TARGET_COUNT = 24;
const UPCOMING_GAMES_GRACE_MS = 14 * 24 * 60 * 60 * 1000; // 2 weeks
// A genuinely unreleased game cannot have accumulated meaningful player
// ratings yet — anything at or above this is almost certainly already out
// in reality, regardless of what RAWG's own "released" field claims.
const UPCOMING_GAMES_MAX_RATINGS_COUNT = 10;

// Called once when renderer.js notices the app version just changed (see
// checkForUpdatePopup) — clears the one New-tab cache that survives
// restarts, so an update's users see a genuinely fresh Upcoming Games list
// built under the new logic instead of carrying forward whatever was
// cached under the previous version.
ipcMain.handle("clear-new-section-cache", async () => {
    try {
        const cachePath = path.join(app.getPath("userData"), "cache-upcoming-games-recent.json");
        if (fs.existsSync(cachePath)) fs.unlinkSync(cachePath);
        return { success: true };
    } catch (err) {
        console.error("[new] clear-new-section-cache failed:", err.message || err);
        return { success: false };
    }
});

ipcMain.handle("get-upcoming-games", async () => withDailyRefresh("upcoming-games", "cache-upcoming-games-recent.json", async () => {
    try {
        const today = new Date();
        // "Upcoming" means strictly after today — a game releasing today
        // no longer belongs in "new releases coming up," it belongs in the
        // just-released grace period below instead.
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);
        const sixMonthsOut = new Date(today);
        sixMonthsOut.setMonth(sixMonthsOut.getMonth() + 6);
        const fmt = (d) => d.toISOString().slice(0, 10);

        // A few extra beyond the target count, so there's still enough left
        // over to backfill with after excluding anything already carried
        // forward from the grace list below.
        const data = await mediaProxyGetJsonPlain("rawg", "/games", {
            dates: `${fmt(tomorrow)},${fmt(sixMonthsOut)}`,
            ordering: "-added",
            page_size: String(UPCOMING_GAMES_TARGET_COUNT + 10)
        });

        const freshUpcoming = (data.results || [])
            .filter((g) => !g.tba && (g.ratings_count || 0) < UPCOMING_GAMES_MAX_RATINGS_COUNT)
            .map((g) => ({
                id: `rawg-${g.id}`,
                name: g.name,
                image: g.background_image || null,
                url: `https://rawg.io/games/${g.slug}`,
                releaseDate: g.released || null,
                platforms: (g.platforms || [])
                    .map((p) => p.platform && p.platform.name)
                    .filter(Boolean)
            }));

        // Carry forward anything shown last time that has since released
        // but is still within its 2-week grace window.
        const previous = loadDataCache("cache-upcoming-games-recent.json") || [];
        const graced = previous.filter((g) => {
            if (!g.releaseDate) return false;
            const msSinceRelease = today - new Date(g.releaseDate);
            return msSinceRelease > 0 && msSinceRelease <= UPCOMING_GAMES_GRACE_MS;
        });

        // Graced entries fill their slots first, then freshly-fetched
        // upcoming games top the list back up to the target count — this
        // is the "add another awaited game" backfill once a graced game's
        // window finally closes and drops off.
        const gracedIds = new Set(graced.map((g) => g.id));
        const combined = [...graced];
        for (const g of freshUpcoming) {
            if (combined.length >= UPCOMING_GAMES_TARGET_COUNT) break;
            if (gracedIds.has(g.id)) continue;
            combined.push(g);
        }

        saveDataCache("cache-upcoming-games-recent.json", combined);
        return { success: true, games: combined };
    } catch (err) {
        console.error("[new] upcoming games fetch failed:", err.message || err);
        const error = err && err.quotaExceeded
            ? vendorQuotaMessage(err.vendor || "rawg")
            : "Couldn't reach RAWG right now -- check your connection and try again.";
        return { success: false, games: [], error, quotaExceeded: !!(err && err.quotaExceeded) };
    }
}, "games"));

// Fetches richer per-game detail (full description, platforms, minimum PC
// specs) for the New tab's Upcoming Games hover-detail window. Kept as a
// separate, on-demand call rather than folded into the 24-game listing
// above, since RAWG only returns this level of detail from its single-game
// endpoint, and fetching it for all 24 up front would be slow and mostly
// wasted on games the user never hovers.
ipcMain.handle("get-upcoming-game-details", async (event, rawgId) => {
    try {
        // rawgId arrives as "rawg-12345" (see get-upcoming-games above) —
        // strip the prefix back to the bare numeric RAWG id the detail
        // endpoint expects.
        const numericId = String(rawgId).replace(/^rawg-/, "");
        const g = await mediaProxyGetJsonPlain("rawg", `/games/${numericId}`);

        const platformNames = (g.platforms || [])
            .map((p) => p.platform && p.platform.name)
            .filter(Boolean);

        const pcEntry = (g.platforms || []).find(
            (p) => p.platform && p.platform.name === "PC" && p.requirements && p.requirements.minimum
        );

        // RAWG's requirements text comes back as an HTML-ish blob
        // ("Minimum:<br>OS: ...<br>CPU: ..."). This is third-party API
        // content, so it's stripped down to plain text with line breaks
        // here rather than ever being passed to innerHTML in the renderer.
        const stripHtml = (s) =>
            (s || "")
                .replace(/<br\s*\/?>/gi, "\n")
                .replace(/<[^>]+>/g, "")
                .trim();

        // Related games — this game's own primary genre, queried against
        // RAWG's main game list and ranked by popularity, rather than
        // RAWG's "suggested-games" endpoint (which is based on player
        // behavior data that barely exists yet for an unreleased title —
        // that's why it so often came back empty here). Genre data is
        // present even for brand-new/unannounced games, so this works far
        // more consistently, and "same genre" is a more literal match for
        // what "related" means in this row anyway. Its own try/catch means
        // a failure here never breaks the description/specs above.
        let related = [];
        try {
            const primaryGenreSlug = g.genres && g.genres[0] && g.genres[0].slug;
            if (primaryGenreSlug) {
                const genreGames = await mediaProxyGetJsonPlain("rawg", "/games", {
                    genres: primaryGenreSlug,
                    ordering: "-added",
                    page_size: "13"
                });
                related = (genreGames.results || [])
                    .filter((sg) => String(sg.id) !== String(numericId))
                    .slice(0, 12)
                    .map((sg) => ({
                        id: `rawg-${sg.id}`,
                        name: sg.name,
                        image: sg.background_image || null,
                        url: `https://rawg.io/games/${sg.slug}`,
                        releaseDate: sg.released || null
                    }));
            }
        } catch (relErr) {
            console.error("[new] related games fetch failed:", relErr.message || relErr);
        }

        return {
            description: stripHtml(g.description_raw || g.description || ""),
            platforms: platformNames,
            minSpecs: pcEntry ? stripHtml(pcEntry.requirements.minimum) : null,
            related
        };
    } catch (err) {
        console.error("[new] upcoming game details fetch failed:", err.message || err);
        return { description: "", platforms: [], minSpecs: null, related: [] };
    }
});

ipcMain.handle("select-exe", async () => {
    const result = await dialog.showOpenDialog(win, {
        properties: ["openFile"],
        filters: [
            { name: "Applications", extensions: [process.platform === "darwin" ? "app" : "exe"] }
        ]
    });

    if (result.canceled) return null;

    return result.filePaths[0];
});

// --- Sections that live in engine/ ---------------------------------------------
// Each one registers its own IPC handlers and timers. What one needs from
// another section is passed in here, so every link between sections is
// written down in this one place (scripts/check-deps.js keeps it that way).
require("./engine/install-watch").register({ findMissingGames: () => r2FindMissingGames() });
require("./engine/alerts").register(ipcMain, {
    usdRate: (currency) => fetchUsdToTargetRate(currency),
    currencyFor: (country) => CURRENCY_BY_COUNTRY[country],
    iconPath: () => resolveIconPath("icon.ico"),
    latestEpisodes: () => r2LatestEpisodes()
});
require("./engine/pictures").register(ipcMain);
// Friends (what they play, watch and read) and votes on suggestions, on Riftgate's server
require("./engine/social").register(ipcMain);
require("./engine/usage").register(ipcMain);
require("./engine/store-links").register(ipcMain); // free games open in Steam / the Epic launcher when installed
require("./engine/achievements").register(ipcMain, { steamApi: (p, query) => mediaProxyGetJsonPlain("steam", p, query) });
// News of your Steam games, this season's anime, free audiobooks (public sources, no key)
require("./engine/content").register(ipcMain);
// Back up and restore everything that is yours, and keep a copy in a folder you choose
// Your games' save files (the Ludusavi manifest), carried by backups
const gameSaves = require("./engine/game-saves");
gameSaves.register(ipcMain);
require("./engine/backup").register(ipcMain, { saves: { collect: () => gameSaves.collect(), placeOnThisPc: (zipPath, games) => gameSaves.placeOnThisPc(zipPath, games) } });
// A game's details: buy now or wait (and PC Game Pass), and will it run on this PC
require("./engine/prices").register(ipcMain, { usdRate: (currency) => fetchUsdToTargetRate(currency), currencyFor: (country) => CURRENCY_BY_COUNTRY[country] });
require("./engine/pc-check").register(ipcMain);
require("./engine/game-guides").register(ipcMain);
// the Watch page: the most watched videos from game, film, TV and book channels (free YouTube feeds, no quota)
require("./engine/videos").register(ipcMain);
// a game's companion that's an app of its own (the Dune Companion): installed? open it
require("./engine/companions").register(ipcMain);
// Admins: new suggestions (the Suggestions button blinks, and a notification)
require("./engine/suggestions").register(ipcMain, { iconPath: () => resolveIconPath("icon.ico") });
// Your history from Letterboxd, Goodreads, IMDb and MyAnimeList exports, and your Steam wishlist
require("./engine/imports").register(ipcMain, { tmdb: (p, query) => mediaProxyGetJsonPlain("tmdb", p, query) });

// Launcher links the importers actually produce. Anything else with "://" is refused.
const ALLOWED_LAUNCH_URI_SCHEMES = ["steam:"];

function isInLibrary(targetPath) {
    try {
        const games = JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"));
        return Array.isArray(games) && games.some((g) => g && g.path === targetPath);
    } catch (err) {
        return false;
    }
}

ipcMain.handle("launch-app", async (event, exePath) => {
    // Only things the user has in their library can be launched, and link-style
    // entries only for known game launchers.
    if (typeof exePath !== "string" || !exePath || !isInLibrary(exePath)) {
        return { started: false, error: "not_in_library" };
    }
    if (exePath.includes("://")) {
        let scheme = "";
        try { scheme = new URL(exePath).protocol.toLowerCase(); } catch (err) { /* malformed */ }
        if (!ALLOWED_LAUNCH_URI_SCHEMES.includes(scheme)) {
            return { started: false, error: "unsupported_link" };
        }
    }

    if (runningProcesses.has(exePath)) {
        return { started: true, alreadyRunning: true, launches: null };
    }

    // Steam-imported entries use a steam:// protocol URI rather than a real
    // file path (Steam manifests don't reliably expose the actual game exe).
    // Those need shell.openExternal, and there's no sensible image name to
    // poll for "Running" state, so we skip that tracking for these.
    const isProtocolLaunch = exePath.includes("://");
    const startTime = Date.now();

    if (isProtocolLaunch) {
        shell.openExternal(exePath);
    } else {

        const imageName = await platform.getLaunchImageName(exePath);

        platform.spawnApp(exePath, (error) => {
            if (error) {
                console.error(error);
            }
        });

        runningProcesses.set(exePath, { startTime });

        // Give the process a moment to actually appear in the process list
        // before we start polling, and require a few consecutive "not found"
        // results before declaring it exited — avoids a false "stopped" blip
        // right at startup or from a single missed poll.
        let missCount = 0;

        setTimeout(() => {

            const pollInterval = setInterval(async () => {

                if (!runningProcesses.has(exePath)) {
                    clearInterval(pollInterval);
                    return;
                }

                const stillRunning = await platform.isProcessRunning(imageName);

                if (stillRunning) {
                    missCount = 0;
                    return;
                }

                missCount++;

                if (missCount >= 2) {
                    clearInterval(pollInterval);
                    runningProcesses.delete(exePath);

                    const sessionSeconds = Math.round((Date.now() - startTime) / 1000);
                    let totalPlaytimeSeconds = null;

                    try {
                        if (fs.existsSync(GAMES_FILE)) {
                            const games = JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"));
                            const g = games.find((game) => game.path === exePath);

                            if (g) {
                                g.playtimeSeconds = (g.playtimeSeconds || 0) + sessionSeconds;
                                totalPlaytimeSeconds = g.playtimeSeconds;
                                fs.writeFileSync(GAMES_FILE, JSON.stringify(games, null, 2));
                            }
                        }
                    } catch (err) {
                        console.error("[launch] failed to update playtime:", err.message || err);
                    }

                    if (win && !win.isDestroyed()) {
                        win.webContents.send("app-exited", { path: exePath, playtimeSeconds: totalPlaytimeSeconds });
                    }
                }

            }, 3000);

        }, 2500);
    }

    // Bump the launch counter and lastPlayed timestamp (best-effort, doesn't
    // block the launch itself)
    let newCount = null;

    try {
        if (fs.existsSync(GAMES_FILE)) {
            const games = JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"));
            const g = games.find((game) => game.path === exePath);

            if (g) {
                g.launches = (g.launches || 0) + 1;
                g.lastPlayed = startTime;
                newCount = g.launches;
                fs.writeFileSync(GAMES_FILE, JSON.stringify(games, null, 2));
            }
        }
    } catch (err) {
        console.error("[launch] failed to update launch count:", err.message || err);
    }

    return { started: true, alreadyRunning: false, launches: newCount };
});

ipcMain.handle("get-file-icon", async (event, exePath) => {
    try {
        if (!exePath || !fs.existsSync(exePath)) return null;
        const icon = await app.getFileIcon(exePath, { size: "large" });
        if (!icon || icon.isEmpty()) return null;
        return icon.toDataURL();
    } catch (err) {
        return null;
    }
});

ipcMain.handle("find-cover", async (event, gameName) => {

    if (!fs.existsSync(COVERS_FOLDER)) {
        return "covers/default.jpg";
    }

    const files = fs.readdirSync(COVERS_FOLDER);

    const normalizedName =
        gameName
            .toLowerCase()
            .replace(".exe", "")
            .trim();

    for (const file of files) {

        const fileName =
            path.parse(file)
                .name
                .toLowerCase();

        if (fileName === normalizedName) {
            return `covers/${file}`;
        }
    }

    return "covers/default.jpg";
});

// Builds a handful of alternative search terms to try when the exact name
// doesn't turn up anything — strips trailing edition/version markers, tries
// just the first word (often the franchise name), and a plain acronym.
function generateNameVariants(name) {
    const variants = [name];

    const stripped = name
        .replace(/\s+(\d+|[IVXLCDM]{2,}|HD|Remastered|Remake|Definitive Edition|Deluxe Edition|Game of the Year Edition|GOTY|Enhanced Edition)\s*$/i, "")
        .trim();

    if (stripped && stripped !== name) variants.push(stripped);

    const words = name.split(/\s+/).filter(Boolean);

    if (words.length > 1) {
        variants.push(words[0]);

        const acronym = words.map((w) => w[0]).join("").toUpperCase();
        if (acronym.length >= 2) variants.push(acronym);
    }

    return [...new Set(variants)];
}

async function searchSteamGridDb(term) {
    const searchResult = await mediaProxyGetJson(
        "steamgriddb",
        `/search/autocomplete/${encodeURIComponent(term)}`,
        {}
    );

    if (!searchResult.success || !searchResult.data || searchResult.data.length === 0) {
        return null;
    }

    return searchResult.data[0];
}

// generateNameVariants' "just the first word" fallback is a reasonable
// guess for a real game ("Diablo IV" -> "Diablo"), but for a Store bundle/
// collection listing ("Daedalic - Gigantic Bundle") that first word is
// often just a publisher name, and SteamGridDB's autocomplete will still
// happily return SOME unrelated game for it -- which then gets accepted
// as this title's "vertical replacement" and shown instead, wrong picture
// and all. This checks the match SteamGridDB actually returned against
// the real, full title (never the variant that found it) and rejects one
// that shares no real words with it, rather than trust any hit at all.
function isPlausibleSteamGridMatch(searchName, matchName) {
    if (!matchName) return false;
    const normalize = (s) => (s || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2);
    const searchWords = normalize(searchName);
    if (searchWords.length === 0) return true;
    const matchWords = new Set(normalize(matchName));
    return searchWords.some((w) => matchWords.has(w));
}

ipcMain.handle("fetch-online-cover", (event, gameName) => fetchOnlineCover(gameName));

// A found cover is already cached forever, as an actual saved file (see
// fetchOnlineCover's own cache check below) -- but a title with genuinely
// no cover art anywhere on SteamGridDB had no memory of that at all
// before this, so every render of that same title (across every session)
// re-ran the full search again for nothing. Same 3-day TTL as
// find-game-cover's own miss cache above, for the same reason: short
// enough that a title that gets real art added later is picked up again
// within a few days, long enough that repeat renders in the meantime
// don't re-search.
const ONLINE_COVER_MISS_CACHE_FILE = "cache-online-cover-misses.json";
const ONLINE_COVER_MISS_TTL_MS = 3 * 24 * 60 * 60 * 1000;

function isOnlineCoverMissCached(key) {
    const misses = loadDataCache(ONLINE_COVER_MISS_CACHE_FILE) || {};
    const at = misses[key];
    return typeof at === "number" && (Date.now() - at) < ONLINE_COVER_MISS_TTL_MS;
}

function recordOnlineCoverMiss(key) {
    const misses = loadDataCache(ONLINE_COVER_MISS_CACHE_FILE) || {};
    misses[key] = Date.now();
    // Keep this bounded the same way find-game-cover's own cache does --
    // the 5,000 most recent misses, oldest dropped first.
    const keys = Object.keys(misses);
    if (keys.length > 5000) {
        keys.sort((a, b) => misses[a] - misses[b]).slice(0, keys.length - 5000).forEach((k) => delete misses[k]);
    }
    saveDataCache(ONLINE_COVER_MISS_CACHE_FILE, misses);
}

async function fetchOnlineCover(gameName) {

    // Skip the network round trip for a title already fetched before --
    // this now runs far more often than just the Installed library's
    // manual "Add cover"/scan flows (every landscape cover across the app
    // tries this once, see watchForLandscapeCover in renderer.js), so
    // re-hitting SteamGridDB for the same title on every render would
    // burn API quota for nothing.
    const missKey = safeFileName(gameName).toLowerCase();
    try {
        if (fs.existsSync(COVERS_FOLDER)) {
            const baseName = safeFileName(gameName);
            const cached = fs.readdirSync(COVERS_FOLDER).find((f) => f.startsWith(`${baseName}.`));
            if (cached) {
                console.log(`[cover] Using cached cover for "${gameName}": ${cached}`);
                return `covers/${cached}`;
            }
        }
    } catch (err) {
        // Fall through to a fresh online lookup if the cache check itself
        // fails for any reason.
    }

    if (isOnlineCoverMissCached(missKey)) {
        return null;
    }

    console.log(`[cover] Looking up "${gameName}" on SteamGridDB...`);

    try {
        const variants = generateNameVariants(gameName);
        let match = null;

        for (const variant of variants) {
            console.log(`[cover] Trying "${variant}"...`);
            const candidate = await searchSteamGridDb(variant);
            if (!candidate) continue;

            if (!isPlausibleSteamGridMatch(gameName, candidate.name)) {
                console.log(`[cover] Rejecting implausible match via "${variant}": ${candidate.name} (id ${candidate.id}) doesn't share a word with "${gameName}"`);
                continue;
            }

            match = candidate;
            console.log(`[cover] Match found via "${variant}": ${match.name} (id ${match.id})`);
            break;
        }

        if (!match) {
            console.log(`[cover] No plausible match for "${gameName}" after trying: ${variants.join(", ")}`);
            recordOnlineCoverMiss(missKey);
            return null;
        }

        const gameId = match.id;

        const gridsResult = await mediaProxyGetJson(
            "steamgriddb",
            `/grids/game/${gameId}`,
            { dimensions: "600x900" }
        );

        if (!gridsResult.success || !gridsResult.data || gridsResult.data.length === 0) {
            console.log(`[cover] No grid images found for game id ${gameId}.`);
            recordOnlineCoverMiss(missKey);
            return null;
        }

        const imageUrl = gridsResult.data[0].url;
        console.log(`[cover] Downloading: ${imageUrl}`);
        const ext = path.extname(imageUrl).split("?")[0] || ".jpg";

        if (!fs.existsSync(COVERS_FOLDER)) {
            fs.mkdirSync(COVERS_FOLDER);
        }

        const fileName = `${safeFileName(gameName)}${ext}`;
        const destPath = path.join(COVERS_FOLDER, fileName);

        await downloadImage(imageUrl, destPath);

        console.log(`[cover] Saved to ${destPath}`);

        return `covers/${fileName}`;

    } catch (err) {
        console.error("[cover] fetch-online-cover failed:", err.message || err);
        return null;
    }
}

ipcMain.handle("select-cover-image", async (event, gameName) => {

    const result = await dialog.showOpenDialog(win, {
        title: "Choose a cover image",
        properties: ["openFile"],
        filters: [
            { name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }
        ]
    });

    if (result.canceled || result.filePaths.length === 0) {
        return null;
    }

    const chosenPath = result.filePaths[0];
    const ext = path.extname(chosenPath);

    if (!fs.existsSync(COVERS_FOLDER)) {
        fs.mkdirSync(COVERS_FOLDER);
    }

    const fileName = `${safeFileName(gameName)}${ext}`;
    const destPath = path.join(COVERS_FOLDER, fileName);

    fs.copyFileSync(chosenPath, destPath);

    const relativePath = `covers/${fileName}`;

    const overrides = readOverrides();
    const key = normalizeOverrideName(gameName);
    overrides[key] = { ...(overrides[key] || {}), image: relativePath };
    fs.writeFileSync(OVERRIDES_FILE, JSON.stringify(overrides, null, 2));

    return relativePath;
});

ipcMain.handle("fetch-description", async (event, gameName, kind) => {
    if (typeof gameName !== "string" || !gameName.trim() || gameName.length > 200) return null;
    const lookupKind = kind === "show" ? "show" : "item";

    console.log(`[desc] Looking up description for "${gameName}" (${lookupKind})...`);

    try {
        let text = await findWikipediaDescription(gameName, lookupKind);

        if (text) {
            console.log(`[desc] Found description for "${gameName}".`);
            return text;
        }

        // Shows are already looked up by their real title (from TVMaze);
        // the name resolver below is SteamGridDB, which only knows games.
        if (lookupKind === "show") return null;

        console.log(`[desc] No direct match for "${gameName}", trying to resolve full name...`);

        const canonicalName = await resolveCanonicalName(gameName);

        if (!canonicalName || canonicalName.toLowerCase() === gameName.toLowerCase()) {
            console.log(`[desc] Could not resolve a fuller name for "${gameName}".`);
            return null;
        }

        console.log(`[desc] Resolved "${gameName}" -> "${canonicalName}", retrying...`);

        text = await findWikipediaDescription(canonicalName, lookupKind);

        if (text) {
            console.log(`[desc] Found description for "${gameName}" via "${canonicalName}".`);
        } else {
            console.log(`[desc] Still no description found for "${canonicalName}".`);
        }

        return text;

    } catch (err) {
        console.error("[desc] fetch-description failed:", err.message || err);
        return null;
    }
});

// Steam's own appdetails endpoint exposes each game's official trailer(s)
// directly by numeric appid -- no search/relevance guessing involved,
// unlike the YouTube fallback below. Tried first whenever a Store deal has
// a resolvable Steam appid (see fetch-trailer), since a text search can
// occasionally return an unrelated video for a short/generic title (e.g.
// a one-word game name matching something else entirely) while this
// cannot -- it's either that exact app's trailer or nothing.
async function fetchSteamOfficialTrailerUrl(appId) {
    try {
        const data = await httpsGetJsonPlain(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us&l=english&filters=movies`, 10000);
        const entry = data && data[appId];
        const movies = entry && entry.success && entry.data && Array.isArray(entry.data.movies) ? entry.data.movies : [];
        if (movies.length === 0) return null;

        const movie = movies.find((m) => m.highlight) || movies[0];
        const url = (movie.mp4 && (movie.mp4.max || movie.mp4["480"])) || (movie.webm && (movie.webm.max || movie.webm["480"])) || null;
        return url || null;
    } catch (err) {
        console.error(`[trailer] Steam official trailer fetch failed for appid ${appId}:`, err.message || err);
        return null;
    }
}

// Most Free Games entries come from a giveaway source (GamerPower,
// itch.io, GOG, a curated DRM-Free listing) that has no official trailer
// of its own to offer -- so fetch-trailer falls back to guessing from a
// YouTube text search, which is unreliable for a short/generic title
// ("Leaper" is a real word before it's ever a game name, and there can
// genuinely be more than one product that goes by it). Many of these
// giveaway titles are ALSO, separately, for sale on Steam under the exact
// same name even though this particular deal isn't the Steam one -- and
// Steam's own official trailer (fetchSteamOfficialTrailerUrl) is
// deterministic, not a guess. This resolves a Steam appid purely by exact
// normalized name match against Steam's own store search, so it's only
// ever used when the match is unambiguous; anything less than an exact
// match falls through to the YouTube search below rather than risk
// borrowing a different, similarly-named game's trailer.
async function resolveSteamAppIdByExactName(name) {
    try {
        const term = (name || "").trim();
        if (!term) return null;

        const data = await httpsGetJsonPlain(
            `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&cc=us&l=english`,
            8000
        );
        const items = data && Array.isArray(data.items) ? data.items : [];
        const target = normalizeGameName(term);
        const match = items.find((item) => normalizeGameName(item.name) === target);
        return match ? String(match.id) : null;
    } catch (err) {
        console.error(`[trailer] Steam appid resolution by name failed for "${name}":`, err.message || err);
        return null;
    }
}

// See resolveSteamAppIdByExactName's comment just above for the general
// "don't borrow a different game's trailer" philosophy -- this is the
// same idea applied to CheapShark's OWN cross-reference instead of a
// text search. Used by fetchCheapSharkDeals/fetchCheapSharkFreeGames
// below to sanity-check d.steamAppID before trusting it for anything
// (cover art, and — via fetch-trailer's steamAppId short-circuit —
// the trailer itself), since that field is CheapShark's own crowdsourced
// guess at which Steam listing a deal corresponds to, not something
// Steam itself confirms. filters=basic keeps this cheap (just a name),
// since a cross-reference check has no need for the fuller payload
// fetchSteamOfficialTrailerUrl's filters=movies fetches.
async function verifySteamAppIdMatchesName(appId, expectedName) {
    try {
        const data = await httpsGetJsonPlain(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us&l=english&filters=basic`, 8000);
        const entry = data && data[appId];
        const actualName = entry && entry.success && entry.data && entry.data.name;
        if (!actualName) return false;

        const actual = normalizeGameName(actualName);
        const expected = normalizeGameName(expectedName);
        if (!actual || !expected) return false;
        return actual === expected || actual.startsWith(expected) || expected.startsWith(actual);
    } catch (err) {
        console.error(`[store] Steam appid verification failed for appid ${appId}:`, err.message || err);
        return false; // unverifiable -- don't trust a mapping that couldn't be confirmed
    }
}

ipcMain.handle("fetch-trailer", async (event, gameName, type, description, cacheKey, steamAppId) => {

    // Permanent cache — Installed Games and My Shows already persist their
    // trailer in games.json/watchlist.json, but Free Games and Upcoming
    // Games have no per-item store of their own, so they re-fetched (and
    // re-spent YouTube quota) on every single hover, every session. This
    // cache key lets those two reuse a result forever once found.
    let cache = {};
    if (cacheKey) {
        try {
            cache = JSON.parse(fs.readFileSync(TRAILER_CACHE_FILE, "utf8"));
        } catch (err) {
            cache = {};
        }
        if (cache[cacheKey]) {
            console.log(`[trailer] Using cached trailer for "${gameName}" (no API call spent).`);
            return cache[cacheKey];
        }
    }

    console.log(`[trailer] Looking up trailer for "${gameName}" (type: ${type || "game"})...`);

    // trailers someone said were wrong for this title ("Not this game's trailer"), never picked again
    const wrong = new Set(cacheKey && Array.isArray(cache[`__wrong:${cacheKey}`]) ? cache[`__wrong:${cacheKey}`] : []);

    if (steamAppId && /^\d+$/.test(String(steamAppId))) {
        const steamTrailerUrl = await fetchSteamOfficialTrailerUrl(steamAppId);
        if (steamTrailerUrl && !wrong.has(steamTrailerUrl)) {
            console.log(`[trailer] Using Steam's own official trailer for "${gameName}" (appid ${steamAppId}) -- no YouTube search needed.`);
            if (cacheKey) {
                cache[cacheKey] = steamTrailerUrl;
                fs.writeFileSync(TRAILER_CACHE_FILE, JSON.stringify(cache, null, 2));
            }
            return steamTrailerUrl;
        }
        console.log(`[trailer] Steam has no official trailer for appid ${steamAppId}, falling back to YouTube search.`);
    }

    if (!steamAppId) {
        const resolvedAppId = await resolveSteamAppIdByExactName(gameName);
        if (resolvedAppId) {
            const steamTrailerUrl = await fetchSteamOfficialTrailerUrl(resolvedAppId);
            if (steamTrailerUrl && !wrong.has(steamTrailerUrl)) {
                console.log(`[trailer] Resolved "${gameName}" to Steam appid ${resolvedAppId} by exact name match -- using its official trailer instead of a YouTube guess.`);
                if (cacheKey) {
                    cache[cacheKey] = steamTrailerUrl;
                    fs.writeFileSync(TRAILER_CACHE_FILE, JSON.stringify(cache, null, 2));
                }
                return steamTrailerUrl;
            }
            console.log(`[trailer] Resolved "${gameName}" to Steam appid ${resolvedAppId} but it has no official trailer, falling back to YouTube search.`);
        }
    }

    // Biases the search toward the right kind of result, so a show/app/game
    // that happens to share a name with something else doesn't pull in the
    // wrong trailer.
    const TYPE_QUALIFIERS = {
        game: "video game official trailer",
        vr: "VR game official trailer",
        app: "app official trailer",
        other: "official trailer",
        show: "TV series official trailer"
    };

    // YouTube lets search results be scoped to the uploader's own declared
    // category, on top of matching query text — so a game search doesn't
    // even consider a video filed under Sports or Howto & Style, no matter
    // how well its title happens to match. Only applied to categories with
    // one clearly-correct YouTube category: Gaming (20) for games/VR, and
    // Entertainment (24) for the TV-show fallback (only ever used when
    // TMDB's own curated show lookup already came up empty). Apps/"other"
    // are left unrestricted — general software marketing videos land under
    // too many inconsistent categories on YouTube to safely narrow to one.
    const TYPE_CATEGORY_IDS = {
        game: "20",
        vr: "20",
        show: "24"
    };

    let quotaExceeded = false;

    async function youtubeSearch(query, orderByViews, categoryId) {
        // videoEmbeddable: only videos their owner lets play inside other
        // apps; any other one shows YouTube's "Video unavailable" in the player
        // (five results cost the same as one: the first that fits is taken, not just the first)
        const params = { part: "snippet", maxResults: "5", type: "video", videoEmbeddable: "true", q: query };
        if (orderByViews) params.order = "viewCount";
        if (categoryId) params.videoCategoryId = categoryId;

        const result = await mediaProxyGetJson("youtube", "/search", params);

        // YouTube returns a normal 200-shaped JSON body even for quota
        // errors — {"error": {"code": 403, ...}} — so this has to be
        // checked explicitly, or a quota problem silently looks identical
        // to "no trailer found" with no way to tell the difference.
        if (result.error) {
            if (result.error.code === 403) quotaExceeded = true;
            console.error(`[trailer] YouTube API error (${result.error.code}): ${result.error.message}`);
            return null;
        }

        if (!result.items || result.items.length === 0) return null;
        return result.items.map((item) => ({ videoId: (item.id && item.id.videoId) || null, title: (item.snippet && item.snippet.title) || "" }))
            .filter((r) => r.videoId && !wrong.has(r.videoId));
    }

    // YouTube's search endpoint has no real relevance guarantee for a
    // query it doesn't have great matches for — an obscure or unreleased
    // title with no trailer actually uploaded yet can come back with
    // result #1 being something completely unrelated that just happens to
    // rank for that query (a real observed case: an upcoming game with no
    // trailer yet returned an unrelated "how X works" explainer video).
    // Since every attempt above blindly trusted whatever came back first,
    // this checks that the result's own title actually mentions the thing
    // being searched for before accepting it — cheap, no extra API calls,
    // and it turns a wrong trailer into "no trailer found" instead, which
    // is far less confusing than playing something unrelated.
    const STOPWORDS = new Set([
        "the", "and", "for", "with", "from", "official", "trailer", "game",
        "edition", "ultimate", "deluxe", "remastered", "remake", "reboot", "series",
        // platforms in a title ("… (Oculus Quest)") say nothing about which game it is
        "oculus", "quest", "steamvr", "vive", "xbox", "playstation", "windows"
    ]);

    function significantWords(name) {
        return (name || "")
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, " ")
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
    }

    function resultLooksRelevant(names, title) {
        const titleLower = (title || "").toLowerCase();
        return names.filter(Boolean).some((name) => {
            const words = significantWords(name);
            // A name with nothing meaningful left after stripping
            // stopwords (very short/generic titles) can't be checked
            // this way -- don't block on it rather than reject everything.
            if (words.length === 0) return true;
            // \b...\b, not a plain substring check -- "black" has to
            // match as its own word, never as a fragment buried inside a
            // longer one. A real observed miss: "The Black Within"'s
            // search came back with "Blackwood - Official Game Overview
            // Trailer" (a completely different game) and the old
            // titleLower.includes("black") happily accepted it, since
            // "black" IS a substring of "blackwood". significantWords()
            // already strips each word down to plain [a-z0-9] before this
            // runs, so no regex-escaping is needed to build the pattern
            // from it.
            // and not just any one word: its first word, or at least half
            // of them ("GrooVR Air Drumming" isn't any video that says "air")
            const has = (w) => new RegExp(`\\b${w}\\b`).test(titleLower);
            // (two words at least: "TADC Connection" isn't any video that says "connection")
            const n = words.filter(has).length;
            return has(words[0]) || (n >= 2 && n >= Math.ceil(words.length / 2));
        });
    }

    try {
        const canonicalName = await resolveCanonicalName(gameName);
        const typePhrase = TYPE_QUALIFIERS[type] || TYPE_QUALIFIERS.game;
        const categoryId = TYPE_CATEGORY_IDS[type] || null;

        // Layered fallback — each step is a little less strict than the
        // last, so a generic or ambiguous name still ends up with SOMETHING
        // related rather than nothing, while still preferring an official
        // trailer whenever one can be found. These run ONE AT A TIME and
        // stop as soon as something is found — running all of them in
        // parallel used to make trailers appear a bit faster, but it also
        // multiplied API quota usage by up to 5x on every single lookup,
        // which burns through YouTube's small daily quota far too fast and
        // makes trailers stop working for the rest of the day. A cache hit
        // above avoids most repeat cost anyway, so this only matters for
        // genuinely new titles. The category restriction (where one
        // applies to this type) stays on through every attempt, including
        // the last, most-relaxed one — a missing trailer is far less
        // confusing than the wrong one playing, so this never trades
        // correctness for a better hit rate.
        const attempts = [];

        if (canonicalName && canonicalName !== gameName) {
            attempts.push({ query: `${canonicalName} ${typePhrase}`, views: false, label: "canonical+official" });
        }
        attempts.push({ query: `${gameName} ${typePhrase}`, views: false, label: "raw+official" });

        // A distinguishing word from the description helps disambiguate a
        // generic or very short name (e.g. a one-word indie game title)
        // that alone might match something completely unrelated.
        if (description) {
            const keyword = description.split(/\s+/).find((w) => w.length > 5) || "";
            if (keyword) {
                attempts.push({ query: `${gameName} ${keyword} trailer`, views: false, label: "description-assisted" });
            }
        }

        attempts.push({ query: `${gameName} trailer`, views: false, label: "plain-relevance" });
        attempts.push({ query: `${gameName} trailer`, views: true, label: "plain-most-watched" });

        let foundId = null;
        const relevanceNames = [gameName, canonicalName];

        for (const attempt of attempts) {
            if (quotaExceeded) break;
            const results = await youtubeSearch(attempt.query, attempt.views, categoryId);
            if (!results || !results.length) continue;
            const result = results.find((r) => resultLooksRelevant(relevanceNames, r.title));
            if (!result) {
                console.log(`[trailer] Rejected unrelated results for "${gameName}" via ${attempt.label}: "${results[0].title}"`);
                continue;
            }

            console.log(`[trailer] Found trailer for "${gameName}" via ${attempt.label}: ${result.videoId}`);
            foundId = result.videoId;
            break;
        }

        if (quotaExceeded) {
            console.error("[trailer] YouTube daily quota appears to be exhausted — trailers will stop appearing until it resets.");
        }

        if (foundId && cacheKey) {
            cache[cacheKey] = foundId;
            fs.writeFileSync(TRAILER_CACHE_FILE, JSON.stringify(cache, null, 2));
        }

        if (!foundId) {
            console.log(`[trailer] No trailer found for "${gameName}" after all fallbacks.`);
        }

        return foundId;

    } catch (err) {
        console.error("[trailer] fetch-trailer failed:", err.message || err);
        return null;
    }
});

// "Not this game's trailer": forget it for this title, and never pick it for
// it again (the next look skips it and takes the next one that fits)
ipcMain.handle("r2-trailer-wrong", async (event, cacheKey, value) => {
    if (typeof cacheKey !== "string" || !cacheKey || typeof value !== "string" || !value || value.length > 600) return false;
    let cache = {};
    try { cache = JSON.parse(fs.readFileSync(TRAILER_CACHE_FILE, "utf8")); } catch (err) { cache = {}; }
    const list = Array.isArray(cache[`__wrong:${cacheKey}`]) ? cache[`__wrong:${cacheKey}`] : [];
    if (!list.includes(value)) list.push(value);
    cache[`__wrong:${cacheKey}`] = list.slice(-10);
    if (cache[cacheKey] === value) delete cache[cacheKey];
    fs.writeFileSync(TRAILER_CACHE_FILE, JSON.stringify(cache, null, 2));
    console.log(`[trailer] "${cacheKey}": ${value} marked as the wrong trailer.`);
    return true;
});

// Lets the UI manually clear a stuck "Running" state (some launchers hand
// off to a differently-named process, which our by-image-name polling
// can't always follow) — without this, a stale entry would block the next
// real launch attempt.
ipcMain.handle("force-stop-tracking", async (event, exePath) => {
    runningProcesses.delete(exePath);
    return true;
});

ipcMain.handle("update-game", async (event, updatedFields) => {

    if (!fs.existsSync(GAMES_FILE)) {
        return false;
    }

    try {
        const games = JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"));

        const index = games.findIndex(g => g.path === updatedFields.path);

        if (index === -1) {
            return false;
        }

        games[index] = { ...games[index], ...updatedFields };

        // A field explicitly set to null means "clear this" (e.g. force a
        // trailer to be re-fetched next time) rather than "store null" —
        // delete it entirely so it reads back as genuinely absent.
        Object.keys(updatedFields).forEach((key) => {
            if (updatedFields[key] === null) {
                delete games[index][key];
            }
        });

        fs.writeFileSync(
            GAMES_FILE,
            JSON.stringify(games, null, 2)
        );

        return true;
    } catch (err) {
        console.error("[update-game] failed:", err.message || err);
        return false;
    }
});

ipcMain.handle("save-game", async (event, game) => {

    let games = [];

    if (fs.existsSync(GAMES_FILE)) {
        games = JSON.parse(
            fs.readFileSync(
                GAMES_FILE,
                "utf8"
            )
        );
    }

    const exists =
        games.find(
            g => g.path === game.path
        );

    if (!exists) {

        game.addedAt = Date.now();

        games.push(game);

        fs.writeFileSync(
            GAMES_FILE,
            JSON.stringify(
                games,
                null,
                2
            )
        );
    }

    return true;
});

ipcMain.handle("load-games", async () => {

    if (!fs.existsSync(GAMES_FILE)) {
        return [];
    }

    return JSON.parse(
        fs.readFileSync(
            GAMES_FILE,
            "utf8"
        )
    );
});

// --- eBook library (EPUB/PDF) ----------------------------------------------

ipcMain.handle("select-ebook-file", async () => {
    const result = await dialog.showOpenDialog(win, {
        title: "Add eBooks",
        properties: ["openFile", "multiSelections"],
        filters: [
            { name: "eBooks", extensions: ["epub", "pdf"] }
        ]
    });

    if (result.canceled) return [];
    return result.filePaths;
});

// Reads an EPUB's own metadata (it's just a zip file containing XML) to
// get a real title/author and cover image, instead of relying on the
// filename. Falls back gracefully — a malformed or unusual EPUB just
// ends up with placeholder info rather than crashing anything.

// Pulls one attribute's value out of a tag string regardless of where it
// appears among the tag's other attributes — real-world EPUBs don't
// follow a consistent attribute order, so a regex anchored to a specific
// order (e.g. always expecting id="..." before href="...") silently
// fails on a large share of actual files.
function extractAttr(tagString, attrName) {
    const match = tagString.match(new RegExp(`${attrName}\\s*=\\s*"([^"]*)"`, "i"));
    return match ? match[1] : null;
}

// Looks up a file inside the zip using the exact path first, then falls
// back to a URL-decoded version (hrefs are often percent-encoded, e.g.
// "cover%20image.jpg" for a file actually named "cover image.jpg") and
// finally a case-insensitive match — real EPUBs are inconsistent enough
// about this that a single exact lookup misses a meaningful share of them.
function readZipEntryFuzzy(zip, dir, href) {
    const candidates = [href, decodeURIComponent(href)];
    for (const candidate of candidates) {
        try {
            return zip.readFile(path.posix.join(dir, candidate));
        } catch (err) {
            // try the next candidate
        }
    }

    const targetName = decodeURIComponent(href).toLowerCase();
    const entry = zip.getEntries().find((e) => e.entryName.toLowerCase().endsWith(targetName.split("/").pop()));
    if (entry) {
        try {
            return zip.readFile(entry);
        } catch (err) {
            return null;
        }
    }

    return null;
}

// Writes exactly what's happening for a specific book that still has no
// description after extraction — whether a <dc:description> tag exists
// in its OPF at all, and if so, a raw snippet of it, so the real cause
// can be diagnosed from actual data rather than guessed at again.
function logDescriptionDiagnostic(entry) {
    const logPath = path.join(app.getPath("userData"), "description-diagnostic-log.txt");
    try {
        const zip = new AdmZip(entry.path);
        const containerXml = zip.readAsText("META-INF/container.xml");
        const opfPathMatch = containerXml.match(/full-path="([^"]+)"/);

        if (!opfPathMatch) {
            fs.appendFileSync(logPath, `\n=== ${entry.title} ===\nCould not find the OPF file (container.xml may be malformed).\n`);
            return;
        }

        const opfXml = zip.readAsText(opfPathMatch[1]);
        const hasDescTag = /<dc:description/i.test(opfXml);
        let snippet = "No <dc:description> tag exists anywhere in this book's OPF file — it genuinely has no description in its metadata.";

        if (hasDescTag) {
            const idx = opfXml.search(/<dc:description/i);
            snippet = opfXml.substring(idx, idx + 500);
        }

        fs.appendFileSync(logPath, `\n=== ${entry.title} ===\nHas <dc:description> tag: ${hasDescTag}\n${snippet}\n`);
    } catch (err) {
        try {
            fs.appendFileSync(logPath, `\n=== ${entry.title} ===\nCouldn't even open the file to check: ${err.message}\n`);
        } catch (e) {
            // give up silently — this is a diagnostic aid, not a critical path
        }
    }
}

function extractEpubMetadata(filePath) {
    try {
        const zip = new AdmZip(filePath);

        const containerXml = zip.readAsText("META-INF/container.xml");
        const opfPathMatch = containerXml.match(/full-path="([^"]+)"/);
        if (!opfPathMatch) return { title: null, author: null, coverBuffer: null };

        const opfPath = opfPathMatch[1];
        const opfXml = zip.readAsText(opfPath);
        const opfDir = path.dirname(opfPath);

        const titleMatch = opfXml.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i);
        const authorMatch = opfXml.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i);

        // The naive [^<]+ version only matched a description with zero
        // nested tags — but real-world EPUB descriptions very commonly
        // include HTML formatting (paragraph breaks, italics, etc.) or
        // are wrapped in a CDATA block, and either one made the whole
        // match fail outright rather than just losing the formatting.
        // [\s\S]*? matches any content (including nested tags/newlines)
        // up to the real closing tag, then CDATA and any remaining HTML
        // tags get stripped out afterward to leave clean plain text.
        const descriptionTagMatch = opfXml.match(/<dc:description[^>]*>([\s\S]*?)<\/dc:description>/i);
        let extractedDescription = null;
        if (descriptionTagMatch) {
            let raw = descriptionTagMatch[1];
            const cdataMatch = raw.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
            if (cdataMatch) raw = cdataMatch[1];
            raw = raw.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
            raw = raw.replace(/\s+/g, " ").trim();
            extractedDescription = raw || null;
        }

        // Pull every <item .../> tag out of the manifest individually, so
        // each one's attributes can be read independently of their order
        // in the source markup.
        const itemTags = opfXml.match(/<item\b[^>]*\/?>/gi) || [];

        let coverHref = null;

        // EPUB3: the cover is marked directly on its manifest item via
        // properties="cover-image" — no indirection needed. This is the
        // modern, increasingly common case and wasn't handled before.
        for (const tag of itemTags) {
            const properties = extractAttr(tag, "properties");
            if (properties && properties.split(/\s+/).includes("cover-image")) {
                coverHref = extractAttr(tag, "href");
                break;
            }
        }

        // EPUB2 fallback: <meta name="cover" content="some-id"/> pointing
        // at a manifest item's id, which then has the real filename.
        if (!coverHref) {
            const metaTags = opfXml.match(/<meta\b[^>]*\/?>/gi) || [];
            let coverId = null;
            for (const tag of metaTags) {
                if ((extractAttr(tag, "name") || "").toLowerCase() === "cover") {
                    coverId = extractAttr(tag, "content");
                    break;
                }
            }
            if (coverId) {
                for (const tag of itemTags) {
                    if (extractAttr(tag, "id") === coverId) {
                        coverHref = extractAttr(tag, "href");
                        break;
                    }
                }
            }
        }

        // Last-resort fallback: some EPUBs skip both conventions above
        // but still name their cover file obviously (cover.jpg etc.) —
        // worth trying before giving up on a cover entirely.
        if (!coverHref) {
            for (const tag of itemTags) {
                const href = extractAttr(tag, "href") || "";
                if (/cover.*\.(jpe?g|png|gif)$/i.test(href)) {
                    coverHref = href;
                    break;
                }
            }
        }

        let coverBuffer = null;
        if (coverHref) {
            coverBuffer = readZipEntryFuzzy(zip, opfDir, coverHref);

            // Some EPUBs mark an XHTML "cover page" as the cover instead
            // of the image itself — if what was found isn't actually an
            // image, treat it as HTML and pull the real image reference
            // out of it instead.
            if (coverBuffer && /\.(x?html?)$/i.test(coverHref)) {
                const pageHtml = coverBuffer.toString("utf8");
                const imgMatch = pageHtml.match(/<img[^>]+src=["']([^"']+)["']/i)
                    || pageHtml.match(/<image[^>]+(?:xlink:href|href)=["']([^"']+)["']/i);
                if (imgMatch) {
                    const imageDir = path.posix.dirname(path.posix.join(opfDir, coverHref));
                    coverBuffer = readZipEntryFuzzy(zip, imageDir, imgMatch[1]) || coverBuffer;
                }
            }
        }

        return {
            title: titleMatch ? titleMatch[1].trim() : null,
            author: authorMatch ? authorMatch[1].trim() : null,
            description: extractedDescription,
            coverBuffer
        };
    } catch (err) {
        console.error("[ebooks] EPUB metadata extraction failed:", err.message || err);
        return { title: null, author: null, coverBuffer: null };
    }
}

// PDFs aren't a zip archive, but many still have a simple, uncompressed
// /Title field readable via a direct text scan — no full PDF parser
// needed for just this. Doesn't work for every PDF (compressed metadata
// streams, encryption), but degrades safely to "no title found".
function extractPdfTitle(filePath) {
    try {
        const buffer = fs.readFileSync(filePath);
        const text = buffer.toString("latin1", 0, Math.min(buffer.length, 200000));
        const titleMatch = text.match(/\/Title\s*\(([^)]+)\)/);
        if (!titleMatch) return null;
        return titleMatch[1].replace(/\\(.)/g, "$1").trim() || null;
    } catch (err) {
        return null;
    }
}

// PDFs never had cover support at all before — every one silently fell
// back to the placeholder regardless of the actual file. This is a
// lightweight heuristic rather than a real PDF renderer: it scans the
// raw bytes for the first embedded JPEG large enough to plausibly be a
// real cover (skipping small decorative/font images), which works for
// a meaningful share of real-world PDF ebooks without needing a full
// PDF-parsing dependency.
function extractPdfCoverImage(filePath) {
    try {
        const buffer = fs.readFileSync(filePath);
        const soiMarker = Buffer.from([0xff, 0xd8, 0xff]);
        const eoiMarker = Buffer.from([0xff, 0xd9]);

        let searchFrom = 0;
        while (true) {
            const startIndex = buffer.indexOf(soiMarker, searchFrom);
            if (startIndex === -1) return null;

            const endIndex = buffer.indexOf(eoiMarker, startIndex);
            if (endIndex === -1) return null;

            const candidate = buffer.slice(startIndex, endIndex + 2);
            if (candidate.length > 8000) {
                return candidate;
            }

            searchFrom = endIndex + 2;
        }
    } catch (err) {
        return null;
    }
}

ipcMain.handle("get-ebook-metadata", async (event, filePath) => {
    const ext = path.extname(filePath).toLowerCase();

    if (ext === ".epub") {
        const meta = extractEpubMetadata(filePath);
        let coverPath = null;

        if (meta.coverBuffer) {
            try {
                if (!fs.existsSync(COVERS_FOLDER)) fs.mkdirSync(COVERS_FOLDER, { recursive: true });
                const coverFileName = `ebook-${crypto.randomUUID()}.jpg`;
                const destPath = path.join(COVERS_FOLDER, coverFileName);
                fs.writeFileSync(destPath, meta.coverBuffer);
                // Relative to the local server's root (see startLocalServer)
                // — an absolute filesystem path won't resolve as an <img
                // src> the way this app serves covers.
                coverPath = `covers/${coverFileName}`;
            } catch (err) {
                coverPath = null;
            }
        }

        return { title: meta.title, author: meta.author, description: meta.description, coverPath };
    }

    if (ext === ".pdf") {
        let coverPath = null;
        const coverBuffer = extractPdfCoverImage(filePath);
        if (coverBuffer) {
            try {
                if (!fs.existsSync(COVERS_FOLDER)) fs.mkdirSync(COVERS_FOLDER, { recursive: true });
                const coverFileName = `ebook-${crypto.randomUUID()}.jpg`;
                fs.writeFileSync(path.join(COVERS_FOLDER, coverFileName), coverBuffer);
                coverPath = `covers/${coverFileName}`;
            } catch (err) {
                coverPath = null;
            }
        }
        return { title: extractPdfTitle(filePath), author: null, coverPath };
    }

    return { title: null, author: null, coverPath: null };
});

// --- Reading Room drop folder ------------------------------------------
// A real folder the user can drop EPUB/PDF files into directly from
// Explorer — watched continuously so anything dropped there gets added
// to the library automatically, without needing to open Riftgate first.

let dropzoneWatcher = null;

function startDropzoneWatcher() {
    if (dropzoneWatcher || !EBOOKS_DROPZONE_FOLDER) return;

    try {
        dropzoneWatcher = fs.watch(EBOOKS_DROPZONE_FOLDER, { persistent: true }, (eventType, fileName) => {
            if (!fileName) return;
            const ext = path.extname(fileName).toLowerCase();
            if (ext !== ".epub" && ext !== ".pdf") return;

            const fullPath = path.join(EBOOKS_DROPZONE_FOLDER, fileName);

            // Debounce briefly — file-copy operations often fire multiple
            // "change" events while the file is still being written, so
            // this waits for it to settle before treating it as ready.
            setTimeout(() => {
                if (!fs.existsSync(fullPath)) return;
                if (win && !win.isDestroyed()) {
                    win.webContents.send("dropzone-file-detected", fullPath);
                }
            }, 800);
        });
    } catch (err) {
        console.error("[reading-room] dropzone watcher failed to start:", err.message || err);
    }
}

ipcMain.handle("open-dropzone-folder", async () => {
    shell.openPath(EBOOKS_DROPZONE_FOLDER);
    return true;
});

ipcMain.handle("get-ebooks", async () => {
    if (!fs.existsSync(EBOOKS_FILE)) return [];
    try {
        const ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));

        // Reset the diagnostic log at the start of each pass, so it only
        // ever reflects the most recent run rather than accumulating
        // across every app launch.
        try {
            fs.writeFileSync(path.join(app.getPath("userData"), "description-diagnostic-log.txt"), "");
        } catch (err) {
            // non-critical — diagnostics just won't reset this run
        }

        // Self-heals any entry stuck with a broken cover from before the
        // relative-path fix (or the earlier EPUB2-only parser missing
        // it entirely) — re-extracts on the fly so existing libraries
        // repair themselves automatically, without needing the book
        // removed and re-added.
        let changed = false;
        for (const entry of ebooks) {
            const hasValidCover = entry.cover && entry.cover.startsWith("covers/");
            const needsDescription = !entry.description;
            const needsEpubMeta = (!hasValidCover || needsDescription) && entry.format === "epub" && fs.existsSync(entry.path);

            if (needsEpubMeta) {
                const meta = extractEpubMetadata(entry.path);

                if (!hasValidCover && meta.coverBuffer) {
                    try {
                        if (!fs.existsSync(COVERS_FOLDER)) fs.mkdirSync(COVERS_FOLDER, { recursive: true });
                        const coverFileName = `ebook-${crypto.randomUUID()}.jpg`;
                        fs.writeFileSync(path.join(COVERS_FOLDER, coverFileName), meta.coverBuffer);
                        entry.cover = `covers/${coverFileName}`;
                        changed = true;
                    } catch (err) {
                        // leave as-is — will retry again next load
                    }
                }

                if (!entry.title && meta.title) {
                    entry.title = meta.title;
                    changed = true;
                }
                if (!entry.author && meta.author) {
                    entry.author = meta.author;
                    changed = true;
                }
                if (needsDescription) {
                    if (meta.description) {
                        entry.description = meta.description;
                        changed = true;
                    } else {
                        // Diagnostic logging for whatever's still failing —
                        // I can't run this app or test against real files
                        // myself, so this writes exactly what's happening
                        // for each affected book to a plain log file, so
                        // the actual cause can be identified from real
                        // data instead of another guess.
                        logDescriptionDiagnostic(entry);
                    }
                }
            } else if (!hasValidCover && entry.format === "pdf" && fs.existsSync(entry.path)) {
                const coverBuffer = extractPdfCoverImage(entry.path);
                if (coverBuffer) {
                    try {
                        if (!fs.existsSync(COVERS_FOLDER)) fs.mkdirSync(COVERS_FOLDER, { recursive: true });
                        const coverFileName = `ebook-${crypto.randomUUID()}.jpg`;
                        fs.writeFileSync(path.join(COVERS_FOLDER, coverFileName), coverBuffer);
                        entry.cover = `covers/${coverFileName}`;
                        changed = true;
                    } catch (err) {
                        // leave as-is — will retry again next load
                    }
                }
            }
        }

        if (changed) {
            fs.writeFileSync(EBOOKS_FILE, JSON.stringify(ebooks, null, 2));
        }

        return ebooks;
    } catch (err) {
        return [];
    }
});

// --- Online cover for library books with none of their own ---------------
// A book whose file has no embedded cover (common for PDFs and some EPUBs)
// gets its real published cover looked up online: Open Library first,
// then Google Books. Only covers that genuinely belong to that title are
// used -- there's no fan-art source for books (SteamGridDB is games-only,
// and would happily match "Harry Potter" to a game). A title with no cover
// anywhere is looked up again at most once a week.
const EBOOK_COVER_RETRY_MS = 7 * 24 * 60 * 60 * 1000;

function cleanBookTitleForSearch(title) {
    return String(title || "")
        .replace(/\.(epub|pdf)$/i, "")
        .replace(/\((?:z-lib|zlibrary|libgen|oceanofpdf|epub)[^)]*\)/gi, "")
        .replace(/[_]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 150);
}

async function findOnlineBookCoverUrl(title, author) {
    const cleanTitle = cleanBookTitleForSearch(title);
    if (!cleanTitle) return null;
    const cleanAuthor = String(author || "").trim().slice(0, 100);

    try {
        const params = new URLSearchParams({ title: cleanTitle, limit: "5", fields: "cover_i,title,author_name" });
        if (cleanAuthor) params.set("author", cleanAuthor);
        const data = await fetchWithRetry(`https://openlibrary.org/search.json?${params.toString()}`, 10000, 2);
        const doc = data && Array.isArray(data.docs) ? data.docs.find((d) => d && d.cover_i) : null;
        if (doc) return `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`;
    } catch (err) {
        console.error("[ebook-cover] Open Library lookup failed:", err.message || err);
    }

    // the backup: Apple Books (no key, no shared quota; Google Books' free
    // quota ran out for everyone, so it isn't asked any more)
    try {
        const cover = await appleBooks.coverFor(cleanTitle, cleanAuthor);
        if (cover) return cover;
    } catch (err) {
        console.error("[ebook-cover] Apple Books lookup failed:", err.message || err);
    }

    return null;
}

ipcMain.handle("find-ebook-cover", async (event, bookPath) => {
    if (typeof bookPath !== "string" || !fs.existsSync(EBOOKS_FILE)) return null;
    let ebooks;
    try {
        ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
    } catch (err) {
        return null;
    }
    const entry = ebooks.find((b) => b && typeof b.path === "string" && b.path.toLowerCase() === bookPath.toLowerCase());
    if (!entry) return null;
    if (entry.cover && entry.cover.startsWith("covers/") && !entry.cover.endsWith("no-cover-book.jpg")) return entry.cover;
    if (entry.coverLookupAt && Date.now() - entry.coverLookupAt < EBOOK_COVER_RETRY_MS) return null;

    let found = null;
    try {
        const url = await findOnlineBookCoverUrl(entry.title || path.basename(entry.path), entry.author);
        if (url) {
            const buffer = await fetchBufferFollowingRedirects(url);
            // Open Library answers "no cover" with a tiny placeholder
            // unless ?default=false; anything this small isn't a real cover.
            if (buffer && buffer.length > 2000) {
                if (!fs.existsSync(COVERS_FOLDER)) fs.mkdirSync(COVERS_FOLDER, { recursive: true });
                const coverFileName = `ebook-${crypto.randomUUID()}.jpg`;
                fs.writeFileSync(path.join(COVERS_FOLDER, coverFileName), buffer);
                found = `covers/${coverFileName}`;
            }
        }
    } catch (err) {
        console.error("[ebook-cover] couldn't fetch a cover for", entry.title || entry.path, "-", err.message || err);
    }

    // Re-read before writing, in case the library changed meanwhile.
    try {
        const latest = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
        const target = latest.find((b) => b && typeof b.path === "string" && b.path.toLowerCase() === bookPath.toLowerCase());
        if (target) {
            if (found) {
                target.cover = found;
                delete target.coverLookupAt;
            } else {
                target.coverLookupAt = Date.now();
            }
            fs.writeFileSync(EBOOKS_FILE, JSON.stringify(latest, null, 2));
        }
    } catch (err) {
        // non-critical -- it'll just be looked up again next time
    }

    if (found) console.log(`[ebook-cover] Found an online cover for "${entry.title || path.basename(entry.path)}".`);
    return found;
});

ipcMain.handle("save-ebook", async (event, ebook) => {
    let ebooks = [];
    if (fs.existsSync(EBOOKS_FILE)) {
        try {
            ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
        } catch (err) {
            ebooks = [];
        }
    }

    const exists = ebooks.find((b) => b.path.toLowerCase() === ebook.path.toLowerCase());
    if (exists) return { success: false, duplicate: true };

    ebook.addedAt = Date.now();
    ebook.lastOpenedAt = null;
    ebooks.push(ebook);
    fs.writeFileSync(EBOOKS_FILE, JSON.stringify(ebooks, null, 2));
    return { success: true };
});

// My Library is backed by the dropzone folder as its single source of
// truth — any book added via drag-and-drop or the + button gets copied
// in here (if it isn't already), so "My Library" always matches exactly
// what's physically in that folder, however it got there.
function copyIntoDropzone(sourcePath) {
    const ext = path.extname(sourcePath);
    let fileName = path.basename(sourcePath);
    let destPath = path.join(EBOOKS_DROPZONE_FOLDER, fileName);

    // Already living in the dropzone — nothing to copy.
    if (path.resolve(sourcePath).toLowerCase() === path.resolve(destPath).toLowerCase()) {
        return sourcePath;
    }

    let counter = 1;
    const baseName = path.basename(fileName, ext);
    while (fs.existsSync(destPath)) {
        fileName = `${baseName} (${counter})${ext}`;
        destPath = path.join(EBOOKS_DROPZONE_FOLDER, fileName);
        counter++;
    }

    fs.copyFileSync(sourcePath, destPath);
    return destPath;
}

ipcMain.handle("add-ebook-to-library", async (event, sourcePath) => {
    try {
        const destPath = copyIntoDropzone(sourcePath);
        return { success: true, path: destPath };
    } catch (err) {
        console.error("[reading-room] copy into dropzone failed:", err.message || err);
        return { success: false, error: "Couldn't add this file — try again." };
    }
});

// Full sync of the dropzone folder against the tracked library — catches
// anything dropped in via Explorer while Riftgate wasn't running, which
// the live fs.watch() alone would miss.
ipcMain.handle("scan-dropzone-folder", async () => {
    if (!EBOOKS_DROPZONE_FOLDER || !fs.existsSync(EBOOKS_DROPZONE_FOLDER)) return [];

    let ebooks = [];
    if (fs.existsSync(EBOOKS_FILE)) {
        try {
            ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
        } catch (err) {
            ebooks = [];
        }
    }

    const trackedPaths = new Set(ebooks.map((b) => b.path.toLowerCase()));

    let filesOnDisk;
    try {
        filesOnDisk = fs.readdirSync(EBOOKS_DROPZONE_FOLDER);
    } catch (err) {
        return [];
    }

    const untracked = filesOnDisk
        .filter((f) => [".epub", ".pdf"].includes(path.extname(f).toLowerCase()))
        .map((f) => path.join(EBOOKS_DROPZONE_FOLDER, f))
        .filter((fullPath) => !trackedPaths.has(fullPath.toLowerCase()));

    return untracked;
});

ipcMain.handle("mark-ebook-opened", async (event, ebookPath) => {
    if (!fs.existsSync(EBOOKS_FILE)) return true;
    try {
        const ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
        const entry = ebooks.find((b) => b.path === ebookPath);
        if (entry) {
            entry.lastOpenedAt = Date.now();
            fs.writeFileSync(EBOOKS_FILE, JSON.stringify(ebooks, null, 2));
        }
        return true;
    } catch (err) {
        return false;
    }
});

ipcMain.handle("toggle-ebook-favorite", async (event, ebookPath) => {
    if (!fs.existsSync(EBOOKS_FILE)) return { success: false };
    try {
        const ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
        const entry = ebooks.find((b) => b.path === ebookPath);
        if (!entry) return { success: false };
        entry.favorite = !entry.favorite;
        fs.writeFileSync(EBOOKS_FILE, JSON.stringify(ebooks, null, 2));
        return { success: true, favorite: entry.favorite };
    } catch (err) {
        return { success: false };
    }
});

// Lets the user manually pick their own cover image from disk for any
// book — mirrors the equivalent feature already available for games,
// used here as a direct workaround for books where no cover could be
// found automatically (Open Library and Gutenberg don't have art for
// every title in their catalogs).
ipcMain.handle("select-ebook-cover-image", async () => {
    const result = await dialog.showOpenDialog(win, {
        title: "Choose a cover image",
        properties: ["openFile"],
        filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }]
    });

    if (result.canceled || result.filePaths.length === 0) return null;

    const chosenPath = result.filePaths[0];
    const ext = path.extname(chosenPath);

    if (!fs.existsSync(COVERS_FOLDER)) fs.mkdirSync(COVERS_FOLDER, { recursive: true });

    const fileName = `ebook-cover-${crypto.randomUUID()}${ext}`;
    const destPath = path.join(COVERS_FOLDER, fileName);
    fs.copyFileSync(chosenPath, destPath);

    return `covers/${fileName}`;
});

// Only relevant for books already in My Library — Discover Online/Buy
// Books results aren't persisted anywhere yet, so a manually-picked
// cover there just updates what's shown on screen for that session
// (and carries over automatically if the book is later downloaded,
// since that flow uses the book object's current cover field).
ipcMain.handle("update-ebook-cover", async (event, { ebookPath, newCover }) => {
    if (!fs.existsSync(EBOOKS_FILE)) return false;
    try {
        const ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
        const entry = ebooks.find((b) => b.path === ebookPath);
        if (entry) {
            entry.cover = newCover;
            fs.writeFileSync(EBOOKS_FILE, JSON.stringify(ebooks, null, 2));
        }
        return true;
    } catch (err) {
        return false;
    }
});

ipcMain.handle("remove-ebook", async (event, ebookPath) => {
    // Actually deletes the file too, not just the tracking entry — since
    // My Library is backed by the dropzone folder and gets rescanned on
    // every startup, untracking alone would just cause it to reappear
    // automatically on next launch.
    if (fs.existsSync(ebookPath) && path.resolve(path.dirname(ebookPath)).toLowerCase() === path.resolve(EBOOKS_DROPZONE_FOLDER).toLowerCase()) {
        try {
            fs.unlinkSync(ebookPath);
        } catch (err) {
            console.error("[reading-room] failed to delete file:", err.message || err);
        }
    }

    if (!fs.existsSync(EBOOKS_FILE)) return true;
    const ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
    const updated = ebooks.filter((b) => b.path !== ebookPath);
    fs.writeFileSync(EBOOKS_FILE, JSON.stringify(updated, null, 2));
    return true;
});

// Opens the file with whatever the user's system already has set as the
// default handler for EPUB/PDF — matches the rest of Riftgate's
// "launcher, not a player" approach rather than rendering books in-app.
const EBOOK_OPEN_EXTENSIONS = new Set([".epub", ".pdf"]);

ipcMain.handle("launch-ebook", async (event, ebookPath) => {
    // shell.openPath runs whatever it's given (including .exe), so only open
    // e-book files that are actually in the user's library.
    if (typeof ebookPath !== "string" || !EBOOK_OPEN_EXTENSIONS.has(path.extname(ebookPath).toLowerCase())) {
        return { success: false, error: "Not an e-book file." };
    }
    let inLibrary = false;
    try {
        const ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
        inLibrary = Array.isArray(ebooks) && ebooks.some((b) => b && b.path === ebookPath);
    } catch (err) {
        inLibrary = false;
    }
    if (!inLibrary) {
        return { success: false, error: "This book isn't in your library." };
    }
    if (!fs.existsSync(ebookPath)) {
        return { success: false, error: "File not found." };
    }
    const result = await shell.openPath(ebookPath);
    if (result) {
        return { success: false, error: result };
    }
    return { success: true };
});

// Copies a book to wherever the user picks — a connected Kindle, phone,
// tablet, or any other drive mounted as storage — preserving the
// original filename.
ipcMain.handle("send-ebook-to-device", async (event, sourcePath) => {
    if (!fs.existsSync(sourcePath)) {
        return { success: false, error: "File not found." };
    }

    const result = await dialog.showOpenDialog(win, {
        title: "Choose where to send this book (e.g. your connected device)",
        properties: ["openDirectory"]
    });

    if (result.canceled || result.filePaths.length === 0) {
        return { success: false, canceled: true };
    }

    const destFolder = result.filePaths[0];
    const fileName = path.basename(sourcePath);
    const destPath = path.join(destFolder, fileName);

    try {
        fs.copyFileSync(sourcePath, destPath);
        return { success: true, path: destPath };
    } catch (err) {
        console.error("[reading-room] send-to-device failed:", err.message || err);
        return { success: false, error: "Couldn't copy the file — check the device has space and is still connected." };
    }
});

ipcMain.handle("check-missing-ebooks", async () => {
    if (!fs.existsSync(EBOOKS_FILE)) return [];
    try {
        const ebooks = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
        return ebooks
            .filter((b) => b.path && !fs.existsSync(b.path))
            .map((b) => ({ path: b.path, name: b.title || path.basename(b.path) }));
    } catch (err) {
        return [];
    }
});

// --- Free eBooks discovery (Project Gutenberg via the Gutendex API) -------
// Gutendex is Gutenberg's own public, no-auth-required JSON API, and
// crucially exposes a real download_count per book — the one clean,
// genuine popularity signal available across the sources considered for
// this feature, which is why it's used for all three ranked lists below.

ipcMain.handle("get-recommended-ebooks", async () => withDailyRefresh("get-recommended-ebooks", "cache-recommended-ebooks.json", async () => {
    try {
        const { books, error } = await booksApi.fetchGutenbergPages(3);
        if (books.length === 0) {
            return { success: false, books: [], error: error || "No books returned." };
        }
        const mapped = books.filter((b) => b.formats && b.formats["application/epub+zip"]).map(booksApi.mapGutenbergBook);
        // Shuffled from a broad popular pool — distinct from the strict
        // rank-order charts below, meant to feel like a rotating
        // discovery pick rather than "the same top 10 again".
        const shuffled = [...mapped].sort(() => Math.random() - 0.5);
        const result = shuffled.slice(0, 40);
        saveDataCache("cache-recommended-ebooks.json", result);
        return { success: true, books: result };
    } catch (err) {
        console.error("[ebooks] recommended fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-popular-ebooks", async () => withDailyRefresh("get-popular-ebooks", "cache-popular-ebooks.json", async () => {
    try {
        const { books, error } = await booksApi.fetchGutenbergPages(2);
        if (books.length === 0) {
            return { success: false, books: [], error: error || "No books returned." };
        }
        const mapped = books.filter((b) => b.formats && b.formats["application/epub+zip"]).map(booksApi.mapGutenbergBook);
        saveDataCache("cache-popular-ebooks.json", mapped);
        return { success: true, books: mapped };
    } catch (err) {
        console.error("[ebooks] popular fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-top-downloaded-ebooks", async () => withDailyRefresh("get-top-downloaded-ebooks", "cache-top-downloaded-ebooks.json", async () => {
    try {
        const { books, error } = await booksApi.fetchGutenbergPages(4);
        if (books.length === 0) {
            return { success: false, books: [], error: error || "No books returned." };
        }
        const mapped = books
            .filter((b) => b.formats && b.formats["application/epub+zip"])
            .map(booksApi.mapGutenbergBook)
            .slice(0, 100);
        saveDataCache("cache-top-downloaded-ebooks.json", mapped);
        return { success: true, books: mapped };
    } catch (err) {
        console.error("[ebooks] top-downloaded fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

// Instant retrieval of whatever was last successfully fetched, with no
// network call — this is what lets the app show real content the
// moment a section opens instead of an empty state while a fresh fetch
// is still in flight.
ipcMain.handle("get-cached-recommended-ebooks", async () => loadDataCache("cache-recommended-ebooks.json") || []);
ipcMain.handle("get-cached-popular-ebooks", async () => loadDataCache("cache-popular-ebooks.json") || []);
ipcMain.handle("get-cached-top-downloaded-ebooks", async () => loadDataCache("cache-top-downloaded-ebooks.json") || []);
ipcMain.handle("get-cached-openlibrary-popular", async () => loadDataCache("cache-openlibrary-popular.json") || []);
ipcMain.handle("get-cached-openlibrary-most-sold", async () => loadDataCache("cache-openlibrary-most-sold.json") || []);
ipcMain.handle("get-cached-openlibrary-new-releases", async () => loadDataCache("cache-openlibrary-new-releases.json") || []);

// Live search against Gutenberg's full catalog (70,000+ books) — unlike
// the Recommended/Popular/Top-100 lists, which only ever cover a small
// slice of the catalog, this actually queries the real thing so a search
// can find any public-domain book Gutenberg has, not just whatever
// happened to already be loaded on screen.
// Backs the Discover Online tab's Language/Category filters (and its
// search box, combined in one request) — Gutendex natively supports
// "languages" and "topic" query params on top of full-text "search", so
// this filters against its whole catalog server-side rather than just
// whatever's already been fetched into discoveryBooksCache.
ipcMain.handle("search-gutenberg-filtered", async (event, filters) => {
    try {
        const { query, language, topic } = filters || {};
        const data = await gutenbergApi.books({
            search: query && query.trim() ? query.trim() : null,
            languages: language && language !== "all" ? language : null,
            topic: topic && topic !== "all" ? topic : null,
            sort: "popular"
        });
        const books = (data && Array.isArray(data.results)) ? data.results : [];
        const mapped = books
            .filter((b) => b.formats && b.formats["application/epub+zip"])
            .map(booksApi.mapGutenbergBook);

        return { success: true, books: mapped };
    } catch (err) {
        console.error("[ebooks] Gutenberg filtered search failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
});

ipcMain.handle("search-gutenberg-books", async (event, query) => {
    if (!query || !query.trim()) return { success: true, books: [] };

    try {
        const data = await gutenbergApi.books({ search: query.trim() });
        const results = (data && Array.isArray(data.results)) ? data.results : [];
        const mapped = results
            .filter((b) => b.formats && b.formats["application/epub+zip"])
            .map(booksApi.mapGutenbergBook);
        return { success: true, books: mapped };
    } catch (err) {
        console.error("[ebooks] Gutenberg search failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
});

// --- Buy Books (Open Library API) ------------------------------------
// Open Library (run by the nonprofit Internet Archive) has a genuinely
// free, public, well-documented API with no key needed — used here
// after Google Books proved unreliable in practice (both from a real
// bug on this app's side, since fixed, and possibly stricter
// unauthenticated rate limits on Google's side beyond that). Since Open
// Library is a library catalog rather than a marketplace, it has no
// real sale/price data of its own — every result links out to its Open
// Library page, which itself surfaces borrow/read/buy options where
// available. Nothing from this source is ever treated as "free" for
// the Discover Online transfer, since there's no reliable signal here
// to base that on (unlike Gutenberg, which is downloadable public
// domain by definition).

// True if a book's title or subject list mentions the given keyword —
// used to keep Manga and (Western/general) Comics from bleeding into
// each other, since Open Library files plenty of manga under a generic
// "comics" subject too. Checked against the raw search doc (subjects
// aren't kept on the mapped book object).
ipcMain.handle("get-openlibrary-popular", async () => withDailyRefresh("openlibrary-popular", "cache-openlibrary-popular.json", async () => {
    try {
        const books = await booksApi.fetchOpenLibraryBooks("fiction", "rating");
        saveDataCache("cache-openlibrary-popular.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] Open Library popular fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-openlibrary-most-sold", async () => withDailyRefresh("openlibrary-most-sold", "cache-openlibrary-most-sold.json", async () => {
    try {
        const books = await booksApi.fetchOpenLibraryBooks("bestseller");
        saveDataCache("cache-openlibrary-most-sold.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] Open Library most-sold fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-openlibrary-new-releases", async () => withDailyRefresh("openlibrary-new-releases", "cache-openlibrary-new-releases.json", async () => {
    try {
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("fiction", "new", 40);
        saveDataCache("cache-openlibrary-new-releases.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] Open Library new-releases fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

// --- My Library: Recommended Books --------------------------------------
// Looks at what's already in the user's local Reading Room collection
// (EBOOKS_FILE) and picks the author with the most books there, then
// looks up more of that author's books on Open Library, filtering out
// anything already owned by title. Falls back to a generic well-reviewed
// list when the library has no reusable author signal yet (empty
// library, every book by a different author, etc).
function getLibraryRecommendationBasis() {
    let entries = [];
    try {
        if (EBOOKS_FILE && fs.existsSync(EBOOKS_FILE)) entries = JSON.parse(fs.readFileSync(EBOOKS_FILE, "utf8"));
    } catch (err) {
        entries = [];
    }
    const ownedTitles = [...new Set(entries.map((e) => (e.title || "").trim().toLowerCase()).filter(Boolean))];
    const authorCounts = new Map();
    for (const e of entries) {
        const author = (e.author || "").trim();
        if (!author || /^unknown$/i.test(author)) continue;
        authorCounts.set(author, (authorCounts.get(author) || 0) + 1);
    }
    let author = null;
    let topCount = 0;
    for (const [name, count] of authorCounts) {
        if (count > topCount) { author = name; topCount = count; }
    }
    return { author, ownedTitles };
}

function libraryRecommendationQuery() {
    const { author, ownedTitles } = getLibraryRecommendationBasis();
    const owned = new Set(ownedTitles);
    return {
        query: author ? `author:"${author}"` : "fiction",
        sort: author ? null : "rating",
        owned
    };
}

ipcMain.handle("get-cached-library-recommended-books", async () => loadDataCache("cache-library-recommended-books.json") || []);

ipcMain.handle("get-library-recommended-books", async () => withDailyRefresh("library-recommended-books", "cache-library-recommended-books.json", async () => {
    try {
        const { query, sort, owned } = libraryRecommendationQuery();
        const books = (await booksApi.fetchOpenLibraryBooks(query, sort)).filter((b) => !owned.has((b.title || "").trim().toLowerCase()));
        saveDataCache("cache-library-recommended-books.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[library] recommended books fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

// Manga/Comics sections — reuse the exact same Open Library machinery as
// Buy Books (booksApi.fetchOpenLibraryBooks, booksApi.mapOpenLibraryBook, saveDataCache),
// just scoped to different default queries. Unlike Buy Books/Popular
// though, Open Library's manga and comics catalogs have a much lower
// cover-art hit rate than general fiction — a plain query used to return
// a lot of entries with no artwork at all, showing up as blank covers in
// the grid. Using the same cover-filtering fetch already built for New
// Releases (which pages through candidates and keeps only the ones that
// actually have cover art) fixes that the same way it did there.
ipcMain.handle("get-manga-books", async () => withDailyRefresh("manga-books-v2", "cache-manga-books-v2.json", async () => {
    try {
        // Scoped to the actual "manga" subject rather than a loose
        // keyword search, so this doesn't also pull in books that just
        // mention manga in passing. minYear=1950 filters out classic
        // pre-manga-era works whose only "manga" hit is a much later
        // adaptation polluting Open Library's work-level subject list
        // (see booksApi.openLibraryYearIsPlausible), and booksApi.openLibraryDocHasSpecificManga
        // filters out Western comics/graphic novels caught by a broad
        // "comics, graphic novels, manga" umbrella subject tag.
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("subject:manga", "rating", 150, null, booksApi.openLibraryDocHasSpecificManga, 1950);
        saveDataCache("cache-manga-books-v2.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] Manga fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-cached-manga-books", async () => loadDataCache("cache-manga-books-v2.json") || []);

ipcMain.handle("get-comics-books", async () => withDailyRefresh("comics-books", "cache-comics-books.json", async () => {
    try {
        // Open Library files a lot of manga under the generic "comics"
        // subject too, so this excludes anything that mentions manga in
        // its own title/subjects — manga always belongs in the Manga
        // tab, never duplicated into Comics. minYear=1930 filters out
        // classic pre-comic-era works whose only "comic"/"graphic novel"
        // hit is a much later adaptation (see booksApi.openLibraryYearIsPlausible).
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("subject:comics", "rating", 150, "manga", ["comic", "graphic novel"], 1930);
        saveDataCache("cache-comics-books.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] Comics fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-cached-comics-books", async () => loadDataCache("cache-comics-books.json") || []);

// Manga's three subsections -- same cover-art filtering as the original
// single-grid version (see get-manga-books above), applied per subsection.
ipcMain.handle("get-manga-popular", async () => withDailyRefresh("manga-popular-v2", "cache-manga-popular-v2.json", async () => {
    try {
        // Rating-sorted -- Manga's "Most Popular".
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("subject:manga", "rating", 40, null, booksApi.openLibraryDocHasSpecificManga, 1950);
        saveDataCache("cache-manga-popular-v2.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] manga-popular fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-cached-manga-popular", async () => loadDataCache("cache-manga-popular-v2.json") || []);

ipcMain.handle("get-manga-bestseller", async () => withDailyRefresh("manga-bestseller-v2", "cache-manga-bestseller-v2.json", async () => {
    try {
        // Most editions -- Manga's "Best Seller" stand-in (see MANGA_FILTER's comment above).
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("subject:manga", "editions", 40, null, booksApi.openLibraryDocHasSpecificManga, 1950);
        saveDataCache("cache-manga-bestseller-v2.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] manga-bestseller fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-cached-manga-bestseller", async () => loadDataCache("cache-manga-bestseller-v2.json") || []);

ipcMain.handle("get-manga-new-releases", async () => withDailyRefresh("manga-new-releases-v2", "cache-manga-new-releases-v2.json", async () => {
    try {
        // Newest first -- Manga's "New Releases".
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("subject:manga", "new", 40, null, booksApi.openLibraryDocHasSpecificManga, 1950);
        saveDataCache("cache-manga-new-releases-v2.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] manga-new-releases fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-cached-manga-new-releases", async () => loadDataCache("cache-manga-new-releases-v2.json") || []);

// Comics' three subsections, same idea.
ipcMain.handle("get-comics-popular", async () => withDailyRefresh("comics-popular", "cache-comics-popular.json", async () => {
    try {
        // Rating-sorted -- Comics' "Most Popular".
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("subject:comics", "rating", 40, "manga", ["comic", "graphic novel"], 1930);
        saveDataCache("cache-comics-popular.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] comics-popular fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-cached-comics-popular", async () => loadDataCache("cache-comics-popular.json") || []);

ipcMain.handle("get-comics-bestseller", async () => withDailyRefresh("comics-bestseller", "cache-comics-bestseller.json", async () => {
    try {
        // Most editions -- Comics' "Best Seller" stand-in.
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("subject:comics", "editions", 40, "manga", ["comic", "graphic novel"], 1930);
        saveDataCache("cache-comics-bestseller.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] comics-bestseller fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-cached-comics-bestseller", async () => loadDataCache("cache-comics-bestseller.json") || []);

ipcMain.handle("get-comics-new-releases", async () => withDailyRefresh("comics-new-releases", "cache-comics-new-releases.json", async () => {
    try {
        // Newest first -- Comics' "New Releases".
        const books = await booksApi.fetchOpenLibraryBooksWithCovers("subject:comics", "new", 40, "manga", ["comic", "graphic novel"], 1930);
        saveDataCache("cache-comics-new-releases.json", books);
        return { success: true, books };
    } catch (err) {
        console.error("[books] comics-new-releases fetch failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
}, "books", undefined, BOOKS_REFRESH_MIN_AGE_MS));

ipcMain.handle("get-cached-comics-new-releases", async () => loadDataCache("cache-comics-new-releases.json") || []);


// Manga/Comics search, kept as its own endpoint (rather than reusing the
// general search-openlibrary-books one below) specifically so a search
// typed inside the Manga tab stays scoped to subject:manga, and a search
// inside Comics stays scoped to subject:comics with manga excluded — the
// same separation as the default lists above, just applied live.
ipcMain.handle("search-genre-books", async (event, { term, kind } = {}) => {
    if (!term || !term.trim()) return { success: true, books: [] };
    try {
        const isManga = kind === "manga";
        const subjectFilter = isManga ? "subject:manga" : "subject:comics";
        let data;
        try {
            data = await fetchWithRetry(
            `https://openlibrary.org/search.json?q=${encodeURIComponent(`${subjectFilter} ${term.trim()}`)}&limit=60&fields=key,title,author_name,cover_i,first_publish_year,cover_edition_key,ebook_access,subject`,
            10000
        );
        } catch (err) {
            // Open Library unreachable: the same search on Apple Books, kept to the genre
            data = { __apple: await booksApi.appleList(`${subjectFilter} ${term.trim()}`, null, 60, isManga ? null : "manga", isManga ? () => true : ["comic", "graphic novel"], null) };
        }
        const docs = (data && Array.isArray(data.docs)) ? data.docs : [];
        if (data && data.__apple) return { success: true, books: data.__apple };
        // Same work-level-aggregation guard as the default lists above
        // (see booksApi.openLibraryYearIsPlausible) — without it, searching Manga
        // or Comics could still surface a classic work whose only real
        // link to the genre is a much later adaptation.
        const minYear = isManga ? 1950 : 1930;
        const scoped = isManga
            ? docs.filter((d) => booksApi.openLibraryDocHasSpecificManga(d) && booksApi.openLibraryYearIsPlausible(d, minYear))
            : docs.filter((d) => !booksApi.openLibraryDocMentions(d, "manga") && booksApi.openLibraryDocMentionsAny(d, ["comic", "graphic novel"]) && booksApi.openLibraryYearIsPlausible(d, minYear));
        const books = scoped.filter((d) => d.title).map(booksApi.mapOpenLibraryBook);
        return { success: true, books };
    } catch (err) {
        console.error("[books] genre search failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
});

// Live, cross-category web search for the header search bar — unlike
// the rest of the app, this deliberately does NOT touch any cache file:
// nothing here is ever added to a list, it's shown once and discarded
// the moment the search is cleared, per your own instruction. Queries
// Steam (games — exempt from mature filtering, same as every other
// games list), TMDB (movies/shows), and Open Library (books) in
// parallel. includeMature widens the result count and, for
// TMDB, actually asks for adult results too — the "bigger search for
// adults" you asked for — rather than just filtering the same small
// result set differently.
ipcMain.handle("web-search-all", async (event, { query, includeMature }) => {
    const term = (query || "").trim();
    if (!term) return { success: true, results: [] };

    const perCategoryLimit = includeMature ? 25 : 15;
    const results = [];

    const tasks = [
        (async () => {
            try {
                const data = await httpsGetJsonPlain(
                    `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&cc=US&l=english`,
                    8000
                );
                (data && Array.isArray(data.items) ? data.items : []).slice(0, perCategoryLimit).forEach((item) => {
                    results.push({
                        section: "game",
                        id: item.id,
                        title: item.name,
                        image: item.tiny_image || null,
                        link: `https://store.steampowered.com/app/${item.id}`,
                        isMature: false // games are exempt from mature filtering, per your own instruction
                    });
                });
            } catch (err) {
                console.error("[web-search] Steam search failed:", err.message || err);
            }
        })(),

        (async () => {
            try {
                const data = await mediaProxyGetJsonPlain("tmdb", "/search/movie", {
                    query: term,
                    include_adult: includeMature ? "true" : "false"
                });
                (data.results || []).slice(0, perCategoryLimit).forEach((m) => {
                    results.push({
                        section: "movie",
                        id: m.id,
                        title: m.title,
                        image: m.poster_path ? `https://image.tmdb.org/t/p/w200${m.poster_path}` : null,
                        link: `https://www.themoviedb.org/movie/${m.id}`,
                        isMature: !!m.adult || textContainsMatureKeyword(m.title) || textContainsMatureKeyword(m.overview)
                    });
                });
            } catch (err) {
                console.error("[web-search] TMDB movie search failed:", err.message || err);
            }
        })(),

        (async () => {
            try {
                const data = await mediaProxyGetJsonPlain("tmdb", "/search/tv", {
                    query: term,
                    include_adult: includeMature ? "true" : "false"
                });
                (data.results || []).slice(0, perCategoryLimit).forEach((s) => {
                    results.push({
                        section: "show",
                        id: s.id,
                        title: s.name,
                        image: s.poster_path ? `https://image.tmdb.org/t/p/w200${s.poster_path}` : null,
                        link: `https://www.themoviedb.org/tv/${s.id}`,
                        isMature: !!s.adult || textContainsMatureKeyword(s.name) || textContainsMatureKeyword(s.overview)
                    });
                });
            } catch (err) {
                console.error("[web-search] TMDB tv search failed:", err.message || err);
            }
        })(),

        (async () => {
            try {
                const books = await booksApi.fetchOpenLibraryBooks(term);
                books.slice(0, perCategoryLimit).forEach((b) => {
                    results.push({
                        section: "book",
                        id: b.id,
                        title: b.title,
                        image: b.cover,
                        link: b.infoLink,
                        isMature: b.isMature
                    });
                });
            } catch (err) {
                console.error("[web-search] Open Library search failed:", err.message || err);
            }
        })()
    ];

    await Promise.allSettled(tasks);

    // Defense in depth: even though the renderer already gates whether
    // it asks for mature results at all, never hand back mature items to
    // a caller that didn't explicitly ask for them.
    const filtered = includeMature ? results : results.filter((r) => !r.isMature);
    return { success: true, results: filtered };
});

ipcMain.handle("search-openlibrary-books", async (event, query) => {
    if (!query || !query.trim()) return { success: true, books: [] };
    try {
        const books = await booksApi.fetchOpenLibraryBooks(query.trim());
        return { success: true, books };
    } catch (err) {
        console.error("[books] Open Library search failed:", err.message || err);
        return { success: false, books: [], error: err.message || String(err) };
    }
});

// Open Library's search listing never returns a description — that
// only lives on the separate per-work endpoint. Fetching it for every
// book in every list upfront would mean dozens of extra requests per
// load, so this is called lazily instead (on hover, matching the
// existing description-on-hover UI), one request per book actually
// looked at rather than the whole list every time.
ipcMain.handle("get-openlibrary-description", async (event, workKey) => {
    if (!workKey) return null;
    try {
        const data = await fetchWithRetry(`https://openlibrary.org${workKey}.json`, 8000);
        const desc = data && data.description;
        if (!desc) return null;
        // Open Library returns either a plain string or a {value: "..."}
        // structured-text object depending on the entry.
        return typeof desc === "string" ? desc : (desc.value || null);
    } catch (err) {
        return null;
    }
});


ipcMain.handle("download-free-ebook", async (event, book) => {
    if (!book.downloadUrl) {
        return { success: false, error: "No EPUB download available for this book." };
    }

    try {
        const ebooksFolder = path.join(app.getPath("userData"), "downloaded-ebooks");
        if (!fs.existsSync(ebooksFolder)) fs.mkdirSync(ebooksFolder, { recursive: true });

        // Both title and id come from the book source's own metadata — id is
        // normally a plain numeric identifier, but it's sanitized the same
        // way as title (rather than trusted as-is) so a "../" in either one
        // can never build a path that escapes ebooksFolder.
        const safeTitle = book.title.replace(/[^a-z0-9]/gi, "_").slice(0, 80);
        const safeId = String(book.id).replace(/[^a-z0-9]/gi, "_");
        const safeFileName = `${safeTitle}-${safeId}.epub`;
        const destPath = path.join(ebooksFolder, safeFileName);

        // Defense-in-depth: confirm the resolved path is actually still
        // inside ebooksFolder before writing anything, regardless of how
        // safeFileName was built.
        const resolvedDest = path.resolve(destPath);
        const resolvedFolder = path.resolve(ebooksFolder) + path.sep;
        if (!resolvedDest.startsWith(resolvedFolder)) {
            return { success: false, error: "Invalid book metadata — refusing to download." };
        }

        if (fs.existsSync(destPath)) {
            return { success: false, duplicate: true, path: destPath };
        }

        await downloadFileFollowingRedirects(book.downloadUrl, destPath);

        const meta = extractEpubMetadata(destPath);
        let coverPath = null;
        if (meta.coverBuffer) {
            try {
                if (!fs.existsSync(COVERS_FOLDER)) fs.mkdirSync(COVERS_FOLDER, { recursive: true });
                const coverFileName = `ebook-${crypto.randomUUID()}.jpg`;
                fs.writeFileSync(path.join(COVERS_FOLDER, coverFileName), meta.coverBuffer);
                // Relative to the local server's root, same as every other
                // cover in the app — an absolute path won't load as <img src>.
                coverPath = `covers/${coverFileName}`;
            } catch (err) {
                coverPath = null;
            }
        }

        return {
            success: true,
            path: destPath,
            title: meta.title || book.title,
            author: meta.author || book.author,
            cover: coverPath || null
        };
    } catch (err) {
        console.error("[ebooks] download failed:", err.message || err);
        return { success: false, error: "Download failed — check your connection and try again." };
    }
});

// Checks every installed entry's executable path against the actual
// filesystem — anything that no longer exists is very likely uninstalled
// (or moved), and the user is asked whether to clean it up rather than
// having it silently removed or left as a permanently broken entry.
// The versioned-folder-relocation check (Discord/Slack/VS-Code-style
// self-update layouts) now lives in services/platform/windows.js as
// platform.findRelocatedApp() — Mac apps don't use this update scheme, so
// mac.js's version is a no-op that always returns null.

async function r2FindMissingGames() {
    if (!fs.existsSync(GAMES_FILE)) return [];

    try {
        const games = JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"));
        let relocated = false;
        const genuinelyMissing = [];

        for (const g of games) {
            if (!g.path) continue;

            // Steam-imported games are saved as a steam://rungameid/<appid>
            // launch URL rather than a real filesystem path, so they need
            // their own check — see platform.isSteamAppStillInstalled above. Every
            // other "://" path (any launcher protocol besides Steam's)
            // still isn't a real filesystem path either, but there's no
            // equivalent manifest to check it against, so — same as
            // before — it's left alone rather than risk a false "missing".
            const steamMatch = g.path.match(/^steam:\/\/rungameid\/(\d+)$/i);
            if (steamMatch) {
                if (!platform.isSteamAppStillInstalled(steamMatch[1])) {
                    genuinelyMissing.push({ path: g.path, name: g.name });
                }
                continue;
            }

            if (g.path.includes("://") || fs.existsSync(g.path)) continue;

            const relocatedPath = platform.findRelocatedApp(g.path);
            if (relocatedPath) {
                g.path = relocatedPath;
                relocated = true;
            } else {
                genuinelyMissing.push({ path: g.path, name: g.name });
            }
        }

        if (relocated) {
            fs.writeFileSync(GAMES_FILE, JSON.stringify(games, null, 2));
        }

        return genuinelyMissing;
    } catch (err) {
        console.error("[missing-games] check failed:", err.message || err);
        return [];
    }
}
ipcMain.handle("check-missing-games", () => r2FindMissingGames());

ipcMain.handle("remove-game", async (event, gamePath) => {

    if (!fs.existsSync(GAMES_FILE)) {
        return true;
    }

    const games = JSON.parse(
        fs.readFileSync(
            GAMES_FILE,
            "utf8"
        )
    );

    const updatedGames =
        games.filter(
            game =>
                game.path !== gamePath
        );

    fs.writeFileSync(
        GAMES_FILE,
        JSON.stringify(
            updatedGames,
            null,
            2
        )
    );

    return true;
});

// Real uninstall (registry lookup on Windows, shell.trashItem on Mac) now
// lives in services/platform/{windows,mac}.js as platform.uninstallApp().

ipcMain.handle("uninstall-game", async (event, { path: gamePath, name: gameName }) => {
    try {
        return await platform.uninstallApp(gamePath, gameName);
    } catch (err) {
        console.error("[uninstall] uninstall-game failed:", err.message || err);
        return { success: false, reason: "error", error: "Something went wrong looking up the uninstaller." };
    }
});

ipcMain.handle("load-settings", async () => {

    if (!fs.existsSync(SETTINGS_FILE)) {
        return { ...DEFAULT_SETTINGS };
    }

    try {
        const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
        return { ...DEFAULT_SETTINGS, ...saved };
    } catch (err) {
        return { ...DEFAULT_SETTINGS };
    }
});

// Steam's GetOwnedGames returns playtime_forever in MINUTES, keyed by
// appid, for every game on the given profile — but only if that profile's
// "Game details" privacy is set to Public; otherwise it comes back with no
// games array at all rather than an error, which is why that case gets
// its own message below instead of just failing silently.
ipcMain.handle("refresh-steam-playtime", async (event, rawSteamId) => {
    const steamId = (rawSteamId || "").trim();

    if (!/^\d{17}$/.test(steamId)) {
        return { success: false, error: "That doesn't look like a SteamID64 — it should be a 17-digit number (e.g. 76561198012345678)." };
    }

    let parsed;
    try {
        parsed = await mediaProxyGetJsonPlain("steam", "/IPlayerService/GetOwnedGames/v0001/", {
            steamid: steamId,
            include_played_free_games: 1,
            include_appinfo: 0,
            format: "json"
        });
    } catch (err) {
        return { success: false, error: err.message || "Couldn't reach Steam." };
    }

    const games = parsed && parsed.response && parsed.response.games;

    if (!games) {
        return { success: false, error: "Steam returned no games — double check the SteamID64 is correct and that your profile's \"Game details\" privacy is set to Public." };
    }

    const playtimes = {};
    for (const g of games) {
        if (g && g.appid) playtimes[g.appid] = g.playtime_forever || 0;
    }

    let current = { ...DEFAULT_SETTINGS };
    if (fs.existsSync(SETTINGS_FILE)) {
        try {
            current = { ...current, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) };
        } catch (err) {
            // fall back to defaults if the file is somehow corrupt
        }
    }

    const updated = { ...current, steamId64: steamId, steamPlaytimes: playtimes, steamPlaytimesUpdatedAt: Date.now() };
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(updated, null, 2));

    return { success: true, count: games.length, playtimes };
});

ipcMain.handle("save-settings", async (event, partialSettings) => {

    let current = { ...DEFAULT_SETTINGS };

    if (fs.existsSync(SETTINGS_FILE)) {
        try {
            current = { ...current, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) };
        } catch (err) {
            // fall back to defaults if the file is somehow corrupt
        }
    }

    const updated = { ...current, ...partialSettings };

    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(updated, null, 2));

    return updated;
});

// --- Persistent login session --------------------------------------------
// Keeps the user logged in across app restarts — a password is only asked
// for again after an explicit Log Out, not just because the app was closed
// and reopened. The file is encrypted at rest with Electron's safeStorage
// (OS-level — DPAPI on Windows); if that isn't available on this machine the
// session is simply not persisted.
//
// On a backend that supports login sessions (get_backend_info
// schema_version >= 5) the file holds only a random session token that the
// server can revoke — never the password. Older backends still get the
// previous behaviour (the password itself, encrypted), and a password saved
// by an older app version is exchanged for a token the first time it's read.
const {
    SESSION_TOKEN_MIN_SCHEMA, SERVER_SIDE_EMAIL_MIN_SCHEMA, DEVICE_BOUND_PASSWORD_MIN_SCHEMA,
    getBackendSchemaVersion, readSessionFile, writeSessionFile, deleteSessionFile,
    createServerSession, revokeServerSession, readDeviceIdSync, hasReservedAdminSuffix, currentSession
} = require("./engine/core/session"); // shared with engine/account.js and engine/themes.js

ipcMain.handle("save-login-session", async (event, { username, password }) => {
    try {
        if (!safeStorage.isEncryptionAvailable()) {
            deleteSessionFile();
            console.warn("[session] OS-level encryption unavailable — not persisting login session.");
            return { success: false, reason: "encryption_unavailable" };
        }

        if (await getBackendSchemaVersion() >= SESSION_TOKEN_MIN_SCHEMA) {
            const created = await createServerSession(username, password);
            if (!created.ok) {
                // Never fall back to storing the password on a backend that
                // supports tokens — the user just logs in again next launch.
                return { success: false, reason: "session_unavailable" };
            }
            const previous = readSessionFile();
            if (previous && previous.token) revokeServerSession(previous.username, previous.token);
            writeSessionFile({ username, token: created.token });
            return { success: true };
        }

        writeSessionFile({ username, password });
        return { success: true };
    } catch (err) {
        console.error("[session] Failed to save login session:", err.message || err);
        return { success: false };
    }
});

// Returns { username, token } (current backends), { username, password }
// (legacy backends only), or null.
ipcMain.handle("load-login-session", async () => {
    const saved = readSessionFile();
    if (!saved) return null;
    if (typeof saved.token === "string") return { username: saved.username, token: saved.token };
    if (typeof saved.password !== "string") return null;

    if (await getBackendSchemaVersion() < SESSION_TOKEN_MIN_SCHEMA) {
        return { username: saved.username, password: saved.password };
    }

    // Saved by an older app version: swap the password for a token so it no
    // longer sits on disk at all.
    try {
        const created = await createServerSession(saved.username, saved.password);
        if (created.ok) {
            writeSessionFile({ username: saved.username, token: created.token });
            return { username: saved.username, token: created.token };
        }
        if (created.refused) deleteSessionFile(); // wrong/changed password — drop it
        return null;
    } catch (err) {
        console.error("[session] Failed to upgrade saved session:", err.message || err);
        return null;
    }
});

ipcMain.handle("redeem-login-session", async (event, { username, token }) => {
    if (typeof username !== "string" || typeof token !== "string") return { success: false };
    const r = await callAdminRpc("redeem_login_session", { input_username: username, input_token: token });
    if (!r.success) return r;
    return { success: true, valid: r.result === true };
});

ipcMain.handle("clear-login-session", async () => {
    try {
        const saved = readSessionFile();
        if (saved && typeof saved.token === "string") await revokeServerSession(saved.username, saved.token);
        deleteSessionFile();
        return { success: true };
    } catch (err) {
        console.error("[session] Failed to clear login session:", err.message || err);
        return { success: false };
    }
});


// A random ID generated once and stored locally, never tied to any
// personal information — this is what makes a username "belong" to a
// specific install, instead of relying on IP address.
ipcMain.handle("get-device-id", async () => {
    let current = { ...DEFAULT_SETTINGS };

    if (fs.existsSync(SETTINGS_FILE)) {
        try {
            current = { ...current, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) };
        } catch (err) {
            // fall back to defaults if the file is somehow corrupt
        }
    }

    if (!current.deviceId) {
        current.deviceId = crypto.randomUUID();
        fs.writeFileSync(SETTINGS_FILE, JSON.stringify(current, null, 2));
    }

    return current.deviceId;
});

// Every registered Riftgate username — used by the super-admin's "Manage
// Users" panel to search and promote/demote any real user, instead of
// requiring their exact username to be typed in blind.
ipcMain.handle("get-all-usernames", async () => {
    try {
        const result = await supabaseRequest("usernames?select=username&order=username.asc&limit=500", "GET");
        if (result.statusCode !== 200 || !Array.isArray(result.body)) {
            return { success: false, usernames: [] };
        }
        return { success: true, usernames: result.body.map((u) => u.username) };
    } catch (err) {
        console.error("[admin] get-all-usernames failed:", err.message || err);
        return { success: false, usernames: [] };
    }
});

// Admin status is displayed by appending "_Adm" or "_Root" to a real
// admin's username — a regular user choosing a nickname that literally
// ends the same way (e.g. "SomeName_Adm") would look visually
// identical to a genuine admin anywhere their name is shown, even
// though they'd have none of the actual permissions. Blocking these
// suffixes at registration prevents that impersonation outright.

ipcMain.handle("check-username-available", async (event, username) => {
    if (hasReservedAdminSuffix(username)) {
        return { available: false, error: "Usernames can't end in \"_Adm\", \"_Root\", or similar — those are reserved to prevent impersonating an admin." };
    }

    try {
        const result = await supabaseRequest(
            `usernames?username=eq.${encodeURIComponent(username)}&select=id`,
            "GET"
        );

        if (result.statusCode !== 200 || !Array.isArray(result.body)) {
            return { available: false, error: "Couldn't check right now — check your connection and try again." };
        }

        return { available: result.body.length === 0 };
    } catch (err) {
        console.error("[username] availability check failed:", err.message || err);
        return { available: false, error: "Couldn't check right now — check your connection and try again." };
    }
});

// The old sign-up (a username row written straight into the table) is gone: the table takes no
// writes from the apps any more. Signing up is r2-account-sign-up (engine/account.js).
ipcMain.handle("register-username", async () => ({ success: false, error: "Update Riftgate to create an account." }));


// The account's own date of birth (used to compute minor/adult) and its
// mature-content display preference — read together since both gate the
// same thing (what mature content, if any, this account can see).
// Read-only, and only ever asked for the CURRENTLY logged-in account's
// own username — same trust level as get-all-usernames/submit-suggestion,
// not an admin-gated RPC, since nothing sensitive (like a password) is
// exposed here.
// Best-effort country lookup for the age gate — NOT accredited/ID-based
// age verification. This only tells Riftgate roughly what country a
// connection is coming from (a VPN defeats it trivially, like any IP
// geolocation), used purely to pick which minimum age counts as "adult"
// for that country, so it's a courtesy improvement over a single flat
// number, not a compliance guarantee for jurisdictions whose laws
// require real ID/age verification for adult content.
ipcMain.handle("get-country-by-ip", async () => {
    try {
        const data = await httpsGetJsonPlain("https://ipapi.co/json/", 8000);
        return { success: true, countryCode: (data && data.country_code) || null };
    } catch (err) {
        console.error("[age-gate] country lookup failed:", err.message || err);
        return { success: false, countryCode: null };
    }
});

// Your own birth date and mature-content choice: only with your login session (r2_my_profile);
// nobody can read another account's birth date any more
ipcMain.handle("get-account-profile", async (event, username) => {
    try {
        const s = currentSession();
        if (!s || s.username !== username) return { success: false };
        const r = await callAdminRpc("r2_my_profile", { input_username: s.username, input_token: s.token });
        const p = r.success ? r.result : null;
        if (!p || p.success !== true) return { success: false };
        return {
            success: true,
            dateOfBirth: p.dateOfBirth || null,
            showMatureContent: !!p.showMatureContent
        };
    } catch (err) {
        console.error("[account] profile fetch failed:", err.message || err);
        return { success: false };
    }
});

// Existing accounts created before date-of-birth existed are asked for
// it right after they log in (see ensureLoggedIn in the renderer) —
// this is what saves it. Goes through set_own_date_of_birth (a
// security-definer RPC), NOT a direct PATCH against usernames — that
// table's Row Level Security has no UPDATE policy for the anon key, so
// a direct PATCH here silently updated nothing while still reporting a
// normal success status, which is why a date of birth that was
// "saved" kept coming back empty (and re-prompted) on every next login.
// Checked against the login session (r2_set_date_of_birth, migration 0014); a
// server without 0014 yet gets the older username-only call.
const rpcMissing = (r) => !r.success && /function|schema|PGRST202|Could not find/i.test(String(r.error || ""));
async function profileRpc(fn, oldFn, username, params) {
    const s = currentSession();
    if (s && s.username === username) {
        const r = await callAdminRpc(fn, { input_username: s.username, input_token: s.token, ...params });
        if (!rpcMissing(r)) return r;
    }
    return callAdminRpc(oldFn, { input_username: username, ...params });
}
ipcMain.handle("set-account-date-of-birth", async (event, { username, dateOfBirth }) => {
    const r = await profileRpc("r2_set_date_of_birth", "set_own_date_of_birth", username, { new_dob: dateOfBirth });
    if (!r.success) return r;
    return { success: r.result === true };
});

// The mature-content on/off toggle, for a verified adult — tied to the
// account (not this device) per your own choice, so it follows them to
// another PC. Minors never see the control that calls this at all; it's
// still checked server-side by the age gate itself regardless. Same RPC
// pattern as set-account-date-of-birth above, for the same reason — a
// direct PATCH here would silently fail against RLS too.
ipcMain.handle("set-show-mature-content", async (event, { username, show }) => {
    const r = await profileRpc("r2_set_mature", "set_own_mature_content_preference", username, { new_value: !!show });
    if (!r.success) return r;
    return { success: r.result === true };
});

// Every item an admin has manually forced to count as mature (or
// force-cleared), regardless of what the app's own keyword check would
// otherwise decide. Read by every user so their own content list can be
// filtered client-side; only ever written through admin-toggle-item-mature.
ipcMain.handle("get-mature-overrides", async () => {
    try {
        const result = await supabaseRequest("mature_overrides?select=section,item_key", "GET");
        if (result.statusCode !== 200 || !Array.isArray(result.body)) {
            return { success: false, overrides: [] };
        }
        return { success: true, overrides: result.body };
    } catch (err) {
        console.error("[mature] overrides fetch failed:", err.message || err);
        return { success: false, overrides: [] };
    }
});

// Admin-only: force an item to be treated as mature (or clear that),
// on top of whatever the keyword check alone would decide. Re-verifies
// the admin's password server-side inside admin_toggle_item_mature,
// exactly like every other admin-gated action in this app.
ipcMain.handle("admin-toggle-item-mature", async (event, { username, password, section, itemKey, itemName }) => {
    const r = await callAdminRpc("admin_toggle_item_mature", {
        input_username: username,
        input_password: password,
        target_section: section,
        target_item_key: itemKey,
        target_item_name: itemName || null
    });
    if (!r.success) return r;
    return { success: true, isMature: r.result === true };
});

// Every item an admin/super-admin has removed from Riftgate's catalog
// sections — removal is global, so this is read by every user (same
// pattern as get-mature-overrides) to filter their own view client-side.
// Only ever written through admin-remove-item.
ipcMain.handle("get-removed-items", async () => {
    try {
        const result = await supabaseRequest("removed_items?select=section,item_key", "GET");
        if (result.statusCode !== 200 || !Array.isArray(result.body)) {
            return { success: false, removed: [] };
        }
        return { success: true, removed: result.body };
    } catch (err) {
        console.error("[removed-items] fetch failed:", err.message || err);
        return { success: false, removed: [] };
    }
});

// Admin/super-admin-only: permanently removes an item from Riftgate for
// every user. Re-verifies the admin's password server-side inside
// admin_remove_item, exactly like every other admin-gated action in this
// app — idempotent, so removing an already-removed item is a no-op.
ipcMain.handle("admin-remove-item", async (event, { username, password, section, itemKey, itemName }) => {
    const r = await callAdminRpc("admin_remove_item", {
        input_username: username,
        input_password: password,
        target_section: section,
        target_item_key: itemKey,
        target_item_name: itemName || null
    });
    if (!r.success) return r;
    return { success: true };
});

// --- Suggestions (Supabase) ------------------------------------------------

ipcMain.handle("submit-suggestion", async (event, { username, text }) => {
    try {
        const result = await supabaseRequest("suggestions", "POST", {
            username: username || null,
            suggestion_text: text
        });

        if (result.statusCode === 201) {
            return { success: true };
        }

        return { success: false, error: "Something went wrong — try again." };
    } catch (err) {
        console.error("[suggestions] submit failed:", err.message || err);
        return { success: false, error: "Couldn't reach the server — check your connection and try again." };
    }
});

ipcMain.handle("get-suggestions", async () => {
    try {
        // Embeds each suggestion's replies in one request via PostgREST's
        // foreign-key embedding — suggestion_replies.suggestion_id already
        // references suggestions(id), so this works without a manual join.
        // This depends on the admin-system SQL having been run (that's
        // what creates suggestion_replies) — if it hasn't, this falls
        // back to a plain suggestions-only query below rather than
        // breaking suggestion viewing entirely for anyone who hasn't set
        // that up yet.
        const result = await supabaseRequest(
            "suggestions?select=id,username,suggestion_text,created_at,status,resolved_at,code_change_done,fix_applied_at,suggestion_replies(id,reply_text,created_at)&order=created_at.desc&suggestion_replies.order=created_at.asc&limit=200",
            "GET"
        );

        if (result.statusCode === 200 && Array.isArray(result.body)) {
            return { success: true, suggestions: result.body };
        }

        // Fallback: suggestion_replies (or the status/resolved_at columns)
        // probably doesn't exist yet.
        const fallback = await supabaseRequest(
            "suggestions?select=id,username,suggestion_text,created_at&order=created_at.desc&limit=200",
            "GET"
        );

        if (fallback.statusCode !== 200 || !Array.isArray(fallback.body)) {
            return { success: false, error: "Couldn't load suggestions right now." };
        }

        return {
            success: true,
            suggestions: fallback.body.map((s) => ({ ...s, suggestion_replies: [] }))
        };
    } catch (err) {
        console.error("[suggestions] fetch failed:", err.message || err);
        return { success: false, error: "Couldn't reach the server — check your connection and try again." };
    }
});

// True only for a username that already exists in the admins table at
// all — used to give a clear "you're not on the admin list" message
// instead of a generic wrong-password error.
ipcMain.handle("admin-account-exists", async (event, username) => {
    try {
        const result = await supabaseRequest(`rpc/get_admin_usernames`, "POST", {});
        if (result.statusCode !== 200 || !Array.isArray(result.body)) {
            return { success: false, exists: false };
        }
        return { success: true, exists: result.body.some((a) => a.username === username) };
    } catch (err) {
        return { success: false, exists: false };
    }
});

// --- Unified login (one password per account) -------------------------
//
// A single account password, set the first time someone opens Riftgate
// and checked once every time after that. Admin status and Vault access
// are both then granted automatically based on who's logged in — see
// admin-account-exists / check-allowlist-only, which are plain membership
// checks with no password of their own. (This replaced two separate,
// earlier password systems — one admin-only, one Vault-only — each with
// its own first-time setup step; both were fully superseded and, having
// no remaining callers, were removed.)
ipcMain.handle("login-needs-password-setup", async (event, username) => {
    const r = await callAdminRpc("login_needs_password_setup", { input_username: username });
    if (!r.success) return r;
    return { success: true, needsSetup: r.result === true };
});

ipcMain.handle("verify-login", async (event, { username, password }) => {
    const r = await callAdminRpc("verify_login", { input_username: username, input_password: password });
    if (!r.success) return r;
    return { success: true, valid: r.result === true };
});

ipcMain.handle("set-own-login-password", async (event, { username, newPassword }) => {
    // Newer backends only accept a first-time password from the device that
    // registered the username; older ones take just the username.
    const deviceId = readDeviceIdSync();
    const params = { input_username: username, new_password: newPassword };
    if (deviceId && await getBackendSchemaVersion() >= DEVICE_BOUND_PASSWORD_MIN_SCHEMA) {
        params.input_device_id = deviceId;
    }
    const r = await callAdminRpc("set_own_login_password", params);
    if (!r.success) return r;
    return { success: true, changed: r.result === true };
});

// Email verification — optional, and separate from login. Riftgate still
// signs people in with a username + this same login password only; this
// just lets an account optionally prove it owns an email address, in
// case that's ever needed for account recovery. Both handlers are
// password-gated the same way as set-own-login-password above (the RPC
// itself checks the password), and the verification token generated by
// request_email_verification is used server-side (by us, right here) to
// email a link — it's never returned to the renderer.
ipcMain.handle("request-email-verification", async (event, { username, password, email }) => {
    // Lowercased/trimmed here so "Name@Gmail.com" and "name@gmail.com" are
    // always treated as the same address — both for the "one email per
    // account" uniqueness check, and because some mail providers (and
    // Resend's own test-mode sender restriction) are case-sensitive about
    // an exact match.
    const normalizedEmail = email ? email.trim().toLowerCase() : null;

    // Newer backends create and email the link server-side; the token never
    // reaches this app.
    if (await getBackendSchemaVersion() >= SERVER_SIDE_EMAIL_MIN_SCHEMA) {
        try {
            const { statusCode, parsed } = await callEdgeFunction("account-email", {
                action: "verify-email", username, password, email: normalizedEmail
            });
            if (statusCode === 429) return { success: false, error: "Too many requests — try again in a few minutes." };
            if (parsed && parsed.success) return { success: true, email: parsed.email };
            return { success: false, error: (parsed && parsed.error) || "Couldn't send the verification email — try again in a moment." };
        } catch (err) {
            console.error("[email] account-email verify-email failed:", err.message || err);
            return { success: false, error: "Couldn't reach the server — check your connection and try again." };
        }
    }

    const r = await callAdminRpc("request_email_verification", {
        input_username: username,
        input_password: password,
        input_new_email: normalizedEmail
    });
    if (!r.success) return { success: false, error: r.error };

    const rpcResult = r.result;
    if (!rpcResult || !rpcResult.success) {
        return { success: false, error: (rpcResult && rpcResult.error) || "Couldn't start email verification." };
    }

    const sendResult = await sendVerificationEmail(username, rpcResult.email, rpcResult.token);
    if (!sendResult.success) {
        return { success: false, error: "Couldn't send the verification email — try again in a moment." };
    }

    return { success: true, email: rpcResult.email };
});

ipcMain.handle("get-email-verification-status", async (event, { username, password }) => {
    const r = await callAdminRpc("get_own_email_status", { input_username: username, input_password: password });
    if (!r.success) return { success: false, error: r.error };

    const rpcResult = r.result;
    if (!rpcResult || !rpcResult.success) {
        return { success: false, error: (rpcResult && rpcResult.error) || "Couldn't check email status." };
    }

    return { success: true, email: rpcResult.email, verified: rpcResult.verified, sentAt: rpcResult.sentAt };
});

// Self-service "forgot password" recovery. Unlike the email-verification
// handlers just above, this is NOT authenticated with the account's own
// password -- that's the whole point, the user has forgotten it. The
// request_password_reset RPC always returns the same generic
// {success:true} shape whether the username exists, has a verified
// email, or was just rate-limited (see its own comment in the SQL) --
// this handler preserves that by never surfacing an RPC-level failure
// either, so nothing here can be used to probe which usernames are
// registered. A code is only ever actually emailed when the RPC handed
// one back.
ipcMain.handle("request-password-reset", async (event, { username }) => {
    // Newer backends generate and email the code server-side (account-email
    // Edge Function); the answer is the same generic success either way.
    if (await getBackendSchemaVersion() >= SERVER_SIDE_EMAIL_MIN_SCHEMA) {
        try {
            await callEdgeFunction("account-email", { action: "password-reset", username });
        } catch (err) {
            console.error("[password-reset] account-email failed:", err.message || err);
        }
        return { success: true };
    }

    const r = await callAdminRpc("request_password_reset", { input_username: username });
    if (!r.success) return { success: true };

    const rpcResult = r.result;
    if (rpcResult && rpcResult.email && rpcResult.code) {
        const sendResult = await sendPasswordResetEmail(username, rpcResult.email, rpcResult.code);
        if (!sendResult.success) {
            console.error(`[password-reset] Failed to send reset email for "${username}".`);
        }
    }

    return { success: true };
});

// Second step: the code the user just got emailed, plus their new
// password. confirm_password_reset itself enforces expiry, single-use,
// and a 5-attempt lockout on the code -- this handler just relays
// whatever it decides.
ipcMain.handle("confirm-password-reset", async (event, { username, code, newPassword }) => {
    const r = await callAdminRpc("confirm_password_reset", {
        input_username: username,
        input_code: code,
        input_new_password: newPassword
    });
    if (!r.success) return { success: false, error: r.error };

    const rpcResult = r.result;
    if (!rpcResult || !rpcResult.success) {
        return { success: false, error: (rpcResult && rpcResult.error) || "Couldn't reset the password." };
    }

    return { success: true };
});

// Everything below requires super-admin credentials, re-verified inside
// the database function itself every single time — a regular admin
// passing their own valid credentials here simply gets rejected.
ipcMain.handle("super-add-admin", async (event, { superUsername, superPassword, newUsername, makeSuper }) => {
    const r = await callAdminRpc("super_add_admin", {
        super_username: superUsername,
        super_password: superPassword,
        new_username: newUsername,
        make_super: !!makeSuper
    });
    if (!r.success) return r;
    return { success: true, added: r.result === true };
});

ipcMain.handle("super-remove-admin", async (event, { superUsername, superPassword, targetUsername }) => {
    const r = await callAdminRpc("super_remove_admin", {
        super_username: superUsername,
        super_password: superPassword,
        target_username: targetUsername
    });
    if (!r.success) return r;
    return { success: true, removed: r.result === true };
});

ipcMain.handle("super-trigger-password-reset", async (event, { superUsername, superPassword, targetUsername }) => {
    const r = await callAdminRpc("super_trigger_password_reset", {
        super_username: superUsername,
        super_password: superPassword,
        target_username: targetUsername
    });
    if (!r.success) return r;
    return { success: true, triggered: r.result === true };
});

ipcMain.handle("super-set-role", async (event, { superUsername, superPassword, targetUsername, makeSuper }) => {
    const r = await callAdminRpc("super_set_role", {
        super_username: superUsername,
        super_password: superPassword,
        target_username: targetUsername,
        make_super: !!makeSuper
    });
    if (!r.success) return r;
    return { success: true, changed: r.result === true };
});

ipcMain.handle("delete-suggestion", async (event, { username, password, id }) => {
    const r = await callAdminRpc("delete_suggestion", { input_username: username, input_password: password, target_id: id });
    if (!r.success) return r;
    return { success: true, deleted: r.result === true };
});

ipcMain.handle("delete-reply", async (event, { username, password, id }) => {
    const r = await callAdminRpc("delete_reply", { input_username: username, input_password: password, target_id: id });
    if (!r.success) return r;
    return { success: true, deleted: r.result === true };
});

ipcMain.handle("add-admin-reply", async (event, { username, password, suggestionId, text }) => {
    const r = await callAdminRpc("add_admin_reply", {
        input_username: username,
        input_password: password,
        target_suggestion_id: suggestionId,
        reply_text: text
    });
    if (!r.success) return r;
    return { success: true, added: r.result === true };
});

// Only a super-admin can approve or reject a suggestion for an automatic
// code fix — verified server-side inside these RPCs (membership in
// "admins" with is_super_admin = true, plus the account's own login
// password), not just by what the renderer happens to show. Approving
// only marks the suggestion; the actual code change is made separately
// by a scheduled check-in, not by this app.
ipcMain.handle("apply-suggestion", async (event, { username, password, id }) => {
    const r = await callAdminRpc("apply_suggestion", { input_username: username, input_password: password, target_id: id });
    if (!r.success) return r;
    return { success: true, applied: r.result === true };
});

ipcMain.handle("reject-suggestion", async (event, { username, password, id }) => {
    const r = await callAdminRpc("reject_suggestion", { input_username: username, input_password: password, target_id: id });
    if (!r.success) return r;
    return { success: true, rejected: r.result === true };
});

// --- Private Shared Folder --------------------------------------------

// Checks the allowlist specifically, separate from admin status — used
// so admin-based Vault access requires actually being logged in as
// admin in the current session, while allowlist-based access stays
// permanent regardless of session state (which is the whole point of
// an allowlist).
ipcMain.handle("check-allowlist-only", async (event, username) => {
    const result = await callAdminRpc("check_allowlist_only", { p_username: username });
    return result.success ? !!result.result : false;
});

ipcMain.handle("get-shared-files", async (event, { username, password }) => {
    const result = await callAdminRpc("get_shared_files", { p_username: username, p_password: password || null });
    if (!result.success) return { success: false, files: [], error: result.error };
    return { success: true, files: Array.isArray(result.result) ? result.result : [] };
});

// Every Vault file transfer goes through the "vault" Edge Function (backend
// schema 7+): the storage bucket is private with no public rules, so the app
// can't touch it directly. The function checks the password, then hands back
// short-lived signed upload/download links.
const VAULT_FUNCTION_MIN_SCHEMA = 7;
const VAULT_NEEDS_SERVER_UPDATE = "The Vault is being upgraded — file sharing will be back shortly.";

async function callVault(action, params) {
    if (await getBackendSchemaVersion() < VAULT_FUNCTION_MIN_SCHEMA) {
        return { success: false, error: VAULT_NEEDS_SERVER_UPDATE };
    }
    try {
        const { statusCode, parsed } = await callEdgeFunction("vault", { action, ...params });
        if (parsed && typeof parsed === "object") {
            if (parsed.success) return parsed;
            return { ...parsed, success: false, error: parsed.error || `The Vault couldn't do that (status ${statusCode}).` };
        }
        return { success: false, error: `The Vault couldn't do that (status ${statusCode}).` };
    } catch (err) {
        console.error(`[vault] ${action} failed:`, err.message || err);
        return { success: false, error: "Couldn't reach the server — check your connection and try again." };
    }
}

ipcMain.handle("upload-shared-file", async (event, { username, password, description, expiresHours }) => {
    const picked = await dialog.showOpenDialog(win, {
        title: "Choose a file to share",
        properties: ["openFile"]
    });

    if (picked.canceled || picked.filePaths.length === 0) {
        return { success: false, canceled: true };
    }

    const filePath = picked.filePaths[0];
    const originalName = path.basename(filePath);

    try {
        // Supabase's free tier hard-caps every upload at 50MB — checking this
        // upfront gives a clear reason immediately instead of a failed upload.
        const stats = fs.statSync(filePath);
        const fileSizeMb = stats.size / (1024 * 1024);
        if (fileSizeMb > 50) {
            return {
                success: false,
                error: `This file is ${fileSizeMb.toFixed(1)}MB, but the free Supabase plan only allows up to 50MB per file. Split it into smaller parts, or upgrade to Supabase Pro to remove this limit.`
            };
        }

        const start = await callVault("upload-start", { username, password, filename: originalName, size: stats.size });
        if (!start.success) return { success: false, error: start.error };

        const fileBuffer = fs.readFileSync(filePath);
        const uploadResult = await supabaseSignedUpload(start.uploadUrl, fileBuffer);
        if (uploadResult.statusCode < 200 || uploadResult.statusCode >= 300) {
            console.error(`[share] upload failed — status ${uploadResult.statusCode}:`, uploadResult.body);
            let detail = uploadResult.body;
            try {
                const parsed = JSON.parse(uploadResult.body);
                detail = parsed.message || parsed.error || uploadResult.body;
            } catch (err) {
                // body wasn't JSON — use it raw
            }
            return { success: false, error: `Upload failed (${uploadResult.statusCode}): ${detail}` };
        }

        const finish = await callVault("upload-finish", {
            username,
            password,
            storagePath: start.storagePath,
            filename: originalName,
            description: description || "",
            expiresHours
        });
        if (!finish.success) {
            return { success: false, error: finish.error || "Couldn't record the shared file — you may not be on the allowlist." };
        }
        return { success: true, file: finish.file };
    } catch (err) {
        console.error("[share] upload failed:", err.message || err);
        return { success: false, error: "Something went wrong reading or uploading that file." };
    }
});

// Just the signed URL, no save dialog — used for hover-preview of image files.
// The Edge Function re-checks the password and that the file is in the Vault.
ipcMain.handle("get-shared-file-preview-url", async (event, { username, password, storagePath }) => {
    const result = await callVault("download-url", { username, password, storagePath, expiresIn: 3600 });
    return result.success ? { success: true, url: result.url } : { success: false, error: result.error };
});

ipcMain.handle("download-shared-file", async (event, { username, password, storagePath, filename }) => {
    // Ask for the link first, so an unauthorized request never opens a save dialog.
    const link = await callVault("download-url", { username, password, storagePath });
    if (!link.success) return { success: false, error: link.error || "Not authorized for that file." };

    const saveResult = await dialog.showSaveDialog(win, {
        title: "Save shared file",
        defaultPath: filename
    });

    if (saveResult.canceled || !saveResult.filePath) {
        return { success: false, canceled: true };
    }

    try {
        // The first link may have expired while the save dialog was open.
        const fresh = await callVault("download-url", { username, password, storagePath });
        if (!fresh.success) return { success: false, error: `Couldn't generate a download link: ${fresh.error || "unknown error"}` };

        const fileBuffer = await new Promise((resolve, reject) => {
            https.get(fresh.url, (res) => {
                if (res.statusCode !== 200) {
                    res.resume();
                    reject(new Error(`Download failed with status ${res.statusCode}`));
                    return;
                }
                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => resolve(Buffer.concat(chunks)));
            }).on("error", reject);
        });

        fs.writeFileSync(saveResult.filePath, fileBuffer);
        return { success: true, path: saveResult.filePath };
    } catch (err) {
        console.error("[share] download failed:", err.message || err);
        return { success: false, error: "Something went wrong downloading that file." };
    }
});

// The Edge Function deletes the Vault entry and its stored file together.
ipcMain.handle("delete-shared-file", async (event, { username, fileId, adminPassword, password }) => {
    const result = await callVault("delete", {
        username,
        password: password || adminPassword || "",
        adminPassword: adminPassword || null,
        fileId
    });
    return !!result.success;
});

// Removes expired shares (entry + stored file). Any allowlisted user's
// Riftgate triggers this periodically — there's no scheduled server job.
ipcMain.handle("cleanup-expired-shared-files", async (event, { username, password }) => {
    const result = await callVault("cleanup-expired", { username, password });
    return result.success ? { success: true, cleaned: result.cleaned || 0 } : { success: false, cleaned: 0 };
});

ipcMain.handle("force-clean-shared-folder", async (event, { adminUsername, adminPassword }) => {
    const result = await callVault("force-clean", { username: adminUsername, password: adminPassword });
    return result.success ? { success: true, cleaned: result.cleaned || 0 } : { success: false, error: result.error };
});

// --- Shared links (WeTransfer etc., for files over the 50MB cap) ------

ipcMain.handle("get-shared-links", async (event, { username, password }) => {
    const result = await callAdminRpc("get_shared_links", { p_username: username, p_password: password || null });
    if (!result.success) return { success: false, links: [], error: result.error };
    return { success: true, links: Array.isArray(result.result) ? result.result : [] };
});

ipcMain.handle("add-shared-link", async (event, { username, password, url, description }) => {
    const result = await callAdminRpc("add_shared_link", {
        p_username: username,
        p_url: url,
        p_description: description || null,
        p_password: password || null
    });
    if (!result.success) return { success: false, error: result.error };
    return { success: true, link: result.result };
});

ipcMain.handle("delete-shared-link", async (event, { username, linkId, adminPassword, password }) => {
    const result = await callAdminRpc("delete_shared_link", {
        p_username: username,
        p_link_id: linkId,
        p_admin_password: adminPassword || null,
        p_password: password || null
    });
    return result.success ? !!result.result : false;
});

ipcMain.handle("cleanup-expired-shared-links", async (event, { username, password }) => {
    const result = await callAdminRpc("cleanup_expired_shared_links", { p_username: username, p_password: password || null });
    if (!result.success) return { success: false, cleaned: 0 };
    return { success: true, cleaned: Array.isArray(result.result) ? result.result.length : 0 };
});

ipcMain.handle("force-clean-shared-links", async (event, { adminUsername, adminPassword }) => {
    const result = await callAdminRpc("force_clean_shared_links", {
        p_admin_username: adminUsername,
        p_admin_password: adminPassword
    });
    if (!result.success) return { success: false, error: result.error };
    return { success: true, cleaned: Array.isArray(result.result) ? result.result.length : 0 };
});

// Public counters, not gated behind the Vault password check every other
// handler above uses — same reasoning as increment-community-app-visit in
// the Applications section: the RPC only ever adds 1 to one row's numeric
// counter, and the id it targets is never exposed to anyone who hasn't
// already been through get-shared-files/get-shared-links (which ARE
// password-gated), so leaving this one open to any client can't leak or
// alter the file/link itself — worst case is a slightly inflated count.
ipcMain.handle("increment-shared-file-download", async (event, fileId) => {
    try {
        const result = await supabaseRequest("rpc/increment_shared_file_download", "POST", { p_file_id: fileId });
        if (result.statusCode !== 200) return { success: false };
        return { success: true, downloadCount: typeof result.body === "number" ? result.body : null };
    } catch (err) {
        console.error("[share] download-count increment failed:", err.message || err);
        return { success: false };
    }
});

ipcMain.handle("increment-shared-link-open", async (event, linkId) => {
    try {
        const result = await supabaseRequest("rpc/increment_shared_link_open", "POST", { p_link_id: linkId });
        if (result.statusCode !== 200) return { success: false };
        return { success: true, openCount: typeof result.body === "number" ? result.body : null };
    } catch (err) {
        console.error("[share] open-count increment failed:", err.message || err);
        return { success: false };
    }
});

ipcMain.handle("add-to-share-allowlist", async (event, { adminUsername, adminPassword, targetUsername }) => {
    const result = await callAdminRpc("add_to_share_allowlist", {
        p_admin_username: adminUsername,
        p_admin_password: adminPassword,
        p_target_username: targetUsername
    });
    return { success: result.success && !!result.result, error: result.error };
});

ipcMain.handle("remove-from-share-allowlist", async (event, { adminUsername, adminPassword, targetUsername }) => {
    const result = await callAdminRpc("remove_from_share_allowlist", {
        p_admin_username: adminUsername,
        p_admin_password: adminPassword,
        p_target_username: targetUsername
    });
    return { success: result.success && !!result.result, error: result.error };
});

ipcMain.handle("get-share-allowlist", async (event, { adminUsername, adminPassword }) => {
    const result = await callAdminRpc("get_share_allowlist", {
        p_admin_username: adminUsername,
        p_admin_password: adminPassword
    });
    if (!result.success) return { success: false, list: [], error: result.error };
    return { success: true, list: Array.isArray(result.result) ? result.result : [] };
});

// --- Vault access requests (non-allowlisted users asking to be let in) ---

ipcMain.handle("request-share-access", async (event, username) => {
    try {
        const result = await supabaseRequest("rpc/request_share_access", "POST", { p_username: username });
        if (result.statusCode !== 200) {
            return { success: false, error: "Couldn't send the request — try again in a moment." };
        }
        const granted = result.body === true || result.body === "true";
        return { success: true, requested: granted };
    } catch (err) {
        console.error("[share] request-share-access failed:", err.message || err);
        return { success: false, error: "Couldn't reach the server — check your connection and try again." };
    }
});

ipcMain.handle("get-share-access-requests", async (event, { adminUsername, adminPassword }) => {
    const result = await callAdminRpc("get_share_access_requests", {
        p_admin_username: adminUsername,
        p_admin_password: adminPassword
    });
    if (!result.success) return { success: false, list: [], error: result.error };
    return { success: true, list: Array.isArray(result.result) ? result.result : [] };
});

ipcMain.handle("approve-share-access-request", async (event, { adminUsername, adminPassword, targetUsername }) => {
    const result = await callAdminRpc("approve_share_access_request", {
        p_admin_username: adminUsername,
        p_admin_password: adminPassword,
        p_target_username: targetUsername
    });
    return { success: result.success && !!result.result, error: result.error };
});

ipcMain.handle("deny-share-access-request", async (event, { adminUsername, adminPassword, targetUsername }) => {
    const result = await callAdminRpc("deny_share_access_request", {
        p_admin_username: adminUsername,
        p_admin_password: adminPassword,
        p_target_username: targetUsername
    });
    return { success: result.success && !!result.result, error: result.error };
});

// Safe, public-facing lists — never include password_hash, unlike a raw
// table read would.
ipcMain.handle("get-admin-list-detailed", async () => {
    try {
        const result = await supabaseRequest("rpc/get_admin_list", "POST", {});
        if (result.statusCode !== 200 || !Array.isArray(result.body)) {
            return { success: false, admins: [] };
        }
        return { success: true, admins: result.body };
    } catch (err) {
        console.error("[admin] get-admin-list-detailed failed:", err.message || err);
        return { success: false, admins: [] };
    }
});

// Admin-only export of every suggestion (and its replies) as a plain
// text file, for reviewing/processing outside the app.
ipcMain.handle("export-suggestions-txt", async (event, { username, password }) => {
    const verify = await callAdminRpc("verify_admin_login", { input_username: username, input_password: password });
    if (!verify.success || verify.result !== true) {
        return { success: false, error: "Not authorized." };
    }

    try {
        const result = await supabaseRequest(
            "suggestions?select=username,suggestion_text,created_at,suggestion_replies(reply_text,created_at)&order=created_at.desc&suggestion_replies.order=created_at.asc",
            "GET"
        );

        if (result.statusCode !== 200 || !Array.isArray(result.body)) {
            return { success: false, error: "Couldn't load suggestions." };
        }

        const lines = [];
        lines.push(`Riftgate Suggestions Export — ${new Date().toLocaleString()}`);
        lines.push(`Total suggestions: ${result.body.length}`);
        lines.push("=".repeat(60));
        lines.push("");

        result.body.forEach((s, i) => {
            lines.push(`[${i + 1}] From: ${s.username || "Anonymous"}  |  ${new Date(s.created_at).toLocaleString()}`);
            lines.push(s.suggestion_text);
            (s.suggestion_replies || []).forEach((r) => {
                lines.push(`    > Reply (${new Date(r.created_at).toLocaleString()}): ${r.reply_text}`);
            });
            lines.push("-".repeat(60));
        });

        const saveResult = await dialog.showSaveDialog(win, {
            title: "Export Suggestions",
            defaultPath: `riftgate-suggestions-${Date.now()}.txt`,
            filters: [{ name: "Text File", extensions: ["txt"] }]
        });

        if (saveResult.canceled || !saveResult.filePath) {
            return { success: false, canceled: true };
        }

        fs.writeFileSync(saveResult.filePath, lines.join("\n"), "utf8");
        return { success: true, path: saveResult.filePath };
    } catch (err) {
        console.error("[admin] export-suggestions-txt failed:", err.message || err);
        return { success: false, error: "Something went wrong exporting." };
    }
});

// --- Applications (community apps, and putting your own forward): engine/apps.js --
require("./engine/apps").register(ipcMain);

ipcMain.handle("open-data-folder", async () => {
    shell.openPath(app.getPath("userData"));
    return true;
});

// --- Backup / restore: engine/backup.js (it also reads the .json backups
// Riftgate 1.x made) ---------------------------------------------------------

// Clears cached description + trailer for every saved game, so the next
// time each card is viewed/hovered it looks everything up fresh.
ipcMain.handle("refresh-metadata", async () => {

    if (!fs.existsSync(GAMES_FILE)) {
        return [];
    }

    try {
        const games = JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"));

        games.forEach((g) => {
            delete g.description;
            delete g.trailerId;
        });

        fs.writeFileSync(GAMES_FILE, JSON.stringify(games, null, 2));

        return games;
    } catch (err) {
        console.error("[refresh-metadata] failed:", err.message || err);
        return [];
    }
});

// The farewell: when Riftgate quits for good (tray → Quit, "Close
// Completely", or closing the window with "run in background" off), the
// window first plays its closing sound and closes in on the rift, then says
// it's done ("r2-farewell-done"). Never waits more than 2.5 s, never for an
// update install, and only once.
let farewellState = "none"; // none -> playing -> done
let updateInstalling = false;
function wantsFarewell() {
    if (farewellState !== "none" || updateInstalling) return false;
    if (!win || win.isDestroyed() || win.webContents.isCrashed()) return false;
    return true;
}
function playFarewell(then) {
    farewellState = "playing";
    let finished = false;
    const go = () => { if (finished) return; finished = true; farewellState = "done"; clearTimeout(timer); then(); };
    const timer = setTimeout(go, 2500);
    ipcMain.once("r2-farewell-done", go);
    sendToRenderer("r2-farewell");
}

app.on("before-quit", (event) => {
    isQuitting = true;
    if (farewellState === "playing") { event.preventDefault(); return; }
    if (!wantsFarewell()) return;
    event.preventDefault();
    playFarewell(() => app.quit());
});

app.on("window-all-closed", () => {
    app.quit();
});

// --- Auto-updates via GitHub Releases ---------------------------------
// autoDownload is off on purpose — the user sees what's in the update
// first and explicitly chooses to install it, per the required flow.
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;

function sendToRenderer(channel, payload) {
    if (win && !win.isDestroyed()) {
        win.webContents.send(channel, payload);
    }
}

autoUpdater.on("update-available", (info) => {
    sendToRenderer("update-available", {
        version: info.version,
        releaseNotes: typeof info.releaseNotes === "string" ? info.releaseNotes : null
    });
});

autoUpdater.on("update-not-available", () => {
    sendToRenderer("update-not-available");
});

autoUpdater.on("error", (err) => {
    console.error("[updater] error:", err.message || err);
    sendToRenderer("update-error", err.message || String(err));
});

autoUpdater.on("download-progress", (progress) => {
    sendToRenderer("update-download-progress", Math.round(progress.percent));
});

autoUpdater.on("update-downloaded", () => {
    sendToRenderer("update-downloaded");
});

ipcMain.handle("check-for-updates", async () => {
    try {
        await autoUpdater.checkForUpdates();
    } catch (err) {
        console.error("[updater] check failed:", err.message || err);
    }
});

ipcMain.handle("start-update-download", async () => {
    try {
        await autoUpdater.downloadUpdate();
    } catch (err) {
        console.error("[updater] download failed:", err.message || err);
    }
});

// macOS: clicking Riftgate's Dock icon while it runs in the background
// (window hidden by "Minimize to Background") brings the window back.
// Windows does this through the tray icon instead.
app.on("activate", () => {
    if (win && !win.isDestroyed()) {
        win.show();
        win.focus();
    }
});

ipcMain.handle("quit-and-install-update", async () => {
    isQuitting = true;
    updateInstalling = true; // no farewell: the installer takes over at once
    // quitAndInstall(isSilent, isForceRunAfter) — both default to false,
    // which is what was making this feel manual: isSilent=false pops the
    // NSIS installer's own window (the user had to click through it
    // themselves), and isForceRunAfter=false meant Riftgate didn't
    // necessarily relaunch afterward even once that finished. Passing
    // true for both makes the installer run completely unattended in the
    // background and relaunches Riftgate the moment it's done — the user
    // only ever clicks "Update Now" once, nothing else.
    autoUpdater.quitAndInstall(true, true);
});

app.on("second-instance", () => {
    if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
    }
});

app.whenReady().then(async () => {
    try { booksApi.setStoreCountry(app.getLocaleCountryCode()); } catch (e) { /* Apple Books links: the US store */ }
    // Windows shows notifications under the app's id (the installer's shortcut carries the same one).
    // Running from the project folder (npm start) uses its own id, so Windows never ties the
    // installed Riftgate's taskbar icon to Electron's.
    if (process.platform === "win32") app.setAppUserModelId(app.isPackaged ? "com.riftgate.app" : "com.riftgate.app.dev");
    // Content-Security-Policy, applied at the network layer (not a <meta>
    // tag) so it can't be bypassed by anything that gets injected into the
    // page. script-src/style-src stay locked to 'self' (style-src also
    // allows 'unsafe-inline' since the UI uses plenty of inline style=""
    // attributes) — no remote script can ever run in this window. img-src
    // allows any https: host plus the covercache: scheme and data: URIs,
    // since cover art/avatars are pulled from dozens of unpredictable CDNs
    // (Steam, TMDB, GitHub, Epic, itch.io, per-game vendor sites, etc.) and
    // there's no fixed list to allowlist. frame-src is scoped to YouTube
    // only, for trailer embeds. connect-src is 'self' because the renderer
    // never calls fetch()/XHR itself — every external API call happens in
    // this process (main.js, over Node's https module) and results are
    // relayed to the renderer over IPC, so the page has nothing to reach
    // out to on its own.
    const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: covercache: https:; media-src 'self' https://*.steamstatic.com; frame-src https://www.youtube.com; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self';";
    // BUG FIXED: this originally had no URL filter, so it rewrote the
    // Content-Security-Policy header on EVERY response in the whole
    // session — including the YouTube trailer iframe's own page and
    // everything it loads. YouTube's actual video data streams from a
    // completely different origin (*.googlevideo.com), so Riftgate's
    // media-src/connect-src 'self' was silently blocking YOUTUBE'S OWN
    // player from fetching video — hence trailers loading as a black,
    // frozen frame instead of playing. The filter below (host-only —
    // match patterns can't restrict by port) plus the exact-port check
    // inside the listener make sure this CSP only ever applies to
    // Riftgate's own page, never to anything else the app happens to
    // load (YouTube embeds now, potentially other third-party iframes
    // later).
    session.defaultSession.webRequest.onHeadersReceived(
        { urls: ["http://127.0.0.1/*"] },
        (details, callback) => {
            const isOwnPage = localServerPort !== null
                && details.url.startsWith(`http://127.0.0.1:${localServerPort}/`);
            if (!isOwnPage) {
                callback({});
                return;
            }
            callback({
                responseHeaders: {
                    ...details.responseHeaders,
                    "Content-Security-Policy": [CSP]
                }
            });
        }
    );

    // Electron's default for both of these is ALLOW — a permission
    // request or check that nothing here handles is granted automatically.
    // Since Riftgate loads real third-party content (the YouTube trailer
    // iframe today, potentially other embedded pages later), that default
    // is worth overriding explicitly rather than relying on: nothing on
    // Riftgate's own feature list needs camera, microphone, geolocation,
    // notifications, MIDI, clipboard access, screen/window capture, or raw
    // USB/HID/serial device access, so all of those are denied outright.
    // "fullscreen" is the one exception — the YouTube player's own
    // fullscreen button depends on it, and it doesn't expose anything
    // sensitive.
    const ALLOWED_PERMISSIONS = new Set(["fullscreen"]);
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        callback(ALLOWED_PERMISSIONS.has(permission));
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
        return ALLOWED_PERMISSIONS.has(permission);
    });

    registerFreeGamesCoverCacheProtocol();
    setTimeout(pruneCoverCache, 20000);
    await createWindow();
    startDropzoneWatcher();

    // Free Games is lazy-loaded — its data is only fetched once the user
    // actually opens that section — so on a session where they never do,
    // the daily refresh would otherwise never get a chance to run at all.
    // This runs it once at startup instead, whenever it's actually due
    // (performFreeGamesRefresh itself isn't gated — this check is what
    // keeps it to "at least once every 24h" rather than every launch),
    // so the cached list stays fresh for whenever they do check it,
    // launch after launch. Runs in the background, after the window is
    // already up, so it never delays startup.
    if ((Date.now() - readFreeGamesLastRefresh()) >= FREEGAMES_FULL_REFRESH_MIN_AGE_MS) {
        performFreeGamesRefresh().catch((err) => {
            console.error("[free-games] startup refresh failed:", err.message || err);
        });
    }

    // A single one-shot check with no retry meant that if it happened to
    // fail once (a network hiccup, GitHub briefly unreachable, etc.),
    // the user would never be notified for the rest of that session even
    // though a real update existed — this retries a few times with
    // backoff, then re-checks periodically so a session left open for a
    // long time still eventually catches an update that becomes
    // available after startup.
    function checkForUpdatesWithRetry(attempt) {
        if (app.getVersion().includes("-")) return; // preview build: no update channel yet
        autoUpdater.checkForUpdates().catch((err) => {
            console.error(`[updater] check failed (attempt ${attempt}):`, err.message || err);
            if (attempt < 3) {
                setTimeout(() => checkForUpdatesWithRetry(attempt + 1), 15000 * attempt);
            }
        });
    }

    // Waits for the renderer to actually confirm its update listeners
    // are registered, instead of guessing with a fixed timeout — a
    // guess that fires even slightly too early means the notification
    // is silently lost forever, since Electron's IPC doesn't queue
    // messages sent before anything is listening. The startup animation
    // and general page-load time can vary enough (slower machines
    // especially) that a fixed few seconds isn't reliably safe. A
    // generous fallback still triggers the check even if that signal is
    // somehow never received, so a broken renderer doesn't block
    // updates from ever being checked.
    let rendererReadyForUpdates = false;
    ipcMain.once("renderer-ready-for-updates", () => {
        if (rendererReadyForUpdates) return;
        rendererReadyForUpdates = true;
        checkForUpdatesWithRetry(1);
    });

    setTimeout(() => {
        if (rendererReadyForUpdates) return;
        rendererReadyForUpdates = true;
        console.error("[updater] renderer-ready signal never arrived — checking anyway via fallback timeout.");
        checkForUpdatesWithRetry(1);
    }, 15000);

    // Re-checks every 4 hours (plus a random 0-30 min so installs don't all
    // hit GitHub at the same moment), so a session left open for days still
    // picks up a new release. The manual "Check for Updates" button is
    // unaffected and checks immediately.
    const scheduleNextUpdateCheck = () => {
        const delay = 4 * 60 * 60 * 1000 + Math.floor(Math.random() * 30 * 60 * 1000);
        setTimeout(() => {
            checkForUpdatesWithRetry(1);
            scheduleNextUpdateCheck();
        }, delay);
    };
    scheduleNextUpdateCheck();
});


console.log("=====================================");
console.log("Riftgate started");
console.log("Online cover fetch (SteamGridDB): via Supabase media-proxy Edge Function.");
console.log("=====================================");


// --- which service streams each show (New series / New anime) --
// TMDB /tv/{id}/watch/providers for the user's region: subscription first,
// then free/with ads, then rent/buy. Remembered on disk for 3 days.
const R2_TV_PROVIDERS_FILE = "cache-r2-tv-providers.json";
const R2_TV_PROVIDERS_TTL_MS = 3 * 24 * 60 * 60 * 1000;
ipcMain.handle("r2-tv-providers", async (event, { ids, countryCode, mediaType } = {}) => {
    const cc = typeof countryCode === "string" && /^[A-Z]{2}$/.test(countryCode) ? countryCode : "US";
    const kind = mediaType === "movie" ? "movie" : "tv";
    const list = (Array.isArray(ids) ? ids : []).map((n) => parseInt(n, 10)).filter((n) => n > 0).slice(0, 120);
    const cache = loadDataCache(R2_TV_PROVIDERS_FILE) || {};
    const out = {};
    const todo = [];
    for (const id of list) {
        const hit = cache[`${kind}:${cc}:${id}`];
        if (hit && Date.now() - (hit.at || 0) < R2_TV_PROVIDERS_TTL_MS) out[id] = hit.p;
        else todo.push(id);
    }
    let i = 0;
    const worker = async () => {
        while (i < todo.length) {
            const id = todo[i++];
            try {
                const data = await mediaProxyGetJsonPlain("tmdb", `/${kind}/${id}/watch/providers`, {});
                const r = (data && data.results && data.results[cc]) || {};
                const pick = (r.flatrate && r.flatrate[0]) || (r.free && r.free[0]) || (r.ads && r.ads[0]) || (r.rent && r.rent[0]) || (r.buy && r.buy[0]) || null;
                const p = pick ? {
                    name: pick.provider_name,
                    logo: pick.logo_path ? `https://image.tmdb.org/t/p/w92${pick.logo_path}` : null,
                    how: r.flatrate && r.flatrate[0] ? "stream" : ((r.free && r.free[0]) || (r.ads && r.ads[0]) ? "free" : "buy")
                } : null;
                out[id] = p;
                cache[`${kind}:${cc}:${id}`] = { p, at: Date.now() };
            } catch (err) {
                const old = cache[`${kind}:${cc}:${id}`];
                if (old) { out[id] = old.p; providers.servedSaved(old.at); } else out[id] = null;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(6, todo.length) }, worker));
    if (todo.length) {
        const keys = Object.keys(cache);
        if (keys.length > 4000) keys.sort((a, b) => (cache[a].at || 0) - (cache[b].at || 0)).slice(0, keys.length - 4000).forEach((k) => delete cache[k]);
        saveDataCache(R2_TV_PROVIDERS_FILE, cache);
    }
    return out;
});

// --- account and themes: engine/account.js, engine/themes.js ---------------------
require("./engine/account").register(ipcMain);
require("./engine/themes").register(ipcMain);

// --- show a library item in its folder ------------------------------
// Only for paths that are actually in the library (never an arbitrary path).
ipcMain.handle("r2-show-in-folder", async (event, itemPath) => {
    try {
        if (typeof itemPath !== "string" || !fs.existsSync(GAMES_FILE)) return false;
        const games = JSON.parse(fs.readFileSync(GAMES_FILE, "utf8"));
        if (!games.some((g) => g.path === itemPath)) return false;
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(itemPath) && !/^file:/i.test(itemPath)) return false; // steam:// etc.
        if (!fs.existsSync(itemPath)) return false;
        shell.showItemInFolder(itemPath);
        return true;
    } catch (err) {
        return false;
    }
});


// --- find a cover for anything that has none (or a broken one) -----
// One lookup per title, ever: hits are kept for good, misses for a week, in
// r2-covers.json, so a missing cover costs the APIs a single request.
const R2_COVER_MISS_MS = 7 * 24 * 3600 * 1000;
let r2CoverCache = null;
function r2CoverFile() { return path.join(app.getPath("userData"), "r2-covers.json"); }
function r2CoverLoad() {
    if (r2CoverCache) return r2CoverCache;
    try { r2CoverCache = JSON.parse(fs.readFileSync(r2CoverFile(), "utf8")) || {}; } catch (e) { r2CoverCache = {}; }
    return r2CoverCache;
}
let r2CoverSaveTimer = null;
function r2CoverSave() {
    clearTimeout(r2CoverSaveTimer);
    r2CoverSaveTimer = setTimeout(() => { try { fs.writeFileSync(r2CoverFile(), JSON.stringify(r2CoverCache)); } catch (e) { /* best effort */ } }, 1500);
}
const r2CoverPending = new Map();
async function r2LookupCover(title, kind, year) {
    const clean = String(title).replace(/\s*\((anime|series|film|movie|\d{4})\)\s*$/i, "").replace(/\s+[–-]\s+(season|part)\s+\d+.*$/i, "").trim();
    const tmdb = async (what) => {
        const q = { query: clean, include_adult: "false" };
        if (year) q[what === "movie" ? "year" : "first_air_date_year"] = String(year);
        let d = await mediaProxyGetJsonPlain("tmdb", `/search/${what}`, q);
        if ((!d || !d.results || !d.results.length) && year) d = await mediaProxyGetJsonPlain("tmdb", `/search/${what}`, { query: clean, include_adult: "false" });
        const hit = (d && d.results || []).find((r) => r.poster_path);
        return hit ? `https://image.tmdb.org/t/p/w500${hit.poster_path}` : null;
    };
    if (kind === "film") return (await tmdb("movie")) || (await tmdb("tv"));
    if (kind === "series" || kind === "anime" || kind === "show" || kind === "episode") return (await tmdb("tv")) || (await tmdb("movie"));
    if (kind === "book" || kind === "ebook" || kind === "comic" || kind === "manga") return await findOnlineBookCoverUrl(clean, "");
    // games, apps, deals, free games, library items: SteamGridDB (cached on disk by fetchOnlineCover)
    return await fetchOnlineCover(clean);
}
ipcMain.handle("r2-find-cover", async (event, { title, kind, year } = {}) => {
    if (typeof title !== "string" || !title.trim() || title.length > 200) return null;
    const key = `${String(kind || "").slice(0, 20)}|${title.trim().toLowerCase()}|${year || ""}`;
    const cache = r2CoverLoad();
    const c = cache[key];
    if (c && c.url) return c.url;
    if (c && !c.url && Date.now() - c.at < R2_COVER_MISS_MS) return null;
    if (r2CoverPending.has(key)) return r2CoverPending.get(key);
    const job = (async () => {
        let url = null;
        try { url = await r2LookupCover(title.trim(), kind, year); } catch (err) { console.error("[r2-cover]", err.message || err); return null; }
        cache[key] = { url: url || null, at: Date.now() };
        r2CoverSave();
        return url || null;
    })().finally(() => r2CoverPending.delete(key));
    r2CoverPending.set(key, job);
    return job;
});

// --- a wide picture for the banner -------------------------------------
// The banner needs landscape art. Steam games have their own (worked out in the
// renderer from the appid); for anything else, SteamGridDB's "heroes" (wide
// banners made for game libraries). Asked once per title: kept in r2-covers.json.
ipcMain.handle("r2-landscape-art", async (event, { title } = {}) => {
    if (typeof title !== "string" || !title.trim() || title.length > 200) return null;
    const key = `hero|${title.trim().toLowerCase()}`;
    const cache = r2CoverLoad();
    const c = cache[key];
    if (c && c.url) return c.url;
    if (c && !c.url && Date.now() - c.at < R2_COVER_MISS_MS) return null;
    let url = null;
    try {
        let match = null;
        for (const variant of generateNameVariants(title.trim()).slice(0, 3)) { match = await searchSteamGridDb(variant); if (match) break; }
        if (match) {
            const r = await mediaProxyGetJson("steamgriddb", `/heroes/game/${match.id}`, {});
            const hit = r && r.success && Array.isArray(r.data) ? r.data.find((x) => x && x.url && !x.nsfw) : null;
            url = hit ? hit.url : null;
        }
    } catch (err) {
        console.error("[r2-landscape-art]", err.message || err);
        return null;
    }
    cache[key] = { url, at: Date.now() };
    r2CoverSave();
    return url;
});

// --- guess whether something you add is a game, a VR game or an app
// From where it lives first (free, instant); a Steam game asks Steam once
// whether it's VR; anything still unknown gets one SteamGridDB lookup (a
// database of games). Every answer is remembered in r2-categories.json.
const R2_APP_FILES = /^(chrome|firefox|msedge|opera|launcher_opera|brave|vivaldi|discord|update|spotify|slack|ms-teams|teams|zoom|skype|whatsapp|telegram|signal|obs64|obs32|obs|vlc|winamp|audacity|photoshop|illustrator|adobe premiere pro|afterfx|lightroom|acrobat|acrord32|blender|gimp-\d[\d.]*|krita|inkscape|code|devenv|notepad\+\+|sublime_text|winword|excel|powerpnt|outlook|onenote|soffice|7zfm|winrar|steam|epicgameslauncher|galaxyclient|battle\.net|battle\.net launcher|upc|ubisoftconnect|eadesktop|origin|xboxpcapp|nvidia app|geforce experience|radeonsoftware|msiafterburner|razer synapse|lghub|icue|wallpaper32|wallpaper64|parsecd|anydesk|teamviewer|virtualbox|vmware|docker desktop|postman|figma|notion|obsidian|dropbox|onedrive|itunes|nordvpn|protonvpn|mbam|ccleaner64|ccleaner)$/i;
const R2_APP_NAMES = /^(google chrome|mozilla firefox|microsoft edge|opera( gx)?|brave|discord|spotify|slack|microsoft teams|zoom|skype|whatsapp|telegram( desktop)?|signal|obs studio|vlc( media player)?|audacity|adobe [a-z ]+|blender|gimp|krita|inkscape|visual studio( code)?|notepad\+\+|sublime text|microsoft (word|excel|powerpoint|outlook|onenote)|word|excel|powerpoint|outlook|libreoffice|7-zip|winrar|steam|epic games launcher|gog galaxy|battle\.net|ubisoft connect|ea app|ea|origin|xbox|nvidia app|geforce experience|amd software|msi afterburner|razer synapse|logitech g hub|icue|wallpaper engine|parsec|anydesk|teamviewer|virtualbox|vmware workstation|docker desktop|postman|figma|notion|obsidian|dropbox|onedrive|google drive|itunes|nordvpn|proton vpn|malwarebytes|ccleaner)$/i;
const R2_VR_PATH = /(\\oculus\\software\\|\\steamvr\\|\\meta quest\\|\\viveport\\)/i;
const R2_VR_NAME = /(\bvr\b|virtual reality)/i;
const R2_GAME_FOLDERS = [
    [/\\steamapps\\common\\/i, "your Steam library"], [/\\epic games\\/i, "your Epic Games folder"], [/\\gog games\\|\\gog galaxy\\games\\/i, "your GOG games"],
    [/\\riot games\\/i, "Riot Games"], [/\\ubisoft game launcher\\games\\/i, "your Ubisoft games"], [/\\ea games\\|\\origin games\\/i, "your EA games"],
    [/\\xboxgames\\/i, "your Xbox games"], [/\\itch\\apps\\/i, "your itch.io games"], [/\\rockstar games\\/i, "Rockstar Games"],
    [/\\amazon games\\library\\/i, "your Amazon games"], [/\\battle\.net\\(?!battle\.net)|\\blizzard\\/i, "your Battle.net games"], [/\\games\\/i, "a Games folder"]
];
let r2CategoryCache = null;
function r2CategoryMemo() {
    if (!r2CategoryCache) { try { r2CategoryCache = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "r2-categories.json"), "utf8")) || {}; } catch (e) { r2CategoryCache = {}; } }
    return r2CategoryCache;
}
function r2CategoryRemember(key, value) {
    r2CategoryMemo()[key] = value;
    try { fs.writeFileSync(path.join(app.getPath("userData"), "r2-categories.json"), JSON.stringify(r2CategoryCache)); } catch (e) { /* best effort */ }
    return value;
}
// A Steam game's appid from its install folder (steamapps\appmanifest_*.acf)
function r2SteamAppIdFor(exePath) {
    try {
        const m = /^(.*\\steamapps)\\common\\([^\\]+)/i.exec(exePath);
        if (!m) return null;
        for (const f of fs.readdirSync(m[1])) {
            if (!/^appmanifest_\d+\.acf$/i.test(f)) continue;
            const txt = fs.readFileSync(path.join(m[1], f), "utf8");
            const dir = /"installdir"\s+"([^"]+)"/i.exec(txt);
            if (dir && dir[1].toLowerCase() === m[2].toLowerCase()) return f.match(/\d+/)[0];
        }
    } catch (e) { /* not readable */ }
    return null;
}
async function r2SteamVr(appId) {
    const memo = r2CategoryMemo();
    if (memo[`steam:${appId}`] !== undefined) return memo[`steam:${appId}`];
    let vr = null;
    try {
        const { httpsGetJsonPlain } = require("./services/http");
        const d = await httpsGetJsonPlain(`https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(appId)}&filters=categories`);
        const entry = d && d[appId];
        vr = entry && entry.success && entry.data ? steam.categorizeSteamVrSupport(entry.data.categories) : null;
    } catch (e) { return null; }
    return r2CategoryRemember(`steam:${appId}`, vr);
}
// which Steam game each library item is (a steam:// link, an exe inside a
// Steam library folder, matched through its appmanifest, or a Steam desktop
// shortcut), for its achievements, its news and Steam's own playtime.
// Local files only, no network.
ipcMain.handle("r2-steam-appids", async (event, paths) => {
    const out = {};
    if (!Array.isArray(paths)) return out;
    for (const p of paths.slice(0, 2000)) {
        if (typeof p !== "string") continue;
        const m = /^steam:\/\/(?:rungameid|run)\/(\d+)/i.exec(p);
        const id = m ? m[1] : (/\.url$/i.test(p) ? platform.steamIdFromUrlFile(p) : r2SteamAppIdFor(p.replace(/\//g, "\\")));
        if (id) out[p] = id;
    }
    return out;
});
ipcMain.handle("r2-detect-category", async (event, { path: itemPath, name } = {}) => {
    try {
        const raw = String(itemPath || "");
        const p = raw.replace(/\//g, "\\");
        const n = String(name || "").trim();
        const file = (p.split("\\").pop() || "").replace(/\.(exe|lnk|url|bat|cmd)$/i, "");
        // VR first: a VR game can live in any store's folder
        if (R2_VR_PATH.test(p)) return { category: "vr", reason: /oculus|meta quest/i.test(p) ? "It's in your Meta / Oculus games" : /viveport/i.test(p) ? "It's a Viveport game" : "It's part of SteamVR" };
        const steamId = (/^steam:\/\/(?:rungameid|run)\/(\d+)/i.exec(raw) || [])[1] || r2SteamAppIdFor(p);
        if (steamId) {
            const vr = await r2SteamVr(steamId);
            if (vr === "native") return { category: "vr", reason: "Steam lists it as VR only" };
            return { category: "game", reason: vr === "adapted" ? "A Steam game (it also works in VR)" : "It's a Steam game" };
        }
        if (/^(com\.epicgames\.launcher|uplay|origin2?|battlenet|goggalaxy|riotclient|itch|heroic):\/\//i.test(raw))
            return { category: R2_VR_NAME.test(n) ? "vr" : "game", reason: "It opens through a game store" };
        for (const [re, where] of R2_GAME_FOLDERS) {
            if (re.test(p) && !R2_APP_FILES.test(file)) return { category: R2_VR_NAME.test(n) ? "vr" : "game", reason: `It's in ${where}` };
        }
        if (R2_APP_FILES.test(file) || R2_APP_NAMES.test(n)) return { category: "app", reason: "It's a well-known app" };
        if (R2_VR_NAME.test(n)) return { category: "vr", reason: "Its name says VR" };
        if (!n) return { category: null, reason: null };
        const key = `name:${n.toLowerCase()}`;
        const memo = r2CategoryMemo();
        if (memo[key]) return memo[key];
        let found = false;
        for (const variant of generateNameVariants(n).slice(0, 3)) {
            if (await searchSteamGridDb(variant)) { found = true; break; }
        }
        return r2CategoryRemember(key, found
            ? { category: "game", reason: "It's listed as a game on SteamGridDB" }
            : { category: "app", reason: "It isn't in any game database, so most likely an app" });
    } catch (err) {
        console.error("[r2-detect-category]", err.message || err);
        return { category: null, reason: null };
    }
});

// --- Journal/preferences store and Import from Riftgate ---------
// --- outside sources: health and Try again (engine/providers.js) --------------
ipcMain.handle("r2-provider-status", () => providers.status());
ipcMain.handle("r2-provider-retry", (event, id) => { providers.retry(typeof id === "string" ? id : undefined); return providers.status(); });

{
    // the Journal and preferences, and their sync to your account (engine/sync.js)
    const r2store = require("./services/r2-store").register(ipcMain, app);
    const sync = require("./engine/sync").register(ipcMain, r2store);
    require("./engine/core/session").onSignedIn(() => sync.soon(500));
}

}
} };
__defs[1] = { file: "/app/web/shims/electron.js", deps: {"./events":2,"./path":3,"./fs":4,"./buffer":5}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Electron, as far as the engine needs it, in a browser tab. The engine talks
// to "its window" through these objects; on the web the window is the page
// itself, so webContents.send() reaches the web bridge (web/bridge.js), file
// dialogs become the browser's file picker, and "Save as…" becomes a download.
"use strict";
const EventEmitter = require("./events");
const path = require("./path");
const fs = require("./fs");
const { Buffer } = require("./buffer");

const cfg = () => (globalThis.__RG_WEB || {});
const noop = () => {};
const resolved = (v) => () => Promise.resolve(v);
const PORT = 41414;
const PAGE_URL = `http://127.0.0.1:${PORT}/`;

// ---- ipcMain: handlers the web bridge calls ----
const handlers = new Map();
const listeners = new EventEmitter();
const ipcMain = {
    handle(ch, fn) { handlers.set(ch, fn); },
    handleOnce(ch, fn) { handlers.set(ch, (...a) => { handlers.delete(ch); return fn(...a); }); },
    removeHandler(ch) { handlers.delete(ch); },
    on(ch, fn) { listeners.on(ch, fn); return ipcMain; },
    once(ch, fn) { listeners.once(ch, fn); return ipcMain; },
    off(ch, fn) { listeners.off(ch, fn); return ipcMain; },
    removeListener(ch, fn) { listeners.off(ch, fn); return ipcMain; },
    removeAllListeners(ch) { listeners.removeAllListeners(ch); return ipcMain; },
    __handlers: handlers, __listeners: listeners
};

// ---- nativeImage ----
function image(dataUrl) {
    return { isEmpty: () => !dataUrl, toDataURL: () => dataUrl || "", toPNG: () => Buffer.alloc(0), toJPEG: () => Buffer.alloc(0), getSize: () => ({ width: 0, height: 0 }),
        resize() { return this; }, crop() { return this; }, setTemplateImage: noop, getBitmap: () => Buffer.alloc(0) };
}
const nativeImage = { createFromPath: () => image(""), createFromDataURL: (d) => image(d), createFromBuffer: () => image(""), createEmpty: () => image("") };

// ---- the window: the page itself ----
const toPage = new EventEmitter(); // the web bridge listens here
let theWindow = null;
class WebContents extends EventEmitter {
    constructor() { super(); this.id = 1; this.session = session.defaultSession; this._zoom = 1; }
    send(ch, ...args) { toPage.emit("message", ch, args); }
    getURL() { return PAGE_URL; }
    isCrashed() { return false; }
    isDestroyed() { return false; }
    isLoading() { return false; }
    setZoomFactor(z) { this._zoom = z; }
    getZoomFactor() { return this._zoom; }
    executeJavaScript() { return Promise.resolve(); }
    capturePage() { return Promise.resolve(image("")); }
    setWindowOpenHandler() {}
    openDevTools() {} closeDevTools() {} reload() { location.reload(); }
    setBackgroundThrottling() {} setAudioMuted() {} focus() {}
    insertCSS() { return Promise.resolve(""); }
}
class BrowserWindow extends EventEmitter {
    constructor() {
        super();
        this.id = 1; this.webContents = new WebContents(); this._full = false; theWindow = this;
        document.addEventListener("fullscreenchange", () => { this._full = !!document.fullscreenElement; this.emit(this._full ? "enter-full-screen" : "leave-full-screen"); });
    }
    loadURL() { setTimeout(() => { this.emit("ready-to-show"); this.webContents.emit("did-finish-load"); this.webContents.emit("dom-ready"); }); return Promise.resolve(); }
    loadFile(...a) { return this.loadURL(...a); }
    isDestroyed() { return false; } isVisible() { return document.visibilityState === "visible"; } isFocused() { return document.hasFocus(); }
    isMinimized() { return false; } isMaximized() { return true; } isFullScreen() { return !!document.fullscreenElement; }
    setFullScreen(on) { try { if (on && !document.fullscreenElement) document.documentElement.requestFullscreen(); else if (!on && document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* needs a click */ } }
    show() {} hide() {} focus() { window.focus(); } blur() {} restore() {} minimize() {} maximize() {} unmaximize() {} close() {} destroy() {}
    setMenu() {} removeMenu() {} setMenuBarVisibility() {} setAutoHideMenuBar() {} setTitle(t) { document.title = t; } getTitle() { return document.title; }
    setIcon() {} setBounds() {} getBounds() { return { x: 0, y: 0, width: innerWidth, height: innerHeight }; } getSize() { return [innerWidth, innerHeight]; } setSize() {} center() {}
    setMinimumSize() {} setSkipTaskbar() {} setAlwaysOnTop() {} flashFrame() {} setProgressBar() {} setOverlayIcon() {} setThumbarButtons() {} moveTop() {}
    setBackgroundColor() {} setOpacity() {} setResizable() {} setFullScreenable() {}
    static getAllWindows() { return theWindow ? [theWindow] : []; }
    static getFocusedWindow() { return theWindow; }
    static fromWebContents() { return theWindow; }
}

// ---- app ----
const app = new EventEmitter();
const PATHS = { userData: "/userData", appData: "/appData", home: "/home", documents: "/documents", downloads: "/downloads", temp: "/tmp", desktop: "/desktop",
    pictures: "/pictures", music: "/music", videos: "/videos", exe: "/app/Riftgate", logs: "/userData/logs", cache: "/cache", sessionData: "/userData" };
Object.assign(app, {
    name: "Riftgate", isPackaged: true,
    commandLine: { appendSwitch: noop, hasSwitch: () => false, getSwitchValue: () => "" },
    dock: { hide: noop, show: noop, setBadge: noop, bounce: noop },
    getPath: (n) => PATHS[n] || "/" + n,
    setPath: (n, p) => { PATHS[n] = p; },
    getVersion: () => cfg().version || "0.0.0",
    getName: () => "Riftgate",
    getLocale: () => navigator.language || "en-US",
    getSystemLocale: () => navigator.language || "en-US",
    getPreferredSystemLanguages: () => navigator.languages || ["en-US"],
    getAppPath: () => "/app",
    whenReady: () => Promise.resolve(),
    isReady: () => true,
    requestSingleInstanceLock: () => true,
    hasSingleInstanceLock: () => true,
    releaseSingleInstanceLock: noop,
    setLoginItemSettings: noop,
    getLoginItemSettings: () => ({ openAtLogin: false, wasOpenedAtLogin: false }),
    setAppUserModelId: noop, setAsDefaultProtocolClient: () => false, isDefaultProtocolClient: () => false,
    getApplicationNameForProtocol: () => "",
    getGPUInfo: resolved({}), getGPUFeatureStatus: () => ({}),
    getFileIcon: resolved(image("")),
    // "restart Riftgate" (after restoring a backup) = reload the page once everything is saved
    relaunch: () => { app.__relaunch = true; },
    quit: () => { if (app.__relaunch) fs.__flush().then(() => location.reload()); },
    exit: () => { if (app.__relaunch) fs.__flush().then(() => location.reload()); },
    focus: noop, hide: noop, show: noop,
    setBadgeCount: () => false, disableHardwareAcceleration: noop, setAccessibilitySupportEnabled: noop,
    getAppMetrics: () => [], setUserTasks: () => true, setJumpList: noop
});

// ---- dialogs: the browser's file picker, and downloads for "Save as…" ----
let pickSeq = 0;
function pickFiles(opts = {}) {
    const props = opts.properties || ["openFile"];
    if (props.includes("openDirectory")) return Promise.resolve({ canceled: true, filePaths: [], webUnsupported: "folders" });
    return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = props.includes("multiSelections");
        const exts = [].concat(...(opts.filters || []).map((f) => f.extensions || [])).filter((e) => e && e !== "*");
        if (exts.length) input.accept = exts.map((e) => "." + e).join(",");
        input.style.display = "none";
        document.body.appendChild(input);
        let done = false;
        const finish = (r) => { if (done) return; done = true; input.remove(); resolve(r); };
        input.addEventListener("cancel", () => finish({ canceled: true, filePaths: [] }));
        input.addEventListener("change", async () => {
            const list = [...(input.files || [])];
            if (!list.length) return finish({ canceled: true, filePaths: [] });
            const dir = `/picked/${Date.now()}-${++pickSeq}`;
            const paths = [];
            for (const f of list) {
                const p = path.join(dir, f.name.replace(/[\\/]/g, "_"));
                fs.writeFileSync(p, new Uint8Array(await f.arrayBuffer()));
                paths.push(p);
            }
            finish({ canceled: false, filePaths: paths });
        });
        input.click();
    });
}
const dialog = {
    showOpenDialog: (a, b) => pickFiles(b || a),
    showOpenDialogSync: () => undefined,
    showSaveDialog: (a, b) => { const o = b || a || {}; const name = path.basename(o.defaultPath || "riftgate-file") || "riftgate-file"; return Promise.resolve({ canceled: false, filePath: "/downloads/" + name }); },
    showSaveDialogSync: (a, b) => "/downloads/" + path.basename(((b || a || {}).defaultPath) || "riftgate-file"),
    showMessageBox: (a, b) => { const o = b || a || {}; const ok = !o.buttons || o.buttons.length < 2 ? true : window.confirm([o.message, o.detail].filter(Boolean).join("\n\n")); return Promise.resolve({ response: ok ? (o.defaultId || 0) : (o.cancelId != null ? o.cancelId : 1), checkboxChecked: false }); },
    showMessageBoxSync: (a, b) => { const o = b || a || {}; if (!o.buttons || o.buttons.length < 2) return 0; return window.confirm([o.message, o.detail].filter(Boolean).join("\n\n")) ? (o.defaultId || 0) : (o.cancelId != null ? o.cancelId : 1); },
    showErrorBox: (t, c) => console.warn("[Riftgate]", t, c)
};

// ---- shell ----
const shell = {
    openExternal: (url) => { try { const u = new URL(url); if (!/^(https?|mailto|steam|com\.epicgames\.launcher):$/.test(u.protocol)) return Promise.resolve(); if (globalThis.__RG_NATIVE) globalThis.__RG_NATIVE.send({ t: "open", url: u.href }); else window.open(u.href, "_blank", "noopener,noreferrer"); } catch (e) { /* not a URL */ } return Promise.resolve(); },
    openPath: () => Promise.resolve("Opening files on your computer only works in the Riftgate app."),
    showItemInFolder: noop, trashItem: (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* gone */ } return Promise.resolve(); },
    beep: noop, readShortcutLink: () => ({})
};

// ---- notifications: the browser's, once allowed ----
class Notification extends EventEmitter {
    constructor(o = {}) { super(); this.o = o; }
    static isSupported() { return !!globalThis.__RG_NATIVE || "Notification" in globalThis; }
    show() {
        if (globalThis.__RG_NATIVE) { globalThis.__RG_NATIVE.send({ t: "notify", title: this.o.title || "Riftgate", body: this.o.body || "" }); this.emit("show"); return; }
        if (!Notification.isSupported()) return;
        const go = () => { try { const n = new globalThis.Notification(this.o.title || "Riftgate", { body: this.o.body || "", icon: "web-icons/icon-192.png", silent: !!this.o.silent }); n.onclick = () => { window.focus(); this.emit("click"); }; n.onclose = () => this.emit("close"); this.emit("show"); } catch (e) { /* not allowed here */ } };
        if (globalThis.Notification.permission === "granted") go();
        else if (globalThis.Notification.permission === "default") globalThis.Notification.requestPermission().then((p) => { if (p === "granted") go(); }).catch(noop);
    }
    close() {}
}

// ---- the rest: stand-ins that do nothing on the web ----
const session = { defaultSession: {
    webRequest: { onHeadersReceived: noop, onBeforeRequest: noop, onBeforeSendHeaders: noop, onCompleted: noop, onErrorOccurred: noop },
    setPermissionRequestHandler: noop, setPermissionCheckHandler: noop, setDevicePermissionHandler: noop, setDisplayMediaRequestHandler: noop,
    clearCache: resolved(), clearStorageData: resolved(), clearHostResolverCache: resolved(), setProxy: resolved(), setUserAgent: noop, getUserAgent: () => navigator.userAgent,
    cookies: { get: resolved([]), set: resolved(), remove: resolved(), flushStore: resolved() }, protocol: { handle: noop, registerFileProtocol: noop },
    on: noop, once: noop, setSpellCheckerEnabled: noop
}, fromPartition() { return session.defaultSession; } };
class Tray extends EventEmitter { setToolTip() {} setContextMenu() {} setImage() {} destroy() {} isDestroyed() { return false; } displayBalloon() {} setTitle() {} }
const Menu = { buildFromTemplate: (t) => ({ items: t || [], popup: noop, append: noop }), setApplicationMenu: noop, getApplicationMenu: () => null };
class MenuItem { constructor(o) { Object.assign(this, o); } }
const safeStorage = {
    // on the web the session lives in this browser's own storage, like any website's sign-in
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from("rgweb1:" + s),
    decryptString: (b) => { const s = Buffer.from(b).toString(); return s.startsWith("rgweb1:") ? s.slice(7) : s; }
};
const protocol = { registerSchemesAsPrivileged: noop, handle: noop, unhandle: noop, registerFileProtocol: noop, registerBufferProtocol: noop, registerStringProtocol: noop, interceptFileProtocol: noop, isProtocolHandled: () => false };
const clipboard = { writeText: (t) => { navigator.clipboard && navigator.clipboard.writeText(String(t)).catch(noop); }, readText: () => "", writeImage: noop, readImage: () => image(""), clear: noop };
const screen = Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ id: 1, scaleFactor: devicePixelRatio || 1, size: { width: screen_w(), height: screen_h() }, workAreaSize: { width: screen_w(), height: screen_h() }, bounds: { x: 0, y: 0, width: screen_w(), height: screen_h() }, workArea: { x: 0, y: 0, width: screen_w(), height: screen_h() } }), getAllDisplays() { return [this.getPrimaryDisplay()]; }, getDisplayNearestPoint() { return this.getPrimaryDisplay(); }, getDisplayMatching() { return this.getPrimaryDisplay(); }, getCursorScreenPoint: () => ({ x: 0, y: 0 }) });
function screen_w() { return (globalThis.screen && globalThis.screen.width) || innerWidth; }
function screen_h() { return (globalThis.screen && globalThis.screen.height) || innerHeight; }
const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleTime: () => 0, getSystemIdleState: () => "active", isOnBatteryPower: () => false });
const nativeTheme = Object.assign(new EventEmitter(), { get shouldUseDarkColors() { return matchMedia("(prefers-color-scheme: dark)").matches; }, themeSource: "system" });
const globalShortcut = { register: () => false, unregister: noop, unregisterAll: noop, isRegistered: () => false };
const webContents = { getAllWebContents: () => (theWindow ? [theWindow.webContents] : []), getFocusedWebContents: () => theWindow && theWindow.webContents, fromId: () => theWindow && theWindow.webContents };
const desktopCapturer = { getSources: resolved([]) };
const crashReporter = { start: noop };
const contentTracing = {};
const net = { isOnline: () => navigator.onLine, online: navigator.onLine };
const powerSaveBlocker = { start: () => 0, stop: noop, isStarted: () => false };
const systemPreferences = { getAccentColor: () => "2f6fedff", on: noop, isDarkMode: () => nativeTheme.shouldUseDarkColors, getMediaAccessStatus: () => "denied", askForMediaAccess: resolved(false) };

module.exports = { app, BrowserWindow, ipcMain, dialog, shell, Notification, Tray, Menu, MenuItem, nativeImage, safeStorage, protocol, session, clipboard, screen,
    powerMonitor, nativeTheme, globalShortcut, webContents, desktopCapturer, crashReporter, contentTracing, net, powerSaveBlocker, systemPreferences,
    __toPage: toPage, __pageUrl: PAGE_URL };

}
} };
__defs[2] = { file: "/app/web/shims/events.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
"use strict";
class EventEmitter {
    constructor() { this._ev = Object.create(null); }
    on(n, f) { (this._ev[n] || (this._ev[n] = [])).push(f); return this; }
    addListener(n, f) { return this.on(n, f); }
    prependListener(n, f) { (this._ev[n] || (this._ev[n] = [])).unshift(f); return this; }
    once(n, f) { const w = (...a) => { this.off(n, w); f.apply(this, a); }; w._orig = f; return this.on(n, w); }
    off(n, f) { const l = this._ev[n]; if (l) this._ev[n] = l.filter((x) => x !== f && x._orig !== f); return this; }
    removeListener(n, f) { return this.off(n, f); }
    removeAllListeners(n) { if (n) delete this._ev[n]; else this._ev = Object.create(null); return this; }
    emit(n, ...a) {
        const l = this._ev[n];
        if (!l || !l.length) { if (n === "error") { const e = a[0]; console.warn("[web] unhandled error event", e); } return false; }
        for (const f of l.slice()) { try { f.apply(this, a); } catch (e) { console.error(e); } }
        return true;
    }
    listenerCount(n) { return (this._ev[n] || []).length; }
    listeners(n) { return (this._ev[n] || []).slice(); }
    setMaxListeners() { return this; }
}
EventEmitter.EventEmitter = EventEmitter;
EventEmitter.once = (em, n) => new Promise((r) => em.once(n, (...a) => r(a)));
module.exports = EventEmitter;

}
} };
__defs[3] = { file: "/app/web/shims/path.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// POSIX path for the browser engine (every path in the web version is /like/this).
"use strict";
function normalizeArray(parts, allowAbove) {
    const out = [];
    for (const p of parts) {
        if (!p || p === ".") continue;
        if (p === "..") { if (out.length && out[out.length - 1] !== "..") out.pop(); else if (allowAbove) out.push(".."); }
        else out.push(p);
    }
    return out;
}
const toSlash = (p) => String(p == null ? "" : p).replace(/\\/g, "/");
const path = {
    sep: "/", delimiter: ":",
    normalize(p) { p = toSlash(p); const abs = p.startsWith("/"); const trail = p.endsWith("/"); let s = normalizeArray(p.split("/"), !abs).join("/"); if (!s && !abs) s = "."; if (s && trail) s += "/"; return (abs ? "/" : "") + s; },
    join(...a) { const j = a.map(toSlash).filter((x) => x !== "").join("/"); return j ? path.normalize(j) : "."; },
    resolve(...a) { let r = ""; for (let i = a.length - 1; i >= 0 && !r.startsWith("/"); i--) { const s = toSlash(a[i]); if (s) r = s + (r ? "/" + r : ""); } if (!r.startsWith("/")) r = "/" + r; const n = "/" + normalizeArray(r.split("/"), false).join("/"); return n; },
    isAbsolute(p) { return toSlash(p).startsWith("/"); },
    dirname(p) { p = toSlash(p).replace(/\/+$/, ""); const i = p.lastIndexOf("/"); if (i < 0) return "."; if (i === 0) return "/"; return p.slice(0, i); },
    basename(p, ext) { p = toSlash(p).replace(/\/+$/, ""); let b = p.slice(p.lastIndexOf("/") + 1); if (ext && b.endsWith(ext) && b !== ext) b = b.slice(0, -ext.length); return b; },
    extname(p) { const b = path.basename(p); const i = b.lastIndexOf("."); return i <= 0 ? "" : b.slice(i); },
    relative(from, to) { const f = path.resolve(from).split("/").filter(Boolean), t = path.resolve(to).split("/").filter(Boolean); let i = 0; while (i < f.length && i < t.length && f[i] === t[i]) i++; return [...Array(f.length - i).fill(".."), ...t.slice(i)].join("/"); },
    parse(p) { const base = path.basename(p), ext = path.extname(p); const dir = path.dirname(p); return { root: toSlash(p).startsWith("/") ? "/" : "", dir, base, ext, name: ext ? base.slice(0, -ext.length) : base }; },
    format(o) { return (o.dir ? o.dir + "/" : "") + (o.base || (o.name || "") + (o.ext || "")); },
    toNamespacedPath(p) { return p; }
};
path.posix = path; path.win32 = path;
module.exports = path;

}
} };
__defs[4] = { file: "/app/web/shims/fs.js", deps: {"./path":3,"./buffer":5,"./events":2}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// The engine's files, in the browser: an in-memory file system that is loaded
// from IndexedDB before the engine starts (web/runtime.js) and saved back to it
// a moment after every change. Paths are POSIX; the user's data lives under
// /userData just like it lives in AppData on Windows.
//
// A file written under /downloads/ is handed to the browser as a download (a
// backup, an exported theme…), which is how "Save as…" works on the web.
"use strict";
const path = require("./path");
const { Buffer } = require("./buffer");
const EventEmitter = require("./events");

const files = new Map();   // path -> { d: Uint8Array | string, m: mtimeMs }
const dirs = new Set(["/"]);
const dirty = new Set();
let db = null, flushTimer = null;

const norm = (p) => path.resolve(String(p instanceof URL ? p.pathname : p));
function err(code, p, syscall) { const e = new Error(`${code}: ${syscall || "fs"} '${p}'`); e.code = code; e.path = p; e.syscall = syscall; e.errno = -2; return e; }
const asBuf = (d) => (typeof d === "string" ? Buffer.from(d) : Buffer.from(d));
function addDirs(p) { let d = path.dirname(p); while (d && !dirs.has(d)) { dirs.add(d); dirty.add("__dirs__"); d = path.dirname(d); } }

// ---- persistence ----
function load(database, entries, dirList) {
    db = database;
    for (const [k, v] of entries) files.set(k, v);
    for (const d of dirList || []) dirs.add(d);
    for (const k of files.keys()) addDirs(k);
    dirty.clear();
}
function touch(p) {
    dirty.add(p);
    if (p.startsWith("/downloads/")) { if (!/\.(part|tmp)$/.test(p) && files.has(p)) download(p); return; }
    if (!db || flushTimer) return;
    flushTimer = setTimeout(flush, 400);
}
function flush() {
    flushTimer = null;
    if (!db || !dirty.size) return Promise.resolve();
    const tx = db.transaction("files", "readwrite"), st = tx.objectStore("files");
    for (const p of dirty) {
        if (p === "__dirs__") st.put([...dirs], "__dirs__");
        else if (p.startsWith("/downloads/") || p.startsWith("/tmp/")) continue;
        else if (files.has(p)) st.put(files.get(p), p);
        else st.delete(p);
    }
    dirty.clear();
    return new Promise((r) => { tx.oncomplete = tx.onerror = tx.onabort = () => r(); });
}
function download(p) {
    // wait for the last write (a zip is often written in one go, but a stream may append)
    clearTimeout(download._t && download._t[p]);
    download._t = download._t || {};
    download._t[p] = setTimeout(() => {
        const f = files.get(p); if (!f) return;
        // the Android app: the person picks where to keep it
        if (globalThis.__RG_NATIVE) { globalThis.__RG_NATIVE.call({ t: "save", name: path.basename(p), mime: "application/octet-stream", b64: Buffer.from(typeof f.d === "string" ? Buffer.from(f.d) : f.d).toString("base64") }); return; }
        const blob = new Blob([typeof f.d === "string" ? f.d : f.d], { type: "application/octet-stream" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = path.basename(p);
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }, 300);
}

// ---- sync API ----
function existsSync(p) { p = norm(p); return files.has(p) || dirs.has(p); }
function readFileSync(p, o) {
    const enc = typeof o === "string" ? o : o && o.encoding;
    if (typeof p === "number") p = fds.get(p).p;
    p = norm(p);
    const f = files.get(p);
    if (!f) throw err(dirs.has(p) ? "EISDIR" : "ENOENT", p, "open");
    if (enc) return typeof f.d === "string" && /^utf-?8$/i.test(enc) ? f.d : asBuf(f.d).toString(enc);
    return asBuf(f.d);
}
function writeFileSync(p, data, o) {
    if (typeof p === "number") p = fds.get(p).p;
    p = norm(p);
    if (dirs.has(p)) throw err("EISDIR", p, "open");
    const enc = typeof o === "string" ? o : o && o.encoding;
    const flag = o && o.flag;
    if (flag && flag.includes("x") && files.has(p)) throw err("EEXIST", p, "open");
    if (!dirs.has(path.dirname(p))) addDirs(p);
    let d;
    if (typeof data === "string") d = enc && !/^utf-?8$/i.test(enc) ? new Uint8Array(Buffer.from(data, enc)) : data;
    else if (data instanceof ArrayBuffer) d = new Uint8Array(data.slice(0));
    else if (ArrayBuffer.isView(data)) d = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    else d = String(data);
    if (flag && flag.includes("a") && files.has(p)) return appendFileSync(p, data, o);
    files.set(p, { d, m: Date.now() });
    touch(p);
}
function appendFileSync(p, data) {
    p = norm(p);
    const f = files.get(p);
    if (!f) return writeFileSync(p, data);
    if (typeof f.d === "string" && typeof data === "string") f.d += data;
    else f.d = new Uint8Array(Buffer.concat([asBuf(f.d), asBuf(data)]));
    f.m = Date.now(); touch(p);
}
function mkdirSync(p, o) {
    p = norm(p);
    if (files.has(p)) throw err("EEXIST", p, "mkdir");
    if (dirs.has(p)) { if (o && o.recursive) return undefined; throw err("EEXIST", p, "mkdir"); }
    if (!dirs.has(path.dirname(p)) && !(o && o.recursive)) throw err("ENOENT", p, "mkdir");
    addDirs(p + "/x"); dirs.add(p); dirty.add("__dirs__"); touch("__dirs__");
    return p;
}
function children(p) {
    const pre = p === "/" ? "/" : p + "/", out = new Map();
    for (const k of files.keys()) if (k.startsWith(pre)) { const rest = k.slice(pre.length); const n = rest.split("/")[0]; out.set(n, rest.includes("/") ? "d" : (out.get(n) || "f")); }
    for (const k of dirs) if (k.startsWith(pre) && k !== p) { const n = k.slice(pre.length).split("/")[0]; if (n) out.set(n, "d"); }
    return out;
}
function dirent(name, kind, parent) { return { name, parentPath: parent, path: parent, isFile: () => kind === "f", isDirectory: () => kind === "d", isSymbolicLink: () => false }; }
function readdirSync(p, o) {
    p = norm(p);
    if (!dirs.has(p)) throw err(files.has(p) ? "ENOTDIR" : "ENOENT", p, "scandir");
    const c = children(p);
    if (o && o.recursive) {
        const all = [];
        const walk = (dir, rel) => { for (const [n, k] of children(dir)) { const r = rel ? rel + "/" + n : n; all.push(o.withFileTypes ? dirent(n, k, dir) : r); if (k === "d") walk(dir === "/" ? "/" + n : dir + "/" + n, r); } };
        walk(p, "");
        return all;
    }
    return o && o.withFileTypes ? [...c].map(([n, k]) => dirent(n, k, p)) : [...c.keys()];
}
function stat(p) {
    p = norm(p);
    const f = files.get(p);
    if (!f && !dirs.has(p)) throw err("ENOENT", p, "stat");
    const size = f ? (typeof f.d === "string" ? Buffer.byteLength(f.d) : f.d.byteLength) : 0;
    const m = f ? f.m : 0;
    return { size, mtimeMs: m, mtime: new Date(m), ctimeMs: m, ctime: new Date(m), birthtimeMs: m, birthtime: new Date(m), atimeMs: m, atime: new Date(m), mode: f ? 0o100644 : 0o40755,
        isFile: () => !!f, isDirectory: () => !f, isSymbolicLink: () => false };
}
function statSync(p, o) { try { return stat(p); } catch (e) { if (o && o.throwIfNoEntry === false) return undefined; throw e; } }
function copyFileSync(a, b) { a = norm(a); b = norm(b); const f = files.get(a); if (!f) throw err("ENOENT", a, "copyfile"); addDirs(b); files.set(b, { d: typeof f.d === "string" ? f.d : f.d.slice(), m: Date.now() }); touch(b); }
function cpSync(a, b) {
    a = norm(a); b = norm(b);
    if (files.has(a)) return copyFileSync(a, b);
    if (!dirs.has(a)) throw err("ENOENT", a, "cp");
    for (const k of [...files.keys()]) if (k.startsWith(a + "/")) copyFileSync(k, b + k.slice(a.length));
    for (const d of [...dirs]) if (d === a || d.startsWith(a + "/")) dirs.add(b + d.slice(a.length));
    touch("__dirs__");
}
function renameSync(a, b) {
    a = norm(a); b = norm(b);
    if (files.has(a)) { addDirs(b); files.set(b, files.get(a)); files.delete(a); touch(a); touch(b); return; }
    if (!dirs.has(a)) throw err("ENOENT", a, "rename");
    for (const k of [...files.keys()]) if (k.startsWith(a + "/")) { files.set(b + k.slice(a.length), files.get(k)); files.delete(k); touch(k); touch(b + k.slice(a.length)); }
    for (const d of [...dirs]) if (d === a || d.startsWith(a + "/")) { dirs.delete(d); dirs.add(b + d.slice(a.length)); }
    touch("__dirs__");
}
function unlinkSync(p) { p = norm(p); if (!files.has(p)) throw err("ENOENT", p, "unlink"); files.delete(p); touch(p); }
function rmSync(p, o) {
    p = norm(p);
    if (files.has(p)) return unlinkSync(p);
    if (!dirs.has(p)) { if (o && o.force) return; throw err("ENOENT", p, "rm"); }
    for (const k of [...files.keys()]) if (k.startsWith(p + "/")) { files.delete(k); touch(k); }
    for (const d of [...dirs]) if (d === p || d.startsWith(p + "/")) dirs.delete(d);
    touch("__dirs__");
}
function rmdirSync(p, o) { return rmSync(p, Object.assign({ recursive: true }, o)); }
function accessSync(p) { if (!existsSync(p)) throw err("ENOENT", norm(p), "access"); }
function realpathSync(p) { return norm(p); }
realpathSync.native = realpathSync;
function utimesSync(p, a, m) { p = norm(p); const f = files.get(p); if (f) { f.m = m instanceof Date ? m.getTime() : (typeof m === "number" ? (m < 1e12 ? m * 1000 : m) : Date.now()); touch(p); } }

// file descriptors (only for reading a file's first bytes, or writing one in pieces)
const fds = new Map(); let nextFd = 10;
function openSync(p, flags) { p = norm(p); if (!/[wa]/.test(String(flags || "r")) && !files.has(p)) throw err("ENOENT", p, "open"); if (/w/.test(String(flags))) writeFileSync(p, ""); const fd = nextFd++; fds.set(fd, { p, pos: 0 }); return fd; }
function readSync(fd, buf, off = 0, len = buf.length, pos = null) { const h = fds.get(fd); const data = asBuf(files.get(h.p).d); const start = pos == null ? h.pos : pos; const chunk = data.subarray(start, start + len); buf.set(chunk, off); if (pos == null) h.pos += chunk.length; return chunk.length; }
function writeSync(fd, data) { const h = fds.get(fd); appendFileSync(h.p, data); return data.length; }
function closeSync(fd) { fds.delete(fd); }
function fstatSync(fd) { return stat(fds.get(fd).p); }

// ---- streams ----
function createWriteStream(p, o) {
    p = norm(p);
    const ws = new EventEmitter(), chunks = [];
    let closed = false;
    const append = o && (o.flags === "a" || o.flags === "a+");
    ws.writable = true;
    ws.write = (c, enc, cb) => { chunks.push(typeof c === "string" ? Buffer.from(c, typeof enc === "string" ? enc : "utf8") : Buffer.from(c)); if (typeof enc === "function") enc(); else if (cb) cb(); return true; };
    ws.end = (c, enc, cb) => {
        if (typeof c === "function") { cb = c; c = null; }
        if (c) ws.write(c, enc);
        if (closed) return ws; closed = true;
        const data = Buffer.concat(chunks);
        try { if (append && files.has(p)) appendFileSync(p, data); else writeFileSync(p, data); } catch (e) { setTimeout(() => ws.emit("error", e)); return ws; }
        setTimeout(() => { ws.emit("finish"); ws.emit("close"); if (cb) cb(); });
        return ws;
    };
    ws.close = (cb) => ws.end(cb);
    ws.destroy = () => { closed = true; ws.emit("close"); };
    ws.cork = ws.uncork = () => {};
    setTimeout(() => ws.emit("open"));
    return ws;
}
function createReadStream(p) {
    const rs = new EventEmitter();
    setTimeout(() => { try { const d = readFileSync(p); rs.emit("open"); rs.emit("data", d); rs.emit("end"); rs.emit("close"); } catch (e) { rs.emit("error", e); } });
    rs.pipe = (dest) => { rs.on("data", (c) => dest.write(c)); rs.on("end", () => dest.end && dest.end()); return dest; };
    rs.destroy = () => {}; rs.resume = () => rs; rs.setEncoding = () => rs;
    return rs;
}
function watch() { const w = new EventEmitter(); w.close = () => {}; w.unref = () => w; w.ref = () => w; return w; }

// ---- callback + promise flavours ----
const cbify = (fn) => (...a) => { const cb = typeof a[a.length - 1] === "function" ? a.pop() : null; let r, e = null; try { r = fn(...a); } catch (x) { e = x; } if (cb) setTimeout(() => cb(e, r)); };
const pify = (fn) => (...a) => { try { return Promise.resolve(fn(...a)); } catch (e) { return Promise.reject(e); } };
const SYNC = { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, statSync, lstatSync: statSync, copyFileSync, cpSync, renameSync, unlinkSync, rmSync, rmdirSync, accessSync, realpathSync, utimesSync, openSync, readSync, writeSync, closeSync, fstatSync };
const fs = Object.assign({}, SYNC, {
    readFile: cbify(readFileSync), writeFile: cbify(writeFileSync), appendFile: cbify(appendFileSync), mkdir: cbify(mkdirSync), readdir: cbify(readdirSync),
    stat: cbify(stat), lstat: cbify(stat), copyFile: cbify(copyFileSync), rename: cbify(renameSync), unlink: cbify(unlinkSync), rm: cbify(rmSync), rmdir: cbify(rmdirSync),
    access: cbify(accessSync), utimes: cbify(utimesSync), realpath: cbify(realpathSync), exists: (p, cb) => setTimeout(() => cb(existsSync(p))),
    createWriteStream, createReadStream, watch, watchFile() {}, unwatchFile() {},
    constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, COPYFILE_EXCL: 1 },
    promises: {
        readFile: pify(readFileSync), writeFile: pify(writeFileSync), appendFile: pify(appendFileSync), mkdir: pify(mkdirSync), readdir: pify(readdirSync),
        stat: pify(stat), lstat: pify(stat), copyFile: pify(copyFileSync), rename: pify(renameSync), unlink: pify(unlinkSync), rm: pify(rmSync), rmdir: pify(rmdirSync),
        access: pify(accessSync), utimes: pify(utimesSync), cp: pify(cpSync), realpath: pify(realpathSync)
    },
    // web only
    __load: load, __flush: flush, __files: files, __dirs: dirs
});
module.exports = fs;

}
} };
__defs[5] = { file: "/app/web/shims/buffer.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// A small Buffer for the browser: the subset of Node's Buffer the engine uses
// (from / alloc / concat / byteLength / isBuffer / toString in utf8, base64,
// hex and latin1). Built on Uint8Array, like Node's.
"use strict";
const enc = new TextEncoder(), dec = new TextDecoder();

function b64encode(u8) {
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
}
function b64decode(str) {
    const s = atob(String(str).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, ""));
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
}

class Buffer extends Uint8Array {
    static from(v, encoding) {
        if (v instanceof ArrayBuffer) return new Buffer(v);
        if (ArrayBuffer.isView(v)) { const b = new Buffer(v.byteLength); b.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); return b; }
        if (Array.isArray(v)) { const b = new Buffer(v.length); b.set(v); return b; }
        if (v && v.type === "Buffer" && Array.isArray(v.data)) return Buffer.from(v.data);
        const s = String(v);
        let u8;
        switch ((encoding || "utf8").toLowerCase()) {
            case "base64": case "base64url": u8 = b64decode(s); break;
            case "hex": u8 = new Uint8Array((s.match(/../g) || []).map((x) => parseInt(x, 16))); break;
            case "latin1": case "binary": case "ascii": u8 = new Uint8Array([...s].map((c) => c.charCodeAt(0) & 255)); break;
            default: u8 = enc.encode(s);
        }
        const b = new Buffer(u8.length); b.set(u8); return b;
    }
    static alloc(n, fill) { const b = new Buffer(n); if (fill) b.fill(typeof fill === "number" ? fill : String(fill).charCodeAt(0)); return b; }
    static allocUnsafe(n) { return new Buffer(n); }
    static isBuffer(v) { return v instanceof Buffer; }
    static byteLength(v, encoding) { return typeof v === "string" ? Buffer.from(v, encoding).length : (v.byteLength || 0); }
    static concat(list, total) {
        total = total == null ? list.reduce((n, b) => n + b.length, 0) : total;
        const out = new Buffer(total); let o = 0;
        for (const b of list) { out.set(b.length + o > total ? b.subarray(0, total - o) : b, o); o += b.length; if (o >= total) break; }
        return out;
    }
    toString(encoding, start, end) {
        const u8 = (start != null || end != null) ? this.subarray(start || 0, end == null ? this.length : end) : this;
        switch ((encoding || "utf8").toLowerCase()) {
            case "base64": return b64encode(u8);
            case "base64url": return b64encode(u8).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
            case "hex": return Array.from(u8, (x) => x.toString(16).padStart(2, "0")).join("");
            case "latin1": case "binary": case "ascii": { let s = ""; for (const x of u8) s += String.fromCharCode(x); return s; }
            default: return dec.decode(u8);
        }
    }
    toJSON() { return { type: "Buffer", data: Array.from(this) }; }
    equals(o) { if (!o || o.length !== this.length) return false; for (let i = 0; i < this.length; i++) if (this[i] !== o[i]) return false; return true; }
    slice(a, b) { return this.subarray(a, b); }
    subarray(a, b) { const s = super.subarray(a, b); return new Buffer(s.buffer, s.byteOffset, s.length); }
    write(str, offset = 0) { const u = enc.encode(str); this.set(u.subarray(0, this.length - offset), offset); return Math.min(u.length, this.length - offset); }
    readUInt32LE(o = 0) { return new DataView(this.buffer, this.byteOffset).getUint32(o, true); }
    readUInt16LE(o = 0) { return new DataView(this.buffer, this.byteOffset).getUint16(o, true); }
    readUInt32BE(o = 0) { return new DataView(this.buffer, this.byteOffset).getUint32(o, false); }
}
module.exports = { Buffer };

}
} };
__defs[6] = { file: "/app/web/shims/electron-updater.js", deps: {"./events":2}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// The web version is always the newest: GitHub Pages serves it.
"use strict";
const EventEmitter = require("./events");
const autoUpdater = Object.assign(new EventEmitter(), { autoDownload: false, autoInstallOnAppQuit: false, allowPrerelease: false, logger: null,
    checkForUpdates: () => Promise.resolve(null), checkForUpdatesAndNotify: () => Promise.resolve(null), downloadUpdate: () => Promise.resolve([]), quitAndInstall() {}, setFeedURL() {} });
module.exports = { autoUpdater };

}
} };
__defs[7] = { file: "/app/web/shims/https.js", deps: {"./events":2,"./buffer":5}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Node's https.request / https.get for the browser engine, on top of fetch().
// Websites don't let a page read other sites (CORS), so outside requests go
// through Riftgate's own proxy (the web-proxy Edge Function, which only talks
// to the sources the app already uses); Riftgate's own Supabase is called
// directly. The response arrives as one chunk, like a small Node response.
"use strict";
const EventEmitter = require("./events");
const { Buffer } = require("./buffer");

const cfg = () => (globalThis.__RG_WEB || {});
const SUPA = /^https:\/\/[a-z0-9]+\.supabase\.co\/(rest|auth|storage)\/v1\//;
// headers the browser won't let a page set (or that make no sense here)
const FORBIDDEN = /^(host|connection|content-length|accept-encoding|user-agent|cookie|origin|referer|keep-alive|transfer-encoding)$/i;

function toUrl(a, b) {
    if (typeof a === "string" || a instanceof URL) return { url: String(a), opts: (typeof b === "object" && b) || {} };
    const o = a || {};
    const proto = o.protocol || "https:";
    const host = o.hostname || o.host || "localhost";
    const port = o.port ? ":" + o.port : "";
    return { url: `${proto}//${host}${port}${o.path || "/"}`, opts: o };
}

class IncomingMessage extends EventEmitter {
    constructor(status, headers, body, url) {
        super();
        this.statusCode = status; this.statusMessage = ""; this.headers = headers; this.url = url;
        this._body = body; this._enc = null; this.complete = false; this.readable = true;
    }
    setEncoding(e) { this._enc = e; return this; }
    resume() { return this; }
    pause() { return this; }
    destroy() { this.readable = false; return this; }
    pipe(dest) { this.on("data", (c) => dest.write(c)); this.on("end", () => dest.end && dest.end()); return dest; }
    _start() {
        setTimeout(() => {
            if (this._body.length) this.emit("data", this._enc ? this._body.toString(this._enc) : this._body);
            this.complete = true; this.readable = false;
            this.emit("end"); this.emit("close");
        });
    }
}

// Requests to outside sources are gathered for a few milliseconds and sent to
// the proxy together (up to 40 per call); its answer streams back one line per
// request as each one finishes. Behind a network proxy that allows the browser
// only a few connections at a time, 50 requests then cost one wait, not fifty.
const batch = (() => {
    let queue = [], timer = null;
    const MAX = 40, WAIT = 12;
    function add(item, signal) {
        return new Promise((resolve, reject) => {
            const entry = { item, resolve, reject };
            if (signal) signal.addEventListener("abort", () => { entry.done = true; reject(Object.assign(new Error("aborted"), { name: "AbortError" })); }, { once: true });
            queue.push(entry);
            if (queue.length >= MAX) flush();
            else if (!timer) timer = setTimeout(flush, WAIT);
        });
    }
    function flush() {
        clearTimeout(timer); timer = null;
        const list = queue.splice(0, MAX).filter((e) => !e.done);
        if (queue.length) timer = setTimeout(flush, 0);
        if (list.length) send(list);
    }
    async function send(list) {
        const left = new Set(list.map((_, i) => i));
        try {
            const r = await fetch(cfg().proxy + "?batch=1", {
                method: "POST",
                headers: { "content-type": "application/json", apikey: cfg().anon, Authorization: "Bearer " + cfg().anon },
                body: JSON.stringify({ reqs: list.map((e) => e.item) })
            });
            if (!r.ok || !r.body) throw new Error("proxy " + r.status);
            const reader = r.body.getReader(), dec = new TextDecoder();
            let rest = "";
            for (;;) {
                const { value, done } = await reader.read();
                if (value) rest += dec.decode(value, { stream: true });
                let nl;
                while ((nl = rest.indexOf("\n")) >= 0) {
                    const line = rest.slice(0, nl); rest = rest.slice(nl + 1);
                    if (!line.trim()) continue;
                    try { const a = JSON.parse(line); const e = list[a.i]; if (e && left.delete(a.i)) e.resolve(a); } catch (x) { /* a broken line: that request fails below */ }
                }
                if (done) break;
            }
        } catch (e) { /* whatever didn't come back fails below */ }
        for (const i of left) list[i].resolve({ s: 504, h: {}, b: "" });
    }
    return { add };
})();

class ClientRequest extends EventEmitter {
    constructor(url, opts, cb) {
        super();
        this.url = url; this.method = (opts.method || "GET").toUpperCase(); this.headers = Object.assign({}, opts.headers);
        this._chunks = []; this._done = false; this._ctl = new AbortController(); this._timer = null;
        if (cb) this.once("response", cb);
    }
    setHeader(k, v) { this.headers[k] = v; }
    getHeader(k) { return this.headers[k]; }
    removeHeader(k) { delete this.headers[k]; }
    write(c) { this._chunks.push(typeof c === "string" ? Buffer.from(c) : Buffer.from(c)); return true; }
    setTimeout(ms, cb) { clearTimeout(this._timer); if (cb) this.once("timeout", cb); this._timer = setTimeout(() => this.emit("timeout"), ms); return this; }
    setNoDelay() {} setSocketKeepAlive() {}
    abort() { this.destroy(); }
    destroy(e) {
        if (this._done) return this;
        this._done = true; clearTimeout(this._timer); this._ctl.abort();
        this.destroyed = true;
        if (e) setTimeout(() => this.emit("error", e));
        setTimeout(() => this.emit("close"));
        return this;
    }
    end(c, enc, cb) {
        if (typeof c === "function") { cb = c; c = null; }
        if (c) this.write(c);
        if (cb) setTimeout(cb);
        this._send();
        return this;
    }
    async _send() {
        const headers = {};
        for (const [k, v] of Object.entries(this.headers)) if (v != null && !FORBIDDEN.test(k)) headers[k] = Array.isArray(v) ? v.join(", ") : String(v);
        const body = this._chunks.length && !/^(GET|HEAD)$/.test(this.method) ? Buffer.concat(this._chunks) : undefined;
        try {
            let status, h, buf;
            if (SUPA.test(this.url)) {
                // Riftgate's own Supabase answers the browser directly
                const r = await fetch(this.url, { method: this.method, headers, body, signal: this._ctl.signal, redirect: "follow" });
                if (this._done) return;
                h = {}; r.headers.forEach((v, k) => { h[k] = v; });
                status = r.status; buf = Buffer.from(await r.arrayBuffer());
            } else {
                // everything else travels through the proxy, many requests together (see batch below)
                const ua = this.headers["User-Agent"] || this.headers["user-agent"];
                const nat = globalThis.__RG_NATIVE;
                const a = nat ? await nat.call({ t: "http", u: this.url, m: this.method, h: Object.assign({}, headers, ua ? { "user-agent": String(ua) } : {}), b: body ? body.toString("base64") : undefined })
                    : await batch.add({ u: this.url, m: this.method, h: Object.assign({}, headers, ua ? { "user-agent": String(ua) } : {}), b: body ? body.toString("base64") : undefined }, this._ctl.signal);
                if (this._done) return;
                if (a.r) { this.destroy(Object.assign(new Error("The web version can't reach " + new URL(this.url).host), { code: "ENOTFOUND" })); return; }
                status = a.s; h = a.h || {}; buf = Buffer.from(a.b || "", "base64");
            }
            if (this._done) return;
            this._done = true; clearTimeout(this._timer);
            const res = new IncomingMessage(status, h, buf, this.url);
            this.emit("response", res);
            res._start();
        } catch (e) {
            if (this._done) return;
            this.destroy(Object.assign(new Error(e && e.name === "AbortError" ? "Request aborted" : "getaddrinfo ENOTFOUND " + (() => { try { return new URL(this.url).host; } catch (x) { return ""; } })()), { code: e && e.name === "AbortError" ? "ECONNRESET" : "ENOTFOUND" }));
        }
    }
}

function request(a, b, c) {
    const cb = typeof b === "function" ? b : c;
    const { url, opts } = toUrl(a, typeof b === "function" ? null : b);
    const merged = Object.assign({}, typeof a === "object" && !(a instanceof URL) ? a : {}, opts);
    return new ClientRequest(url, merged, cb);
}
function get(a, b, c) { const r = request(a, b, c); r.end(); return r; }
class Agent { constructor() {} destroy() {} }
module.exports = { request, get, Agent, globalAgent: new Agent(), IncomingMessage, ClientRequest, STATUS_CODES: {} };

}
} };
__defs[8] = { file: "/app/web/shims/http.js", deps: {"./https":7,"./events":2}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// http: requests behave like https (web/shims/https.js); the local page server
// main.js starts is not needed on the web (GitHub Pages serves the page), so
// createServer only pretends to listen, on a fixed port the web bridge knows.
"use strict";
const https = require("./https");
const EventEmitter = require("./events");
const PORT = 41414;
function createServer() {
    const s = new EventEmitter();
    s.listen = (...a) => { const cb = a.find((x) => typeof x === "function"); setTimeout(() => { s.listening = true; s.emit("listening"); if (cb) cb(); }); return s; };
    s.address = () => ({ port: PORT, address: "127.0.0.1", family: "IPv4" });
    s.close = (cb) => { if (cb) setTimeout(cb); return s; };
    s.unref = s.ref = () => s;
    s.setTimeout = () => s;
    return s;
}
module.exports = Object.assign({}, https, { createServer, PORT });

}
} };
__defs[9] = { file: "/app/web/shims/crypto.js", deps: {"./buffer":5}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// crypto for the browser engine: random ids/bytes and the hashes it uses
// (sha256, sha1, md5), computed synchronously in plain JS.
"use strict";
const { Buffer } = require("./buffer");
function sha256(bytes) {
    const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
    const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
    const w = new Uint32Array(64), r = (x, k) => (x >>> k) | (x << (32 - k));
    for (let o = 0; o < n; o += 64) {
        for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
        for (let i = 16; i < 64; i++) { const s0 = r(w[i-15],7) ^ r(w[i-15],18) ^ (w[i-15] >>> 3), s1 = r(w[i-2],17) ^ r(w[i-2],19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + s0 + w[i-7] + s1) | 0; }
        let [a,b,c,d,e,f,g,h] = H;
        for (let i = 0; i < 64; i++) { const t1 = (h + (r(e,6) ^ r(e,11) ^ r(e,25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((r(a,2) ^ r(a,13) ^ r(a,22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0; h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0; }
        H[0]+=a; H[1]+=b; H[2]+=c; H[3]+=d; H[4]+=e; H[5]+=f; H[6]+=g; H[7]+=h;
    }
    const out = new Uint8Array(32), ov = new DataView(out.buffer); H.forEach((v, i) => ov.setUint32(i * 4, v)); return out;
}
function sha1(bytes) {
    const H = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
    const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
    const w = new Uint32Array(80), r = (x, k) => (x << k) | (x >>> (32 - k));
    for (let o = 0; o < n; o += 64) {
        for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
        for (let i = 16; i < 80; i++) w[i] = r(w[i-3] ^ w[i-8] ^ w[i-14] ^ w[i-16], 1);
        let [a, b, c, d, e] = H;
        for (let i = 0; i < 80; i++) { const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d; const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6; const t = (r(a, 5) + f + e + k + w[i]) | 0; e = d; d = c; c = r(b, 30); b = a; a = t; }
        H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0; H[4] = (H[4] + e) | 0;
    }
    const out = new Uint8Array(20), ov = new DataView(out.buffer); H.forEach((v, i) => ov.setUint32(i * 4, v >>> 0)); return out;
}
function md5(bytes) {
    const K = [], S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0;
    const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
    const dv = new DataView(m.buffer); dv.setUint32(n - 8, (l * 8) >>> 0, true); dv.setUint32(n - 4, Math.floor(l / 0x20000000), true);
    let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
    for (let o = 0; o < n; o += 64) {
        let A = a0, B = b0, C = c0, D = d0;
        for (let i = 0; i < 64; i++) {
            let F, g;
            if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
            F = (F + A + K[i] + dv.getUint32(o + g * 4, true)) | 0; A = D; D = C; C = B; B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) | 0;
        }
        a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    const out = new Uint8Array(16), ov = new DataView(out.buffer); [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v, true)); return out;
}
const ALG = { sha256, "sha-256": sha256, sha1, md5 };
function createHash(alg) {
    const fn = ALG[String(alg).toLowerCase()];
    if (!fn) throw new Error("Hash not available on the web: " + alg);
    const parts = [];
    const h = { update(d, enc) { parts.push(typeof d === "string" ? Buffer.from(d, enc) : Buffer.from(d)); return h; },
        digest(enc) { const out = Buffer.from(fn(Buffer.concat(parts))); return enc ? out.toString(enc) : out; } };
    return h;
}
function randomBytes(n, cb) { const b = Buffer.alloc(n); crypto.getRandomValues(b); if (cb) { setTimeout(() => cb(null, b)); return undefined; } return b; }
function randomUUID() { return globalThis.crypto.randomUUID(); }
function randomInt(a, b) { if (b == null) { b = a; a = 0; } return a + Math.floor(Math.random() * (b - a)); }
function timingSafeEqual(a, b) { if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length"); let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }
module.exports = { createHash, randomBytes, randomUUID, randomInt, timingSafeEqual, webcrypto: globalThis.crypto, getRandomValues: (a) => globalThis.crypto.getRandomValues(a) };

}
} };
__defs[10] = { file: "/app/web/shims/adm-zip.js", deps: {"./fs":4,"./buffer":5}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Enough of adm-zip for Riftgate's backups in the browser: reads .zip files
// (stored or deflated entries — what the PC app writes) and writes them
// (stored entries). That is what lets a backup made on the PC be restored on
// the web, and the other way round.
"use strict";
const fs = require("./fs");
const { Buffer } = require("./buffer");

// ---- inflate (RFC 1951), synchronous ----
function inflateRaw(src) {
    let pos = 0, bit = 0, out = new Uint8Array(Math.max(1024, src.length * 4)), op = 0;
    const need = (n) => { if (op + n > out.length) { let len = out.length * 2; while (len < op + n) len *= 2; const o = new Uint8Array(len); o.set(out.subarray(0, op)); out = o; } };
    const bits = (n) => { let v = 0; for (let i = 0; i < n; i++) { if (pos >= src.length) throw new Error("zip: data ends early"); v |= ((src[pos] >> bit) & 1) << i; if (++bit === 8) { bit = 0; pos++; } } return v; };
    function build(lengths) {
        const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(lengths.length);
        for (const l of lengths) count[l]++;
        count[0] = 0;
        for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
        lengths.forEach((l, s) => { if (l) sym[offs[l]++] = s; });
        return { count, sym };
    }
    function decode(t) {
        let code = 0, first = 0, index = 0;
        for (let len = 1; len < 16; len++) { code |= bits(1); const c = t.count[len]; if (code - c < first) return t.sym[index + (code - first)]; index += c; first += c; first <<= 1; code <<= 1; }
        throw new Error("zip: bad code");
    }
    const LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258], LEXT = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
    const DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577], DEXT = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
    let fixedL = null, fixedD = null;
    let last;
    do {
        last = bits(1);
        const type = bits(2);
        if (type === 0) {
            if (bit) { bit = 0; pos++; }
            const len = src[pos] | (src[pos + 1] << 8); pos += 4;
            need(len); out.set(src.subarray(pos, pos + len), op); op += len; pos += len;
            continue;
        }
        let lt, dt;
        if (type === 1) {
            if (!fixedL) { const l = new Array(288); for (let i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8; fixedL = build(l); fixedD = build(new Array(30).fill(5)); }
            lt = fixedL; dt = fixedD;
        } else if (type === 2) {
            const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
            const ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15], cl = new Array(19).fill(0);
            for (let i = 0; i < hclen; i++) cl[ORDER[i]] = bits(3);
            const ct = build(cl), lens = [];
            while (lens.length < hlit + hdist) {
                const s = decode(ct);
                if (s < 16) lens.push(s);
                else if (s === 16) { const p = lens[lens.length - 1]; for (let r = bits(2) + 3; r > 0; r--) lens.push(p); }
                else if (s === 17) { for (let r = bits(3) + 3; r > 0; r--) lens.push(0); }
                else { for (let r = bits(7) + 11; r > 0; r--) lens.push(0); }
            }
            lt = build(lens.slice(0, hlit)); dt = build(lens.slice(hlit));
        } else throw new Error("zip: bad block");
        for (;;) {
            const s = decode(lt);
            if (s < 256) { need(1); out[op++] = s; }
            else if (s === 256) break;
            else {
                const i = s - 257, len = LBASE[i] + bits(LEXT[i]);
                const d = decode(dt), dist = DBASE[d] + bits(DEXT[d]);
                need(len);
                for (let k = 0; k < len; k++, op++) out[op] = out[op - dist];
            }
        }
    } while (!last);
    return Buffer.from(out.subarray(0, op));
}

// ---- crc32 ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

class Entry {
    constructor(name, data, method, comp) { this.entryName = name; this.name = name.split("/").pop(); this.isDirectory = name.endsWith("/"); this._data = data; this._comp = comp; this.header = { method: method || 0, size: data ? data.length : 0 }; }
    getData() {
        if (this._data) return this._data;
        if (this.header.method === 0) this._data = Buffer.from(this._comp);
        else if (this.header.method === 8) this._data = inflateRaw(this._comp);
        else throw new Error("zip: unsupported compression");
        return this._data;
    }
    getDataAsync(cb) { try { cb(this.getData()); } catch (e) { cb(null, e); } }
}

class AdmZip {
    constructor(src) {
        this._entries = [];
        if (src == null) return;
        const buf = typeof src === "string" ? fs.readFileSync(src) : Buffer.from(src);
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        let eocd = -1;
        for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        if (eocd < 0) throw new Error("Invalid or unsupported zip format. No END header found");
        const n = dv.getUint16(eocd + 10, true);
        let p = dv.getUint32(eocd + 16, true);
        const dec = new TextDecoder();
        for (let i = 0; i < n; i++) {
            if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip: bad central directory");
            const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
            const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loc = dv.getUint32(p + 42, true);
            const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
            const lnlen = dv.getUint16(loc + 26, true), lxlen = dv.getUint16(loc + 28, true);
            const start = loc + 30 + lnlen + lxlen;
            this._entries.push(new Entry(name, null, method, buf.subarray(start, start + csize)));
            p += 46 + nlen + xlen + clen;
        }
    }
    getEntries() { return this._entries.slice(); }
    getEntry(name) { return this._entries.find((e) => e.entryName === name) || null; }
    readFile(e) { const en = typeof e === "string" ? this.getEntry(e) : e; return en ? en.getData() : null; }
    readAsText(e, enc) { const d = this.readFile(e); return d ? d.toString(enc || "utf8") : ""; }
    addFile(name, data) { this._entries = this._entries.filter((e) => e.entryName !== name); this._entries.push(new Entry(name, Buffer.from(data || []), 0)); }
    deleteFile(name) { this._entries = this._entries.filter((e) => e.entryName !== name); }
    toBuffer() {
        const enc = new TextEncoder(), parts = [], central = [];
        let off = 0;
        const d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
        for (const e of this._entries) {
            const name = enc.encode(e.entryName), data = e.getData(), crc = crc32(data);
            const lh = new DataView(new ArrayBuffer(30));
            lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
            lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
            parts.push(new Uint8Array(lh.buffer), name, data);
            const ch = new DataView(new ArrayBuffer(46));
            ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
            ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
            central.push(new Uint8Array(ch.buffer), name);
            off += 30 + name.length + data.length;
        }
        const csize = central.reduce((n, c) => n + c.length, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, this._entries.length, true); end.setUint16(10, this._entries.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
        return Buffer.concat([...parts, ...central, new Uint8Array(end.buffer)].map((x) => Buffer.from(x)));
    }
    writeZip(target, cb) { fs.writeFileSync(target, this.toBuffer()); if (cb) cb(null); }
    writeZipPromise(target) { return new Promise((r, j) => { try { this.writeZip(target); r(true); } catch (e) { j(e); } }); }
    extractAllTo() { throw new Error("Not available on the web"); }
}
AdmZip.__inflateRaw = inflateRaw;
AdmZip.__crc32 = crc32;
module.exports = AdmZip;

}
} };
__defs[11] = { file: "/app/services/supabase.js", deps: {"https":7}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate's Supabase backend — REST API, Storage, and the "media-proxy"
// Edge Function that fronts every third-party media API (TMDB, RAWG,
// SteamGridDB, YouTube, ...). Extracted from main.js so all of this app's
// server-side surface lives in one place instead of being interleaved with
// local filesystem/OS logic.
//
// This "publishable" key is meant to be embedded in client apps exactly
// like this — it can only do what the database's Row Level Security
// policies allow (public read + insert on these two tables, nothing else),
// so it carries no meaningful risk on its own.
const https = require("https");

const SUPABASE_URL = "https://hblndwtdksnxlzlhiqir.supabase.co";
const SUPABASE_KEY = "sb_publishable_y8RbQHAV0rlHmkOLXz5iUw_5OdyUnpT";

function supabaseRequest(pathAndQuery, method, body) {
    return new Promise((resolve, reject) => {
        const url = new URL(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`);
        const payload = body ? JSON.stringify(body) : null;

        const options = {
            method,
            headers: {
                "apikey": SUPABASE_KEY,
                "Authorization": `Bearer ${SUPABASE_KEY}`,
                "Content-Type": "application/json"
            }
        };

        if (method === "POST") {
            options.headers["Prefer"] = "return=representation";
        }
        if (payload) {
            options.headers["Content-Length"] = Buffer.byteLength(payload);
        }

        const req = https.request(url, options, (res) => {
            let raw = "";
            res.on("data", (chunk) => raw += chunk);
            res.on("end", () => {
                let parsed = null;
                try { parsed = raw ? JSON.parse(raw) : null; } catch (err) { /* leave null */ }
                resolve({ statusCode: res.statusCode, body: parsed });
            });
        });

        req.on("error", reject);
        req.setTimeout(10000, () => req.destroy(new Error("Supabase request timed out")));

        if (payload) req.write(payload);
        req.end();
    });
}

// Vault files live in a private bucket; the "vault" Edge Function hands out a
// short-lived signed upload URL and this PUTs the file to it.
function supabaseSignedUpload(uploadUrl, fileBuffer) {
    return new Promise((resolve, reject) => {
        const url = new URL(uploadUrl);
        if (url.origin !== new URL(SUPABASE_URL).origin || !url.pathname.startsWith("/storage/v1/object/upload/sign/")) {
            reject(new Error("Unexpected upload URL"));
            return;
        }
        const req = https.request(url, {
            method: "PUT",
            headers: {
                "apikey": SUPABASE_KEY,
                "Content-Type": "application/octet-stream",
                "Content-Length": fileBuffer.length,
                "x-upsert": "false"
            }
        }, (res) => {
            let raw = "";
            res.on("data", (chunk) => raw += chunk);
            res.on("end", () => resolve({ statusCode: res.statusCode, body: raw }));
        });

        req.on("error", reject);
        req.setTimeout(120000, () => req.destroy(new Error("Upload timed out")));
        req.write(fileBuffer);
        req.end();
    });
}

async function callAdminRpc(fnName, params) {
    try {
        const result = await supabaseRequest(`rpc/${fnName}`, "POST", params);
        if (result.statusCode !== 200) {
            // A non-200 here doesn't necessarily mean a connectivity
            // problem — it's just as likely the SQL function itself
            // rejecting the call (e.g. a stale/incorrect cached admin
            // password failing verify_admin_login and raising "Not
            // authorized"). Surfacing the real body instead of a
            // generic message is what actually tells the two apart.
            let detail = result.body;
            try {
                const parsed = typeof result.body === "string" ? JSON.parse(result.body) : result.body;
                detail = (parsed && (parsed.message || parsed.error)) || result.body;
            } catch (err) {
                // body wasn't JSON — use it raw
            }
            console.error(`[admin] ${fnName} returned ${result.statusCode}:`, detail);
            return { success: false, error: `${detail || "Request failed"} (status ${result.statusCode})` };
        }
        return { success: true, result: result.body };
    } catch (err) {
        console.error(`[admin] ${fnName} failed:`, err.message || err);
        return { success: false, error: "Couldn't reach the server — check your connection and try again." };
    }
}

// --- Third-party media API proxy (Supabase Edge Function) -----------------
//
// Posts to the "media-proxy" Edge Function deployed on this app's own
// Supabase project, which attaches the real vendor key server-side and
// forwards the request — TMDB/RAWG/SteamGridDB/YouTube keys never touch
// the client at all.

function httpsPostJson(url, headers, bodyObj) {
    return new Promise((resolve, reject) => {
        const bodyStr = JSON.stringify(bodyObj);
        const req = https.request(
            new URL(url),
            {
                method: "POST",
                headers: {
                    ...headers,
                    "Content-Type": "application/json",
                    "Content-Length": Buffer.byteLength(bodyStr)
                }
            },
            (res) => {
                let data = "";
                res.on("data", (chunk) => (data += chunk));
                res.on("end", () => resolve({ statusCode: res.statusCode, body: data }));
            }
        );
        req.on("error", reject);
        req.write(bodyStr);
        req.end();
    });
}

async function mediaProxyRaw(vendor, proxyPath, query) {
    const { statusCode, body } = await httpsPostJson(
        `${SUPABASE_URL}/functions/v1/media-proxy`,
        { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
        { vendor, path: proxyPath, query: query || {} }
    );
    return { statusCode, parsed: JSON.parse(body) };
}

// Mirrors the old httpsGetJson(vendorUrl, ...) call sites: returns the
// parsed body regardless of status code, since some callers (the YouTube
// quota check) need to inspect an error body that comes back on a non-2xx
// status rather than have it thrown away.
async function mediaProxyGetJson(vendor, proxyPath, query) {
    const { parsed } = await mediaProxyRaw(vendor, proxyPath, query);
    return parsed;
}

// A vendor's own wording for "you've used up your plan's monthly request
// allowance" (RAWG's exact message is "The monthly API limit reached") --
// matched loosely enough to survive small wording changes, but narrow
// enough not to also catch an ordinary short-lived rate limit ("try again
// in a few seconds"), which needs a completely different message (wait a
// bit) than a monthly cap (wait for next month / get a new key).
function isQuotaExceededMessage(message) {
    if (!message) return false;
    const m = String(message).toLowerCase();
    return m.includes("monthly") && (m.includes("limit") || m.includes("quota"));
}

// Mirrors the old httpsGetJsonPlain(vendorUrl) call sites: throws on
// non-2xx, surfacing the vendor's own error message when there is one.
// The thrown Error carries `vendor` and `quotaExceeded` so callers can
// tell a real monthly-limit hit apart from any other failure and show a
// specific message instead of a generic "couldn't load" one.
async function mediaProxyGetJsonPlain(vendor, proxyPath, query) {
    const { statusCode, parsed } = await mediaProxyRaw(vendor, proxyPath, query);
    if (statusCode < 200 || statusCode >= 300) {
        const apiMessage = (parsed && parsed.error && (parsed.error.message || parsed.error)) || (parsed && parsed.status_message);
        const message = apiMessage || `HTTP ${statusCode}`;
        const err = new Error(message);
        err.vendor = vendor;
        err.quotaExceeded = isQuotaExceededMessage(message);
        // the vendor's own answer, for callers that tell "private" or "not
        // found" apart from "down" (Steam achievements)
        err.statusCode = statusCode;
        err.body = parsed;
        throw err;
    }
    return parsed;
}

// Posts to the "send-verification-email" Edge Function, which emails a
// confirm-your-email link via Resend. This is only ever called right
// after the request_email_verification RPC has already succeeded and
// handed back a fresh token for an account the caller just proved (via
// its own login password) they're authorized to act as — this
// function's job is only "deliver this token by email", not
// authorization.
async function sendVerificationEmail(username, email, token) {
    try {
        const { statusCode, body } = await httpsPostJson(
            `${SUPABASE_URL}/functions/v1/send-verification-email`,
            { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
            { username, email, token }
        );
        if (statusCode < 200 || statusCode >= 300) {
            console.error("[email] send-verification-email failed:", statusCode, body);
            return { success: false };
        }
        return { success: true };
    } catch (err) {
        console.error("[email] send-verification-email errored:", err.message || err);
        return { success: false };
    }
}

// Posts to the "send-password-reset-email" Edge Function, which emails
// a short reset CODE via Resend (not a clickable link, unlike
// sendVerificationEmail above -- setting a new password is a form,
// which belongs inside the trusted app rather than on a bare web page).
// Only ever called right after the request_password_reset RPC has
// already decided a code should be issued for this account.
// Calls one of this project's Edge Functions with the public key and returns
// { statusCode, parsed } (parsed is null if the body isn't JSON).
async function callEdgeFunction(name, body) {
    const { statusCode, body: raw } = await httpsPostJson(
        `${SUPABASE_URL}/functions/v1/${name}`,
        { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
        body
    );
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (err) { /* not JSON */ }
    return { statusCode, parsed };
}

async function sendPasswordResetEmail(username, email, code) {
    try {
        const { statusCode, body } = await httpsPostJson(
            `${SUPABASE_URL}/functions/v1/send-password-reset-email`,
            { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
            { username, email, code }
        );
        if (statusCode < 200 || statusCode >= 300) {
            console.error("[email] send-password-reset-email failed:", statusCode, body);
            return { success: false };
        }
        return { success: true };
    } catch (err) {
        console.error("[email] send-password-reset-email errored:", err.message || err);
        return { success: false };
    }
}

module.exports = {
    supabaseRequest,
    supabaseSignedUpload,
    callAdminRpc,
    mediaProxyGetJson,
    mediaProxyGetJsonPlain,
    sendVerificationEmail,
    sendPasswordResetEmail,
    callEdgeFunction
};

}
} };
__defs[12] = { file: "/app/web/shims/platform.js", deps: {"./path":3}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// services/platform for the web: there are no installed programs to find or
// start from a browser tab. Steam games can still be opened through Steam
// (a steam:// link), which works when Steam is installed on that computer.
"use strict";
const path = require("./path");
const NOPE = () => Object.assign(new Error("Starting games and programs only works in the Riftgate app on your computer."), { code: "ENOSYS", web: true });
module.exports = {
    platformName: "web",
    scanStoreManifests: () => [],
    scanGenericApps: () => Promise.resolve([]),
    isSteamAppStillInstalled: () => true,
    resolveShortcut: (p) => p,
    steamIdFromUrlFile: () => null,
    getExeDescription: () => Promise.resolve(null),
    isProcessRunning: () => Promise.resolve(false),
    getAllProcesses: () => Promise.resolve([]),
    getLaunchImageName: (p) => Promise.resolve(path.basename(String(p || ""))),
    spawnApp: (exePath) => {
        const m = /^steam:\/\/(rungameid|run)\/(\d+)/i.exec(String(exePath || ""));
        if (m) { if (globalThis.__RG_NATIVE) globalThis.__RG_NATIVE.send({ t: "open", url: `steam://run/${m[2]}` }); else window.open(`steam://run/${m[2]}`, "_self"); return { pid: 0, on() {}, once() {}, unref() {} }; }
        throw NOPE();
    },
    startInstallWatcher: () => ({ close() {}, stop() {} }),
    findRelocatedApp: () => null,
    uninstallApp: () => Promise.reject(NOPE()),
    _internal: {}
};

}
} };
__defs[13] = { file: "/app/engine/providers.js", deps: {"async_hooks":14,"fs":4,"path":3}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate's outside sources (TMDB, Steam, Epic, Open Library…) and how the
// engine behaves when one of them fails.
//
// What this module does, in one place, for every request the engine makes:
//
//  * knows which provider a request belongs to (by host, or by vendor for
//    requests that go through Riftgate's media proxy);
//  * keeps each provider's health: when it last answered, when it last
//    failed and why (offline, timed out, busy, down);
//  * backs off a host that keeps failing: after a few failures in a row it
//    is left alone for a while (90 s, doubling up to 10 min) and requests to
//    it fail at once instead of waiting for a timeout, so the interface can
//    fall back to saved data straight away. Try again clears it;
//  * ties every request to the interface call that caused it, so the answer
//    can say which providers failed during that call, and whether what came
//    back is a saved copy (and from when). The answer itself keeps its usual
//    shape; this travels beside it (see wrapResult and preload.js).
//
// Nothing here knows about any feature. Features only call
// servedSaved(savedAt) when they fall back to a saved copy, and
// track(vendor, promise) for media-proxy requests.
"use strict";
const { AsyncLocalStorage } = require("async_hooks");
const fs = require("fs");
const path = require("path");

const PROVIDERS = [
    { id: "tmdb", label: "TMDB", what: "films and series", hosts: [/(^|\.)themoviedb\.org$/] },
    { id: "rawg", label: "RAWG", what: "upcoming games", hosts: [/(^|\.)rawg\.io$/] },
    { id: "steamgriddb", label: "SteamGridDB", what: "covers", hosts: [/(^|\.)steamgriddb\.com$/] },
    { id: "youtube", label: "YouTube", what: "trailers", hosts: [] }, // only through the media proxy
    // the backup for books and covers when Open Library can't be reached (no key needed)
    { id: "applebooks", label: "Apple Books", what: "books and covers when Open Library can't be reached", hosts: [/^itunes\.apple\.com$/] },
    { id: "steam", label: "Steam", what: "games, deals, playtime and news", hosts: [/^store\.steampowered\.com$/, /^api\.steampowered\.com$/, /^steamcommunity\.com$/] },
    { id: "steamspy", label: "SteamSpy", what: "free Steam games", hosts: [/(^|\.)steamspy\.com$/] },
    { id: "cheapshark", label: "CheapShark", what: "deals and prices", hosts: [/(^|\.)cheapshark\.com$/] },
    { id: "epic", label: "Epic Games", what: "free games", hosts: [/^store-site-backend-static(-ipv4)?\.ak\.epicgames\.com$/, /^graphql\.epicgames\.com$/, /^store\.epicgames\.com$/] },
    { id: "gog", label: "GOG", what: "free games", hosts: [/^(www|catalog|embed|api)\.gog\.com$/] },
    { id: "itch", label: "itch.io", what: "free games", hosts: [/^itch\.io$/] },
    { id: "gamerpower", label: "GamerPower", what: "giveaways", hosts: [/(^|\.)gamerpower\.com$/] },
    { id: "tvmaze", label: "TVmaze", what: "episodes", hosts: [/^api\.tvmaze\.com$/] },
    { id: "openlibrary", label: "Open Library", what: "books", hosts: [/^openlibrary\.org$/] },
    // Gutenberg's own catalogue first, Gutendex (an unofficial copy of it) as backup
    { id: "gutenberg", label: "Project Gutenberg", what: "free classics", hosts: [/^www\.gutenberg\.org$/] },
    { id: "gutendex", label: "Gutendex", what: "free classics when Gutenberg's own catalogue can't answer", hosts: [/^gutendex\.com$/], quiet: true },
    { id: "librivox", label: "LibriVox", what: "free audiobooks", hosts: [/(^|\.)librivox\.org$/] },
    { id: "anilist", label: "AniList", what: "this season's anime", hosts: [/^graphql\.anilist\.co$/] },
    { id: "jikan", label: "MyAnimeList (Jikan)", what: "this season's anime when AniList can't answer", hosts: [/^api\.jikan\.moe$/], quiet: true },
    { id: "osm", label: "OpenStreetMap", what: "cinemas near you", hosts: [/^overpass(-api)?\./, /^nominatim\.openstreetmap\.org$/] },
    { id: "github", label: "GitHub", what: "updates and app info", hosts: [/^api\.github\.com$/] },
    { id: "riftgate", label: "Riftgate online", what: "accounts, themes and apps", hosts: [/\.supabase\.co$/] },
    { id: "wikipedia", label: "Wikipedia", what: "descriptions", hosts: [/\.wikipedia\.org$/] },
    { id: "location", label: "Location lookup", what: "your country", hosts: [/^ipapi\.co$/] },
    { id: "rates", label: "Exchange rates", what: "prices in your currency", hosts: [/^open\.er-api\.com$/] },
    { id: "gamepass", label: "Xbox Game Pass", what: "what PC Game Pass includes", hosts: [/^catalog\.gamepass\.com$/, /^displaycatalog\.mp\.microsoft\.com$/] },
    // Guides & mods (engine/game-guides.js): extras, a failure leaves nothing missing
    { id: "dunewiki", label: "Dune: Awakening wiki", what: "the Dune: Awakening companion", hosts: [/^(api\.)?awakening\.wiki$/] },
    { id: "youtubefeeds", label: "YouTube channels", what: "the Watch page", hosts: [/^www\.youtube\.com$/] },
    { id: "wikidata", label: "Wikidata", what: "game wikis", hosts: [/^query\.wikidata\.org$/], quiet: true },
    { id: "nexusmods", label: "Nexus Mods", what: "mods", hosts: [/^data\.nexusmods\.com$/], quiet: true },
    { id: "ludusavi", label: "Ludusavi manifest", what: "where games keep their saves", hosts: [/^raw\.githubusercontent\.com$/] },
];
const BY_ID = new Map(PROVIDERS.map((p) => [p.id, p]));
// media-proxy vendors that aren't a provider id of their own
const VENDOR_ALIAS = { steam: "steam", tmdb: "tmdb", rawg: "rawg", steamgriddb: "steamgriddb", youtube: "youtube" };

function providerForHost(host) {
    host = String(host || "").toLowerCase().replace(/:\d+$/, "");
    if (!host || host === "127.0.0.1" || host === "localhost") return null;
    for (const p of PROVIDERS) if (p.hosts.some((re) => re.test(host))) return p;
    return null;
}

// ---- why a request failed, in words the interface can show -----------------
function reasonOf(err, status) {
    if (status === 429) return "busy";
    if (status >= 500) return "down";
    const code = err && err.code;
    if (code === "EPROVIDERCOOLING") return "resting";
    if (["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "EHOSTUNREACH"].includes(code)) return "offline";
    // the site answered with a certificate that isn't its own: the network in
    // between stands in for it (an internet provider's block page, a filter)
    if (["SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_UNTRUSTED", "CERT_HAS_EXPIRED"].includes(code)) return "blocked";
    if (code === "ETIMEDOUT" || /timed out/i.test(String(err && err.message))) return "timeout";
    return "error";
}

// ---- health: per provider, persisted so a restart still knows --------------
let healthFile = null;
let notify = () => {};
const health = {}; // id -> { lastOkAt, lastFailAt, reason, fails }
let saveTimer = null, notifyTimer = null;
function load() {
    if (!healthFile) return;
    try { Object.assign(health, JSON.parse(fs.readFileSync(healthFile, "utf8")) || {}); } catch (err) { /* first run */ }
}
function persistSoon() {
    if (!healthFile || saveTimer) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        try { fs.writeFileSync(healthFile + ".tmp", JSON.stringify(health)); fs.renameSync(healthFile + ".tmp", healthFile); } catch (err) { /* best effort */ }
    }, 2000);
    if (saveTimer.unref) saveTimer.unref();
}
function changedSoon() {
    if (notifyTimer) return;
    notifyTimer = setTimeout(() => { notifyTimer = null; try { notify(status()); } catch (err) { /* window gone */ } }, 400);
    if (notifyTimer.unref) notifyTimer.unref();
}

// ---- backing off a host that keeps failing ---------------------------------
const FAILS_BEFORE_REST = 3;
const REST_MIN_MS = 90 * 1000, REST_MAX_MS = 10 * 60 * 1000;
const hosts = new Map(); // host -> { fails, restUntil, restMs }
function hostState(host) {
    let s = hosts.get(host);
    if (!s) hosts.set(host, (s = { fails: 0, restUntil: 0, restMs: REST_MIN_MS }));
    return s;
}
function resting(host) { const s = hosts.get(host); return !!s && s.restUntil > Date.now(); }

// ---- the call each request belongs to --------------------------------------
const als = new AsyncLocalStorage();

function report(provider, host, ok, reason) {
    const now = Date.now();
    const h = health[provider.id] || (health[provider.id] = { fails: 0 });
    const was = h.lastFailAt > (h.lastOkAt || 0);
    if (ok) { h.lastOkAt = now; h.fails = 0; delete h.reason; }
    else { h.lastFailAt = now; h.fails = (h.fails || 0) + 1; h.reason = reason; }
    if (host && reason !== "resting") {
        const s = hostState(host);
        if (ok) { s.fails = 0; s.restMs = REST_MIN_MS; s.restUntil = 0; }
        else if (reason !== "error" && ++s.fails >= FAILS_BEFORE_REST && s.restUntil < now) {
            s.restUntil = now + s.restMs;
            s.restMs = Math.min(REST_MAX_MS, s.restMs * 2);
            console.warn(`[providers] ${provider.label} (${host}) keeps failing (${reason}); leaving it alone for ${Math.round((s.restUntil - now) / 1000)} s`);
        }
    }
    const call = als.getStore();
    if (call) {
        const c = call.providers.get(provider.id) || { ok: false, reason: null };
        if (ok) c.ok = true; else c.reason = c.reason || reason;
        call.providers.set(provider.id, c);
    }
    persistSoon();
    if (was !== !ok) changedSoon();
}

// ---- watching every request the engine makes -------------------------------
function hostAndPath(args) {
    const a = args[0];
    try {
        if (typeof a === "string") { const u = new URL(a); return [u.hostname, u.pathname]; }
        if (a instanceof URL) return [a.hostname, a.pathname];
        if (a && typeof a === "object") return [a.hostname || a.host, a.path || "/"];
    } catch (err) { /* not a URL */ }
    return [null, null];
}

function observe(req, host, provider) {
    let done = false;
    req.once("response", (res) => {
        if (done) return; done = true;
        const bad = res.statusCode >= 500 || res.statusCode === 429;
        report(provider, host, !bad, bad ? reasonOf(null, res.statusCode) : null);
    });
    // listening for "error" here also means a failed request can never crash
    // the engine through an unhandled "error" event
    req.on("error", (err) => { if (done) return; done = true; report(provider, host, false, reasonOf(err)); });
    return req;
}

let installed = false;
function install({ dir, onChange } = {}) {
    if (installed) return;
    installed = true;
    if (dir) { healthFile = path.join(dir, "cache-provider-health.json"); load(); }
    if (onChange) notify = onChange;
    for (const name of ["https", "http"]) {
        const mod = require(name);
        for (const fn of ["request", "get"]) {
            const orig = mod[fn];
            mod[fn] = function (...args) {
                const [host, p] = hostAndPath(args);
                // media-proxy requests are counted for their vendor (track())
                const provider = p && p.startsWith("/functions/v1/media-proxy") ? null : providerForHost(host);
                if (provider && resting(host)) {
                    const req = orig.apply(this, args);
                    const err = Object.assign(new Error(`${provider.label} isn't answering; trying again later`), { code: "EPROVIDERCOOLING" });
                    process.nextTick(() => req.destroy(err));
                    return observe(req, host, provider);
                }
                const req = orig.apply(this, args);
                return provider ? observe(req, host, provider) : req;
            };
        }
    }
}

// For requests through the media proxy: count the outcome for the vendor.
function track(vendor, promise) {
    const provider = BY_ID.get(VENDOR_ALIAS[vendor] || vendor);
    if (!provider) return promise;
    return promise.then((v) => { report(provider, null, true); return v; }, (err) => {
        // a vendor answering "not found" or "over quota" isn't the vendor being down
        const status = err && (err.statusCode || (/HTTP (\d{3})/.exec(String(err.message)) || [])[1]);
        const reason = err && err.quotaExceeded ? "quota" : reasonOf(err, Number(status) || 0);
        if (!(Number(status) >= 400 && Number(status) < 500 && Number(status) !== 429) || err.quotaExceeded) report(provider, null, false, reason);
        throw err;
    });
}

// A feature fell back to a copy it saved earlier, because a refresh failed.
function servedSaved(savedAt) {
    const call = als.getStore();
    if (!call) return;
    const t = Number(savedAt) || 0;
    call.savedAt = call.savedAt ? Math.min(call.savedAt, t || call.savedAt) : (t || Date.now());
}

// Runs one interface call, watching which providers it touches.
function runCall(fn) {
    const call = { providers: new Map(), savedAt: null };
    return als.run(call, async () => {
        const value = await fn();
        return wrapResult(value, call);
    });
}

// The answer keeps its own shape. When something went wrong (or a saved copy
// was used), it travels as { [META]: meta, value }; preload.js unwraps it, and
// only api.js's invokeMeta() sees the meta.
const META = "__riftgateMeta";
function wrapResult(value, call) {
    const failed = [];
    for (const [id, c] of call.providers) if (!c.ok && c.reason && !BY_ID.get(id).quiet) failed.push({ id, label: BY_ID.get(id).label, what: BY_ID.get(id).what, reason: c.reason });
    if (!failed.length && !call.savedAt) return value;
    const meta = { failed, savedAt: call.savedAt || null, offline: failed.length > 0 && failed.every((f) => f.reason === "offline") };
    return { [META]: meta, value };
}

// Everything the interface shows in Settings → Sources.
function status() {
    const now = Date.now();
    return PROVIDERS.map((p) => {
        const h = health[p.id] || {};
        const failing = !!h.lastFailAt && h.lastFailAt > (h.lastOkAt || 0);
        const restingHosts = [...hosts.entries()].filter(([host, s]) => s.restUntil > now && providerForHost(host) === p);
        return {
            id: p.id, label: p.label, what: p.what,
            state: !h.lastOkAt && !h.lastFailAt ? "unused" : failing ? "failing" : "ok",
            reason: failing ? h.reason || "error" : null,
            lastOkAt: h.lastOkAt || null, lastFailAt: h.lastFailAt || null,
            restingUntil: restingHosts.length ? Math.max(...restingHosts.map(([, s]) => s.restUntil)) : null,
        };
    });
}

// Try again: stop backing off everything (or one provider).
function retry(id) {
    for (const [host, s] of hosts) if (!id || (providerForHost(host) || {}).id === id) { s.fails = 0; s.restUntil = 0; s.restMs = REST_MIN_MS; }
}

module.exports = { install, runCall, track, servedSaved, status, retry, providerForHost, reasonOf, META, PROVIDERS };

}
} };
__defs[14] = { file: "/app/web/shims/async_hooks.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// AsyncLocalStorage: the engine uses it only to note, per call, which outside
// source failed (for the "showing a saved copy" hint). In the browser the store
// is kept for the synchronous part of a call, which is good enough for a hint.
"use strict";
class AsyncLocalStorage {
    constructor() { this._s = undefined; }
    getStore() { return this._s; }
    run(store, fn, ...a) { const prev = this._s; this._s = store; try { const r = fn(...a); if (r && typeof r.then === "function") { return r.finally(() => { if (this._s === store) this._s = prev; }); } this._s = prev; return r; } catch (e) { this._s = prev; throw e; } }
    enterWith(s) { this._s = s; }
    exit(fn, ...a) { const prev = this._s; this._s = undefined; try { return fn(...a); } finally { this._s = prev; } }
    disable() { this._s = undefined; }
}
module.exports = { AsyncLocalStorage, AsyncResource: class { runInAsyncScope(fn, t, ...a) { return fn.apply(t, a); } } };

}
} };
__defs[15] = { file: "/app/engine/core/window.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate's one window, for the sections that talk to it from the engine:
// send it an event, or bring it to the front. main.js sets it when it's made.
"use strict";
let current = null;

const set = (w) => { current = w; };
const get = () => (current && !current.isDestroyed() ? current : null);

function send(channel, payload) {
    const w = get();
    if (w) w.webContents.send(channel, payload);
}

function show() {
    const w = get();
    if (!w) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
}

module.exports = { set, get, send, show };

}
} };
__defs[16] = { file: "/app/services/http.js", deps: {"https":7}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Generic low-level HTTP helpers, extracted from main.js — used across
// TVMaze, Steam/SteamSpy, Gutenberg, GamerPower, itch.io, ipapi.co, and
// more. None of these know anything about any particular vendor; they're
// just "fetch a URL and parse the response" in a few different shapes.
const https = require("https");

// Parses the body as JSON and resolves with it regardless of status code.
// Some callers need to inspect an error body that comes back on a non-2xx
// status rather than have it thrown away.
function httpsGetJson(url, headers, timeoutMs) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers }, (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => {
                try {
                    resolve(JSON.parse(data));
                } catch (err) {
                    reject(err);
                }
            });
        }).on("error", reject);
        // a provider that never answers must not hold a row up forever
        req.setTimeout(timeoutMs || 15000, () => req.destroy(new Error("Request timed out")));
    });
}

// Throws on a non-2xx status (surfacing the vendor's own error message
// when there is one) instead of silently resolving with an error body.
function httpsGetJsonPlain(url, timeoutMs) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { "User-Agent": "RiftgateApp/1.0" } }, (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => {
                let parsed;
                try {
                    parsed = JSON.parse(data);
                } catch (err) {
                    reject(err);
                    return;
                }

                // The response can be valid JSON while still representing
                // an error (rate limiting, quota exceeded, etc.) — many
                // APIs, including Google's, return a normal JSON body like
                // {"error": {...}} alongside a non-2xx status. Without this
                // check, that was silently parsed as "success" with no
                // matching data, producing an empty result with no error
                // ever surfacing anywhere.
                if (res.statusCode < 200 || res.statusCode >= 300) {
                    const apiMessage = parsed && parsed.error && (parsed.error.message || parsed.error);
                    reject(new Error(apiMessage || `HTTP ${res.statusCode}`));
                    return;
                }

                resolve(parsed);
            });
        }).on("error", reject);

        // Without this, one hanging request (rate-limited API, dead
        // endpoint, etc.) can stall an entire feature indefinitely with no
        // fallback ever kicking in.
        req.setTimeout(timeoutMs || 8000, () => {
            req.destroy(new Error("Request timed out"));
        });
    });
}

// Same shape as httpsGetJsonPlain but for a plain-text/HTML response —
// used to read a Steam store page's actual rendered HTML, since some
// information is only ever present in the page itself, never in Steam's
// public JSON API.
function httpsGetTextPlain(url, timeoutMs) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { "User-Agent": "RiftgateApp/1.0" } }, (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve({ statusCode: res.statusCode, headers: res.headers, body: data }));
        }).on("error", reject);

        req.setTimeout(timeoutMs || 8000, () => {
            req.destroy(new Error("Request timed out"));
        });
    });
}

// Runs `fn` over `items` with at most `limit` in flight at once. Used for
// batches that hit an external API dozens or hundreds of times (e.g.
// checking whether every SteamSpy "free" game is still actually available) —
// firing them all in parallel via Promise.all/allSettled can trip that
// API's rate limiting, turning a small number of genuine failures into
// nearly all of them failing at once. Returns one settled-style result per
// item, in the original order, so callers can keep using the same
// `status`/`value`/`reason` shape as Promise.allSettled.
async function runWithConcurrencyLimit(items, limit, fn) {
    const results = new Array(items.length);
    let nextIndex = 0;

    async function worker() {
        while (nextIndex < items.length) {
            const current = nextIndex++;
            try {
                results[current] = { status: "fulfilled", value: await fn(items[current], current) };
            } catch (err) {
                results[current] = { status: "rejected", reason: err };
            }
        }
    }

    const workerCount = Math.max(1, Math.min(limit, items.length));
    await Promise.all(Array.from({ length: workerCount }, worker));
    return results;
}

// Retries httpsGetJsonPlain a couple of times with backoff before giving
// up — originally written for Gutendex (Project Gutenberg's API, which
// independent uptime monitoring shows spends well under 50% of its time
// actually up), but generically useful for any flaky third-party API
// where failures tend to be transient rather than a full outage.
async function fetchWithRetry(url, timeoutMs, attempts = 3) {
    let lastError = null;
    for (let i = 0; i < attempts; i++) {
        try {
            return await httpsGetJsonPlain(url, timeoutMs);
        } catch (err) {
            lastError = err;
            if (i < attempts - 1) {
                await new Promise((resolve) => setTimeout(resolve, 500 * (i + 1)));
            }
        }
    }
    throw lastError;
}

// Generic JSON POST — resolves with { statusCode, body } (body as a raw
// string) regardless of status code, deliberately unlike
// httpsGetJsonPlain's throw-on-non-2xx: some callers (Epic's GraphQL
// endpoint, in particular) return a 200 with a GraphQL-shaped error body
// rather than an HTTP error status, so the caller needs to inspect the
// body itself either way — leaving that decision to them instead of
// guessing here.
function httpsPostJsonRaw(url, bodyObj, timeoutMs) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(bodyObj);
        const req = https.request(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload),
                "User-Agent": "RiftgateApp/1.0"
            }
        }, (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve({ statusCode: res.statusCode, body: data }));
        });

        req.on("error", reject);
        if (timeoutMs) {
            req.setTimeout(timeoutMs, () => req.destroy(new Error("Request timed out")));
        }
        req.write(payload);
        req.end();
    });
}

module.exports = {
    httpsGetJson,
    httpsGetJsonPlain,
    httpsGetTextPlain,
    httpsPostJsonRaw,
    runWithConcurrencyLimit,
    fetchWithRetry
};

}
} };
__defs[17] = { file: "/app/services/tvmaze.js", deps: {"./http":16}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// TVMaze — free, public, no API key/login needed. Used only for TV show
// tracking (search, episode lists, next-episode lookups); this only reads
// air-date metadata, never anything related to downloading or streaming
// episodes.
const { httpsGetJsonPlain } = require("./http");

function searchShows(query) {
    return httpsGetJsonPlain(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`);
}

function getShowEpisodes(showId) {
    return httpsGetJsonPlain(`https://api.tvmaze.com/shows/${showId}/episodes`);
}

// embed=nextepisode pulls the show's next scheduled episode into the same
// response, avoiding a second round-trip.
function getShowWithNextEpisode(showId) {
    return httpsGetJsonPlain(`https://api.tvmaze.com/shows/${showId}?embed=nextepisode`);
}

module.exports = {
    searchShows,
    getShowEpisodes,
    getShowWithNextEpisode
};

}
} };
__defs[18] = { file: "/app/services/github.js", deps: {"./http":16}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// GitHub exposes a repo's own short description with no auth needed for
// public repos — used to fill in a description automatically when an
// admin adds a github.com link, so they don't have to type one unless
// they want to. Any other host, a private/missing repo, or a repo with
// no description set just comes back null, and the admin types one in
// themselves.
const { fetchWithRetry } = require("./http");

function extractRepoPath(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        if (!/(^|\.)github\.com$/i.test(parsed.hostname)) return null;
        const parts = parsed.pathname.split("/").filter(Boolean);
        if (parts.length < 2) return null;
        return `${parts[0]}/${parts[1]}`;
    } catch (err) {
        return null;
    }
}

async function fetchRepoDescription(rawUrl) {
    const repoPath = extractRepoPath(rawUrl);
    if (!repoPath) return null;

    try {
        const data = await fetchWithRetry(`https://api.github.com/repos/${repoPath}`, 8000, 1);
        return (data && typeof data.description === "string" && data.description.trim()) || null;
    } catch (err) {
        console.error("[apps] GitHub description fetch failed:", err.message || err);
        return null;
    }
}

module.exports = {
    extractRepoPath,
    fetchRepoDescription
};

}
} };
__defs[19] = { file: "/app/services/books.js", deps: {"./http":16,"./content-filters":20,"./gutenberg":21,"./applebooks":22}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Free eBooks (Project Gutenberg via the Gutendex API) and Buy Books
// (Open Library) — the pure fetch/shape functions, extracted out of
// main.js. Caching, language filtering, and the ipcMain wiring for these
// stay in main.js; this module only knows how to call the two APIs and
// map their raw responses into Riftgate's book shape.
const { fetchWithRetry } = require("./http");
const { textContainsMatureKeyword } = require("./content-filters");
const gutenberg = require("./gutenberg");
const apple = require("./applebooks");

// When Open Library can't be reached (down, or blocked on the person's
// network: Portuguese internet providers block openlibrary.org by court
// order), the same lists come from Apple Books' search instead. Riftgate
// never goes around a block; it asks a different, allowed source.
function appleFilter(book, excludeKeyword, requireKeywords, minYear) {
    const text = `${book.title} ${(book.subjects || []).join(" ")}`.toLowerCase();
    if (excludeKeyword && text.includes(String(excludeKeyword).toLowerCase())) return false;
    if (typeof requireKeywords === "function") {
        // manga: Apple files it under its own "Manga" genre
        if (!(book.subjects || []).some((g) => /manga/i.test(g))) return false;
    } else if (Array.isArray(requireKeywords) && requireKeywords.length) {
        if (!requireKeywords.some((k) => text.includes(String(k).toLowerCase()))) return false;
    }
    if (minYear && book._year && book._year < minYear) return false;
    return true;
}
async function appleList(query, sort, count, excludeKeyword, requireKeywords, minYear) {
    const found = await apple.search(query, 200);
    return apple.sortLike(found, sort)
        .filter((b) => b.cover && appleFilter(b, excludeKeyword, requireKeywords, minYear))
        .slice(0, count).map(apple.clean);
}

// --- Project Gutenberg (via Gutendex) --------------------------------
// Gutendex is Gutenberg's own public, no-auth-required JSON API, and
// crucially exposes a real download_count per book — the one clean,
// genuine popularity signal available across the sources considered for
// this feature.

async function fetchGutenbergPages(pages) {
    const allBooks = [];
    let lastError = null;
    for (let page = 1; page <= pages; page++) {
        try {
            const data = await gutenberg.books({ sort: "popular", page }); // Gutenberg's own catalogue, Gutendex as backup
            if (data && Array.isArray(data.results)) {
                allBooks.push(...data.results);
            }
            if (!data || !data.next) break;
        } catch (err) {
            lastError = err.message || String(err);
            console.error(`[ebooks] Gutenberg fetch failed after retries (page ${page}):`, lastError);
            break;
        }
    }
    return { books: allBooks, error: allBooks.length === 0 ? lastError : null };
}

function mapGutenbergBook(b) {
    const epubUrl = (b.formats && b.formats["application/epub+zip"]) || null;
    const coverUrl = (b.formats && b.formats["image/jpeg"]) || null;
    // Every Gutenberg book is public-domain and freely readable online —
    // prefer their own in-browser HTML reader when Gutendex lists one,
    // otherwise fall back to the book's normal Gutenberg.org page, which
    // always offers a "Read this book online" link of its own.
    const htmlFormatKey = b.formats
        ? Object.keys(b.formats).find((k) => k.startsWith("text/html"))
        : null;
    const readUrl = (htmlFormatKey && b.formats[htmlFormatKey])
        || (b.id ? `https://www.gutenberg.org/ebooks/${b.id}` : null);
    const subjects = [
        ...(Array.isArray(b.subjects) ? b.subjects : []),
        ...(Array.isArray(b.bookshelves) ? b.bookshelves : [])
    ];
    const summaryText = (b.summaries && b.summaries[0]) || null;
    const isMature = textContainsMatureKeyword(b.title)
        || subjects.some((s) => textContainsMatureKeyword(s))
        || textContainsMatureKeyword(summaryText);

    return {
        id: `gutenberg-${b.id}`,
        title: b.title || "Untitled",
        author: (b.authors && b.authors[0] && b.authors[0].name) || "Unknown",
        cover: coverUrl,
        downloadUrl: epubUrl,
        downloadCount: typeof b.download_count === "number" ? b.download_count : null, // Gutenberg's own feed has no counts
        summary: summaryText,
        source: "Project Gutenberg",
        language: (b.languages && b.languages[0]) || null,
        readUrl,
        subjects: subjects.slice(0, 15).map((x) => String(x).slice(0, 60)),
        isMature
    };
}

// --- Buy Books (Open Library API) ------------------------------------
// Open Library (run by the nonprofit Internet Archive) has a genuinely
// free, public, well-documented API with no key needed. Since it's a
// library catalog rather than a marketplace, it has no real sale/price
// data of its own — every result links out to its Open Library page,
// which itself surfaces borrow/read/buy options where available.
// Nothing from this source is ever treated as "free" for the Discover
// Online transfer, since there's no reliable signal here to base that
// on (unlike Gutenberg, which is downloadable public domain by
// definition).

// True if a book's title or subject list mentions the given keyword —
// used to keep Manga and (Western/general) Comics from bleeding into
// each other, since Open Library files plenty of manga under a generic
// "comics" subject too. Checked against the raw search doc (subjects
// aren't kept on the mapped book object).
function openLibraryDocMentions(doc, keyword) {
    const lowerKeyword = keyword.toLowerCase();
    if ((doc.title || "").toLowerCase().includes(lowerKeyword)) return true;
    const subjects = Array.isArray(doc.subject) ? doc.subject : [];
    return subjects.some((s) => String(s).toLowerCase().includes(lowerKeyword));
}

function openLibraryDocMentionsAny(doc, keywords) {
    return keywords.some((kw) => openLibraryDocMentions(doc, kw));
}

// Open Library's search.json groups results by WORK, not edition — and a
// work's "subject" list is the union of every edition's subjects. A classic,
// centuries-old text (a Shakespeare play, a public-domain novel) that later
// got a manga/graphic-novel adaptation (e.g. the real "Manga Shakespeare"
// series, or "Cirque du Freak: The Manga") ends up with "manga"/"comic" in
// its aggregate subject list even though the specific cover/edition Open
// Library hands back for that work is the original prose/play, not the
// adaptation — which is exactly how a Shakespeare title page or a plain
// novel cover was showing up inside Manga/Comics. first_publish_year is
// also a work-level minimum across all editions, so it still reflects the
// ORIGINAL work's date even when the match came from a much later
// adaptation — making it a reliable, already-fetched signal for filtering
// these out: manga as a format didn't exist before the mid-20th century,
// and neither did the modern comic book, so a work whose earliest known
// edition predates that has to be a false positive from this aggregation
// quirk, not an actual period-appropriate manga/comic.
function openLibraryYearIsPlausible(doc, minYear) {
    if (!minYear || !doc.first_publish_year) return true;
    return doc.first_publish_year >= minYear;
}

// A subject string like "Comics, graphic novels, manga" is a broad
// umbrella tag some libraries file ANY graphic-format book under — it
// makes a plain Western-style graphic novel (Dog Man, say — nothing
// Japanese about it) match a bare "manga" keyword search even though it
// isn't manga at all. A subject genuinely specific to manga is almost
// never phrased as "comic ... manga" in the same breath, so this requires
// a subject that mentions manga WITHOUT also reading like one of those
// umbrella comic/graphic-novel categories.
// Manga means Japanese comics (and their Korean / Chinese cousins). Open
// Library files lots of Western comics under "manga" too (Dog Man,
// Heartstopper, The Bad Guys...), so "manga" in the subjects isn't enough:
// the book must also look Japanese / East Asian, by its title or author
// written in Japanese, Korean or Chinese script, or by subjects that say so
// (Japan, translated from Japanese, shōnen, seinen...). Riftgate.
const EAST_ASIAN_SCRIPT = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff66-\uff9f]/;
const MANGA_ORIGIN = /\b(japan|japanese|shonen|shōnen|shounen|shojo|shōjo|shoujo|seinen|josei|kodomo|isekai|mangaka|manhwa|manhua|korea|korean|webtoon)\b|translated from (the )?japanese|translations from japanese/i;
const WESTERN_COMICS = /\b(american|juvenile fiction\s*\/\s*humor|superheroes|dc comics|marvel|graphic novels?\s*\/\s*(general|humorous|literary|nonfiction))\b/i;
function openLibraryDocHasSpecificManga(doc) {
    const title = String(doc.title || "");
    const authors = Array.isArray(doc.author_name) ? doc.author_name.join(" ") : "";
    const subjects = Array.isArray(doc.subject) ? doc.subject.map(String) : [];
    const mangaSubject = /manga/i.test(title) || subjects.some((s) => /manga/i.test(s));
    if (EAST_ASIAN_SCRIPT.test(title) || EAST_ASIAN_SCRIPT.test(authors)) return true;
    if (!mangaSubject) return false;
    const origin = subjects.some((s) => MANGA_ORIGIN.test(s));
    const western = subjects.some((s) => WESTERN_COMICS.test(s));
    return origin && !(western && !subjects.some((s) => /japan/i.test(s)));
}

function mapOpenLibraryBook(doc) {
    const coverUrl = doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : null;
    const workKey = doc.key || null;
    const subjects = Array.isArray(doc.subject) ? doc.subject : [];
    const isMature = textContainsMatureKeyword(doc.title) || subjects.some((s) => textContainsMatureKeyword(s));

    // Open Library's own access-level field — since only a fraction of
    // its 20M+ catalog records actually have readable content attached,
    // this tells the UI whether a given book is genuinely accessible
    // here or just a metadata listing with no direct access.
    let accessLevel = "catalog";
    if (doc.ebook_access === "public") accessLevel = "public";
    else if (doc.ebook_access === "borrowable") accessLevel = "borrowable";
    else if (doc.ebook_access === "printdisabled") accessLevel = "printdisabled";

    return {
        id: `openlibrary-${workKey || doc.cover_edition_key || Math.random()}`,
        title: doc.title || "Untitled",
        author: (doc.author_name && doc.author_name[0]) || "Unknown",
        cover: coverUrl,
        description: null,
        workKey,
        publishedDate: doc.first_publish_year ? String(doc.first_publish_year) : null,
        isFree: false,
        price: null,
        accessLevel,
        buyLink: workKey ? `https://openlibrary.org${workKey}` : null,
        infoLink: workKey ? `https://openlibrary.org${workKey}` : null,
        source: "Open Library",
        subjects: Array.isArray(doc.subject) ? doc.subject.slice(0, 15).map((x) => String(x).slice(0, 60)) : [],
        stars: typeof doc.ratings_average === "number" ? Math.round(doc.ratings_average * 100) / 100 : null,
        ratings: typeof doc.ratings_count === "number" ? doc.ratings_count : null,
        isMature
    };
}

// Paginated version of fetchOpenLibraryBooks above, for the "See all"
// panel (get-full-list in main.js) -- same query/sort, but walks pages
// via limit/offset and reports Open Library's own numFound so the panel
// knows how many pages exist.
async function fetchOpenLibraryBooksPage(query, sort, page, pageSize) {
    pageSize = pageSize || 40;
    const sortParam = sort ? `&sort=${sort}` : "";
    const offset = (Math.max(1, page) - 1) * pageSize;
    let data;
    try {
        data = await fetchWithRetry(
            `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}${sortParam}&limit=${pageSize}&offset=${offset}&fields=key,title,author_name,cover_i,first_publish_year,cover_edition_key,ebook_access,subject,ratings_average,ratings_count`,
            10000
        );
    } catch (err) {
        // Open Library unreachable: Apple Books (one answer of up to 200, paged here)
        const all = await appleList(query, sort, 200);
        const items = all.slice(offset, offset + pageSize);
        return { items, totalResults: all.length, totalPages: Math.max(1, Math.ceil(all.length / pageSize)) };
    }
    const docs = (data && Array.isArray(data.docs)) ? data.docs : [];
    const items = docs.filter((d) => d.title).map(mapOpenLibraryBook);
    const totalResults = (data && typeof data.numFound === "number") ? data.numFound : null;
    const totalPages = totalResults !== null ? Math.max(1, Math.ceil(totalResults / pageSize)) : page;
    return { items, totalResults, totalPages };
}

// New Releases specifically requires cover art (see
// fetchOpenLibraryBooksWithCovers below), which filters out a variable
// number of candidates per underlying Open Library page -- there's no
// clean offset to hand back between calls. Instead, each page just asks
// for enough covered candidates to cover every page up to and including
// this one, then slices out the requested page. fetchOpenLibraryBooksWithCovers's
// own maxPages/pageSize caps keep this bounded even for a high page number.
// Generic version: any (query, sort, cover-filter) combination Buy
// Books/Manga/Comics might want, paginated the same way. Used directly by
// fetchOpenLibraryNewReleasesPage below (query="fiction", sort="new") and
// by every Manga/Comics subsection (which need the excludeKeyword/
// requireKeywords/minYear filters passed straight through too, since
// their cover-art hit rate is bad enough that EVERY subsection needs the
// same filtering New Releases uses, not just their own "new" one).
async function fetchOpenLibraryBooksWithCoversPage(query, sort, page, pageSize, excludeKeyword, requireKeywords, minYear) {
    pageSize = pageSize || 40;
    const desiredCount = Math.max(1, page) * pageSize;
    const all = await fetchOpenLibraryBooksWithCovers(query, sort, desiredCount, excludeKeyword, requireKeywords, minYear);
    const start = (Math.max(1, page) - 1) * pageSize;
    const items = all.slice(start, start + pageSize);
    // No reliable total from this source -- keep paging while a full
    // page came back, the same "keep going until it comes up short" rule
    // itch.io's endless list uses.
    const totalPages = items.length >= pageSize ? page + 1 : page;
    return { items, totalResults: null, totalPages };
}

async function fetchOpenLibraryNewReleasesPage(page, pageSize) {
    return fetchOpenLibraryBooksWithCoversPage("fiction", "new", page, pageSize);
}

async function fetchOpenLibraryBooks(query, sort) {
    const sortParam = sort ? `&sort=${sort}` : "";
    let data;
    try {
        data = await fetchWithRetry(
            `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}${sortParam}&limit=40&fields=key,title,author_name,cover_i,first_publish_year,cover_edition_key,ebook_access,subject,ratings_average,ratings_count`,
            10000
        );
    } catch (err) {
        return appleList(query, sort, 40); // Open Library unreachable: Apple Books
    }
    const docs = (data && Array.isArray(data.docs)) ? data.docs : [];
    return docs.filter((d) => d.title).map(mapOpenLibraryBook);
}

// New Releases specifically has a much worse cover-availability rate
// than the other lists — Open Library's "new" sort surfaces
// freshly-cataloged entries, and cover art indexing consistently lags
// behind cataloging, so a large share of genuinely recent entries just
// don't have artwork yet. A single 200-candidate page used to come up
// short and get padded out with no-cover entries to hit the desired
// count, which is how a "New Releases" row ended up half blank covers.
// Instead, page through several batches of candidates (Open Library
// has no key/auth and a generous limit, so this is cheap and only runs
// once per cache refresh) and keep ONLY books that actually have cover
// art, stopping as soon as there are enough. If every page is
// exhausted and there still aren't enough, return what was found
// rather than padding with bare listings — a shorter, fully-illustrated
// row beats a full one that's mostly blank placeholders.
async function fetchOpenLibraryBooksWithCovers(query, sort, desiredCount, excludeKeyword, requireKeywords, minYear) {
    const sortParam = sort ? `&sort=${sort}` : "";
    const pageSize = 200;
    const maxPages = 10; // up to 2000 candidates before giving up — Manga/Comics now ask for a much bigger list (150) than the original 40, so this needs more room to find that many with real cover art
    const withCovers = [];
    const seenKeys = new Set();

    for (let page = 0; page < maxPages && withCovers.length < desiredCount; page++) {
        let data;
        try {
            data = await fetchWithRetry(
                `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}${sortParam}&limit=${pageSize}&offset=${page * pageSize}&fields=key,title,author_name,cover_i,first_publish_year,cover_edition_key,ebook_access,subject,ratings_average,ratings_count`,
                10000
            );
        } catch (err) {
            // Open Library unreachable from the start: the list comes from Apple Books;
            // a later page failing keeps whatever was already gathered
            if (page === 0) return appleList(query, sort, desiredCount, excludeKeyword, requireKeywords, minYear);
            break;
        }

        const docs = (data && Array.isArray(data.docs)) ? data.docs : [];
        if (docs.length === 0) break; // ran out of results before reaching maxPages

        for (const d of docs) {
            if (!d.title || !d.cover_i) continue;
            if (excludeKeyword && openLibraryDocMentions(d, excludeKeyword)) continue;
            // requireKeywords can be a plain keyword list (checked with
            // openLibraryDocMentionsAny) or a custom predicate function,
            // for cases like manga that need sharper logic than a bare
            // substring match (see openLibraryDocHasSpecificManga).
            if (requireKeywords) {
                const passes = typeof requireKeywords === "function"
                    ? requireKeywords(d)
                    : openLibraryDocMentionsAny(d, requireKeywords);
                if (!passes) continue;
            }
            if (!openLibraryYearIsPlausible(d, minYear)) continue;
            const dedupeKey = d.key || d.cover_edition_key;
            if (dedupeKey) {
                if (seenKeys.has(dedupeKey)) continue;
                seenKeys.add(dedupeKey);
            }
            withCovers.push(mapOpenLibraryBook(d));
            if (withCovers.length >= desiredCount) break;
        }
    }

    return withCovers;
}

module.exports = {
    appleList,
    setStoreCountry: apple.setCountry,
    fetchGutenbergPages,
    mapGutenbergBook,
    openLibraryDocMentions,
    openLibraryDocMentionsAny,
    openLibraryYearIsPlausible,
    openLibraryDocHasSpecificManga,
    mapOpenLibraryBook,
    fetchOpenLibraryBooks,
    fetchOpenLibraryBooksPage,
    fetchOpenLibraryNewReleasesPage,
    fetchOpenLibraryBooksWithCoversPage,
    fetchOpenLibraryBooksWithCovers
};

}
} };
__defs[20] = { file: "/app/services/content-filters.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Explicit-content keyword filter, used across Books/Manga/Comics/Movies/
// Shows to compute an isMature flag on each item — deliberately narrow
// (sexual/explicit-content terms only, not broad "mature themes" like
// violence or horror). This is best-effort: it only catches what the
// item's own title/subjects/genres/summary text actually says, so an
// admin can also manually force an item mature (or clear a false
// positive) via admin-toggle-item-mature/mature_overrides, checked
// separately from this.
const MATURE_KEYWORDS = [
    "hentai", "porn", "pornographic", "xxx", "erotica", "erotic",
    "nsfw", "fetish", "bdsm", "adult content", "explicit content",
    "sexually explicit"
];

function textContainsMatureKeyword(text) {
    if (!text) return false;
    const lower = String(text).toLowerCase();
    return MATURE_KEYWORDS.some((kw) => lower.includes(kw));
}

module.exports = {
    textContainsMatureKeyword
};

}
} };
__defs[21] = { file: "/app/services/gutenberg.js", deps: {"./http":16}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Project Gutenberg's free classics, from Gutenberg's own catalogue (its
// OPDS feed, the one e-reader apps use) instead of only Gutendex, a free
// unofficial service that is often slow or down. Answers in Gutendex's
// shape ({ count, next, results: [{ id, title, authors, formats, … }] }),
// so everything that used Gutendex keeps working unchanged. When
// Gutenberg's own feed can't be read, Gutendex is asked instead.
//
//   books({ sort: "popular", page })     most downloaded, a page at a time
//   books({ search, languages, topic })  search, by language and topic
"use strict";
const { httpsGetTextPlain, fetchWithRetry } = require("./http");

const SITE = "https://www.gutenberg.org";
const PER_PAGE = 25; // Gutenberg's feed pages
const LANGUAGE_NAMES = {
    English: "en", Portuguese: "pt", French: "fr", German: "de", Spanish: "es", Italian: "it", Dutch: "nl",
    Finnish: "fi", Swedish: "sv", Danish: "da", Norwegian: "no", Polish: "pl", Russian: "ru", Chinese: "zh",
    Japanese: "ja", Latin: "la", Greek: "el", Hungarian: "hu", Czech: "cs", Catalan: "ca", Esperanto: "eo", Tagalog: "tl"
};

const decode = (s) => String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();

// the same files Gutendex lists for every book
function formatsFor(id) {
    return {
        "application/epub+zip": `${SITE}/ebooks/${id}.epub3.images`,
        "image/jpeg": `${SITE}/cache/epub/${id}/pg${id}.cover.medium.jpg`,
        "text/html": `${SITE}/ebooks/${id}.html.images`
    };
}

// one page of Gutenberg's feed → books (the feed's own "Authors"/"Subjects"
// navigation entries, which aren't books, are skipped)
function parseFeed(xml) {
    const results = [];
    for (const e of String(xml).split("<entry>").slice(1)) {
        const id = (/<id>https?:\/\/www\.gutenberg\.org\/ebooks\/(\d{1,7})\.opds<\/id>/.exec(e) || [])[1];
        if (!id) continue;
        let title = decode((/<title>([\s\S]*?)<\/title>/.exec(e) || [])[1]);
        const author = decode((/<content type="text">([\s\S]*?)<\/content>/.exec(e) || [])[1]);
        // non-English books come as "Dom Casmurro (Portuguese)": the language goes where it belongs
        let lang = null;
        const m = /\s*\(([A-Z][a-z]+)\)$/.exec(title);
        if (m && LANGUAGE_NAMES[m[1]]) { lang = LANGUAGE_NAMES[m[1]]; title = title.slice(0, m.index); }
        if (!title) continue;
        results.push({
            id: Number(id), title,
            authors: author ? [{ name: author }] : [],
            formats: formatsFor(id),
            languages: lang ? [lang] : [],
            subjects: [], bookshelves: [],
            download_count: null // the feed is in download order but doesn't give the numbers
        });
    }
    return { count: null, next: /<link[^>]*rel="next"/.test(xml), previous: null, results };
}

function feedUrl({ sort, page, search, languages, topic } = {}) {
    const words = [];
    if (search) words.push(String(search).slice(0, 120));
    const lang = String(languages || "").split(",")[0].trim().toLowerCase();
    if (/^[a-z]{2,3}$/.test(lang)) words.push(`l.${lang}`);
    if (topic) words.push(`s.${String(topic).trim().slice(0, 60)}`);
    const p = new URLSearchParams();
    if (words.length) p.set("query", words.join(" "));
    p.set("sort_order", "downloads"); // most read first, as Gutendex's "popular"
    const n = Math.max(1, Number(page) || 1);
    if (n > 1) p.set("start_index", String((n - 1) * PER_PAGE + 1));
    return `${SITE}/ebooks/search.opds/?${p.toString()}`;
}

async function fromGutenberg(params) {
    const r = await httpsGetTextPlain(feedUrl(params), 12000);
    if (r.statusCode < 200 || r.statusCode >= 300 || !/<feed[\s>]/.test(r.body || "")) throw new Error(`HTTP ${r.statusCode}`);
    return parseFeed(r.body);
}

function fromGutendex({ sort, page, search, languages, topic } = {}) {
    const p = new URLSearchParams();
    if (search) p.set("search", search);
    if (languages) p.set("languages", languages);
    if (topic) p.set("topic", topic);
    p.set("sort", sort || "popular");
    if (page && page > 1) p.set("page", String(page));
    return fetchWithRetry(`https://gutendex.com/books/?${p.toString()}`, 12000, 2);
}

// Gutenberg's own feed first; Gutendex only when that fails
async function books(params = {}) {
    try {
        return await fromGutenberg(params);
    } catch (err) {
        console.warn("[gutenberg] the catalogue didn't answer, trying Gutendex:", err.message || err);
        return fromGutendex(params);
    }
}

module.exports = { books, parseFeed, feedUrl, formatsFor, PER_PAGE };

}
} };
__defs[22] = { file: "/app/services/applebooks.js", deps: {"./http":16,"./content-filters":20}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Books from Apple Books' public search (itunes.apple.com): free, no key,
// quick, with covers, authors, dates, genres, ratings and a store link.
// Riftgate's backup for books and covers when Open Library can't be reached
// (it's down, or blocked on the person's network, as it is by Portuguese
// internet providers) — answers in the same book shape Open Library's
// results are mapped to (services/books.js).
"use strict";
const { httpsGetJsonPlain } = require("./http");
const { textContainsMatureKeyword } = require("./content-filters");

let storeCountry = "us";
function setCountry(cc) { if (/^[a-z]{2}$/i.test(String(cc || ""))) storeCountry = String(cc).toLowerCase(); }

// Open Library-style queries ("subject:manga", "author:x", "fiction -manga")
// as plain search words
function termOf(query) {
    return String(query || "")
        .replace(/\b(subject|author|title|place|person|language):/gi, " ")
        .replace(/(^|\s)-\S+/g, " ")
        .replace(/["()]/g, " ")
        .replace(/\s+/g, " ").trim().slice(0, 120);
}

const plain = (s) => String(s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").trim();

// the 100 px artwork, at a size that looks sharp on a card
const bigCover = (url) => url ? String(url).replace(/\/\d+x\d+bb\.(jpg|png)$/i, "/600x600bb.$1").replace(/^http:/, "https:") : null;

function mapBook(r) {
    const genres = (r.genres || []).filter((g) => g && g !== "Books").map(String);
    const year = /^\d{4}/.test(r.releaseDate || "") ? r.releaseDate.slice(0, 4) : null;
    const link = /^https:\/\/books\.apple\.com\//.test(r.trackViewUrl || "") ? r.trackViewUrl.replace(/[?&]uo=\d+$/, "") : null;
    const description = plain(r.description).slice(0, 3000) || null;
    return {
        id: `applebooks-${r.trackId}`,
        title: r.trackName || "Untitled",
        author: r.artistName || "Unknown",
        cover: bigCover(r.artworkUrl100 || r.artworkUrl60),
        description,
        workKey: null,
        publishedDate: year,
        isFree: false,
        price: null,
        accessLevel: "catalog",
        buyLink: link,
        infoLink: link,
        source: "Apple Books",
        subjects: genres.slice(0, 15).map((x) => x.slice(0, 60)),
        stars: typeof r.averageUserRating === "number" ? r.averageUserRating : null,
        ratings: typeof r.userRatingCount === "number" ? r.userRatingCount : null,
        isMature: textContainsMatureKeyword(r.trackName) || genres.some((g) => textContainsMatureKeyword(g)) || textContainsMatureKeyword(description),
        _year: year ? Number(year) : null,
        _released: r.releaseDate || ""
    };
}

// search: up to 200 books (Apple's limit for one answer)
async function search(query, limit = 50) {
    const term = termOf(query);
    if (!term) return [];
    const p = new URLSearchParams({ term, media: "ebook", entity: "ebook", limit: String(Math.min(200, Math.max(1, limit))), country: storeCountry });
    const data = await httpsGetJsonPlain(`https://itunes.apple.com/search?${p.toString()}`, 10000);
    return ((data && data.results) || []).filter((r) => r && r.trackId && r.trackName).map(mapBook);
}

// Open Library's sorts, as near as Apple's answers allow
function sortLike(books, sort) {
    const list = books.slice();
    if (sort === "new") list.sort((a, b) => String(b._released).localeCompare(String(a._released)));
    else if (sort === "rating") list.sort((a, b) => (b.ratings || 0) - (a.ratings || 0) || (b.stars || 0) - (a.stars || 0));
    return list;
}

// the cover of one book (title, author), for eBooks you added yourself
async function coverFor(title, author) {
    const books = await search(`${title} ${author || ""}`.trim(), 5);
    const hit = books.find((b) => b.cover);
    return hit ? hit.cover : null;
}

const clean = (b) => { const { _year, _released, ...rest } = b; return rest; };

module.exports = { search, sortLike, coverFor, setCountry, termOf, mapBook, clean };

}
} };
__defs[23] = { file: "/app/services/steam.js", deps: {"./http":16}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Steam Store / SteamSpy API calls — availability/delisting checks, VR
// classification, and the two ways of discovering free games (SteamSpy
// tag search, and Steam's own bulk store search used only on first run).
// Local Steam library scanning (finding installed games on disk) is a
// different concern and stays in main.js — this is only the web API
// surface. Caching and the overall refresh orchestration
// (fetchSteamFreeGames) also stay in main.js, since they're tied to
// main.js's local cache files, not to Steam itself.
const { httpsGetJsonPlain, httpsGetTextPlain } = require("./http");

// Steam's appdetails response carries a "categories" array of store-page
// badges — things like "Single-player", "Steam Achievements", "VR Only",
// "VR Supported". checkSteamAppAvailability already fetches this exact
// response for every game it verifies, so reading VR support out of it is
// free — no extra request. "VR Only" means a headset is required to play
// at all (native VR); "VR Supported" means an ordinary flatscreen game
// that ALSO works in VR (adapted). Neither, or unrecognized data, is null.
function categorizeSteamVrSupport(categories) {
    if (!Array.isArray(categories)) return null;
    const descriptions = categories.map((c) => (c && c.description ? String(c.description).toLowerCase() : ""));
    if (descriptions.some((d) => d.includes("vr only"))) return "native";
    if (descriptions.some((d) => d.includes("vr support"))) return "adapted";
    return null;
}

// freegames-vr.json entries were originally a bare vr string per appid;
// they're now a {vr, releaseDate} object so the same cache/appdetails
// fetch can carry both. These two accessors read either shape so an
// existing user's on-disk cache from before releaseDate existed keeps
// working instead of losing its already-learned VR data on upgrade.
function getSteamVr(entry) {
    if (!entry) return null;
    return typeof entry === "string" ? entry : entry.vr || null;
}

function getSteamReleaseDate(entry) {
    if (!entry || typeof entry === "string") return null;
    return entry.releaseDate || null;
}

// Steam has two independent ways a "free" game can stop being real, and
// only checking one of them was exactly what let delisted titles like
// Need For Speed: Hot Pursuit keep showing up here: appdetails' own
// "success" flag catches an appid that's fully gone (the request
// redirects/fails), but far more often the store PAGE still loads fine
// (so appdetails keeps returning success:true with the game's old data)
// while showing a "Notice: <game> is no longer available on the Steam
// store" banner instead of a buy button. That banner only ever exists in
// the page's actual HTML — Steam's public API has no field for it — so
// it has to be checked for directly.
// Returns { show: boolean, delisted: boolean }. "delisted" (the store
// page/listing itself is gone) is permanent — once true, this appid is
// blacklisted for good, since a genuinely removed listing never comes
// back. "show: false, delisted: false" means the opposite: the listing
// is still perfectly real, it's just not priced at $0 right now (a
// limited-time promo ending is the common case) — this should only ever
// exclude it from THIS refresh's output, never a permanent blacklist,
// since the exact same title can legitimately go free again later (a
// future promo, a different giveaway) and needs to be able to reappear
// once SteamSpy/Steam's own data reflects that.
async function checkSteamAppAvailability(appid) {
    let apiAvailable = true;
    let stillFree = true;
    let vr = null;
    let releaseDate = null;
    try {
        // No filters=basic here on purpose — "basic" trims the response
        // down far enough that it drops is_free, which is exactly the
        // field this needs: SteamSpy's own price field (used to build the
        // initial list) can lag behind a limited-time promo ending, so a
        // title that flipped back to paid stayed listed as free here
        // until this specific check actually asked Steam's own data for
        // its current price instead of just whether the page still loads.
        const detail = await httpsGetJsonPlain(`https://store.steampowered.com/api/appdetails?appids=${appid}`, 10000);
        const entry = detail && detail[appid];
        apiAvailable = !!(entry && entry.success);
        if (apiAvailable && entry.data) {
            stillFree = entry.data.is_free === true;
            vr = categorizeSteamVrSupport(entry.data.categories);
            // Same reasoning as VR above — release_date rides along on this
            // same appdetails response for free, no extra request. Only
            // kept when Steam has an actual date (coming_soon means the
            // date field is empty/placeholder).
            if (entry.data.release_date && !entry.data.release_date.coming_soon && entry.data.release_date.date) {
                releaseDate = entry.data.release_date.date;
            }
        }
    } catch (err) {
        // A failed/timed-out request confirms nothing either way — treat
        // as available/free so a network hiccup can never masquerade as a
        // delisting or a price change.
        apiAvailable = true;
        stillFree = true;
    }

    if (!apiAvailable) return { show: false, delisted: true, vr, releaseDate };
    if (!stillFree) return { show: false, delisted: false, vr, releaseDate };

    try {
        const page = await httpsGetTextPlain(`https://store.steampowered.com/app/${appid}/?l=english`, 10000);
        if (page.statusCode === 200 && /is no longer available on the steam store/i.test(page.body)) {
            return { show: false, delisted: true, vr, releaseDate };
        }
    } catch (err) {
        // Same reasoning as above — an unreadable page proves nothing.
    }

    return { show: true, delisted: false, vr, releaseDate };
}

// First-run-only helper: Steam's own store search (the /search/results/
// endpoint the storefront's search box itself calls) supports filtering
// directly by live price (maxprice=free) and by type (category1=998 =
// Games, so DLC/software/soundtracks are excluded up front). That's a
// completely different endpoint from the "storesearch" autocomplete API
// mentioned above — this one is the real catalog browser and happily
// returns everything that matches, paginated 100 at a time. Since every
// result already reflects Steam's CURRENT price, none of them need the
// slow one-by-one appdetails/store-page verification pass that the
// normal SteamSpy-tag-based path still needs — this is only ever used
// once, on the very first run the app has ever had, specifically to
// avoid that huge first-time verification backlog.
async function fetchSteamFreeGamesBulkSearch() {
    const results = [];
    const seen = new Set();
    const PAGE_SIZE = 100;
    const MAX_PAGES = 60; // generous cap, well beyond how many free Steam games actually exist
    const rowRe = /data-ds-appid="(\d+)"[\s\S]*?<span class="title">([^<]*)<\/span>/g;

    for (let page = 0; page < MAX_PAGES; page++) {
        const start = page * PAGE_SIZE;
        const url = `https://store.steampowered.com/search/results/?query&start=${start}&count=${PAGE_SIZE}&maxprice=free&category1=998&infinite=1`;
        let data;
        try {
            data = await httpsGetJsonPlain(url, 15000);
        } catch (err) {
            console.error(`[free-games] Bulk Steam search request failed at start=${start}:`, err.message || err);
            break;
        }

        const html = (data && data.results_html) || "";
        if (!html) break;

        rowRe.lastIndex = 0;
        let match;
        let foundOnPage = 0;
        while ((match = rowRe.exec(html)) !== null) {
            const appid = match[1];
            foundOnPage++;
            if (seen.has(appid)) continue;
            seen.add(appid);
            const name = (match[2] || "").trim() || `App ${appid}`;
            results.push({ appid, name, price: "0" });
        }

        if (foundOnPage < PAGE_SIZE) break; // last page reached

        // Small courteous pause between pages — far fewer requests total
        // than the per-item verification loop this replaces ever needed.
        await new Promise((resolve) => setTimeout(resolve, 400));
    }

    console.log(`[free-games] Bulk Steam search (first run): found ${results.length} free game(s) directly.`);
    return results;
}

// Turns a SteamSpy tag-entry's raw positive/negative review counts into a
// percent-positive figure — Steam's own review convention (e.g. "94%
// Positive"), rather than inventing a star scale for something that isn't
// scored that way. Requires a modest sample so a title with 2 reviews can't
// show a meaningless "100%"; returns null (badge just stays hidden) below
// that floor or when SteamSpy has no review data at all for this entry.
function computeSteamSpyRating(item) {
    const positive = Number(item && item.positive) || 0;
    const negative = Number(item && item.negative) || 0;
    const total = positive + negative;
    if (total < 10) return null;
    return Math.round((positive / total) * 100);
}

module.exports = {
    categorizeSteamVrSupport,
    getSteamVr,
    getSteamReleaseDate,
    checkSteamAppAvailability,
    fetchSteamFreeGamesBulkSearch,
    computeSteamSpyRating
};

}
} };
__defs[24] = { file: "/app/services/free-games.js", deps: {"./http":16}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Free-games web-API sourcing: Epic, GOG, GamerPower, itch.io, and the
// hand-curated "always free" list (League of Legends, Overwatch, War
// Thunder, etc. — titles distributed outside every store Riftgate can
// query live). Each fetcher here is a pure "call a URL, transform the
// result" function with no knowledge of main.js's own state.
//
// What deliberately stays in main.js instead: fetchSteamFreeGames (tied
// to main.js's on-disk verified/unavailable/VR caches and its Steam
// rate-limit batching — see services/steam.js's own header comment for
// the same reasoning), every readFreeGames*Cache/saveFreeGames*Cache
// function (main.js's disk-cache I/O), and mergeFreshCuratedGames (reads
// main.js's seen-cache). This mirrors the boundary services/steam.js
// already established: only the web-API surface moves out, caching and
// refresh orchestration stay put.
const { httpsGetJsonPlain, httpsGetTextPlain } = require("./http");

// Epic's own public promotions endpoint — the same one their launcher and
// many community tools use to show the current free games.
async function fetchEpicFreeGames() {
    try {
        const data = await httpsGetJsonPlain(
            "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US"
        );

        const elements = data.data.Catalog.searchStore.elements || [];
        const now = Date.now();

        // Epic's structure is nested: each element has a list of "promotion
        // windows", and each window has its own inner list of offers with
        // a start/end date and a discount setting. The previous version
        // only checked whether the OUTER list was non-empty, which missed
        // games sitting in a shape it didn't expect and could just as
        // easily include one whose window had already ended — this checks
        // the actual dates and discount percentage, so it only includes
        // games that are genuinely free RIGHT NOW, and shouldn't miss any
        // that legitimately are.
        function isCurrentlyFree(el) {
            const windows = (el.promotions && el.promotions.promotionalOffers) || [];
            for (const promoWindow of windows) {
                for (const offer of promoWindow.promotionalOffers || []) {
                    const start = new Date(offer.startDate).getTime();
                    const end = new Date(offer.endDate).getTime();
                    const pct = offer.discountSetting && offer.discountSetting.discountPercentage;
                    if (pct === 0 && now >= start && now <= end) return true;
                }
            }
            return false;
        }

        // Epic's productSlug is often empty or stale on newer giveaways, and
        // urlSlug is frequently an internal id rather than a page name — both
        // produced "Page Not Found" links. The page slug Epic's own store
        // uses lives in offerMappings / catalogNs.mappings (pageType
        // "productHome"); the older fields are only a fallback, and if
        // nothing usable exists the link goes to Epic's free-games page.
        function epicStorePageUrl(el) {
            const clean = (slug) => (typeof slug === "string" ? slug.trim().replace(/\/home$/, "") : "");
            const fromMappings = (list) => {
                for (const m of Array.isArray(list) ? list : []) {
                    if (m && m.pageSlug && (!m.pageType || m.pageType === "productHome")) return clean(m.pageSlug);
                }
                return "";
            };
            const productSlug = el.productSlug && el.productSlug !== "[]" ? clean(el.productSlug) : "";
            const urlSlug = clean(el.urlSlug);
            const slug = fromMappings(el.offerMappings)
                || fromMappings(el.catalogNs && el.catalogNs.mappings)
                || productSlug
                || (/^[0-9a-f]{32}$/i.test(urlSlug) ? "" : urlSlug);
            return slug
                ? `https://store.epicgames.com/en-US/p/${slug}`
                : "https://store.epicgames.com/en-US/free-games";
        }

        return elements
            .filter(isCurrentlyFree)
            .map((el) => {
                const image = (el.keyImages || []).find(
                    (img) => img.type === "OfferImageWide" || img.type === "Thumbnail"
                );

                const tagNames = (el.tags || []).map((t) => t.name).filter(Boolean);

                return {
                    id: `epic-${el.id}`,
                    name: el.title,
                    description: el.description || null,
                    image: image ? image.url : null,
                    url: epicStorePageUrl(el),
                    source: "Epic Games",
                    tags: tagNames,
                    // Epic's own tag list occasionally includes "VR" outright
                    // for a promo giveaway built for VR — no way to tell
                    // native vs. adapted from this data, but a VR-tagged
                    // free giveaway is virtually always a native VR title.
                    vr: tagNames.some((t) => /^vr$|virtual reality/i.test(t)) ? "native" : null
                };
            });
    } catch (err) {
        console.error("[free-games] Epic fetch failed:", err.message || err);
        return [];
    }
}

// GOG's modern storefront (the React-based site) calls this catalog API
// directly — the old www.gog.com/games/ajax/filtered endpoint used
// previously appears to have stopped returning results reliably.
async function fetchGogFreeGames() {
    try {
        // Every page, not just the first 48: GOG lists 400+ free games.
        const products = [];
        const MAX_PAGES = 20;
        for (let page = 1; page <= MAX_PAGES; page++) {
            const data = await httpsGetJsonPlain(
                `https://catalog.gog.com/v1/catalog?limit=48&order=desc:trending&productType=in:game&price=between:0,0&countryCode=US&locale=en-US&currencyCode=USD&page=${page}`,
                10000
            );
            products.push(...(data.products || []));
            if (!data.pages || page >= data.pages || !(data.products || []).length) break;
        }

        // Defensive price check, same reasoning as Steam's — only exclude
        // an item if we can positively confirm it's NOT free, since we
        // can't be fully certain of GOG's exact field shape without live
        // testing; anything ambiguous is kept rather than dropped.
        const seenIds = new Set();
        const genuinelyFree = products.filter((p) => {
            if (seenIds.has(p.id)) return false;
            seenIds.add(p.id);
            const amount = p.price && p.price.final && p.price.final.amount;
            if (amount === undefined) return true;
            return parseFloat(amount) === 0;
        });

        console.log(`[free-games] GOG: found ${products.length} results, ${genuinelyFree.length} confirmed free.`);

        // GOG's catalog API doesn't expose a reliable VR flag the way
        // Steam's appdetails categories do — genuinely detecting it here
        // would mean guessing at field names GOG has never documented, so
        // this is left null (unknown) rather than risk mislabeling. A GOG
        // VR title still shows up fine everywhere else, just not under the
        // cross-platform VR view.
        return genuinelyFree.map((p) => ({
            id: `gog-${p.id}`,
            name: p.title,
            description: null,
            image: p.coverHorizontal || p.coverVertical || null,
            url: p.slug ? `https://www.gog.com/en/game/${p.slug}` : "https://www.gog.com",
            source: "GOG",
            tags: [(p.genres && p.genres[0] && (p.genres[0].name || p.genres[0])) || "Other"],
            vr: null
        }));
    } catch (err) {
        console.error("[free-games] GOG fetch failed:", err.message || err);
        return [];
    }
}

function decodeHtmlEntities(str) {
    return str
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, " ");
}

// GamerPower aggregates giveaways from many stores at once, including ones
// Riftgate already fetches natively with real availability verification
// (Steam/Epic/GOG) and itch.io (fetched separately below) — only entries
// for a platform with no dedicated fetcher of its own are kept here, so
// nothing ever shows twice and this never overrides the more carefully
// verified native result. If GamerPower currently has nothing for a given
// platform (Origin, Battle.net, etc. have never shown up in its data),
// that platform simply produces no entries here — no empty bucket is ever
// created for it.
async function fetchGamerPowerFreeGames() {
    try {
        // PC (and VR) giveaways, plus Android ones: paid Google Play games that are free for a
        // while (claimed on the phone, from the Android app or Google Play's own link)
        const [data, android] = await Promise.all([
            // the PC list failing must not take the Android games down with it
            httpsGetJsonPlain("https://www.gamerpower.com/api/giveaways?type=game&sort-by=date", 10000).catch((err) => {
                console.error("[free-games] GamerPower fetch failed:", err.message || err);
                return [];
            }),
            fetchAndroidLiveFreeGames()
        ]);

        const list = Array.isArray(data) ? data : (data && Array.isArray(data.giveaways) ? data.giveaways : []);
        const COVERED_PLATFORMS = ["steam", "epic games store", "gog", "itch.io", "itch"];

        return list
            .map((g) => {
                if (!g || g.status === "Expired") return null;
                if (g.type && g.type !== "Game") return null;

                const platformsRaw = (g.platforms || "").split(",").map((p) => p.trim()).filter(Boolean);
                const lower = platformsRaw.map((p) => p.toLowerCase());

                // Riftgate is a PC launcher — skip mobile-only/console-only
                // giveaways, which GamerPower also lists alongside PC ones.
                const isVrPlatform = lower.includes("vr");
                if (!lower.includes("pc") && !isVrPlatform) return null;

                const distinctPlatforms = platformsRaw.filter((p) => p.toLowerCase() !== "pc");
                const sourcePlatform = distinctPlatforms.find((p) => !COVERED_PLATFORMS.includes(p.toLowerCase()));
                if (!sourcePlatform) return null;

                const name = (g.title || "")
                    .replace(/\s*Giveaway\s*$/i, "")
                    .replace(/\s*\([^)]*\)\s*$/, "")
                    .trim() || g.title;

                return {
                    id: `gamerpower-${g.id}`,
                    name,
                    description: g.description || null,
                    image: g.image || g.thumbnail || null,
                    url: g.open_giveaway_url || g.gamerpower_url || "https://www.gamerpower.com",
                    source: sourcePlatform,
                    tags: [],
                    vr: isVrPlatform ? "native" : null
                };
            })
            .filter(Boolean)
            .concat(android);
    } catch (err) {
        console.error("[free-games] GamerPower fetch failed:", err.message || err);
        return [];
    }
}

// Android: GamerPower's Google Play giveaways (paid games free for a limited time). They show as
// their own platform, "Android", next to Steam, Epic and the rest; the claim link opens Google Play.
async function fetchGamerPowerAndroid() {
    try {
        const data = await httpsGetJsonPlain("https://www.gamerpower.com/api/giveaways?platform=android&type=game&sort-by=date", 10000);
        const list = Array.isArray(data) ? data : [];
        return list
            .filter((g) => g && g.status !== "Expired" && (!g.type || g.type === "Game"))
            .map((g) => ({
                id: `gamerpower-android-${g.id}`,
                name: (g.title || "").replace(/\s*Giveaway\s*$/i, "").replace(/\s*\((Android|Google Play|Play Store|Mobile)[^)]*\)\s*$/i, "").trim() || g.title,
                description: g.description || null,
                image: g.image || g.thumbnail || null,
                url: g.open_giveaway_url || g.gamerpower_url || "https://www.gamerpower.com",
                source: "Android",
                // most are on Google Play; Epic also gives mobile games away in its own Android store
                store: /epic games/i.test(`${g.platforms || ""} ${g.description || ""}`) ? "Epic Games Store" : "Google Play",
                androidKind: "giveaway",
                android: true,
                worth: g.worth && g.worth !== "N/A" ? g.worth : null,
                endDate: g.end_date && g.end_date !== "N/A" ? g.end_date : null,
                tags: [],
                vr: null
            }));
    } catch (err) {
        console.error("[free-games] GamerPower Android fetch failed:", err.message || err);
        return [];
    }
}

// Every live Android source, fetched together: GamerPower's Google Play giveaways (paid games
// free for a while) and itch.io's free games that have an Android download. Both show under the
// "Android" platform, each in its own row (see androidKind); the always-free Android games come
// from the curated list (curatedAndroidGames).
async function fetchAndroidLiveFreeGames() {
    const [play, itch] = await Promise.all([fetchGamerPowerAndroid(), fetchItchAndroidFreeGames()]);
    return [...play, ...itch];
}

// itch.io has no public discovery API — its "new & popular, free" browse
// page is plain server-rendered HTML (verified live), so this scrapes it
// directly. itch.io does NOT keep a fixed attribute order within a tag
// (href sometimes comes before class="...", sometimes after), so each
// anchor's attributes are captured as one blob and href/class are found
// independently inside it rather than assuming either order.
// Shared scraper for any itch.io "free games" listing page — the general
// new-and-popular list and the dedicated VR-tag list have identical markup,
// just a different URL and a different fixed vr value for everything found
// on that page (itch.io's own tag browsing doesn't return per-game
// metadata beyond title/url/image, so vr is set by the caller rather than
// detected here).
async function fetchItchFreeGamesFromPage(url, vr) {
    try {
        let page = await httpsGetTextPlain(url, 10000);
        // itch.io renames its listing pages now and then (the VR page moved
        // from tag-vr to tag-virtual-reality) and answers the old address
        // with a redirect, so follow a couple of those, staying on itch.io.
        let pageUrl = url;
        for (let hops = 0; hops < 3 && [301, 302, 303, 307, 308].includes(page.statusCode) && page.headers && page.headers.location; hops++) {
            const next = new URL(page.headers.location, pageUrl);
            if (next.protocol !== "https:" || next.hostname !== "itch.io") break;
            pageUrl = next.href;
            page = await httpsGetTextPlain(pageUrl, 10000);
        }
        if (page.statusCode !== 200) {
            throw new Error(`HTTP ${page.statusCode}`);
        }

        // The trailing space in the delimiter below is load-bearing, not
        // cosmetic — every real cell's wrapper div is `class="game_cell
        // has_cover lazy_images"` (the class list always continues after a
        // space), but itch.io also nests two OTHER elements inside that same
        // div whose class names happen to start with the same "game_cell"
        // prefix with no space: `class="game_cell_tools"` (the "add to
        // collection" button) and `class="game_cell_data"`. Splitting on the
        // bare `class="game_cell` (no trailing space) matched those too,
        // fracturing a single real cell into multiple pieces right between
        // its cover image and its title link — the image ended up alone in
        // one piece with no title (silently dropped by the `!title` check
        // below) while the title ended up alone in the next piece with no
        // image, so this returned a title for every game but `image: null`
        // for literally all of them, no matter what URL they pointed to.
        // Requiring the space after "game_cell" only matches the real
        // wrapper div, never the two nested lookalikes.
        const cells = page.body.split('class="game_cell ').slice(1);
        const games = [];

        for (const chunk of cells) {
            const anchorRegex = /<a\b([^>]*)>([^<]*)<\/a>/g;
            let title = null;
            let gameUrl = null;
            let m;
            while ((m = anchorRegex.exec(chunk))) {
                if (!/class="title game_link"/.test(m[1])) continue;
                const hrefMatch = m[1].match(/href="([^"]+)"/);
                if (!hrefMatch) continue;
                title = decodeHtmlEntities(m[2].trim());
                gameUrl = hrefMatch[1];
                break;
            }
            if (!title || !gameUrl) continue;

            const imageMatch = chunk.match(/data-lazy_src="([^"]+)"/);

            games.push({
                id: "itch-" + gameUrl.replace(/^https?:\/\//, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase(),
                name: title,
                description: null,
                image: imageMatch ? imageMatch[1] : null,
                url: gameUrl,
                source: "itch.io",
                tags: [],
                vr: vr || null,
                // Position on itch.io's own listing, which is ordered by
                // popularity — 0 is the most popular (see freeGamePopularity
                // in renderer.js).
                popularityRank: games.length
            });
        }

        return games.slice(0, 48);
    } catch (err) {
        console.error(`[free-games] itch.io fetch failed (${url}):`, err.message || err);
        return [];
    }
}

async function fetchItchFreeGames() {
    const games = await fetchItchFreeGamesFromPage("https://itch.io/games/new-and-popular/free", null);
    console.log(`[free-games] itch.io: found ${games.length} free games.`);
    return games;
}

// itch.io's own "VR" tag, scoped to free games — a completely separate
// listing page from the general new-and-popular one above, so it needs its
// own fetch rather than being derived from the same data. Every game
// itch.io files under this tag was built specifically for VR (itch has no
// "flatscreen game that also happens to support VR" distinction the way
// Steam does), so all of these come back tagged "native".
async function fetchItchVrFreeGames() {
    const games = await fetchItchFreeGamesFromPage("https://itch.io/games/free/tag-virtual-reality", "native");
    console.log(`[free-games] itch.io VR: found ${games.length} free VR game(s).`);
    return games;
}

// itch.io's free games that run on Android (its own "Android" platform filter, newest and
// popular first). The claim link opens the game's itch.io page, where the APK is downloaded.
async function fetchItchAndroidFreeGames() {
    // itch.io turns away several listing pages asked for at the same moment (429), and the general
    // and VR pages go first: this one waits its turn, and tries once more if it was turned away
    const URL_ANDROID = "https://itch.io/games/free/platform-android";
    await new Promise((r) => setTimeout(r, 2500));
    let games = await fetchItchFreeGamesFromPage(URL_ANDROID, null);
    if (!games.length) { await new Promise((r) => setTimeout(r, 4000)); games = await fetchItchFreeGamesFromPage(URL_ANDROID, null); }
    console.log(`[free-games] itch.io Android: found ${games.length} free game(s).`);
    return games.map((g) => ({
        ...g,
        id: g.id.replace(/^itch-/, "itch-android-"),
        source: "Android",
        store: "itch.io",
        androidKind: "indie",
        android: true
    }));
}

// Android games that are free for good, by name: the big free-to-play games on Google Play
// (and Epic's own mobile store), and well-loved open-source games on F-Droid. Like the rest of the
// curated list, hand-checked; covers are found by name (SteamGridDB) when the card is shown.
function curatedAndroidGames() {
    const play = (pkg) => `https://play.google.com/store/apps/details?id=${pkg}`;
    const fdroid = (pkg) => `https://f-droid.org/packages/${pkg}/`;
    const EPIC_MOBILE = "https://store.epicgames.com/mobile/android";
    const f2p = (slug, name, pkg, genre, description) => ({ id: `curated-android-${slug}`, name, description, image: null, url: play(pkg),
        source: "Android", store: "Google Play", androidKind: "f2p", android: true, releaseDate: null, tags: [genre] });
    const epic = (slug, name, genre, description) => ({ id: `curated-android-${slug}`, name, description, image: null, url: EPIC_MOBILE,
        source: "Android", store: "Epic Games Store", androidKind: "f2p", android: true, releaseDate: null, tags: [genre] });
    const open = (slug, name, pkg, genre, description) => ({ id: `curated-android-${slug}`, name, description, image: null, url: fdroid(pkg),
        source: "Android", store: "F-Droid", androidKind: "open", android: true, releaseDate: null, tags: [genre] });
    return [
        f2p("genshin-impact", "Genshin Impact", "com.miHoYo.GenshinImpact", "RPG", "An open-world action RPG across the land of Teyvat, with elemental combat and a large cast of characters."),
        f2p("honkai-star-rail", "Honkai: Star Rail", "com.HoYoverse.hkrpgoversea", "RPG", "A turn-based space-fantasy RPG, travelling between worlds aboard the Astral Express."),
        f2p("call-of-duty-mobile", "Call of Duty: Mobile", "com.activision.callofduty.shooter", "Shooter", "Classic Call of Duty multiplayer maps and modes plus a battle royale, made for touch screens."),
        f2p("pubg-mobile", "PUBG Mobile", "com.tencent.ig", "Battle Royale", "The mobile version of the battle royale that started the genre: 100 players, one survivor."),
        f2p("free-fire", "Free Fire", "com.dts.freefireth", "Battle Royale", "A fast ten-minute battle royale for 50 players, built to run well on modest phones."),
        f2p("mobile-legends", "Mobile Legends: Bang Bang", "com.mobile.legends", "MOBA", "Five-against-five MOBA matches of around ten minutes."),
        f2p("wild-rift", "League of Legends: Wild Rift", "com.riotgames.league.wildrift", "MOBA", "Riot's own mobile version of League of Legends, with shorter matches and twin-stick controls."),
        f2p("teamfight-tactics", "Teamfight Tactics", "com.riotgames.league.teamfighttactics", "Strategy", "Riot's auto-battler: draft champions, build your board and outlast seven other players."),
        f2p("legends-of-runeterra", "Legends of Runeterra", "com.riotgames.legendsofruneterra", "Card Game", "Riot's collectible card game set in the League of Legends universe."),
        f2p("hearthstone", "Hearthstone", "com.blizzard.wtcg.hearthstone", "Card Game", "Blizzard's collectible card game of Warcraft heroes, with cross-play against PC."),
        f2p("diablo-immortal", "Diablo Immortal", "com.blizzard.diablo.immortal", "RPG", "Blizzard's action RPG made for phones, set between Diablo II and Diablo III."),
        f2p("marvel-snap", "Marvel Snap", "com.nvsgames.snap", "Card Game", "A quick collectible card game of Marvel heroes: three-minute matches over three locations."),
        f2p("clash-royale", "Clash Royale", "com.supercell.clashroyale", "Strategy", "Supercell's real-time card duels: knock down the other player's towers in three minutes."),
        f2p("clash-of-clans", "Clash of Clans", "com.supercell.clashofclans", "Strategy", "Build a village, train troops and raid other players, alone or with your clan."),
        f2p("brawl-stars", "Brawl Stars", "com.supercell.brawlstars", "Action", "Supercell's three-against-three arena brawler with many quick game modes."),
        f2p("pokemon-go", "Pokémon GO", "com.nianticlabs.pokemongo", "Adventure", "Catch Pokémon out in the real world, with raids and trading with friends."),
        f2p("pokemon-unite", "Pokémon UNITE", "jp.pokemon.pokemonunite", "MOBA", "Five-against-five Pokémon team battles, with cross-play against Nintendo Switch."),
        f2p("pokemon-tcg-pocket", "Pokémon TCG Pocket", "jp.pokemon.pokemontcgp", "Card Game", "Open daily packs, collect Pokémon cards and play quick battles."),
        f2p("among-us", "Among Us", "com.innersloth.spacemafia", "Party", "Find the impostors on board before they sabotage the ship — free on phones."),
        f2p("roblox", "Roblox", "com.roblox.client", "Social", "Millions of games made by players, all free to join."),
        f2p("stumble-guys", "Stumble Guys", "com.kitkagames.fallbuddies", "Party", "A knockout party game for up to 32 players across obstacle-course rounds."),
        f2p("brawlhalla", "Brawlhalla", "air.com.ubisoft.brawl.halla.platform.fighting.action.pvp", "Fighting", "Ubisoft's platform fighter with cross-play against PC and consoles."),
        f2p("asphalt-legends", "Asphalt Legends", "com.gameloft.android.ANMP.GloftA9HM", "Racing", "Gameloft's arcade racer with licensed hypercars and online races."),
        f2p("real-racing-3", "Real Racing 3", "com.ea.games.r3_row", "Racing", "EA's realistic racing game with real cars and real tracks."),
        f2p("ea-fc-mobile", "EA SPORTS FC Mobile", "com.ea.gp.fifamobile", "Sports", "Football with licensed clubs and players; build a team and play quick matches."),
        f2p("plants-vs-zombies-2", "Plants vs. Zombies 2", "com.ea.game.pvz2_row", "Strategy", "The tower-defence classic: plant your garden's defences against waves of zombies through time."),
        f2p("sky-children-of-the-light", "Sky: Children of the Light", "com.tgc.sky.android", "Adventure", "A peaceful social adventure from the makers of Journey, explored with other players."),
        f2p("vampire-survivors", "Vampire Survivors", "com.poncle.vampiresurvivors", "Action", "The bullet-heaven hit: survive half an hour of monsters as your weapons fire by themselves."),
        f2p("subway-surfers", "Subway Surfers", "com.kiloo.subwaysurf", "Arcade", "The endless runner: dodge trains and collect coins along the tracks."),
        f2p("geometry-dash-lite", "Geometry Dash Lite", "com.robtopx.geometryjumplite", "Arcade", "Rhythm-based jumping through spikes and obstacles, timed to the music."),
        f2p("hill-climb-racing", "Hill Climb Racing", "com.fingersoft.hillclimb", "Racing", "Physics-based driving up hills without flipping over or running out of fuel."),
        f2p("8-ball-pool", "8 Ball Pool", "com.miniclip.eightballpool", "Sports", "Online pool against players around the world."),
        f2p("chess-com", "Chess", "com.chess", "Board Game", "Chess.com's app: play online or against the computer, with puzzles and lessons."),
        f2p("archero", "Archero", "com.habby.archero", "Action", "A one-thumb roguelike: move to dodge, stop to shoot, pick a new skill each level."),
        f2p("candy-crush-saga", "Candy Crush Saga", "com.king.candycrushsaga", "Puzzle", "The match-three puzzle classic with thousands of levels."),
        f2p("royal-match", "Royal Match", "com.dreamgames.royalmatch", "Puzzle", "Match-three levels to rebuild the king's castle, room by room."),
        epic("fortnite", "Fortnite", "Battle Royale", "Epic's battle royale, with building, zero-build and creative modes — installed from the Epic Games Store app for Android."),
        epic("fall-guys", "Fall Guys", "Party", "Epic's colourful knockout party game for up to 60 players — from the Epic Games Store app for Android."),
        epic("rocket-league-sideswipe", "Rocket League Sideswipe", "Sports", "Rocket League's car football for phones, in short two-minute matches — from the Epic Games Store app for Android."),
        open("shattered-pixel-dungeon", "Shattered Pixel Dungeon", "com.shatteredpixel.shatteredpixeldungeon", "RPG", "A deep, open-source roguelike dungeon crawler with no ads or purchases."),
        open("pixel-dungeon", "Pixel Dungeon", "com.watabou.pixeldungeon", "RPG", "The original open-source pixel-art roguelike that inspired many others."),
        open("mindustry", "Mindustry", "io.anuke.mindustry", "Strategy", "An open-source factory-building tower-defence game — free on F-Droid."),
        open("unciv", "Unciv", "com.unciv.app", "Strategy", "An open-source remake of Civilization V's turn-based empire building."),
        open("supertuxkart", "SuperTuxKart", "org.supertuxkart.stk", "Racing", "The open-source kart racer with Tux and friends, with online races."),
        open("luanti", "Luanti (Minetest)", "net.minetest.minetest", "Sandbox", "An open-source voxel sandbox: build, explore and play the games made for it."),
        open("pixel-wheels", "Pixel Wheels", "com.agateau.tinywheels.android", "Racing", "A retro top-down racing game, open source."),
        open("simon-tatham-puzzles", "Simon Tatham's Puzzles", "name.boyle.chris.sgtpuzzles", "Puzzle", "Forty classic logic puzzles (Sudoku-like, Minesweeper and more) in one open-source app."),
        open("antimine", "Antimine", "dev.lucanlm.antimine", "Puzzle", "An open-source minesweeper with a fair, guess-free mode."),
        open("2048", "2048", "com.uberspot.a2048", "Puzzle", "The sliding-number puzzle, open source and without ads."),
        open("droidfish", "DroidFish", "org.petero.droidfish", "Board Game", "An open-source chess app with the Stockfish engine for play and analysis."),
        open("frozen-bubble", "Frozen Bubble", "org.jfedor.frozenbubble", "Puzzle", "The classic bubble-shooting puzzle, open source.")
    ];
}

// Battle.net (Blizzard), EA/EA App, Riot Games, and Ubisoft Connect all
// have well-known, permanently free-to-play titles, but none of them
// expose a public "what's free right now" API the way Epic/Steam/
// GamerPower do — Ubisoft's and EA's own free-to-play pages are
// JS-rendered storefronts with no stable public endpoint, and Blizzard
// doesn't publish one at all. Per Alfredo's explicit request, these are
// hand-curated instead of skipped. Every title below was checked against
// that publisher's own current site (or, for Battle.net, a dedicated
// tracker cross-referencing Blizzard's own statements) at the time this
// was written, and only genuinely, PERMANENTLY free-to-play titles are
// included — never a time-limited promo, and never a game that just has a
// free trial or demo. Unlike every other source in this file, a static
// list can't self-correct if a title's free status ever changes, so this
// is the one place that needs occasional manual upkeep.
//
// There's no live signal to score popularity against for any of these
// (see popularityFromRank/popularityFromValue above), so every entry gets
// the same flat, deliberately high score instead of a fabricated ranking
// — every title on this list is a genuinely major, globally-known release
// (League of Legends, Valorant, Overwatch, Apex Legends, etc.), so a high
// flat baseline is more honest than pretending to rank them precisely
// against each other.
const CURATED_ALWAYS_FREE_POPULARITY = 85;

function getCuratedAlwaysFreeGames() {
    return [
        // Battle.net (Blizzard) — every family in Battle.net's current
        // catalog was checked live against its own shop/product page (Sept
        // 2026); this is the complete result, not a partial pass. Free:
        // Overwatch, Hearthstone, Diablo Immortal, Heroes of the Storm
        // (fully free since launch, simply missed earlier), StarCraft II's
        // base game (Wings of Liberty campaign + multiplayer + co-op, free
        // since Nov 2017 — only the Heart of the Swarm/Legacy of the Void
        // "Campaign Collection" costs anything), the original StarCraft
        // (base game AND the Brood War expansion, both included in the free
        // "StarCraft" tier — only the graphically-upgraded "Remastered" and
        // "Cartooned" tiers of the same product cost money), and Call of
        // Duty: Warzone (a genuinely standalone download, not a mode gated
        // behind a paid Call of Duty purchase). Checked and confirmed NOT
        // free, despite each having a tier that could be mistaken for one:
        // World of Warcraft (the "free trial" is time/level-capped, not the
        // genuine article), World of Warcraft Classic (needs an active
        // subscription), Diablo, Diablo II, Diablo III (also only a capped
        // "Try For Free" trial, not the real game), Diablo IV, and every
        // Warcraft RTS title (Orcs & Humans, II, III/Reforged, and their
        // Remastered/Battle Chest editions) — none of them has a genuinely
        // free tier the way StarCraft's classic version does.
        {
            id: "curated-battlenet-overwatch",
            name: "Overwatch",
            description: "Blizzard's team-based hero shooter — free to play in full, monetized only through optional cosmetics and battle passes.",
            image: "https://blz-contentstack-images.akamaized.net/v3/assets/blt2477dcaf4ebd440c/blt45586c965db08717/6823abc24dee72d806fff5e2/OpenGraph.jpg",
            url: "https://overwatch.blizzard.com/en-us/",
            source: "Battle.net",
            releaseDate: "2016",
            tags: ["Shooter"]
        },
        {
            id: "curated-battlenet-hearthstone",
            name: "Hearthstone",
            description: "Blizzard's digital collectible card game — free to play, with optional card packs to speed up collecting.",
            image: "https://d39zum0jwvcigt.cloudfront.net/_next/static/images/default-475d770302527dbab7708dca2af05afd.jpg",
            url: "https://hearthstone.blizzard.com/en-us/",
            source: "Battle.net",
            releaseDate: "2014",
            tags: ["Card Game"]
        },
        {
            id: "curated-battlenet-diablo-immortal",
            name: "Diablo Immortal",
            description: "A full Diablo action-RPG built for free play — the complete campaign and core gameplay loop cost nothing, separate from the paid Diablo 4.",
            image: "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/blt47deaa9e2be4b752/6a1f4beaeb54a6907d694fb8/DI_Warlock_OG-Image@2x_enUS.jpg",
            url: "https://diabloimmortal.blizzard.com/en-us/",
            source: "Battle.net",
            releaseDate: "2022",
            tags: ["RPG"]
        },
        {
            id: "curated-battlenet-heroes-of-the-storm",
            name: "Heroes of the Storm",
            description: "Blizzard's team brawler MOBA, starring heroes and villains from across the Warcraft, StarCraft, and Diablo universes — free to play, now in permanent maintenance mode with no new content but fully playable.",
            image: "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/blt8c01f980b76eb350/67ce291560fcdc2c6cfed487/og_image.webp",
            url: "https://heroesofthestorm.blizzard.com/en-us/",
            source: "Battle.net",
            releaseDate: "2015",
            tags: ["MOBA"]
        },
        {
            id: "curated-battlenet-starcraft-2",
            name: "StarCraft II",
            description: "Blizzard's real-time strategy classic — the Wings of Liberty base campaign, full multiplayer, and co-op have been free to play since 2017. Only the Heart of the Swarm/Legacy of the Void expansion campaigns cost extra.",
            image: "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/bltbe2068a317e02d9f/6966bac0fb2fd910dbda4a26/og_image.webp",
            url: "https://starcraft2.blizzard.com/en-us/",
            source: "Battle.net",
            releaseDate: "2010",
            tags: ["Strategy"]
        },
        {
            id: "curated-battlenet-starcraft",
            name: "StarCraft",
            description: "Blizzard's original 1998 real-time strategy classic — includes the full campaign and the Brood War expansion, both free to play in their original (non-Remastered) form.",
            image: "https://blz-contentstack-images.akamaized.net/v3/assets/bltf408a0557f4e4998/blt2677c62b90f6fa37/612546ec23c35625084478ac/9458-47270.png",
            url: "https://starcraft.blizzard.com/en-us",
            source: "Battle.net",
            releaseDate: "1998",
            tags: ["Strategy"]
        },
        {
            id: "curated-battlenet-cod-warzone",
            name: "Call of Duty: Warzone",
            description: "Call of Duty's standalone free-to-play battle royale — playable through the Battle.net app with no other Call of Duty purchase required.",
            image: "https://imgs.callofduty.com/content/dam/atvi/callofduty/cod-touchui/warzone2/blackops7/evergreen/WZ_LP-Update_Meta.webp",
            url: "https://www.callofduty.com/warzone",
            source: "Battle.net",
            releaseDate: "2020",
            tags: ["Battle Royale"]
        },
        // Warcraft Rumble — added Oct 2026: Battle.net's own shop page lists it
        // as "Now Also Available on PC — Play For Free" (PC since Dec 2024).
        // Blizzard stopped making new content for it in July 2025, but it's
        // still offered and playable.
        {
            id: "curated-battlenet-warcraft-rumble",
            name: "Warcraft Rumble",
            description: "Blizzard's free-to-play action-strategy game — lead Warcraft armies in quick battles, with cross-play and shared progress between PC and mobile.",
            image: "https://blz-contentstack-images.akamaized.net/v3/assets/blt7dfe5c83c8dfe10f/bltda3b6d261bf4b7b8/64c29759c08cca00b49b2a29/WR_Updated_News_Trailer_Thumbnail_1920x1080.png",
            url: "https://warcraftrumble.blizzard.com/en-us/",
            source: "Battle.net",
            releaseDate: "2024",
            tags: ["Strategy"]
        },

        // EA / EA App (Origin) — Apex Legends is EA's flagship permanently
        // free PC title. EA's other officially-listed free-to-play games
        // (FC Mobile, Star Wars: Galaxy of Heroes) are mobile-only, so
        // they're left off a PC launcher's list.
        {
            id: "curated-ea-apex-legends",
            name: "Apex Legends",
            description: "EA's free-to-play battle royale — pick a legend and fight to be the last squad standing.",
            image: "https://media.contentapi.ea.com/content/dam/eacom/images/2019/02/apex-hero-medium-eacom-free-games-7x2-xl.jpg.adapt.crop3x5.320w.jpg",
            url: "https://www.ea.com/games/apex-legends",
            source: "EA",
            releaseDate: "2019",
            tags: ["Battle Royale"]
        },
        // Added Oct 2026, each checked free on its own EA page and on Steam
        // (free on the EA app, Steam and Epic): Battlefield REDSEC (the
        // standalone free battle royale — no Battlefield 6 purchase needed),
        // skate. (free since its Sept 2025 early-access launch), The Sims 4
        // (the base game has been free since Oct 2022; only packs cost money)
        // and Star Wars: The Old Republic (free to play through the whole
        // story, with an optional subscription).
        {
            id: "curated-ea-battlefield-redsec",
            name: "Battlefield REDSEC",
            description: "EA's free-to-play Battlefield — Battle Royale, Gauntlet and Portal, standalone with no Battlefield 6 purchase needed.",
            image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3028330/7f156ef258b0b34011363f8da61b7e2a714232c7/header.jpg",
            url: "https://www.ea.com/games/battlefield/redsec",
            source: "EA",
            releaseDate: "2025",
            tags: ["Shooter"]
        },
        {
            id: "curated-ea-skate",
            name: "skate.",
            description: "The return of EA's skateboarding series — free to play, with physics-based Flick-It controls and a shared open city.",
            image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3354750/79c5a87b61a396cc6e6b69e3a083727f175dea83/header.jpg",
            url: "https://www.ea.com/games/skate/skate",
            source: "EA",
            releaseDate: "2025",
            tags: ["Sports"]
        },
        {
            id: "curated-ea-the-sims-4",
            name: "The Sims 4",
            description: "The life-simulation game — the base game is free for everyone; only the optional expansion packs cost money.",
            image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1222670/library_600x900.jpg",
            url: "https://www.ea.com/games/the-sims/the-sims-4",
            source: "EA",
            releaseDate: "2014",
            tags: ["Simulation"]
        },
        {
            id: "curated-ea-swtor",
            name: "Star Wars: The Old Republic",
            description: "The story-driven Star Wars MMO — free to play through every class story, with an optional subscription for extras.",
            image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1286830/library_600x900.jpg",
            url: "https://www.swtor.com/",
            source: "EA",
            releaseDate: "2011",
            tags: ["MMO"]
        },

        // Riot Games — every one of Riot's PC releases is permanently free
        // to play; there's no paid tier for any of them.
        {
            id: "curated-riot-league-of-legends",
            name: "League of Legends",
            description: "Riot's flagship 5v5 MOBA — free to play, with every champion earnable through normal play.",
            image: "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news/565197caf987af4e4da307df6e2b235a28714736-837x469.jpg?accountingTag=LoL&w=1200&h=630&fm=webp&fit=crop&crop=center",
            url: "https://www.leagueoflegends.com/en-us/",
            source: "Riot Games",
            releaseDate: "2009",
            tags: ["MOBA"]
        },
        {
            id: "curated-riot-valorant",
            name: "VALORANT",
            description: "Riot's free-to-play tactical hero shooter.",
            image: "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/7b60e8bb6c1828831931dad87633604c2264fa26-3440x1020.jpg?accountingTag=VAL&auto=format&fit=fill&q=80&h=440",
            url: "https://playvalorant.com/en-us/",
            source: "Riot Games",
            releaseDate: "2020",
            tags: ["Shooter"]
        },
        {
            id: "curated-riot-tft",
            name: "Teamfight Tactics",
            description: "Riot's free-to-play auto-battler, set in the League of Legends universe.",
            image: "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/d63adacd93e313c1e61bbeb2eb37d8c4ca85848d-1920x1080.jpg?accountingTag=TFT&w=1200&h=630&fm=webp&fit=crop&crop=center",
            url: "https://teamfighttactics.leagueoflegends.com/en-us/",
            source: "Riot Games",
            releaseDate: "2019",
            tags: ["Strategy"]
        },
        {
            id: "curated-riot-legends-of-runeterra",
            name: "Legends of Runeterra",
            description: "Riot's free-to-play collectible card game set in the League of Legends universe, pitting champions and regions of Runeterra against each other in fast, strategic duels.",
            image: "https://playruneterra.com/assets/ccc9b55ec5fec88d1a616e7dec4795282a3aba52/static/image/share-image.jpg",
            url: "https://playruneterra.com/en-us/",
            source: "Riot Games",
            releaseDate: "2020",
            tags: ["Card Game"]
        },
        {
            id: "curated-riot-2xko",
            name: "2XKO",
            description: "Riot's free-to-play 2v2 tag-team fighting game starring League of Legends champions, built around accessible combos and cross-platform online play.",
            image: "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/0d8da14d9cc0c69376e8fb42cc6344276bf937ad-1200x600.jpg?accountingTag=2XKO?w=1200&h=630&fm=webp&fit=crop&crop=center",
            url: "https://2xko.riotgames.com/en-us/",
            source: "Riot Games",
            releaseDate: "2026",
            tags: ["Fighting"]
        },

        // Ubisoft Connect — pulled straight from Ubisoft's own live
        // "Free to Play" page (ubisoft.com/en-us/games/free); titles,
        // links and cover images all verified directly against it.
        {
            id: "curated-ubisoft-brawlhalla",
            name: "Brawlhalla",
            description: "Ubisoft's free-to-play platform fighter, cross-play across every platform.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/5UmjmHnuHsCtRZMCNyWg0k/d90be8ba795837385ccd8784e9f51e3d/bwl_keyart-gamecard__2_.jpg?imwidth=360",
            url: "https://register.ubisoft.com/brawlhalla-free",
            source: "Ubisoft Connect",
            releaseDate: "2017",
            tags: ["Fighting"]
        },
        {
            id: "curated-ubisoft-roller-champions",
            name: "Roller Champions",
            description: "Ubisoft's free-to-play team sport — skate, pass, and score in a full-contact rollerskating arena.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/7eA295Gbsyn8ydRdJmRCM/f9952315a8fa57d52d3942d212c7f4fa/Boxart_341x450.jpg?imwidth=360",
            url: "https://rollerchampions.com/download",
            source: "Ubisoft Connect",
            releaseDate: "2023",
            tags: ["Sports"]
        },
        {
            id: "curated-ubisoft-trackmania",
            name: "Trackmania",
            description: "Ubisoft's free-to-play arcade racer — Starter Access is free forever.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/1Uc4fQDNodTnBRDqQi2n1r/aea1351df0a91e52325aacb528d4cc1f/tm-boxshot.jpg?imwidth=360",
            url: "https://register.ubisoft.com/trackmania",
            source: "Ubisoft Connect",
            releaseDate: "2020",
            tags: ["Racing"]
        },
        {
            id: "curated-ubisoft-rabbids-coding",
            name: "Rabbids Coding",
            description: "Ubisoft's free game that teaches real programming logic using the Rabbids.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/7I7Q8banzwVxEwMDPfIQHH/4d139e3bde5a3fc0c2076a13c13c5e96/Product_Page_Packshot_464x608_EN.jpg?imwidth=360",
            url: "https://register.ubisoft.com/rabbids-coding",
            source: "Ubisoft Connect",
            releaseDate: "2019",
            tags: ["Educational"]
        },
        {
            id: "curated-ubisoft-division-resurgence",
            name: "The Division Resurgence",
            description: "Ubisoft's free-to-play entry in The Division universe — solo or co-op in a shared open world.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/5yJHcf0MD74zeLthxoSEdN/ff8d96081bac8fda1196beb50e495ece/TDM_KEYART.jpg",
            url: "https://register.ubisoft.com/the-division-resurgence",
            source: "Ubisoft Connect",
            tags: ["Shooter"]
        },
        {
            id: "curated-ubisoft-battlecore-arena",
            name: "BattleCore Arena",
            description: "Ubisoft's free-to-play hero shooter.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/1bsdTEbSIrToINLUPiU0TD/7f8a26a4ce3e62d629f6c08439a02444/BCA_Packshot.jpg?imwidth=360",
            url: "https://battlecorearena.com/",
            source: "Ubisoft Connect",
            tags: ["Shooter"]
        },
        {
            id: "curated-ubisoft-rocksmith-plus",
            name: "Rocksmith+",
            description: "Ubisoft's free-to-try guitar and bass learning app.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/1k4oo2ekPcs0VLFkUxCHZP/a443aef524eb668032bb3076c0cc7f33/rsplus-game_info-boxart-keyart-02-348x434.jpg?imwidth=360",
            url: "https://rocksmith.com/free_uco",
            source: "Ubisoft Connect",
            releaseDate: "2023",
            tags: ["Music"]
        },
        {
            id: "curated-ubisoft-growtopia",
            name: "Growtopia",
            description: "Ubisoft's free-to-play sandbox MMO — build, farm, and trade in a fully player-created world.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/6bvLvl9L19tj4bN0fEpx7o/23644f262dc50a3739b8a48f7f86a248/growtopia.jpg?imwidth=360",
            url: "https://register.ubisoft.com/Growtopia-free",
            source: "Ubisoft Connect",
            releaseDate: "2013",
            tags: ["Sandbox"]
        },
        {
            id: "curated-ubisoft-r6-siege",
            name: "Rainbow Six Siege",
            description: "Ubisoft's tactical shooter — the base game is now available with permanent Free Access.",
            image: "https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/1WpJrasPLQBD7v8YTBPO3Y/a755a438093342339d74f909bde9e828/R6_KEYART_960x540__1_.jpg",
            url: "https://rainbow6.com/freeaccess",
            source: "Ubisoft Connect",
            releaseDate: "2015",
            tags: ["Shooter"]
        },

        // Epic Games Store's own permanently-free titles — verified live
        // against their individual store pages (Sept 2026), each showing
        // "Base Game / Free". These never appear via fetchEpicFreeGames()
        // above, because that only reads Epic's freeGamesPromotions feed
        // (the rotating weekly giveaways) — a title that's ALWAYS free
        // isn't a "promotion" and never shows up in that feed at all.
        // Tagged source "Epic Games" so they fold into the same platform
        // row as the weekly freebies rather than getting their own.
        {
            id: "curated-epic-fortnite",
            name: "Fortnite",
            description: "Epic's own battle royale (plus Zero Build, Festival, LEGO Fortnite, and more) — the base game is permanently free.",
            image: "https://cdn1.epicgames.com/offer/fn/FNBR_42-00_C7S4_Hacking_Logo_EGS_Launcher_Blade_2560x1440_2560x1440-2a1fdbde46f54d0d88b8662808fd592f",
            url: "https://store.epicgames.com/en-US/p/fortnite",
            source: "Epic Games",
            releaseDate: "2017",
            tags: ["Battle Royale"]
        },
        {
            id: "curated-epic-rocket-league",
            name: "Rocket League",
            description: "Psyonix's car-soccer hybrid, published by Epic — the base game is permanently free.",
            image: "https://cdn1.epicgames.com/offer/9773aa1aa54f4f7b80e44bef04986cea/EGS_RocketLeague_PsyonixLLC_S1_2560x1440-1a37e26b20fb4f3ebd825e64bc7914eb",
            url: "https://store.epicgames.com/en-US/p/rocket-league",
            source: "Epic Games",
            releaseDate: "2015",
            tags: ["Sports"]
        },
        {
            id: "curated-epic-fall-guys",
            name: "Fall Guys",
            description: "Mediatonic's massively-multiplayer party royale, published by Epic — the base game is permanently free.",
            image: "https://cdn1.epicgames.com/offer/50118b7f954e450f8823df1614b24e80/FGSS04_KeyArt_OfferImageLandscape_2560x1440_2560x1440-89c8edd4ffe307f5d760f286a28c3404",
            url: "https://store.epicgames.com/en-US/p/fall-guys",
            source: "Epic Games",
            releaseDate: "2020",
            tags: ["Party"]
        },

        // Wargaming.net Game Center — Wargaming's own launcher, separate
        // from Steam, for its three permanently free-to-play military
        // MMOs. Verified live against each game's own homepage (Sept 2026).
        {
            id: "curated-wargaming-world-of-tanks",
            name: "World of Tanks",
            description: "Wargaming's free-to-play tank MMO — command armor from both World War eras in massive online battles.",
            image: "https://worldoftanks.com/static/6.16.0_bbf399/common/img/wot_artboard.png",
            url: "https://worldoftanks.com/en/",
            source: "Wargaming.net",
            releaseDate: "2010",
            tags: ["MMO"]
        },
        {
            id: "curated-wargaming-world-of-warships",
            name: "World of Warships",
            description: "Wargaming's free-to-play naval MMO — command historic warships in massive online battles.",
            image: "https://worldofwarships.com/dcont/fb/image/d3f0840e-8587-11ef-9aab-005056902a5f.jpg",
            url: "https://worldofwarships.com/en/",
            source: "Wargaming.net",
            releaseDate: "2015",
            tags: ["MMO"]
        },
        {
            id: "curated-wargaming-world-of-warplanes",
            name: "World of Warplanes",
            description: "Wargaming's free-to-play aerial combat MMO.",
            image: "https://worldofwarplanes.com/static/1.22.0/common/img/world-of-warplanes_social.jpg",
            url: "https://worldofwarplanes.com/en/",
            source: "Wargaming.net",
            releaseDate: "2013",
            tags: ["MMO"]
        },
        {
            id: "curated-wargaming-world-of-tanks-blitz",
            name: "World of Tanks Blitz",
            description: "The free-to-play, cross-platform companion to World of Tanks, built for shorter 7-vs-7 matches on PC, mobile, and consoles.",
            image: "https://wargaming.com/media/uploads/games/wotb/wotb_1920_1080.jpg",
            url: "https://wotblitz.com/",
            source: "Wargaming.net",
            releaseDate: "2014",
            tags: ["MMO"]
        },
        // World of Tanks: HEAT — added Oct 2026: Wargaming's standalone
        // free-to-play tactical vehicle shooter, launched May 26, 2026 on the
        // Wargaming Game Center and Steam. (Steel Hunters was left out: it was
        // shut down a few months after launch.)
        {
            id: "curated-wargaming-wot-heat",
            name: "World of Tanks: HEAT",
            description: "Wargaming's free-to-play tactical vehicle shooter — fast team battles with hero commanders and upgradable tanks.",
            image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2100280/library_600x900.jpg",
            url: "https://wotheat.com/",
            source: "Wargaming.net",
            releaseDate: "2026",
            tags: ["Shooter"]
        },

        // Gaijin.net — Gaijin Entertainment's own launcher for its
        // permanently free-to-play combined-arms MMO.
        {
            id: "curated-gaijin-war-thunder",
            name: "War Thunder",
            description: "Gaijin's free-to-play combined-arms MMO — planes, tanks, and ships across historical battlegrounds.",
            image: "https://warthunder.com/i/opengraph-wt.jpg",
            url: "https://warthunder.com/en/",
            source: "Gaijin.net",
            releaseDate: "2012",
            tags: ["MMO"]
        },
        {
            id: "curated-gaijin-enlisted",
            name: "Enlisted",
            description: "Gaijin's free-to-play squad-based WWII shooter, commanding AI soldiers alongside other players across historic battlefronts.",
            image: "https://enlisted.net/i/enl-opengraph.jpg",
            url: "https://enlisted.net/en/",
            source: "Gaijin.net",
            releaseDate: "2021",
            tags: ["Shooter"]
        },
        {
            id: "curated-gaijin-crossout",
            name: "Crossout",
            description: "Gaijin's free-to-play vehicular combat MMO — build armed, armored vehicles from scavenged parts and battle other players in a post-apocalyptic wasteland.",
            image: "https://patchnotes.cdn.gaijin.net/crossout/Images/main-kv.jpg",
            url: "https://crossout.net/en/",
            source: "Gaijin.net",
            releaseDate: "2017",
            tags: ["Action"]
        },
        // Added Oct 2026 from Gaijin's own catalog (gaijin.net), each checked
        // free on Steam: Star Conflict, Modern Warships (PC release June 2026)
        // and CRSED: Cuisine Royale. Gaijin's mobile-only titles are left out.
        {
            id: "curated-gaijin-star-conflict",
            name: "Star Conflict",
            description: "Gaijin's free-to-play space combat MMO — PvP and PvE battles with more than 100 ships.",
            image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/212070/library_600x900.jpg",
            url: "https://star-conflict.com/en/",
            source: "Gaijin.net",
            releaseDate: "2013",
            tags: ["MMO"]
        },
        {
            id: "curated-gaijin-modern-warships",
            name: "Modern Warships",
            description: "Free-to-play modern naval combat — cruisers, submarines, guided missiles, jets and helicopters.",
            image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3144230/library_600x900.jpg",
            url: "https://modernwarships.com/",
            source: "Gaijin.net",
            releaseDate: "2026",
            tags: ["Action"]
        },
        {
            id: "curated-gaijin-crsed",
            name: "CRSED: Cuisine Royale",
            description: "Gaijin's free-to-play battle royale — realistic weapons mixed with supernatural powers.",
            image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/884660/library_600x900.jpg",
            url: "https://crsed.net/en/",
            source: "Gaijin.net",
            releaseDate: "2019",
            tags: ["Battle Royale"]
        },

        // Grinding Gear Games — Path of Exile is free-to-play with no
        // paid tier for the core game (monetized via cosmetics/stash
        // space only), available via its own standalone client.
        {
            id: "curated-ggg-path-of-exile",
            name: "Path of Exile",
            description: "Grinding Gear Games' free-to-play action-RPG — the full game and all content updates are free, monetized only through cosmetics.",
            image: "https://web.poecdn.com/protected/image/favicon/ogimage.png?key=DDHQnVxwj0AxeMbsPiRoEQ",
            url: "https://www.pathofexile.com/",
            source: "Grinding Gear Games",
            releaseDate: "2013",
            tags: ["RPG"]
        },

        // Meta Quest -- Meta's own Quest/Horizon Store has no public API and
        // its web storefront is a JS-rendered app with nothing usable in the
        // raw HTML (same situation as EA/Ubisoft above), so this list is
        // hand-curated from Alfredo's own Quest library instead of live-fetched.
        // Grouped into genre subsections below purely for readability -- every
        // entry here still goes through the exact same alwaysFree/dedup handling
        // as every other curated platform. Alfredo checks these manually from
        // time to time to confirm they're still free; there's no automated
        // re-verification for this platform the way Steam gets.

        // --- Meta Quest: Museums & Culture ---
        {
            id: "curated-metaquest-kremer-collection-vr-museum",
            name: "The Kremer Collection VR Museum",
            description: "A virtual gallery of the Kremer Collection's Dutch and Flemish Golden Age paintings, walkable in VR the way the real collection is displayed.",
            image: "covers/meta-quest/kremer-collection-vr-museum.jpg",
            url: "https://www.google.com/search?q=The+Kremer+Collection+VR+Museum+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Museums & Culture"],
            vr: "native"
        },
        {
            id: "curated-metaquest-virtual-museum-de-fornaris",
            name: "Virtual Museum De Fornaris",
            description: "A VR walkthrough of the De Fornaris art museum's collection.",
            image: "covers/meta-quest/virtual-museum-de-fornaris.jpg",
            url: "https://www.google.com/search?q=Virtual+Museum+De+Fornaris+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Museums & Culture"],
            vr: "native"
        },
        {
            id: "curated-metaquest-anne-frank-house-vr",
            name: "Anne Frank House VR",
            description: "An official VR tour of the Anne Frank House in Amsterdam, recreating the rooms of the Secret Annex.",
            image: "covers/meta-quest/anne-frank-house-vr.jpg",
            url: "https://www.google.com/search?q=Anne+Frank+House+VR+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Museums & Culture"],
            vr: "native"
        },

        // --- Meta Quest: Exploration & Travel ---
        {
            id: "curated-metaquest-google-earth-vr",
            name: "Google Earth VR",
            description: "Google's own VR viewer for exploring the entire planet -- cities, landmarks, and terrain -- at any scale.",
            image: "covers/meta-quest/google-earth-vr.jpg",
            url: "https://www.google.com/search?q=Google+Earth+VR+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Exploration & Travel"],
            vr: "native"
        },
        {
            id: "curated-metaquest-notre-dame-de-paris-journey-back-in-time",
            name: "Notre-Dame de Paris: Journey Back in Time",
            description: "A VR reconstruction of Notre-Dame Cathedral across its history, including before and after the 2019 fire.",
            image: "covers/meta-quest/notre-dame-de-paris-journey-back-in-time.jpg",
            url: "https://www.google.com/search?q=Notre-Dame+de+Paris:+Journey+Back+in+Time+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Exploration & Travel"],
            vr: "native"
        },
        {
            id: "curated-metaquest-smithsonian-journeys-venice",
            name: "Smithsonian Journeys: Venice",
            description: "A Smithsonian-produced VR travelogue through Venice's canals and architecture.",
            image: "covers/meta-quest/smithsonian-journeys-venice.jpg",
            url: "https://www.google.com/search?q=Smithsonian+Journeys:+Venice+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Exploration & Travel"],
            vr: "native"
        },
        {
            id: "curated-metaquest-baalbek-reborn-temples",
            name: "Baalbek Reborn: Temples",
            description: "A digital reconstruction of the ancient Roman temple complex at Baalbek, Lebanon, in VR.",
            image: "covers/meta-quest/baalbek-reborn-temples.jpg",
            url: "https://www.google.com/search?q=Baalbek+Reborn:+Temples+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Exploration & Travel"],
            vr: "native"
        },
        {
            id: "curated-metaquest-oika",
            name: "Oika",
            description: "A calm VR relaxation space built around a campfire scene.",
            image: "covers/meta-quest/oika.jpg",
            url: "https://www.google.com/search?q=Oika+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Exploration & Travel"],
            vr: "native"
        },
        {
            id: "curated-metaquest-get-lost-in-nature-with-luke",
            name: "Get Lost In Nature With Luke",
            description: "A guided VR nature-walk relaxation experience.",
            image: "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1601810/capsule_616x353.jpg",
            url: "https://www.google.com/search?q=Get+Lost+In+Nature+With+Luke+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Exploration & Travel"],
            vr: "native"
        },

        // --- Meta Quest: Documentaries & Stories ---
        {
            id: "curated-metaquest-1943-berlin-blitz",
            name: "1943 Berlin Blitz",
            description: "A BBC-produced VR documentary putting the viewer inside a WWII bombing raid over Berlin.",
            image: "covers/meta-quest/1943-berlin-blitz.jpg",
            url: "https://www.google.com/search?q=1943+Berlin+Blitz+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-easter-rising-voice-of-a-rebel",
            name: "Easter Rising: Voice of a Rebel",
            description: "A BBC VR docudrama following a fictionalized participant through Dublin's 1916 Easter Rising.",
            image: "covers/meta-quest/easter-rising-voice-of-a-rebel.jpg",
            url: "https://www.google.com/search?q=Easter+Rising:+Voice+of+a+Rebel+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-the-peoples-house",
            name: "The People's House",
            description: "An official VR tour of the White House with Barack and Michelle Obama.",
            image: "https://scontent.oculuscdn.com/t64.5771-25/12727894_863198817155340_2964746693850955776_n.png/the_peoples_house.png",
            url: "https://www.google.com/search?q=The+People's+House+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-rapid-fire-a-brief-history-of-flight",
            name: "Rapid Fire: a brief history of flight",
            description: "A VR documentary short covering the history of powered flight.",
            image: "covers/meta-quest/rapid-fire-a-brief-history-of-flight.jpg",
            url: "https://www.google.com/search?q=Rapid+Fire:+a+brief+history+of+flight+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-home-after-war",
            name: "Home After War",
            description: "An Emmy-nominated VR documentary following people rebuilding their lives after conflict.",
            image: "covers/meta-quest/home-after-war.jpg",
            url: "https://www.google.com/search?q=Home+After+War+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-traveling-while-black",
            name: "Traveling While Black",
            description: "An Emmy-nominated VR documentary on the Black American travel experience, centered on Washington D.C.'s Ben's Chili Bowl.",
            image: "covers/meta-quest/traveling-while-black.jpg",
            url: "https://www.google.com/search?q=Traveling+While+Black+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-the-book-of-distance",
            name: "The Book of Distance",
            description: "A VR documentary retelling the director's grandfather's immigration story through personal documents.",
            image: "covers/meta-quest/the-book-of-distance.jpg",
            url: "https://www.google.com/search?q=The+Book+of+Distance+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-henry",
            name: "Henry",
            description: "Oculus Story Studio's Emmy-winning animated VR short about a lonely hedgehog on his birthday.",
            image: "covers/meta-quest/henry.jpg",
            url: "https://www.google.com/search?q=Henry+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-invasion",
            name: "INVASION!",
            description: "Oculus Story Studio's Emmy-winning animated VR short about two rabbits encountering alien visitors.",
            image: "covers/meta-quest/invasion.jpg",
            url: "https://www.google.com/search?q=INVASION!+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-the-last-goodbye",
            name: "The Last Goodbye",
            description: "A VR documentary following a Holocaust survivor's return to the Majdanek concentration camp.",
            image: "covers/meta-quest/the-last-goodbye.jpg",
            url: "https://www.google.com/search?q=The+Last+Goodbye+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-lost",
            name: "Lost",
            description: "Oculus Story Studio's animated VR short about a lost robot searching a forest for its way home.",
            image: "covers/meta-quest/lost.jpg",
            url: "https://www.google.com/search?q=Lost+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-jurassic-world-blue",
            name: "Jurassic World: Blue",
            description: "An official Jurassic World VR experience, accompanying a raptor through Isla Nublar.",
            image: "covers/meta-quest/jurassic-world-blue.jpg",
            url: "https://www.google.com/search?q=Jurassic+World:+Blue+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-shelter-in-place",
            name: "Shelter in Place",
            description: "A narrative VR experience.",
            image: "covers/meta-quest/shelter-in-place.jpg",
            url: "https://www.google.com/search?q=Shelter+in+Place+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-experience-colorblindness",
            name: "eXPerience: Colorblindness",
            description: "A VR experience simulating color vision deficiency to build awareness of what colorblindness looks like.",
            image: "covers/meta-quest/experience-colorblindness.jpg",
            url: "https://www.google.com/search?q=eXPerience:+Colorblindness+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-introduction-to-virtual-reality",
            name: "Introduction to Virtual Reality",
            description: "A short onboarding VR experience introducing newcomers to what VR can do.",
            image: "https://img.youtube.com/vi/MAqFQwvsce8/maxresdefault.jpg",
            url: "https://www.google.com/search?q=Introduction+to+Virtual+Reality+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },
        {
            id: "curated-metaquest-the-under-presents",
            name: "The Under Presents",
            description: "An interactive VR theater experience from Tender Claws — step into a surreal traveling show with live, real-time storytelling alongside other players.",
            image: "covers/meta-quest/the-under-presents.jpg",
            url: "https://www.google.com/search?q=The+Under+Presents+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Documentaries & Stories"],
            vr: "native"
        },

        // --- Meta Quest: Social & Multiplayer Worlds ---
        {
            id: "curated-metaquest-vrchat",
            name: "VRChat",
            description: "A free-to-play social VR platform with user-created worlds and avatars, cross-platform with its Steam release.",
            image: "covers/meta-quest/vrchat.jpg",
            url: "https://www.google.com/search?q=VRChat+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Social & Multiplayer Worlds"],
            vr: "native"
        },
        {
            id: "curated-metaquest-rec-room",
            name: "Rec Room",
            description: "A free-to-play social VR platform with user-made games and hangout spaces, cross-platform with its Steam release.",
            image: "covers/meta-quest/rec-room.jpg",
            url: "https://www.google.com/search?q=Rec+Room+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Social & Multiplayer Worlds"],
            vr: "native"
        },
        {
            id: "curated-metaquest-bigscreen-beta",
            name: "Bigscreen Beta",
            description: "A social VR app for watching movies, streaming desktops, and hanging out together in shared virtual rooms.",
            image: "covers/meta-quest/bigscreen-beta.jpg",
            url: "https://www.google.com/search?q=Bigscreen+Beta+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Social & Multiplayer Worlds"],
            vr: "native"
        },
        {
            id: "curated-metaquest-contraverse-expo",
            name: "Contraverse Expo",
            description: "A social VR expo space for browsing and demoing other VR titles.",
            image: "covers/meta-quest/contraverse-expo.jpg",
            url: "https://www.google.com/search?q=Contraverse+Expo+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Social & Multiplayer Worlds"],
            vr: "native"
        },

        // --- Meta Quest: Creativity & Tools ---
        {
            id: "curated-metaquest-open-brush",
            name: "Open Brush",
            description: "A free, open-source VR painting and 3D-sketching tool, the community-maintained successor to Google's Tilt Brush.",
            image: "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1634870/capsule_616x353.jpg",
            url: "https://www.google.com/search?q=Open+Brush+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Creativity & Tools"],
            vr: "native"
        },
        {
            id: "curated-metaquest-gravity-sketch",
            name: "Gravity Sketch",
            description: "A free VR 3D design and modeling tool used for industrial design and collaborative sketching.",
            image: "covers/meta-quest/gravity-sketch.jpg",
            url: "https://www.google.com/search?q=Gravity+Sketch+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Creativity & Tools"],
            vr: "native"
        },
        {
            id: "curated-metaquest-quill-by-smoothstep",
            name: "Quill by Smoothstep",
            description: "A VR illustration and animation tool for painting and animating in 3D space.",
            image: "covers/meta-quest/quill-by-smoothstep.jpg",
            url: "https://www.google.com/search?q=Quill+by+Smoothstep+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Creativity & Tools"],
            vr: "native"
        },
        {
            id: "curated-metaquest-embodyme",
            name: "EmbodyMe",
            description: "A VR face-tracking avatar app.",
            image: "covers/meta-quest/embodyme.jpg",
            url: "https://www.google.com/search?q=EmbodyMe+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Creativity & Tools"],
            vr: "native"
        },
        {
            id: "curated-metaquest-wrench-engine-building-demo",
            name: "Wrench: Engine Building Demo",
            description: "A free demo of Wrench, a VR engine-building and mechanic simulator.",
            image: "covers/meta-quest/wrench-engine-building-demo.jpg",
            url: "https://www.google.com/search?q=Wrench:+Engine+Building+Demo+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Creativity & Tools"],
            vr: "native"
        },
        {
            id: "curated-metaquest-tribe-xr-dj-academy",
            name: "Tribe XR | DJ Academy",
            description: "A VR DJ-training app that teaches real DJ techniques on a simulated set of decks.",
            image: "covers/meta-quest/tribe-xr-dj-academy.jpg",
            url: "https://www.google.com/search?q=Tribe+XR+|+DJ+Academy+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Creativity & Tools"],
            vr: "native"
        },

        // --- Meta Quest: Media Players & Utilities ---
        {
            id: "curated-metaquest-deovr-rift",
            name: "DeoVR Rift",
            description: "A VR video player built for 180 degree/360 degree and VR-format video content.",
            image: "covers/meta-quest/deovr-rift.jpg",
            url: "https://www.google.com/search?q=DeoVR+Rift+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Media Players & Utilities"],
            vr: "native"
        },
        {
            id: "curated-metaquest-playa-video-player",
            name: "PLAY'A Video Player",
            description: "A general-purpose VR video player.",
            image: "covers/meta-quest/playa-video-player.jpg",
            url: "https://www.google.com/search?q=PLAY'A+Video+Player+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Media Players & Utilities"],
            vr: "native"
        },
        {
            id: "curated-metaquest-viveport-video",
            name: "Viveport Video",
            description: "HTC Viveport's VR video player app.",
            image: "covers/meta-quest/viveport-video.jpg",
            url: "https://www.google.com/search?q=Viveport+Video+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Media Players & Utilities"],
            vr: "native"
        },
        {
            id: "curated-metaquest-steamvr",
            name: "SteamVR",
            description: "Valve's SteamVR runtime/companion app, used to run SteamVR-compatible PC VR titles from a Quest headset.",
            image: "covers/meta-quest/steamvr.jpg",
            url: "https://www.google.com/search?q=SteamVR+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Media Players & Utilities"],
            vr: "native"
        },
        {
            id: "curated-metaquest-blackbox",
            name: "Blackbox",
            description: "A minimalist puzzle-box VR app.",
            image: "covers/meta-quest/blackbox.jpg",
            url: "https://www.google.com/search?q=Blackbox+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Media Players & Utilities"],
            vr: "native"
        },
        {
            id: "curated-metaquest-inlight-spark",
            name: "Inlight Spark",
            description: "A VR relaxation/ambient app set on the open water.",
            image: "covers/meta-quest/inlight-spark.jpg",
            url: "https://www.google.com/search?q=Inlight+Spark+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Media Players & Utilities"],
            vr: "native"
        },

        // --- Meta Quest: Puzzle, Board & Card Games ---
        {
            id: "curated-metaquest-magic-table-chess",
            name: "Magic Table Chess",
            description: "A VR chess app set at a virtual table, playable solo or against others.",
            image: "covers/meta-quest/magic-table-chess.jpg",
            url: "https://www.google.com/search?q=Magic+Table+Chess+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Puzzle, Board & Card Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-pokerstars-vegas-infinite",
            name: "PokerStars - Vegas Infinite",
            description: "PokerStars' free-to-play VR casino, with poker, slots, blackjack, roulette, and craps.",
            image: "covers/meta-quest/pokerstars-vegas-infinite.jpg",
            url: "https://www.google.com/search?q=PokerStars+-+Vegas+Infinite+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Puzzle, Board & Card Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-poker-vr",
            name: "Poker VR",
            description: "A free VR poker app with customizable player avatars.",
            image: "covers/meta-quest/poker-vr.jpg",
            url: "https://www.google.com/search?q=Poker+VR+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Puzzle, Board & Card Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-arthur-owls-word-block",
            name: "Arthur Owl's Word Block",
            description: "A VR word-puzzle game.",
            image: "covers/meta-quest/arthur-owls-word-block.jpg",
            url: "https://www.google.com/search?q=Arthur+Owl's+Word+Block+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Puzzle, Board & Card Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-dillyminesweeper",
            name: "DillyMineSweeper",
            description: "A VR take on the classic Minesweeper puzzle.",
            image: "covers/meta-quest/dillyminesweeper.jpg",
            url: "https://www.google.com/search?q=DillyMineSweeper+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Puzzle, Board & Card Games"],
            vr: "native"
        },

        // --- Meta Quest: Fitness & Wellness ---
        {
            id: "curated-metaquest-tripp",
            name: "TRIPP",
            description: "A VR meditation and mindfulness app with guided sessions and generative visuals.",
            image: "covers/meta-quest/tripp.jpg",
            url: "https://www.google.com/search?q=TRIPP+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Fitness & Wellness"],
            vr: "native"
        },
        {
            id: "curated-metaquest-punch-fit",
            name: "PUNCH FIT",
            description: "A VR boxing-style fitness workout app.",
            image: "covers/meta-quest/punch-fit.jpg",
            url: "https://www.google.com/search?q=PUNCH+FIT+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Fitness & Wellness"],
            vr: "native"
        },
        {
            id: "curated-metaquest-free-my-sight",
            name: "FREE MY SIGHT",
            description: "A VR eye-relaxation/vision-exercise app.",
            image: "covers/meta-quest/free-my-sight.jpg",
            url: "https://www.google.com/search?q=FREE+MY+SIGHT+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Fitness & Wellness"],
            vr: "native"
        },
        {
            id: "curated-metaquest-zen-garden",
            name: "Zen Garden",
            description: "A calming VR meditation space — tend a tranquil garden and unwind at your own pace.",
            image: "covers/meta-quest/zen-garden.jpg",
            url: "https://www.google.com/search?q=Zen+Garden+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Fitness & Wellness"],
            vr: "native"
        },

        // --- Meta Quest: Action & Arcade Games ---
        {
            id: "curated-metaquest-hyper-dash",
            name: "Hyper Dash",
            description: "A free-to-play VR arena shooter.",
            image: "covers/meta-quest/hyper-dash.jpg",
            url: "https://www.google.com/search?q=Hyper+Dash+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-zenith-nexus",
            name: "Zenith: Nexus",
            description: "An MMO-style VR action-RPG.",
            image: "covers/meta-quest/zenith-nexus.jpg",
            url: "https://www.google.com/search?q=Zenith:+Nexus+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-downshot",
            name: "DOWNSHOT",
            description: "A VR arcade shooter.",
            image: "covers/meta-quest/downshot.jpg",
            url: "https://www.google.com/search?q=DOWNSHOT+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-vroom-kaboom",
            name: "VROOM KABOOM",
            description: "A VR vehicle-combat arcade game.",
            image: "covers/meta-quest/vroom-kaboom.jpg",
            url: "https://www.google.com/search?q=VROOM+KABOOM+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-base-blitz",
            name: "Base Blitz",
            description: "A VR tower-defense/base-combat arcade game.",
            image: "covers/meta-quest/base-blitz.jpg",
            url: "https://www.google.com/search?q=Base+Blitz+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-starfighter-arduxim-multiplayer",
            name: "Starfighter Arduxim Multiplayer",
            description: "A multiplayer VR space-combat game.",
            image: "covers/meta-quest/starfighter-arduxim-multiplayer.jpg",
            url: "https://www.google.com/search?q=Starfighter+Arduxim+Multiplayer+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-asteroid-shooter",
            name: "Asteroid Shooter",
            description: "A VR arcade shooter set in an asteroid field.",
            image: "covers/meta-quest/asteroid-shooter.jpg",
            url: "https://www.google.com/search?q=Asteroid+Shooter+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-pro-fishing-challenge-vr",
            name: "Pro Fishing Challenge VR",
            description: "A VR fishing simulator.",
            image: "covers/meta-quest/pro-fishing-challenge-vr.jpg",
            url: "https://www.google.com/search?q=Pro+Fishing+Challenge+VR+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-rc-playground",
            name: "RC Playground",
            description: "A VR remote-control vehicle sandbox.",
            image: "covers/meta-quest/rc-playground.jpg",
            url: "https://www.google.com/search?q=RC+Playground+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-mini-golf-hustler",
            name: "Mini Golf Hustler",
            description: "A VR mini-golf game.",
            image: "covers/meta-quest/mini-golf-hustler.jpg",
            url: "https://www.google.com/search?q=Mini+Golf+Hustler+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-harvest-vr",
            name: "Harvest VR",
            description: "A VR farming game.",
            image: "covers/meta-quest/harvest-vr.jpg",
            url: "https://www.google.com/search?q=Harvest+VR+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-glyph",
            name: "Glyph",
            description: "A VR puzzle-platformer built around rolling a ball through ancient ruins.",
            image: "covers/meta-quest/glyph.jpg",
            url: "https://www.google.com/search?q=Glyph+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-complex",
            name: "COMPLEX",
            description: "A VR arcade puzzle game.",
            image: "covers/meta-quest/complex.jpg",
            url: "https://www.google.com/search?q=COMPLEX+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-corpus-misty",
            name: "Corpus Misty",
            description: "A VR experience/game.",
            image: "covers/meta-quest/corpus-misty.jpg",
            url: "https://www.google.com/search?q=Corpus+Misty+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-butts-the-vr-experience",
            name: "\\\"BUTTS\\\": The VR Experience",
            description: "A comedic multiplayer VR party game.",
            image: "covers/meta-quest/butts-the-vr-experience.jpg",
            url: "https://www.google.com/search?q=\\\\\\\"BUTTS\\\\\\\":+The+VR+Experience+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-heart-of-the-emberstone-coliseum",
            name: "Heart of the Emberstone: Coliseum",
            description: "A VR coliseum-combat game, part of the Heart of the Emberstone series.",
            image: "covers/meta-quest/heart-of-the-emberstone-coliseum.jpg",
            url: "https://www.google.com/search?q=Heart+of+the+Emberstone:+Coliseum+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-epic-roller-coasters",
            name: "Epic Roller Coasters",
            description: "A free VR roller-coaster simulator with multiple rides.",
            image: "covers/meta-quest/epic-roller-coasters.jpg",
            url: "https://www.google.com/search?q=Epic+Roller+Coasters+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-toy-with-funi",
            name: "Toy with Funi",
            description: "A cute, casual VR toy-box style app.",
            image: "covers/meta-quest/toy-with-funi.jpg",
            url: "https://www.google.com/search?q=Toy+with+Funi+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        },
        {
            id: "curated-metaquest-brass-tactics-arena",
            name: "Brass Tactics: Arena",
            description: "The free multiplayer arena mode from Brass Tactics — a real-time tabletop tactics battle against other players.",
            image: "covers/meta-quest/brass-tactics-arena.jpg",
            url: "https://www.google.com/search?q=Brass+Tactics+Arena+site%3Ameta.com",
            source: "Meta Quest",
            releaseDate: null,
            tags: ["Action & Arcade Games"],
            vr: "native"
        }
    ].concat(curatedAndroidGames()).map((entry) => ({
        ...entry,
        // Meta Quest's curated list is mostly small free experiences
        // (museums, demos, tools), not the household-name titles the flat
        // score above describes — so they sit in the middle instead of
        // outranking genuinely popular VR games in a popularity sort.
        popularity: entry.source === "Meta Quest" || entry.androidKind === "open" ? 40 : CURATED_ALWAYS_FREE_POPULARITY,
        // These titles are permanently free, not a rotating promo — they
        // never "age out" of being free the way a limited-time Epic/Steam
        // giveaway does, so treating them as newly-discovered content for
        // their first 7 days (the way every other source's games are) is
        // misleading and, worse, buries them in the Newly Added row
        // instead of the dedicated platform row they should always have.
        // renderFreeGames checks this to route them straight to their own
        // platform section from the very first refresh onward.
        alwaysFree: true
    }));
}

// Wrapped in an async function only so it fits the same
// Promise.allSettled pattern as every other source below — the data
// itself is static, so this can never actually fail.
async function fetchCuratedAlwaysFreeGames() {
    try {
        return getCuratedAlwaysFreeGames();
    } catch (err) {
        console.error("[free-games] Curated always-free list failed to build:", err.message || err);
        return [];
    }
}

function normalizeGameName(name) {
    return (name || "")
        .toLowerCase()
        .replace(/[®™©]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

// Platforms that ONLY ever appear via the curated list — there is no live
// feed (Steam/Epic/GOG/GamerPower/itch.io) that could ever legitimately
// carry League of Legends, Overwatch, War Thunder, World of Tanks, or Path
// of Exile, since none of them are distributed through any of those
// stores. A live tracker like GamerPower occasionally lists an unrelated
// promo for one of these games (a starter pack, in-game currency, a beta
// key) under the same or a very similar title, which used to trip the
// name-based dedup below and make the ENTIRE platform disappear even
// though the "duplicate" wasn't really the same listing at all. Curated
// entries on these platforms skip the dedup check entirely and always
// show. (Since 1.8.3 the other direction matters more: a live listing of a
// curated title gives way to the curated entry, so it shows once, in its
// publisher's row — see liveWithoutCuratedDuplicates below.)
const CURATED_ONLY_PLATFORMS = new Set([
    "Battle.net", "Riot Games", "Wargaming.net", "Gaijin.net", "Grinding Gear Games", "Meta Quest", "Android"
]);

function dedupeCuratedAgainstLive(curatedGames, liveGames) {
    const liveGameNames = new Set(liveGames.map((g) => normalizeGameName(g.name)));
    return curatedGames.filter((g) =>
        CURATED_ONLY_PLATFORMS.has(g.source) || !liveGameNames.has(normalizeGameName(g.name))
    );
}

// A game that has a hand-checked entry under its own publisher's row (EA,
// Ubisoft Connect, Gaijin.net...) shows there, not a second time in the
// Steam (or another live) row -- Steam's free-games search lists every
// free-to-play game on Steam, so without this The Sims 4, Apex Legends or
// War Thunder sat under Steam and the publisher's own row was missing or
// repeated them. Meta Quest is left out: a Quest title and the PC VR game
// of the same name on Steam are different versions, both worth showing.
// Android is left out the same way (Brawlhalla on Steam and on a phone are two games to
// claim) -- a curated Android game only replaces a live Android listing of the same name.
function liveWithoutCuratedDuplicates(liveGames, curatedGames) {
    const curatedNames = new Set(curatedGames
        .filter((g) => g.source !== "Meta Quest" && g.source !== "Android")
        .map((g) => normalizeGameName(g.name)));
    const androidNames = new Set(curatedGames.filter((g) => g.source === "Android").map((g) => normalizeGameName(g.name)));
    return liveGames.filter((g) => g.source === "Android" ? !androidNames.has(normalizeGameName(g.name)) : !curatedNames.has(normalizeGameName(g.name)));
}

module.exports = {
    liveWithoutCuratedDuplicates,
    fetchEpicFreeGames,
    fetchGogFreeGames,
    decodeHtmlEntities,
    fetchGamerPowerFreeGames,
    fetchItchFreeGamesFromPage,
    fetchItchFreeGames,
    fetchItchVrFreeGames,
    fetchItchAndroidFreeGames,
    fetchAndroidLiveFreeGames,
    getCuratedAlwaysFreeGames,
    fetchCuratedAlwaysFreeGames,
    normalizeGameName,
    CURATED_ONLY_PLATFORMS,
    dedupeCuratedAgainstLive
};

}
} };
__defs[25] = { file: "/app/services/tmdb.js", deps: {"./supabase":11,"./content-filters":20}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// TMDB (The Movie Database) helpers: locale lookup, poster fallback,
// trailer picking, and the provider-search result mappers shared by the
// Theatre/Streaming and NEW sections' movie & TV lookups. Every function
// here is a pure "given TMDB's response, shape it for the UI" transform
// with no knowledge of main.js's own state.
//
// What deliberately stays in main.js instead: getWatchProvidersList and
// its in-memory watchProvidersListCache (cache orchestration, same
// reasoning as services/steam.js and services/free-games.js keeping
// their own caching in main.js), and every ipcMain.handle registration.
const { mediaProxyGetJsonPlain } = require("./supabase");
const { textContainsMatureKeyword } = require("./content-filters");

// TMDB's poster/metadata association can be locale-specific — a movie
// releasing in a given region sometimes only has its poster properly
// indexed under that region's own language context. The region
// parameter was already dynamic (following the user's selected
// country), but language was hardcoded to en-US regardless, which is
// very likely why films specific to a non-English region (Portuguese
// titles releasing in Portugal, for example) were missing their cover
// art — requesting English-locale data for a Portugal-region query.
const TMDB_LANGUAGE_BY_COUNTRY = {
    US: "en-US",
    GB: "en-GB",
    PT: "pt-PT",
    CA: "en-CA",
    AU: "en-AU",
    DE: "de-DE",
    FR: "fr-FR",
    ES: "es-ES",
    BR: "pt-BR",
    IT: "it-IT",
    NL: "nl-NL",
    BE: "nl-BE",
    IE: "en-IE",
    CH: "de-CH",
    AT: "de-AT",
    MX: "es-MX",
    AR: "es-AR",
    CL: "es-CL",
    CO: "es-CO",
    JP: "ja-JP",
    KR: "ko-KR",
    CN: "zh-CN",
    HK: "zh-HK",
    TW: "zh-TW",
    IN: "hi-IN",
    RU: "ru-RU",
    SE: "sv-SE",
    NO: "no-NO",
    DK: "da-DK",
    FI: "fi-FI",
    PL: "pl-PL",
    TR: "tr-TR",
    GR: "el-GR",
    CZ: "cs-CZ",
    HU: "hu-HU",
    RO: "ro-RO",
    ZA: "en-ZA",
    NZ: "en-NZ",
    PH: "en-PH",
    ID: "id-ID",
    MY: "ms-MY",
    SG: "en-SG",
    TH: "th-TH",
    VN: "vi-VN",
    SA: "ar-SA",
    AE: "ar-AE",
    EG: "ar-EG",
    IL: "he-IL",
    UA: "uk-UA"
};

// Supplementary lookup for a movie or TV show that came back with no
// poster from the main (English-locale) listing — TMDB's /images endpoint
// isn't tied to a single language the way the listing endpoint is, so it
// can surface a poster (a release specific to Portugal, Japan, wherever,
// included) without having to switch the whole request to a different
// locale, which is what broke English descriptions the first time this
// was attempted. Shared by movies and TV shows — mediaType is "movie" or
// "tv", matching TMDB's own URL structure for both.
async function fetchFallbackPoster(mediaType, mediaId, preferredLanguage) {
    try {
        const data = await mediaProxyGetJsonPlain("tmdb", `/${mediaType}/${mediaId}/images`, {});
        const posters = data.posters || [];
        if (posters.length === 0) return null;

        // Prefer one matching the user's region if available, otherwise
        // fall back to the neutral/language-less posters TMDB often has,
        // otherwise just take whatever's first — any poster beats none,
        // regardless of which country or language it happens to be from.
        const preferred = posters.find((p) => p.iso_639_1 === (preferredLanguage || "").split("-")[0]);
        const neutral = posters.find((p) => !p.iso_639_1);
        const chosen = preferred || neutral || posters[0];

        return chosen ? `https://image.tmdb.org/t/p/w500${chosen.file_path}` : null;
    } catch (err) {
        return null;
    }
}

// Prefers a real "Trailer" over a "Teaser" — but falls back to a teaser
// rather than nothing, since that's frequently all that exists yet for a
// title that hasn't released. Within whichever type is used, an official
// upload is preferred over an arbitrary fan/regional one, since TMDB
// doesn't guarantee "best" results come first.
function pickBestYoutubeTrailer(videos) {
    const youtubeVideos = (videos || []).filter((v) => v.site === "YouTube");
    const trailers = youtubeVideos.filter((v) => v.type === "Trailer");
    const teasers = youtubeVideos.filter((v) => v.type === "Teaser");
    const pool = trailers.length ? trailers : teasers;
    const best = pool.find((v) => v.official) || pool[0];
    return best ? best.key : null;
}

async function mapProviderMovie(m, tmdbLanguage) {
    let image = m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null;
    if (!image) image = await fetchFallbackPoster("movie", m.id, tmdbLanguage);
    return {
        id: m.id,
        mediaType: "movie",
        name: m.title,
        description: m.overview,
        image,
        backdrop: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : null,
        releaseDate: m.release_date,
        popularity: m.popularity || 0,
        rating: typeof m.vote_average === "number" && m.vote_average > 0 ? m.vote_average : null,
        votes: typeof m.vote_count === "number" ? m.vote_count : null,
        genreIds: Array.isArray(m.genre_ids) ? m.genre_ids.slice(0, 6) : [],
        isMature: !!m.adult || textContainsMatureKeyword(m.title) || textContainsMatureKeyword(m.overview)
    };
}

async function mapProviderShow(s, tmdbLanguage) {
    let image = s.poster_path ? `https://image.tmdb.org/t/p/w500${s.poster_path}` : null;
    if (!image) image = await fetchFallbackPoster("tv", s.id, tmdbLanguage);
    return {
        id: s.id,
        mediaType: "tv",
        name: s.name,
        description: s.overview,
        image,
        backdrop: s.backdrop_path ? `https://image.tmdb.org/t/p/w1280${s.backdrop_path}` : null,
        releaseDate: s.first_air_date,
        popularity: s.popularity || 0,
        rating: typeof s.vote_average === "number" && s.vote_average > 0 ? s.vote_average : null,
        votes: typeof s.vote_count === "number" ? s.vote_count : null,
        genreIds: Array.isArray(s.genre_ids) ? s.genre_ids.slice(0, 6) : [],
        isMature: textContainsMatureKeyword(s.name) || textContainsMatureKeyword(s.overview)
    };
}

module.exports = {
    TMDB_LANGUAGE_BY_COUNTRY,
    fetchFallbackPoster,
    pickBestYoutubeTrailer,
    mapProviderMovie,
    mapProviderShow
};

}
} };
__defs[26] = { file: "/app/engine/core/settings.js", deps: {"./data":27}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate's settings (settings.json in the data folder): what every new
// install starts with, reading them, and changing a few at once without
// losing anything another section saved.
"use strict";
const data = require("./data");

const FILE = "settings.json";

const DEFAULT_SETTINGS = {
    uiSounds: true,
    startupSound: true,
    ambientBackground: true,
    colorTheme: "riftgate",
    lastSeenVersion: null,
    lastSeenTourVersion: null,
    launchAtStartup: false,
    defaultCategory: "ask",
    confirmBeforeRemove: true,
    gridDensity: "comfortable",
    trailerVolume: 50,
    runInBackground: false,
    dismissedImports: [],
    categoryOrder: ["game", "vr", "app", "other"],
    sectionOrder: ["new", "installed", "free-games", "theatre", "reading-room", "shared-folder", "applications"],
    // The single app-wide region setting -- drives Theatre (showtimes,
    // streaming providers), New tab (upcoming movies/shows region), and
    // Store (Steam pricing region + display currency). movieCountry and
    // upcomingMoviesCountry below are legacy/superseded: kept only so an
    // existing install's prior choice can be migrated into `country`
    // instead of silently resetting to US (see renderer.js).
    country: "US",
    movieCountry: "US",
    upcomingMoviesCountry: "US",
    startupSection: "new",
    // "auto" follows Windows' language when Riftgate has it (src/app/i18n.js)
    language: "auto",
    lastReadingRoomTab: "buyfree",
    movieCity: "",
    // "Your cinema" per city, keyed "PT|Lisbon" -> { id, name, label, url }.
    cinemaByCity: {},
    // Country + city asked once per computer (see maybeAskLocation).
    locationConfirmed: false,
    // "auto" = on while a controller is connected, "on", or "off".
    tvMode: "auto",
    startupAnimation: true,
    // Alerts (see r2RunAlerts): new free games and last-day reminders, wishlist price drops
    freeGameAlerts: true,
    wishlistAlerts: true,
    seasonalEvents: true,
    // Opt-in anonymous weekly count (null = not asked yet)
    usageStats: null,
    usageId: null,
    usageLastWeek: null,
    deviceId: null,
    username: null,
    // SteamID64 the user enters in Settings, plus the last playtime pull
    // from Steam's API — see refresh-steam-playtime below. Not a secret,
    // just an identifier (like a username), so it's fine to sit in plain
    // settings.json alongside everything else here.
    steamId64: "",
    steamPlaytimes: {},
    steamPlaytimesUpdatedAt: null,
    // "Mark as seen/watched" state for TV episodes (keyed by
    // "showId|season|number", so a newly aired episode gets a fresh key
    // and naturally shows as unwatched) and movies (keyed by TMDB id).
    seenEpisodes: {},
    seenMovies: {},
    // Backups (engine/backup.js): a folder to keep a copy in automatically, once a day
    autoBackupFolder: "",
    autoBackupEbooks: false,
    backupGameSaves: true,
    lastAutoBackupAt: null
};

// Everything, with the defaults filled in for anything not saved yet.
const read = () => ({ ...DEFAULT_SETTINGS, ...(data.readJson(data.file(FILE), {}) || {}) });

// Change some settings; everything else stays as it is on disk right now.
function update(patch) {
    const next = { ...read(), ...patch };
    data.writeJson(data.file(FILE), next);
    return next;
}

module.exports = { DEFAULT_SETTINGS, FILE, read, update };

}
} };
__defs[27] = { file: "/app/engine/core/data.js", deps: {"electron":1,"fs":4,"path":3}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate's data folder (Electron's userData): where every section keeps its
// files, and the one way to read and write them. Writes go to a temporary file
// first and then replace the old one, so a crash mid-write never leaves a
// half-written file behind.
"use strict";
const { app } = require("electron");
const fs = require("fs");
const path = require("path");

const dir = () => app.getPath("userData");
const file = (name) => path.join(dir(), name);

function readJson(p, fallback = null) {
    try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (err) { return fallback; }
}

function writeJson(p, data) {
    const text = JSON.stringify(data, null, 2);
    try {
        const tmp = `${p}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, text);
        fs.renameSync(tmp, p);
        return true;
    } catch (err) {
        // a file another program holds open can refuse the rename: write it in place
        try { fs.writeFileSync(p, text); return true; } catch (e) {
            console.error(`[data] couldn't save ${path.basename(p)}:`, e.message || e);
            return false;
        }
    }
}

// Saved copies of online lists (cache-*.json), by name.
const loadCache = (name) => readJson(file(name), null);
const saveCache = (name, data) => writeJson(file(name), data);

module.exports = { dir, file, readJson, writeJson, loadCache, saveCache };

}
} };
__defs[28] = { file: "/app/web/shims/net.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
"use strict";
const v4 = /^(\d{1,3}\.){3}\d{1,3}$/;
module.exports = { isIPv4: (s) => v4.test(String(s)), isIPv6: (s) => String(s).includes(":") && /^[0-9a-f:.]+$/i.test(String(s)), isIP: (s) => (v4.test(String(s)) ? 4 : String(s).includes(":") ? 6 : 0), createServer() { throw new Error("no servers on the web"); }, Socket: class {} };

}
} };
__defs[29] = { file: "/app/web/shims/dns.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// The browser resolves names itself; the engine's "is this a private address"
// check (for links the user adds) gets a public answer so it can go on.
"use strict";
function lookup(host, opts, cb) { if (typeof opts === "function") { cb = opts; opts = {}; } setTimeout(() => (opts && opts.all ? cb(null, [{ address: "93.184.216.34", family: 4 }]) : cb(null, "93.184.216.34", 4))); }
module.exports = { lookup, promises: { lookup: (h, o) => new Promise((r) => lookup(h, o || {}, (e, a, f) => r(o && o.all ? a : { address: a, family: f }))) } };

}
} };
__defs[30] = { file: "/app/engine/cinemas.js", deps: {"electron":1,"../services/cinemas":31,"./core/data":27,"./providers":13}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Cinemas near the chosen city (the Theatre's "Your cinema" picker).
// OpenStreetMap asks apps to keep request volume low, so each city's list is
// kept on disk for two weeks (a day when nothing was found, so a city that
// was just mapped shows up soon), and concurrent asks for the same city
// share one request.
// v2: lists saved by the old Overpass-only lookup are dropped — a busy
// server could leave a city saved as "no cinemas" for a day.
// v3: a chain's website is only used in the countries where it runs cinemas
// (cinepolis.com, Cinépolis's Mexican site, blocks visitors from Portugal).
"use strict";
const { app } = require("electron");
const { fetchCinemas } = require("../services/cinemas");
const data = require("./core/data");
const providers = require("./providers");

const CINEMAS_CACHE_FILE = "cache-cinemas-v3.json";
const CINEMAS_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const CINEMAS_EMPTY_TTL_MS = 24 * 60 * 60 * 1000;
const cinemasInFlight = new Map();

function register(ipcMain) {
    ipcMain.handle("get-cinemas", async (event, { countryCode, city, refresh } = {}) => {
        const cc = typeof countryCode === "string" && /^[A-Z]{2}$/.test(countryCode) ? countryCode : null;
        const cityName = typeof city === "string" ? city.trim() : "";
        if (!cc || !cityName || cityName.length > 80) return { cinemas: [], error: null };

        const key = `${cc}|${cityName.toLowerCase()}`;
        const cache = data.loadCache(CINEMAS_CACHE_FILE) || {};
        const cached = cache[key];
        if (cached && Array.isArray(cached.cinemas) && !refresh) {
            const ttl = cached.cinemas.length > 0 ? CINEMAS_TTL_MS : CINEMAS_EMPTY_TTL_MS;
            if (Date.now() - (cached.savedAt || 0) < ttl) return { cinemas: cached.cinemas, error: null };
        }

        if (!cinemasInFlight.has(key)) {
            const job = fetchCinemas(cc, cityName, app.getVersion())
                .then((cinemas) => {
                    const fresh = data.loadCache(CINEMAS_CACHE_FILE) || {};
                    fresh[key] = { savedAt: Date.now(), cinemas };
                    // Keep the file small: only the 40 most recently fetched cities.
                    const keys = Object.keys(fresh).sort((x, y) => (fresh[y].savedAt || 0) - (fresh[x].savedAt || 0));
                    keys.slice(40).forEach((k) => delete fresh[k]);
                    data.saveCache(CINEMAS_CACHE_FILE, fresh);
                    return cinemas;
                })
                .finally(() => cinemasInFlight.delete(key));
            cinemasInFlight.set(key, job);
        }

        try {
            return { cinemas: await cinemasInFlight.get(key), error: null };
        } catch (err) {
            console.error(`[cinemas] ${cc} ${cityName} failed:`, err.message || err);
            // An old list beats none when OpenStreetMap is busy.
            if (cached && Array.isArray(cached.cinemas)) {
                providers.servedSaved(cached.savedAt);
                return { cinemas: cached.cinemas, error: null };
            }
            return { cinemas: [], error: "Couldn't load cinemas right now — try again in a moment." };
        }
    });
}

module.exports = { register };

}
} };
__defs[31] = { file: "/app/services/cinemas.js", deps: {"https":7}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Cinemas near a city, for the "Your cinema" picker in Theatre and New.
//
// Data comes from OpenStreetMap: Nominatim turns the city into coordinates,
// then Overpass lists every venue tagged amenity=cinema within
// CINEMA_RADIUS_METERS of it. Both are free public services with usage
// policies (identify the app, keep requests low), so main.js caches the
// result per city and only asks again after a couple of weeks.
//
// OpenStreetMap often lacks a cinema's own website, so a cinema that
// belongs to a known chain falls back to the chain's official site; only
// what's left over has no link, and the UI then searches for that exact
// cinema instead.
const https = require("https");

const CINEMA_RADIUS_METERS = 15000;
const REQUEST_TIMEOUT_MS = 30000;
// The main public Overpass server answers in a couple of seconds but often
// turns a request away when it's busy (HTTP 429/504, usually within a
// second), so it gets a few tries with a short pause in between before the
// mirrors — which are slower and sometimes don't answer at all, hence the
// shorter wait on them.
const OVERPASS_ENDPOINTS = [
    { url: "https://overpass-api.de/api/interpreter", tries: 3, timeoutMs: REQUEST_TIMEOUT_MS },
    { url: "https://overpass.private.coffee/api/interpreter", tries: 1, timeoutMs: 15000 },
    { url: "https://overpass.kumi.systems/api/interpreter", tries: 1, timeoutMs: 15000 }
];
const RETRY_PAUSE_MS = 2500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Official sites of the big chains. `match` is compared (lower-case,
// accents removed) against the cinema's brand, operator and name. `in` lists
// the countries where the chain runs cinemas: a per-country `urls` entry wins
// over the default `url`, and outside those countries the chain's site isn't
// used at all (a chain's site for one country often blocks visitors from
// another, so a search for that cinema is the better link).
const CINEMA_CHAINS = [
    { match: ["cinemas nos", "cinema nos", "nos cinemas"], in: ["PT"], url: "https://www.cinemas.nos.pt/" },
    { match: ["castello lopes"], in: ["PT"], url: "https://castellolopescinemas.pt/" },
    { match: ["cineplace"], in: ["PT"], url: "https://cineplace.pt/cinemas/" },
    { match: ["uci"], in: ["PT", "IT", "DE"], url: "https://www.ucicinemas.pt/", urls: { IT: "https://www.ucicinemas.it/", DE: "https://www.uci-kinowelt.de/" } },
    { match: ["cinema city"], in: ["PT", "PL", "CZ", "HU", "RO", "IL"], url: "https://www.cinemacity.pt/", urls: { PL: "https://www.cinema-city.pl/", CZ: "https://www.cinemacity.cz/", HU: "https://www.cinemacity.hu/", RO: "https://www.cinemacity.ro/", IL: "https://www.cinema-city.co.il/" } },
    { match: ["amc"], in: ["US"], url: "https://www.amctheatres.com/" },
    { match: ["regal"], in: ["US"], url: "https://www.regmovies.com/" },
    { match: ["cinemark"], in: ["US"], url: "https://www.cinemark.com/" },
    { match: ["odeon"], in: ["GB"], url: "https://www.odeon.co.uk/" },
    { match: ["vue"], in: ["GB"], url: "https://www.myvue.com/" },
    { match: ["cineworld"], in: ["GB"], url: "https://www.cineworld.co.uk/" },
    { match: ["everyman"], in: ["GB"], url: "https://www.everymancinema.com/" },
    { match: ["picturehouse"], in: ["GB"], url: "https://www.picturehouses.com/" },
    { match: ["pathe"], in: ["FR", "NL", "CH"], url: "https://www.pathe.fr/", urls: { NL: "https://www.pathe.nl/", CH: "https://www.pathe.ch/" } },
    { match: ["ugc"], in: ["FR"], url: "https://www.ugc.fr/" },
    { match: ["cgr"], in: ["FR"], url: "https://www.cgrcinemas.fr/" },
    { match: ["kinepolis"], in: ["BE", "FR", "ES", "NL", "DE", "LU"], url: "https://kinepolis.be/", urls: { FR: "https://kinepolis.fr/", ES: "https://kinepolis.es/", NL: "https://kinepolis.nl/", DE: "https://kinepolis.de/", LU: "https://kinepolis.lu/" } },
    { match: ["cinesa"], in: ["ES"], url: "https://www.cinesa.es/" },
    { match: ["yelmo"], in: ["ES"], url: "https://www.yelmocines.es/" },
    { match: ["cinestar"], in: ["DE"], url: "https://www.cinestar.de/" },
    { match: ["cinemaxx"], in: ["DE"], url: "https://www.cinemaxx.de/" },
    { match: ["cineplex"], in: ["CA"], url: "https://www.cineplex.com/" },
    { match: ["hoyts"], in: ["AU"], url: "https://www.hoyts.com.au/" },
    { match: ["event cinemas"], in: ["AU"], url: "https://www.eventcinemas.com.au/" },
    { match: ["cinepolis"], in: ["MX", "US", "BR", "IN"], url: "https://cinepolis.com/", urls: { US: "https://www.cinepolisusa.com/", BR: "https://www.cinepolis.com.br/", IN: "https://www.cinepolisindia.com/" } },
    { match: ["cinemex"], in: ["MX"], url: "https://cinemex.com/" }
];
function plain(text) {
    return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

// Whole-word match, so "uci" doesn't hit "Lucia" and "vue" doesn't hit "Belvue".
function mentions(haystack, needle) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(haystack);
}

function findChain(tags) {
    const haystack = plain([tags.brand, tags.operator, tags.name].filter(Boolean).join(" | "));
    return CINEMA_CHAINS.find((c) => c.match.some((m) => mentions(haystack, m))) || null;
}

function chainWebsite(chain, countryCode) {
    if (!chain || (chain.in && !chain.in.includes(countryCode))) return null;
    return (chain.urls && chain.urls[countryCode]) || chain.url;
}

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
// A website mapped on a cinema that is just a chain's site for another
// country (cinepolis.com on a cinema outside Mexico, say) is swapped for the
// chain's site here, or dropped when the chain has none here.
function ownWebsiteFor(own, countryCode) {
    if (!own) return null;
    const host = hostOf(own);
    const chain = CINEMA_CHAINS.find((c) => c.in && hostOf(c.url) === host);
    if (!chain) return own;
    const here = chainWebsite(chain, countryCode);
    return here && hostOf(here) !== host ? here : here ? own : null;
}

// "Cinema NOS" or "UCI Cinemas" says only the chain; "Cinema NOS Alvaláxia"
// or "Cinema Ideal" already names the venue.
const GENERIC_CINEMA_WORDS = new Set(["cinema", "cinemas", "cine", "cines", "kino", "theatre", "theatres", "theater", "theaters", "movies", "the", "de", "do", "da"]);
function nameIsJustChain(name, chain) {
    let rest = plain(name);
    if (chain) chain.match.forEach((m) => { rest = rest.split(m).join(" "); });
    return rest.split(/[^a-z0-9]+/).every((w) => w.length <= 2 || GENERIC_CINEMA_WORDS.has(w));
}

function cleanWebsite(raw) {
    if (typeof raw !== "string") return null;
    let value = raw.trim().split(/[;\s]/)[0];
    if (!value) return null;
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
    } catch {
        return null;
    }
}

function distanceKm(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getJson(url, userAgent, timeoutMs = REQUEST_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { "User-Agent": userAgent, Accept: "application/json" } }, (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => {
                if (res.statusCode < 200 || res.statusCode >= 300) {
                    reject(new Error(`HTTP ${res.statusCode}`));
                    return;
                }
                try {
                    resolve(JSON.parse(data));
                } catch (err) {
                    reject(err);
                }
            });
        }).on("error", reject);
        req.setTimeout(timeoutMs, () => req.destroy(new Error("Request timed out")));
    });
}

// A cinema this close to a shopping centre's mapped centre is inside it.
const MALL_MATCH_KM = 0.25;

function mallAround(malls, lat, lon) {
    let best = null;
    let bestKm = MALL_MATCH_KM;
    for (const m of malls) {
        const km = distanceKm(lat, lon, m.lat, m.lon);
        if (km <= bestKm) {
            best = m.name;
            bestKm = km;
        }
    }
    return best;
}


async function geocodeCity(city, countryCode, userAgent) {
    const params = new URLSearchParams({ format: "jsonv2", limit: "1", city, countrycodes: countryCode.toLowerCase() });
    const url = `https://nominatim.openstreetmap.org/search?${params}`;
    let results;
    try {
        results = await getJson(url, userAgent);
    } catch {
        await sleep(RETRY_PAUSE_MS); // one more try after a busy moment
        results = await getJson(url, userAgent);
    }
    const first = Array.isArray(results) ? results[0] : null;
    if (!first) return null;
    const lat = parseFloat(first.lat);
    const lon = parseFloat(first.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

async function queryOverpass(query, userAgent) {
    let lastError = null;
    for (const endpoint of OVERPASS_ENDPOINTS) {
        for (let attempt = 1; attempt <= endpoint.tries; attempt++) {
            try {
                return await getJson(`${endpoint.url}?data=${encodeURIComponent(query)}`, userAgent, endpoint.timeoutMs);
            } catch (err) {
                lastError = err; // busy or down: pause and retry, then the next server
                if (attempt < endpoint.tries) await sleep(RETRY_PAUSE_MS * attempt);
            }
        }
    }
    throw lastError || new Error("No Overpass endpoint answered");
}

// Returns [{ id, name, label, url, urlSource: "cinema"|"chain"|null, distanceKm }]
// sorted nearest first.
// Nominatim (OpenStreetMap's own search) asks for at most one request per
// second from an app, so its calls are spaced out.
const NOMINATIM_GAP_MS = 1100;
const NOMINATIM_MAX_RESULTS = 50;

function viewboxAround(center) {
    const km = CINEMA_RADIUS_METERS / 1000;
    const dLat = km / 111;
    const dLon = km / (111 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));
    return [center.lon - dLon, center.lat + dLat, center.lon + dLon, center.lat - dLat].join(",");
}

// Every place of one kind ("cinema", "mall") inside the city's box, as the
// same shape Overpass returns: { type, id, lat, lon, tags }.
async function nominatimPlaces(phrase, center, userAgent) {
    const params = new URLSearchParams({
        format: "jsonv2", q: phrase, viewbox: viewboxAround(center), bounded: "1",
        limit: String(NOMINATIM_MAX_RESULTS), extratags: "1", addressdetails: "1"
    });
    const url = `https://nominatim.openstreetmap.org/search?${params}`;
    let results;
    try {
        results = await getJson(url, userAgent);
    } catch {
        await sleep(RETRY_PAUSE_MS);
        results = await getJson(url, userAgent);
    }
    return (Array.isArray(results) ? results : []).map((r) => {
        const address = r.address || {};
        return {
            type: r.osm_type,
            id: r.osm_id,
            lat: parseFloat(r.lat),
            lon: parseFloat(r.lon),
            tags: {
                ...(r.extratags || {}),
                name: r.name || (r.extratags && r.extratags.name) || "",
                amenity: r.category === "amenity" ? r.type : undefined,
                shop: r.category === "shop" ? r.type : undefined,
                "addr:suburb": address.suburb || address.city_district || address.neighbourhood || address.quarter || address.town || undefined
            }
        };
    });
}

async function fetchCinemas(countryCode, city, appVersion) {
    const userAgent = `Riftgate/${appVersion} (https://github.com/Raidex81/Riftgate)`;
    const center = await geocodeCity(city, countryCode, userAgent);
    if (!center) return [];

    // Cinemas come from Nominatim first: it answers within a second or two,
    // where the public Overpass servers were often too busy (HTTP 504) and
    // most cities ended up with no list. Overpass is the fallback.
    // Shopping centres come along so a multiplex can be named by the mall
    // it's in: OpenStreetMap often calls five different venues just
    // "Cinema NOS", and "Cinema NOS — NorteShopping" is what people know.
    let elements = null;
    try {
        await sleep(NOMINATIM_GAP_MS);
        const cinemaPlaces = (await nominatimPlaces("cinema", center, userAgent)).filter((el) => el.tags.amenity === "cinema");
        let mallPlaces = [];
        if (cinemaPlaces.some((el) => nameIsJustChain(el.tags.name || "", findChain(el.tags)))) {
            try {
                await sleep(NOMINATIM_GAP_MS);
                mallPlaces = (await nominatimPlaces("mall", center, userAgent)).filter((el) => el.tags.shop === "mall");
            } catch {
                // Without mall names the neighbourhood labels them instead.
            }
        }
        elements = cinemaPlaces.concat(mallPlaces);
    } catch {
        elements = null;
    }
    if (!elements) {
        const around = `(around:${CINEMA_RADIUS_METERS},${center.lat},${center.lon})`;
        const query = `[out:json][timeout:25];(nwr["amenity"="cinema"]${around};nwr["shop"="mall"]${around};);out center tags;`;
        const data = await queryOverpass(query, userAgent);
        elements = (data && data.elements) || [];
    }

    const position = (el) => ({ lat: el.lat ?? (el.center && el.center.lat), lon: el.lon ?? (el.center && el.center.lon) });
    const malls = elements
        .filter((el) => el.tags && el.tags.shop === "mall" && typeof el.tags.name === "string" && el.tags.name.trim())
        .map((el) => ({ name: el.tags.name.trim().slice(0, 80), ...position(el) }))
        .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lon));

    const cinemas = [];
    for (const el of elements) {
        const tags = el.tags || {};
        if (tags.amenity !== "cinema") continue;
        const name = typeof tags.name === "string" ? tags.name.trim().slice(0, 120) : "";
        if (!name) continue;
        const { lat, lon } = position(el);
        const located = Number.isFinite(lat) && Number.isFinite(lon);
        const own = ownWebsiteFor(cleanWebsite(tags.website || tags["contact:website"] || tags.url), countryCode);
        const chainInfo = findChain(tags);
        const chain = own ? null : chainWebsite(chainInfo, countryCode);
        cinemas.push({
            id: `osm-${el.type}-${el.id}`,
            name,
            // Only a name that says nothing but the chain gets its mall added:
            // an independent next door to a shopping centre isn't inside it.
            mall: located && nameIsJustChain(name, chainInfo) ? mallAround(malls, lat, lon) : null,
            area: String(tags["addr:suburb"] || tags["addr:place"] || "").slice(0, 80),
            url: own || chain,
            urlSource: own ? "cinema" : chain ? "chain" : null,
            distanceKm: located ? Math.round(distanceKm(center.lat, center.lon, lat, lon) * 10) / 10 : null
        });
    }

    // The same venue is sometimes mapped twice (a building and a point).
    const unique = [];
    for (const c of cinemas) {
        const twin = unique.find((u) => plain(u.name) === plain(c.name) && u.distanceKm !== null && c.distanceKm !== null && Math.abs(u.distanceKm - c.distanceKm) < 0.2);
        if (twin) {
            if (!twin.url && c.url) Object.assign(twin, { url: c.url, urlSource: c.urlSource });
            if (!twin.mall && c.mall) twin.mall = c.mall;
            continue;
        }
        unique.push(c);
    }

    // A chain-only name gets its shopping centre; several with the same
    // name and no mall fall back to the neighbourhood (the picker also
    // shows each one's distance).
    const counts = new Map();
    unique.forEach((c) => counts.set(plain(c.name), (counts.get(plain(c.name)) || 0) + 1));
    unique.forEach((c) => {
        const shared = counts.get(plain(c.name)) > 1;
        if (c.mall) c.label = `${c.name} — ${c.mall}`;
        else if (shared && c.area && !plain(c.name).includes(plain(c.area))) c.label = `${c.name} — ${c.area}`;
        else c.label = c.name;
        delete c.mall;
        delete c.area;
    });

    unique.sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));
    return unique;
}

module.exports = { fetchCinemas, CINEMA_CHAINS, chainWebsite, ownWebsiteFor };

}
} };
__defs[32] = { file: "/app/engine/install-watch.js", deps: {"electron":1,"../services/platform":12,"./core/data":27,"./core/settings":26,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Noticing games and apps you install or uninstall, while Riftgate runs.
// Process tracking and the freshly-installed-app watcher themselves live in
// services/platform/{windows,mac}.js (startInstallWatcher, scanStoreManifests).
// Both platforms compare snapshots once an hour: Desktop/Start Menu shortcut
// targets on Windows, /Applications on Mac. The watcher also reacts within
// seconds to shortcut / Steam library changes, and every check also looks for
// store installs (Steam, Epic manifests) and for library items that were
// uninstalled. Coming back to Riftgate looks again (at most every 10 min).
//
// Needs from the Library (given by main.js): findMissingGames().
"use strict";
const { app } = require("electron");
const platform = require("../services/platform");
const data = require("./core/data");
const settings = require("./core/settings");
const windowRef = require("./core/window");

function register({ findMissingGames }) {
    const gamesFile = () => data.file("games.json");

    function storeInstallCheck() {
        try {
            const snapFile = data.file("r2-store-snapshot.json");
            const found = platform.scanStoreManifests() || [];
            const before = data.readJson(snapFile, null);
            const previous = Array.isArray(before) ? new Set(before.map((p) => String(p).toLowerCase())) : null;
            data.writeJson(snapFile, found.map((g) => g.path));
            if (!previous) return; // first run: this is the baseline
            const library = data.readJson(gamesFile(), []);
            const inLibrary = new Set((Array.isArray(library) ? library : []).map((g) => String(g.path || "").toLowerCase()));
            const dismissed = new Set((settings.read().dismissedImports || []).map((p) => String(p).toLowerCase()));
            const fresh = found.filter((g) => g.path && !previous.has(g.path.toLowerCase()) && !inLibrary.has(g.path.toLowerCase()) && !dismissed.has(g.path.toLowerCase()))
                .map((g) => ({ name: g.name, path: g.path, source: g.source, category: "game" }));
            if (fresh.length) windowRef.send("new-install-detected", fresh);
        } catch (err) {
            console.error("[r2-install-detect]", err.message || err);
        }
    }

    let missingBusy = false;
    async function missingCheck() {
        if (missingBusy) return;
        missingBusy = true;
        try {
            const missing = await findMissingGames();
            if (missing.length) windowRef.send("r2-missing-detected", missing);
        } finally { missingBusy = false; }
    }

    const watcher = platform.startInstallWatcher(
        gamesFile,
        (candidates) => windowRef.send("new-install-detected", candidates),
        () => { storeInstallCheck(); missingCheck(); }
    );
    setTimeout(() => { storeInstallCheck(); missingCheck(); }, 25 * 1000);
    setInterval(() => { storeInstallCheck(); missingCheck(); }, 3600000);

    let lastFocusCheck = 0;
    app.on("browser-window-focus", () => {
        if (Date.now() - lastFocusCheck < 10 * 60 * 1000) return;
        lastFocusCheck = Date.now();
        if (watcher && watcher.checkNow) watcher.checkNow();
        storeInstallCheck(); missingCheck();
    });
}

module.exports = { register };

}
} };
__defs[33] = { file: "/app/engine/alerts.js", deps: {"electron":1,"../services/alerts":34,"./core/data":27,"./core/settings":26,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Alerts: free games and wishlist price drops (the feeds and comparisons are
// in services/alerts.js).
//
// Checked a minute after start, then every three hours while Riftgate runs
// (in the tray too, when "Keep running in the background" is on). A game
// newly free to keep gets one notification; one you haven't claimed gets a
// reminder on its last day; a game on your wishlist gets one when its best
// price drops. A show you follow gets one when a new episode airs, and a
// game, film, series or book you planned (or made a favourite) gets one on
// the day it comes out. Each can be turned off in Settings. Notifications
// speak Riftgate's language (English or Portuguese).
//
// Needs from other sections (given by main.js): usdRate(currency) from
// Deals, currencyFor(country), iconPath() for the notification icon,
// latestEpisodes() (each followed show's latest aired episode, from Theatre).
"use strict";
const { Notification, shell, app } = require("electron");
const alerts = require("../services/alerts");
const data = require("./core/data");
const settings = require("./core/settings");
const windowRef = require("./core/window");

const ALERTS_FILE = () => data.file("r2-alerts.json");
const WISHLIST_FILE = () => data.file("r2-wishlist.json");
const JOURNAL_FILE = () => data.file("r2-data.json");

// Riftgate's language (Settings → Language, or the system's when it's "auto")
function portuguese() {
    const l = settings.read().language;
    if (l && l !== "auto") return l === "pt";
    try { return /^pt/i.test(app.getLocale()); } catch (e) { return false; }
}
const say = (en, pt) => (portuguese() ? pt : en);

function register(ipcMain, { usdRate, currencyFor, iconPath, latestEpisodes }) {
    let busy = false;

    function notify({ title, body, onClick }) {
        try {
            if (!Notification.isSupported()) return;
            const n = new Notification({ title, body, icon: iconPath(), silent: false });
            n.on("click", () => { try { onClick && onClick(); } catch (e) { /* */ } });
            n.show();
        } catch (e) { console.error("[alerts] notification failed:", e.message || e); }
    }
    const log = (state, event) => { state.events = [{ ...event, at: Date.now() }, ...(state.events || [])].slice(0, 60); };

    async function checkGiveaways() {
        const s = settings.read();
        const st = data.readJson(ALERTS_FILE(), {});
        let list;
        try { list = await alerts.fetchGiveaways(); } catch (e) { console.error("[alerts] giveaways:", e.message || e); return; }
        const { fresh, ending, state } = alerts.diffGiveaways(st.giveaways, list);
        st.giveaways = state;
        fresh.forEach((g) => log(st, { type: "free", key: g.key, name: g.name, store: g.store, url: g.url, image: g.image || null, endsAt: g.endsAt || null }));
        data.writeJson(ALERTS_FILE(), st);
        windowRef.send("r2-alerts-changed", { fresh: fresh.length, ending: ending.length });
        if (s.freeGameAlerts === false) return;
        const loc = portuguese() ? "pt-PT" : undefined;
        const until = (g) => (g.endsAt ? say(" until ", " até ") + new Date(g.endsAt).toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "short" }) : "");
        const claimIt = (g) => () => { claim(g.key); if (g.url) shell.openExternal(g.url); };
        if (fresh.length > 2) {
            notify({ title: say(`${fresh.length} games just went free`, `${fresh.length} jogos acabaram de ficar grátis`), body: fresh.slice(0, 3).map((g) => g.name).join(", ") + (fresh.length > 3 ? "…" : "") + say(". Free to keep, in Riftgate's Free games.", ". Grátis para ficares com eles, nos Jogos grátis do Riftgate."),
                onClick: () => { windowRef.show(); windowRef.send("r2-alert-open", { view: "free" }); } });
        } else fresh.forEach((g) => notify({ title: say(`Free to keep: ${g.name}`, `Grátis para ficares: ${g.name}`), body: say(`On ${g.store}${until(g)}. Click to claim it.`, `Na ${g.store}${until(g)}. Clica para o resgatar.`), onClick: claimIt(g) }));
        ending.forEach((g) => notify({ title: say(`Last day: ${g.name} is free`, `Último dia: ${g.name} está grátis`), body: say(`Free to keep on ${g.store} until ${new Date(g.endsAt).toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" })}. Click to claim it before it's gone.`, `Grátis na ${g.store} até às ${new Date(g.endsAt).toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" })}. Clica para o resgatar antes que acabe.`), onClick: claimIt(g) }));
    }

    function claim(keyOrName) {
        const st = data.readJson(ALERTS_FILE(), {});
        const g = st.giveaways || (st.giveaways = { seen: {}, reminded: {}, claimed: {} });
        const key = g.seen && g.seen[keyOrName] ? keyOrName : alerts.normalizeName(keyOrName);
        g.claimed = { ...(g.claimed || {}), [key]: Date.now() };
        data.writeJson(ALERTS_FILE(), st);
        return true;
    }

    async function wishlistRate() {
        const cur = currencyFor(settings.read().country) || "USD";
        const rate = await usdRate(cur);
        return typeof rate === "number" ? { currency: cur, rate } : { currency: "USD", rate: 1 };
    }
    const money = (usd, { currency, rate }) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(usd * rate); } catch (e) { return `$${usd.toFixed(2)}`; } };

    async function checkWishlist(force) {
        const wl = data.readJson(WISHLIST_FILE(), { items: [] });
        const ids = (wl.items || []).map((it) => it.cheapsharkId).filter(Boolean);
        if (!ids.length || (!force && Date.now() - (wl.checkedAt || 0) < 6 * 3600e3)) return;
        let prices;
        try { prices = await alerts.cheapSharkPrices([...new Set(ids)]); } catch (e) { console.error("[alerts] wishlist prices:", e.message || e); return; }
        const { drops, items } = alerts.diffPrices(wl.items, prices);
        data.writeJson(WISHLIST_FILE(), { ...wl, items, checkedAt: Date.now() });
        if (!drops.length) return;
        const st = data.readJson(ALERTS_FILE(), {});
        drops.forEach((d) => log(st, { type: "drop", key: d.item.key, name: d.item.title, price: d.price, was: d.was, retail: d.retail, image: d.item.image || null }));
        data.writeJson(ALERTS_FILE(), st);
        windowRef.send("r2-alerts-changed", { drops: drops.length });
        if (settings.read().wishlistAlerts === false) return;
        const m = await wishlistRate();
        drops.forEach((d) => notify({
            title: say(`${d.item.title} is ${Math.round((1 - d.price / d.retail) * 100)}% off`, `${d.item.title} com ${Math.round((1 - d.price / d.retail) * 100)}% de desconto`),
            body: say(`${money(d.price, m)} (was ${money(d.was, m)}). On your Riftgate wishlist. Click to see the deal.`, `${money(d.price, m)} (era ${money(d.was, m)}). Na tua lista de desejos do Riftgate. Clica para ver a promoção.`),
            onClick: () => shell.openExternal(d.item.dealID ? `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(d.item.dealID)}` : `https://www.cheapshark.com/search#q:${encodeURIComponent(d.item.title)}`)
        }));
    }

    // A new episode of a show you follow (one notification; several at once are put together)
    async function checkEpisodes() {
        const st = data.readJson(ALERTS_FILE(), {});
        const told = alerts.pruneTold(st.episodes || {});
        let latest;
        try { latest = await latestEpisodes(); } catch (e) { console.error("[alerts] episodes:", e.message || e); return; }
        const fresh = alerts.newEpisodes(latest, told);
        const first = !st.episodes; // the first check only learns what's out, so nothing old is announced
        fresh.forEach((e) => { told[alerts.episodeKey(e)] = Date.now(); });
        st.episodes = told;
        fresh.forEach((e) => log(st, { type: "episode", key: alerts.episodeKey(e), name: e.showName, season: e.season, number: e.number, image: e.showImage || null }));
        data.writeJson(ALERTS_FILE(), st);
        if (first || !fresh.length || settings.read().episodeAlerts === false) return;
        const open = () => { windowRef.show(); windowRef.send("r2-alert-open", { view: "theatre" }); };
        const ep = (e) => `S${e.season} E${e.number}${e.episodeName ? ` · ${e.episodeName}` : ""}`;
        if (fresh.length > 2) notify({ title: say(`${fresh.length} new episodes of your shows`, `${fresh.length} episódios novos das tuas séries`), body: fresh.slice(0, 3).map((e) => e.showName).join(", ") + (fresh.length > 3 ? "…" : ""), onClick: open });
        else fresh.forEach((e) => notify({ title: say(`New episode: ${e.showName}`, `Episódio novo: ${e.showName}`), body: `${ep(e)}. ${say("Out now.", "Já saiu.")}`, onClick: open }));
    }

    // Out today: what you planned (or made a favourite) in your Journal
    function checkOutToday() {
        const st = data.readJson(ALERTS_FILE(), {});
        const told = alerts.pruneTold(st.released || {});
        const journal = data.readJson(JOURNAL_FILE(), {}).journal || {};
        const out = alerts.outToday(journal, told);
        if (!out.length) return;
        out.forEach((x) => { told[x.told] = Date.now(); });
        st.released = told;
        out.forEach((x) => log(st, { type: "out", key: x.key, name: x.title, kind: x.type }));
        data.writeJson(ALERTS_FILE(), st);
        if (settings.read().releaseAlerts === false) return;
        const open = () => { windowRef.show(); windowRef.send("r2-alert-open", { view: "journal" }); };
        const what = { game: say("game", "jogo"), film: say("film", "filme"), series: say("series", "série"), anime: say("anime", "anime"), book: say("book", "livro") };
        out.slice(0, 3).forEach((x) => notify({ title: say(`Out today: ${x.title}`, `Sai hoje: ${x.title}`),
            body: say(`The ${what[x.type] || "one"} you planned in your Journal is out.`, `O ${what[x.type] || "título"} que tinhas planeado no teu Diário já saiu.`), onClick: open }));
    }

    async function run() {
        if (busy) return;
        busy = true;
        try {
            await checkGiveaways(); await checkWishlist(false);
            try { checkOutToday(); } catch (e) { console.error("[alerts] out today:", e.message || e); }
            await checkEpisodes();
        } finally { busy = false; }
    }
    setTimeout(run, 60 * 1000);
    setInterval(run, 3 * 3600e3);

    ipcMain.handle("r2-alerts-giveaways", async () => {
        const st = data.readJson(ALERTS_FILE(), {});
        return { live: alerts.liveGiveaways(st.giveaways), events: st.events || [] };
    });
    ipcMain.handle("r2-alerts-claim", async (event, keyOrName) => (typeof keyOrName === "string" && keyOrName.length < 300 ? claim(keyOrName) : false));
    ipcMain.handle("r2-alerts-check", async () => { await run(); return true; });
    ipcMain.handle("r2-wishlist-get", async () => {
        const wl = data.readJson(WISHLIST_FILE(), { items: [] });
        return { items: wl.items || [], checkedAt: wl.checkedAt || null, money: await wishlistRate() };
    });
    ipcMain.handle("r2-wishlist-add", async (event, item = {}) => {
        const title = typeof item.title === "string" ? item.title.trim().slice(0, 200) : "";
        const key = typeof item.key === "string" ? item.key.slice(0, 300) : "";
        if (!title || !key) return { error: "That game can't be added." };
        const wl = data.readJson(WISHLIST_FILE(), { items: [] });
        if ((wl.items || []).some((it) => it.key === key)) return { item: wl.items.find((it) => it.key === key) };
        let found = null;
        try { found = await alerts.findCheapSharkGame({ title, steamAppId: /^\d{1,10}$/.test(String(item.steamAppId || "")) ? String(item.steamAppId) : null }); } catch (e) { /* offline: kept, priced later */ }
        const it = { key, title, image: typeof item.image === "string" ? item.image.slice(0, 1000) : (found && found.thumb) || null, cheapsharkId: found ? found.id : null, addedAt: Date.now() };
        if (found) {
            try { const p = (await alerts.cheapSharkPrices([found.id]))[found.id]; if (p) Object.assign(it, { price: p.price, retail: p.retail, dealID: p.dealID, lowest: p.lowest, alertPrice: p.price, checkedAt: Date.now() }); } catch (e) { /* priced on the next check */ }
        }
        wl.items = [it, ...(wl.items || [])].slice(0, 300);
        data.writeJson(WISHLIST_FILE(), wl);
        return { item: it, priced: !!found };
    });
    ipcMain.handle("r2-wishlist-remove", async (event, key) => {
        const wl = data.readJson(WISHLIST_FILE(), { items: [] });
        wl.items = (wl.items || []).filter((it) => it.key !== key);
        data.writeJson(WISHLIST_FILE(), wl);
        return true;
    });
}

module.exports = { register };

}
} };
__defs[34] = { file: "/app/services/alerts.js", deps: {"./http":16}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate — alerts: free games worth knowing about, and price drops on
// your wishlist. Pure logic plus the two small feeds it reads; main.js does
// the scheduling, the notifications and the files.
//
// Free games: Epic's own promotions feed and GamerPower (which follows the
// giveaways on Steam, GOG, Epic, itch.io and more) both say when a giveaway
// ends. A game that's newly free to keep gets one alert; a free game you
// haven't claimed gets one reminder on its last day.
//
// Wishlist: CheapShark knows every store's current price for a game (in US
// dollars; main.js converts). A game you wished for gets an alert when its
// best price drops.

const { httpsGetJsonPlain } = require("./http");

const DAY = 86400000;

function normalizeName(name) {
    return String(name || "").toLowerCase().replace(/[®™©]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
// The same game is the same giveaway whichever feed reports it
const giveawayKey = (g) => normalizeName(g.name);

// ---- Free games -------------------------------------------------------------------
async function fetchEpicGiveaways(get = httpsGetJsonPlain) {
    const data = await get("https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US", 15000);
    const els = (data && data.data && data.data.Catalog && data.data.Catalog.searchStore && data.data.Catalog.searchStore.elements) || [];
    const now = Date.now();
    const out = [];
    for (const el of els) {
        for (const w of (el.promotions && el.promotions.promotionalOffers) || []) {
            for (const o of w.promotionalOffers || []) {
                const start = Date.parse(o.startDate), end = Date.parse(o.endDate);
                const pct = o.discountSetting && o.discountSetting.discountPercentage;
                if (pct !== 0 || !(now >= start && now <= end)) continue;
                const slug = (Array.isArray(el.offerMappings) && el.offerMappings.find((m) => m && m.pageSlug) || {}).pageSlug
                    || (el.catalogNs && Array.isArray(el.catalogNs.mappings) && (el.catalogNs.mappings.find((m) => m && m.pageSlug) || {}).pageSlug)
                    || (el.productSlug && el.productSlug !== "[]" ? el.productSlug : "");
                const img = (el.keyImages || []).find((i) => i.type === "OfferImageWide" || i.type === "Thumbnail");
                out.push({
                    name: el.title, store: "Epic Games",
                    url: slug ? `https://store.epicgames.com/en-US/p/${String(slug).replace(/\/home$/, "")}` : "https://store.epicgames.com/en-US/free-games",
                    image: img ? img.url : null, endsAt: isFinite(end) ? end : null
                });
            }
        }
    }
    return out;
}

const GP_STORES = [[/epic/i, "Epic Games"], [/steam/i, "Steam"], [/gog/i, "GOG"], [/itch/i, "itch.io"], [/ubisoft/i, "Ubisoft"], [/(^|\W)ea(\W|$)|origin/i, "EA"], [/battle\.?net/i, "Battle.net"], [/prime|amazon/i, "Prime Gaming"], [/indiegala/i, "IndieGala"]];
async function fetchGamerPowerGiveaways(get = httpsGetJsonPlain) {
    const data = await get("https://www.gamerpower.com/api/giveaways?platform=pc&type=game&sort-by=date", 15000);
    const list = Array.isArray(data) ? data : [];
    return list.filter((g) => g && g.status !== "Expired" && (!g.type || g.type === "Game")).map((g) => {
        const plats = String(g.platforms || "").split(",").map((p) => p.trim()).filter((p) => p && !/^pc$/i.test(p));
        const store = (GP_STORES.find(([re]) => plats.some((p) => re.test(p))) || [null, plats[0] || "PC"])[1];
        // GamerPower gives "YYYY-MM-DD HH:MM:SS" (UTC) or "N/A"
        const end = /^\d{4}-\d\d-\d\d/.test(g.end_date || "") ? Date.parse(String(g.end_date).replace(" ", "T") + "Z") : null;
        return {
            // "Pixel Crypt (Steam) Giveaway" -> "Pixel Crypt"
            name: String(g.title || "").replace(/\s*giveaway\s*$/i, "").replace(/\s*\([^)]*\)\s*$/, "").trim(),
            store, url: g.open_giveaway_url || g.gamerpower_url || null, image: g.image || g.thumbnail || null,
            endsAt: isFinite(end) ? end : null
        };
    }).filter((g) => g.name);
}

// Both feeds, one entry per game (Epic's own data wins for Epic games)
async function fetchGiveaways(get = httpsGetJsonPlain) {
    const [epic, gp] = await Promise.allSettled([fetchEpicGiveaways(get), fetchGamerPowerGiveaways(get)]);
    const a = epic.status === "fulfilled" ? epic.value : [], b = gp.status === "fulfilled" ? gp.value : [];
    if (epic.status === "rejected" && gp.status === "rejected") throw new Error("no giveaway feed answered");
    const byKey = new Map();
    for (const g of [...a, ...b]) {
        const k = giveawayKey(g);
        if (!k) continue;
        const had = byKey.get(k);
        if (!had) byKey.set(k, { ...g, key: k });
        else if (!had.endsAt && g.endsAt) had.endsAt = g.endsAt;
    }
    return [...byKey.values()];
}

// What to tell the user now. state = { initialized, seen: {key: {at, name, store, url, endsAt}}, reminded: {key: 1}, claimed: {key: at} }
// Returns { fresh: [giveaway], ending: [giveaway], state }
function diffGiveaways(state, list, now = Date.now()) {
    const s = { initialized: !!(state && state.initialized), seen: { ...(state && state.seen) }, reminded: { ...(state && state.reminded) }, claimed: { ...(state && state.claimed) } };
    const fresh = [], ending = [];
    const live = new Set();
    for (const g of list) {
        live.add(g.key);
        const had = s.seen[g.key];
        // the first look only learns what's already out there: no flood of alerts
        if (!had && s.initialized) fresh.push(g);
        s.seen[g.key] = { at: had ? had.at : now, name: g.name, store: g.store, url: g.url, image: g.image || null, endsAt: g.endsAt || null, live: true };
        const left = g.endsAt ? g.endsAt - now : null;
        if (s.initialized && left !== null && left > 0 && left <= 26 * 3600e3 && !s.claimed[g.key] && !s.reminded[g.key] && !fresh.includes(g)) {
            ending.push(g); s.reminded[g.key] = now;
        }
    }
    // giveaways that ended: kept a month (so they aren't "new" if a feed hiccups), then forgotten
    for (const [k, v] of Object.entries(s.seen)) {
        if (live.has(k)) continue;
        v.live = false;
        if (now - (v.goneAt || (v.goneAt = now)) > 30 * DAY) { delete s.seen[k]; delete s.reminded[k]; delete s.claimed[k]; }
    }
    s.initialized = true;
    return { fresh, ending, state: s };
}

// The giveaways live right now, for the app (welcome back, the Free games banner)
function liveGiveaways(state) {
    return Object.entries((state && state.seen) || {}).filter(([, v]) => v.live).map(([key, v]) => ({ key, ...v, claimed: !!(state.claimed && state.claimed[key]) }));
}

// ---- Wishlist ---------------------------------------------------------------------
// Find a game on CheapShark: by Steam app id when known, else by title
async function findCheapSharkGame({ title, steamAppId }, get = httpsGetJsonPlain) {
    const url = steamAppId
        ? `https://www.cheapshark.com/api/1.0/games?steamAppID=${encodeURIComponent(steamAppId)}`
        : `https://www.cheapshark.com/api/1.0/games?title=${encodeURIComponent(String(title).slice(0, 80))}&limit=10`;
    const list = await get(url, 12000);
    if (!Array.isArray(list) || !list.length) return null;
    const want = normalizeName(title);
    const hit = list.find((g) => normalizeName(g.external) === want) || (steamAppId ? list[0] : list.find((g) => normalizeName(g.external).startsWith(want)) || null);
    return hit ? { id: String(hit.gameID), name: hit.external, thumb: hit.thumb || null } : null;
}

// Current best price for each CheapShark id (up to 25 per call): { id: { price, retail, dealID, storeID } }
async function cheapSharkPrices(ids, get = httpsGetJsonPlain) {
    const out = {};
    for (let i = 0; i < ids.length; i += 25) {
        const chunk = ids.slice(i, i + 25);
        const data = await get(`https://www.cheapshark.com/api/1.0/games?ids=${chunk.join(",")}`, 15000);
        for (const id of chunk) {
            const g = data && data[id];
            if (!g || !Array.isArray(g.deals) || !g.deals.length) continue;
            const best = g.deals.reduce((m, d) => (Number(d.price) < Number(m.price) ? d : m));
            out[id] = { price: Number(best.price), retail: Number(best.retailPrice), dealID: best.dealID, storeID: best.storeID, lowest: g.cheapestPriceEver ? Number(g.cheapestPriceEver.price) : null };
        }
    }
    return out;
}

// Which wished-for games just got cheaper. A drop counts when the best price
// falls at least 10% below the last one we told you about (or below the
// price when you added it). Returns { drops: [{item, price, was, retail}], items }
function diffPrices(items, prices, now = Date.now()) {
    const drops = [];
    const next = items.map((it) => {
        const p = it.cheapsharkId && prices[it.cheapsharkId];
        if (!p || !isFinite(p.price)) return it;
        const ref = typeof it.alertPrice === "number" ? it.alertPrice : (typeof it.price === "number" ? it.price : null);
        const n = { ...it, price: p.price, retail: p.retail, dealID: p.dealID, lowest: p.lowest, checkedAt: now };
        if (ref === null) { n.alertPrice = p.price; return n; }
        if (p.price <= ref * .9 && p.price < p.retail) { drops.push({ item: n, price: p.price, was: ref, retail: p.retail }); n.alertPrice = p.price; n.droppedAt = now; n.droppedFrom = ref; }
        // the price went back up: alert again next time it falls
        else if (p.price > ref) n.alertPrice = p.price;
        return n;
    });
    return { drops, items: next };
}

// ---- Your shows and what you planned ----------------------------------------------------
// A new episode of a show you follow: aired in the last day and a half, not told before.
// `latest` is what Theatre's "New episodes" shows (each show's latest aired episode).
const episodeKey = (e) => `${e.showId}:${e.season}x${e.number}`;
function newEpisodes(latest, told = {}, now = Date.now()) {
    return (Array.isArray(latest) ? latest : []).filter((e) => {
        if (!e || e.showId == null || e.season == null || e.number == null) return false;
        const at = Date.parse(e.airstamp || e.airdate || "");
        return Number.isFinite(at) && at <= now && now - at <= 36 * 3600e3 && !told[episodeKey(e)];
    });
}

// Out today: a game, film, series or book in your Journal as Planned (or a favourite) whose
// release date is today, where you are
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function outToday(journal, told = {}, now = Date.now()) {
    const today = localDay(now);
    return Object.entries(journal || {}).map(([key, e]) => ({ key, ...e }))
        .filter((e) => e.item && e.item.title && (e.status === "planned" || (e.favourite && e.status !== "completed")))
        .filter((e) => String(e.item.date || "").slice(0, 10) === today && !told[`${e.key}@${today}`])
        .map((e) => ({ key: e.key, told: `${e.key}@${today}`, title: e.item.title, type: e.item.type || null }));
}
// what's been told is kept a month (so the file doesn't grow forever)
function pruneTold(told = {}, now = Date.now()) {
    return Object.fromEntries(Object.entries(told).filter(([, at]) => now - at < 31 * 86400e3));
}

module.exports = { newEpisodes, episodeKey, outToday, pruneTold, localDay, normalizeName, fetchEpicGiveaways, fetchGamerPowerGiveaways, fetchGiveaways, diffGiveaways, liveGiveaways, findCheapSharkGame, cheapSharkPrices, diffPrices };

}
} };
__defs[35] = { file: "/app/engine/pictures.js", deps: {"electron":1,"fs":4,"path":3,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Saving pictures of Riftgate: a picture the app made (Rift Rewind's card,
// asking where, Pictures by default) and a screenshot of the window (Ctrl K →
// "Save a screenshot", straight into Pictures/Riftgate).
"use strict";
const { app, dialog } = require("electron");
const fs = require("fs");
const path = require("path");
const windowRef = require("./core/window");

function register(ipcMain) {
    ipcMain.handle("r2-save-image", async (event, { name, dataUrl } = {}) => {
        const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
        if (!m || m[1].length > 30e6) return { ok: false };
        const safe = String(name || "Riftgate").replace(/[^\w .-]+/g, "").slice(0, 80) || "Riftgate";
        const r = await dialog.showSaveDialog(windowRef.get(), { title: "Save picture", defaultPath: path.join(app.getPath("pictures"), `${safe}.png`), filters: [{ name: "PNG picture", extensions: ["png"] }] });
        if (r.canceled || !r.filePath) return { ok: false, canceled: true };
        fs.writeFileSync(r.filePath, Buffer.from(m[1], "base64"));
        return { ok: true, path: r.filePath };
    });

    ipcMain.handle("r2-capture-window", async () => {
        try {
            const win = windowRef.get();
            if (!win) return { ok: false };
            const img = await win.webContents.capturePage();
            const dir = path.join(app.getPath("pictures"), "Riftgate");
            fs.mkdirSync(dir, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
            const file = path.join(dir, `Riftgate ${stamp}.png`);
            fs.writeFileSync(file, img.toPNG());
            return { ok: true, name: path.basename(file) };
        } catch (err) {
            return { ok: false, error: err.message };
        }
    });
}

module.exports = { register };

}
} };
__defs[36] = { file: "/app/engine/social.js", deps: {"electron":1,"../services/supabase":11,"./core/session":37,"./core/data":27,"./core/settings":26,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Friends and votes, on the Riftgate server (supabase migration 0011).
//
// Friends: you add someone by their Riftgate name; once they accept, each of
// you sees what the other is playing, watching and reading, their favourites
// and what they finished lately, but only if they turned sharing on (it's off
// until they do). What's shared (the "shelf") is made by the app from your
// Journal (src/app/friends.js). While you're signed in, Riftgate looks for new
// friend requests every 30 minutes and tells you with a notification.
//
// Votes: one vote per account on each suggestion; Suggestions sorts by them.
//
// Every change is checked on the server against your login session.
"use strict";
const { Notification, app } = require("electron");
const { callAdminRpc } = require("../services/supabase");
const { currentSession } = require("./core/session");
const data = require("./core/data");
const settings = require("./core/settings");
const windowRef = require("./core/window");

const SEEN_FILE = () => data.file("r2-friends-seen.json");
const NAME_RE = /^[\w.\- ]{1,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// the server doesn't have migration 0011 yet
const missing = (r) => !r.success && /function|schema|PGRST202|Could not find/i.test(String(r.error || ""));

async function rpc(fn, params) {
    const s = currentSession();
    if (!s) return { signIn: true };
    const r = await callAdminRpc(fn, { input_username: s.username, input_token: s.token, ...params });
    if (missing(r)) return { notReady: true };
    if (!r.success) return { error: "Riftgate's server didn't answer. Try again in a moment." };
    return { result: r.result, me: s.username };
}

// Keep only what a shelf may hold: a few lists of { title, type, image, status, rating, sub }
function cleanShelf(shelf) {
    const out = {};
    const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
    for (const k of ["now", "favourites", "finished", "planned"]) {
        const list = Array.isArray(shelf && shelf[k]) ? shelf[k] : [];
        out[k] = list.slice(0, 12).map((x) => ({
            title: str(x && x.title, 120), type: str(x && x.type, 10), image: /^https:\/\//.test(String(x && x.image)) ? str(x.image, 400) : null,
            sub: str(x && x.sub, 80), rating: Number.isInteger(x && x.rating) && x.rating >= 1 && x.rating <= 5 ? x.rating : null,
            progress: Number.isFinite(x && x.progress) ? Math.max(0, Math.min(100, Math.round(x.progress))) : null
        })).filter((x) => x.title);
    }
    return out;
}

function register(ipcMain) {
    ipcMain.handle("r2-friends-get", async () => {
        const r = await rpc("r2_friends", {});
        if (!r.result) return r;
        if (!r.result.success) return { error: r.result.error || "Sign in again to see your friends." };
        return { ok: true, me: r.me, ...r.result };
    });
    ipcMain.handle("r2-friends-share", async (event, { sharing, shelf } = {}) => {
        const clean = cleanShelf(shelf || {});
        if (JSON.stringify(clean).length > 30000) return { error: "That's too much to share at once." };
        const r = await rpc("r2_social_save", { p_sharing: !!sharing, p_shelf: clean });
        if (!r.result) return r;
        return r.result.success ? { ok: true } : { error: r.result.error };
    });
    ipcMain.handle("r2-friend-add", async (event, name) => {
        const n = typeof name === "string" ? name.trim() : "";
        if (!NAME_RE.test(n)) return { error: "Type your friend's Riftgate name." };
        const r = await rpc("r2_friend_request", { p_other: n });
        if (!r.result) return r;
        return r.result.success ? { ok: true, state: r.result.state, friend: r.result.friend } : { error: r.result.error };
    });
    ipcMain.handle("r2-friend-answer", async (event, { name, accept } = {}) => {
        if (typeof name !== "string" || !NAME_RE.test(name)) return { error: "Unknown request." };
        const r = await rpc("r2_friend_answer", { p_other: name, p_accept: !!accept });
        return r.result === true ? { ok: true } : r.result === false ? { error: "That request isn't there any more." } : r;
    });
    ipcMain.handle("r2-friend-remove", async (event, name) => {
        if (typeof name !== "string" || !NAME_RE.test(name)) return { error: "Unknown friend." };
        const r = await rpc("r2_friend_remove", { p_other: name });
        return r.result === true || r.result === false ? { ok: true } : r;
    });

    // ---- Votes ----
    ipcMain.handle("r2-votes-get", async () => {
        const s = currentSession();
        const r = await callAdminRpc("r2_vote_counts", { input_username: s ? s.username : null, input_token: s ? s.token : null });
        if (missing(r)) return { notReady: true };
        if (!r.success || !r.result) return { error: "Votes couldn't be loaded." };
        return { ok: true, counts: r.result.counts || {}, mine: r.result.mine || [] };
    });
    ipcMain.handle("r2-vote", async (event, { id, on } = {}) => {
        if (typeof id !== "string" || !UUID_RE.test(id)) return { error: "Unknown suggestion." };
        const r = await rpc("r2_vote", { p_suggestion: id, p_on: on !== false });
        if (!("result" in r)) return r;
        return typeof r.result === "number" ? { ok: true, votes: r.result } : { error: "That suggestion isn't there any more." };
    });

    // ---- New friend requests: a notification, while you're signed in ----
    async function lookForRequests() {
        if (!currentSession()) return;
        const r = await rpc("r2_friends", {}).catch(() => ({}));
        const list = r.result && r.result.success && Array.isArray(r.result.incoming) ? r.result.incoming : null;
        if (!list) return;
        const seen = data.readJson(SEEN_FILE(), null);
        const first = !seen || !Array.isArray(seen.incoming); // the first look only learns what's waiting
        const fresh = first ? [] : list.filter((n) => !seen.incoming.includes(n));
        data.writeJson(SEEN_FILE(), { incoming: list.slice(0, 200), at: Date.now() });
        windowRef.send("r2-friends-changed", { incoming: list.length });
        if (first || !fresh.length || settings.read().friendAlerts === false) return;
        try {
            if (!Notification.isSupported()) return;
            const lang = settings.read().language;
            const pt = lang && lang !== "auto" ? lang === "pt" : /^pt/i.test(app.getLocale());
            const title = fresh.length === 1 ? (pt ? `${fresh[0]} quer ser teu amigo no Riftgate` : `${fresh[0]} wants to be your friend on Riftgate`)
                : (pt ? `${fresh.length} pedidos de amizade no Riftgate` : `${fresh.length} friend requests on Riftgate`);
            const n = new Notification({ title, body: pt ? "Abre Amigos para aceitar." : "Open Friends to accept." });
            n.on("click", () => { windowRef.show(); windowRef.send("r2-alert-open", { view: "friends" }); });
            n.show();
        } catch (e) { console.error("[friends] notification failed:", e.message || e); }
    }
    setTimeout(() => lookForRequests().catch(() => {}), 2 * 60 * 1000);
    setInterval(() => lookForRequests().catch(() => {}), 30 * 60 * 1000);
}

module.exports = { register, cleanShelf };

}
} };
__defs[37] = { file: "/app/engine/core/session.js", deps: {"electron":1,"fs":4,"crypto":9,"../../services/supabase":11,"./data":27,"./settings":26}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Accounts, the part every section that signs in shares: the saved login
// session, this install's device id, which backend features the server has,
// and the usernames reserved for admins. Used by engine/account.js,
// engine/themes.js and the older login handlers still in main.js.
//
// Keeps the user logged in across app restarts — a password is only asked
// for again after an explicit Log Out, not just because the app was closed
// and reopened. The file is encrypted at rest with Electron's safeStorage
// (OS-level — DPAPI on Windows); if that isn't available on this machine the
// session is simply not persisted.
//
// On a backend that supports login sessions (get_backend_info
// schema_version >= 5) the file holds only a random session token that the
// server can revoke — never the password. Older backends still get the
// previous behaviour (the password itself, encrypted), and a password saved
// by an older app version is exchanged for a token the first time it's read.
"use strict";
const { safeStorage } = require("electron");
const fs = require("fs");
const crypto = require("crypto");
const { callAdminRpc } = require("../../services/supabase");
const data = require("./data");
const settings = require("./settings");

const sessionFile = () => data.file("session.dat");

const SESSION_TOKEN_MIN_SCHEMA = 5;
const SERVER_SIDE_EMAIL_MIN_SCHEMA = 6;
const DEVICE_BOUND_PASSWORD_MIN_SCHEMA = 3;

let cachedBackendInfo = null;

// Asks the server which hardened features it has. A server that predates the
// check (404) or can't be reached counts as version 0 — and isn't cached, so
// the next call asks again.
async function getBackendSchemaVersion() {
    if (cachedBackendInfo) return cachedBackendInfo.schema_version || 0;
    const r = await callAdminRpc("get_backend_info", {});
    if (r.success && r.result && typeof r.result === "object") {
        cachedBackendInfo = r.result;
        return cachedBackendInfo.schema_version || 0;
    }
    return 0;
}

function readSessionFile() {
    if (!fs.existsSync(sessionFile()) || !safeStorage.isEncryptionAvailable()) return null;
    try {
        const parsed = JSON.parse(safeStorage.decryptString(fs.readFileSync(sessionFile())));
        return parsed && parsed.username ? parsed : null;
    } catch (err) {
        // Corrupt, left over in plain text by an old version, or encrypted by
        // another Windows user profile — same as having no session.
        return null;
    }
}

// told when someone signs in (the Journal sync starts at once)
const signedInListeners = new Set();
function onSignedIn(fn) { signedInListeners.add(fn); return () => signedInListeners.delete(fn); }

function writeSessionFile(payload) {
    fs.writeFileSync(sessionFile(), safeStorage.encryptString(JSON.stringify(payload)));
    for (const fn of signedInListeners) setTimeout(() => { try { fn(payload.username); } catch (e) { /* keep going */ } }, 300);
}

function deleteSessionFile() {
    if (fs.existsSync(sessionFile())) fs.unlinkSync(sessionFile());
}

async function createServerSession(username, password) {
    const r = await callAdminRpc("create_login_session", { input_username: username, input_password: password });
    if (r.success && r.result && r.result.success && typeof r.result.token === "string") {
        return { ok: true, token: r.result.token };
    }
    // reachable-but-refused vs. network failure matters to the caller
    return { ok: false, refused: r.success };
}

function revokeServerSession(username, token) {
    // Best effort — an unreachable server just means the token expires on its own.
    return callAdminRpc("revoke_login_session", { input_username: username, input_token: token }).catch(() => null);
}

// This install's own device id (see get-device-id below), or null.
function readDeviceIdSync() {
    try {
        const current = JSON.parse(fs.readFileSync(data.file(settings.FILE), "utf8"));
        return typeof current.deviceId === "string" ? current.deviceId : null;
    } catch (err) {
        return null;
    }
}

// This install's device id, made (and saved) the first time it's needed.
async function ensureDeviceId() {
    const id = readDeviceIdSync();
    if (id) return id;
    let current = {};
    try { current = JSON.parse(fs.readFileSync(data.file(settings.FILE), "utf8")); } catch {}
    current.deviceId = crypto.randomUUID();
    fs.writeFileSync(data.file(settings.FILE), JSON.stringify(current, null, 2));
    return current.deviceId;
}

const RESERVED_USERNAME_SUFFIXES = ["_adm", "_root", "_admin", "_administrator"];

function hasReservedAdminSuffix(username) {
    const lower = username.toLowerCase();
    return RESERVED_USERNAME_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

// The signed-in session ({ username, token }), or null.
function currentSession() {
    const s = readSessionFile();
    return s && typeof s.username === "string" && typeof s.token === "string" ? s : null;
}

module.exports = {
    SESSION_TOKEN_MIN_SCHEMA, SERVER_SIDE_EMAIL_MIN_SCHEMA, DEVICE_BOUND_PASSWORD_MIN_SCHEMA,
    getBackendSchemaVersion, readSessionFile, writeSessionFile, deleteSessionFile,
    createServerSession, revokeServerSession, readDeviceIdSync, ensureDeviceId,
    hasReservedAdminSuffix, currentSession, onSignedIn
};

}
} };
__defs[38] = { file: "/app/engine/usage.js", deps: {"electron":1,"crypto":9,"../services/supabase":11,"./core/settings":26}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// The opt-in usage count (supabase/migrations/..._usage_pings.sql).
// Only with a yes in Settings: once a week, "a PC opened Riftgate" (a random
// id made here, the version, win/mac). Nothing about the person, nothing else.
"use strict";
const { app } = require("electron");
const crypto = require("crypto");
const { callAdminRpc } = require("../services/supabase");
const settings = require("./core/settings");

// the Monday of this week, as YYYY-MM-DD
function week(d = new Date()) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7));
    return m.toISOString().slice(0, 10);
}

async function ping() {
    const s = settings.read();
    if (s.usageStats !== true) return;
    const w = week();
    if (s.usageLastWeek === w) return;
    const id = /^[0-9a-f]{32}$/.test(s.usageId || "") ? s.usageId : crypto.randomBytes(16).toString("hex");
    const r = await callAdminRpc("r2_usage_ping", { p_install: id, p_version: String(app.getVersion()).slice(0, 20), p_platform: process.platform === "darwin" ? "mac" : process.platform === "win32" ? "win" : "linux" });
    if (r && r.success && r.result === true) settings.update({ usageId: id, usageLastWeek: w });
}

function register(ipcMain) {
    setTimeout(() => ping().catch(() => {}), 2 * 60 * 1000);
    setInterval(() => ping().catch(() => {}), 6 * 3600e3);
    ipcMain.handle("r2-usage-ping-now", async () => { await ping().catch(() => {}); return true; });
    ipcMain.handle("r2-usage-weekly", async (event, { username, password } = {}) => {
        if (typeof username !== "string" || typeof password !== "string") return { success: false, error: "Sign in as an admin." };
        return callAdminRpc("r2_usage_weekly", { input_username: username, input_password: password });
    });
}

module.exports = { register, week };

}
} };
__defs[39] = { file: "/app/engine/store-links.js", deps: {"electron":1,"https":7}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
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

}
} };
__defs[40] = { file: "/app/engine/achievements.js", deps: {"electron":1,"fs":4,"path":3,"../services/http":16,"./core/data":27,"./core/settings":26,"./core/window":15,"./providers":13}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Steam achievements: each game's list (names, descriptions, icons, which are
// hidden), which ones you've unlocked and when, and how rare each one is
// among all Steam players.
//
// Where it comes from: Steam's Web API. Your unlocks and the game's list go
// through Riftgate's media proxy (they need Steam's key); how rare each one
// is comes straight from Steam (no key needed). It needs your SteamID64 in
// Settings and your Steam profile's "Game details" set to Public, the same
// as Steam playtime.
//
// What's kept (in the data folder, achievements/<appid>.json):
//   the game's list for 30 days, rarity for a week, your unlocks for an
//   hour. When Steam doesn't answer, the saved copy is shown (and says so).
// A summary of every game (achievements-summary.json) feeds the Journal's
// Trophy room, Nexus and the cards. It's refreshed in the background for
// the games you've played since the last look (Steam playtime changed),
// a few minutes after start and every six hours.
//
// Needs from other sections (given by main.js): steamApi(path, query), a
// request to Steam through the media proxy.
"use strict";
const { app } = require("electron");
const fs = require("fs");
const path = require("path");
const { httpsGetJsonPlain } = require("../services/http");
const data = require("./core/data");
const settings = require("./core/settings");
const windowRef = require("./core/window");
const providers = require("./providers");

const HOUR = 3600e3, DAY = 24 * HOUR;
const SCHEMA_TTL = 30 * DAY, RARITY_TTL = 7 * DAY, UNLOCKS_TTL = HOUR;
const SWEEP_EVERY = 6 * HOUR, SWEEP_MAX = 30, RECHECK_UNCHANGED = 7 * DAY;

const dir = () => data.file("achievements");
const gameFile = (appid) => path.join(dir(), `${appid}.json`);
const summaryFile = () => data.file("achievements-summary.json");
const validAppId = (v) => (/^\d{1,10}$/.test(String(v)) ? String(v) : null);

// Achievement icons: Steam's Web API still hands out links on its old image
// hosts (steamcdn-a.akamaihd.net and friends), where newer icons were never
// put, so some show as broken pictures. Every icon lives on the current one.
function steamIcon(u) {
    const m = /\/(?:steamcommunity\/public\/images|community_assets\/images)\/apps\/(\d+)\/([0-9a-f]{40}\.(?:jpg|jpeg|png|gif))$/i.exec(String(u || ""));
    return m ? `https://shared.fastly.steamstatic.com/community_assets/images/apps/${m[1]}/${m[2]}` : (u || null);
}

// Why there's nothing to show, in words the interface can act on
class Unavailable extends Error { constructor(state, message) { super(message || state); this.state = state; } }

function steamId() {
    const id = String(settings.read().steamId64 || "").trim();
    return /^\d{17}$/.test(id) ? id : null;
}

// Steam's own words for a profile it won't show, or a game without achievements
function classify(err) {
    const body = err && err.body && (err.body.playerstats || err.body);
    const msg = String((body && body.error) || (err && err.message) || "");
    if (/not public|private/i.test(msg) || (err && err.statusCode === 403 && /playerstats/i.test(JSON.stringify(err.body || {})))) return "private";
    if (/no stats|no achievements|not found/i.test(msg)) return "none";
    if (/allowlist/i.test(msg)) return "server-update";
    return null;
}

// Steam's language for names and descriptions: Riftgate's own (Settings → Language)
function steamLang() {
    const choice = settings.read().language;
    let sys = "en";
    try { sys = String(app.getLocale() || "en"); } catch (e) { /* no app (tests) */ }
    const id = !choice || choice === "auto" ? sys.slice(0, 2).toLowerCase() : choice;
    return id === "pt" ? (/^pt-br/i.test(sys) ? "brazilian" : "portuguese") : "english";
}

function register(ipcMain, { steamApi }) {
    const readGame = (appid) => data.readJson(gameFile(appid), {}) || {};
    const saveGame = (appid, g) => {
        try { fs.mkdirSync(dir(), { recursive: true }); } catch (e) { /* exists */ }
        data.writeJson(gameFile(appid), g);
    };

    // The game's achievements: names, descriptions, icons, hidden or not
    async function schemaOf(appid, g) {
        const lang = steamLang();
        if (g.schema && Date.now() - g.schema.at < SCHEMA_TTL && (g.schema.lang || "english") === lang) return g.schema;
        try {
            const r = await steamApi("/ISteamUserStats/GetSchemaForGame/v2/", { appid, l: lang });
            const game = (r && r.game) || {};
            const list = ((game.availableGameStats || {}).achievements || []).map((a) => ({
                id: String(a.name), name: String(a.displayName || a.name), desc: String(a.description || ""),
                icon: steamIcon(a.icon), iconGray: steamIcon(a.icongray), hidden: Number(a.hidden) === 1
            }));
            g.schema = { at: Date.now(), lang, name: game.gameName || null, list };
            return g.schema;
        } catch (err) {
            const state = classify(err);
            if (state === "server-update") throw new Unavailable(state);
            if (g.schema) { providers.servedSaved(g.schema.at); return g.schema; }
            throw state ? new Unavailable(state) : err;
        }
    }

    // How many players have each one (public, no key)
    async function rarityOf(appid, g) {
        if (g.rarity && Date.now() - g.rarity.at < RARITY_TTL) return g.rarity;
        try {
            const r = await httpsGetJsonPlain(`https://api.steampowered.com/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v0002/?gameid=${appid}&format=json`, 10000);
            const map = {};
            for (const a of ((r && r.achievementpercentages) || {}).achievements || []) {
                const p = Number(a.percent);
                if (a.name && Number.isFinite(p)) map[a.name] = Math.round(p * 10) / 10;
            }
            g.rarity = { at: Date.now(), map };
            return g.rarity;
        } catch (err) {
            // rarity is a bonus: without it the list still shows
            if (g.rarity) { providers.servedSaved(g.rarity.at); return g.rarity; }
            return { at: 0, map: {} };
        }
    }

    // Which ones you have, and when (unix seconds; 1 = unlocked, date unknown)
    async function unlocksOf(appid, g, fresh) {
        const id = steamId();
        if (!id) throw new Unavailable("no-steamid");
        if (!fresh && g.unlocks && g.unlocks.steamId === id && Date.now() - g.unlocks.at < UNLOCKS_TTL) return g.unlocks;
        try {
            // with a language, Steam also says what each one is for, the secret ones you've earned included
            const r = await steamApi("/ISteamUserStats/GetPlayerAchievements/v0001/", { steamid: id, appid, l: steamLang() });
            const ps = (r && r.playerstats) || {};
            if (ps.success === false) throw Object.assign(new Error(ps.error || "Steam said no"), { body: r });
            const map = {}, desc = {};
            for (const a of ps.achievements || []) {
                if (Number(a.achieved) === 1) map[a.apiname] = Number(a.unlocktime) || 1;
                if (a.description && Number(a.achieved) === 1) desc[a.apiname] = String(a.description).slice(0, 400);
            }
            g.unlocks = { at: Date.now(), steamId: id, map, desc };
            return g.unlocks;
        } catch (err) {
            const state = classify(err);
            if (state) throw new Unavailable(state);
            if (g.unlocks && g.unlocks.steamId === id) { providers.servedSaved(g.unlocks.at); return g.unlocks; }
            throw err;
        }
    }

    // One game, put together: every achievement with yours and its rarity
    async function game(appid, { fresh = false } = {}) {
        const g = readGame(appid);
        const schema = await schemaOf(appid, g);
        if (!schema.list.length) { saveGame(appid, g); noteSummary(appid, { name: schema.name, total: 0 }); return { state: "none", appid }; }
        const [unlocks, rarity] = await Promise.all([unlocksOf(appid, g, fresh), rarityOf(appid, g)]);
        saveGame(appid, g);
        const items = schema.list.map((a) => {
            const t = unlocks.map[a.id];
            const desc = a.desc || (unlocks.desc && unlocks.desc[a.id]) || "";
            return { ...a, desc, icon: steamIcon(a.icon), iconGray: steamIcon(a.iconGray), achieved: !!t, unlockedAt: t > 1 ? t * 1000 : null, percent: typeof rarity.map[a.id] === "number" ? rarity.map[a.id] : null };
        });
        const out = { state: "ok", appid, name: schema.name, total: items.length, unlocked: items.filter((a) => a.achieved).length, items, updatedAt: unlocks.at };
        noteSummary(appid, out);
        return out;
    }

    // ---- the summary across games ---------------------------------------------
    const readSummary = () => data.readJson(summaryFile(), { games: {} }) || { games: {} };
    function noteSummary(appid, r) {
        const s = readSummary();
        const before = s.games[appid] || {};
        const minutes = (settings.read().steamPlaytimes || {})[appid];
        if (!r.total) { s.games[appid] = { name: r.name || before.name || null, total: 0, at: Date.now(), playtimeAt: minutes ?? null }; data.writeJson(summaryFile(), s); return 0; }
        const got = r.items.filter((a) => a.achieved);
        const rarest = got.filter((a) => a.percent !== null).sort((a, b) => a.percent - b.percent)[0] || null;
        const recent = got.filter((a) => a.unlockedAt).sort((a, b) => b.unlockedAt - a.unlockedAt).slice(0, 6)
            .map((a) => ({ id: a.id, name: a.name, desc: a.desc || "", icon: a.icon, at: a.unlockedAt, percent: a.percent }));
        s.games[appid] = {
            name: r.name || before.name || null, total: r.total, unlocked: got.length,
            lastUnlockAt: recent[0] ? recent[0].at : before.lastUnlockAt || null,
            rarest: rarest ? { id: rarest.id, name: rarest.name, desc: rarest.desc || "", icon: rarest.icon, percent: rarest.percent } : null,
            recent, at: Date.now(), playtimeAt: minutes ?? null
        };
        delete s.state;
        data.writeJson(summaryFile(), s);
        return Math.max(0, got.length - (before.unlocked || 0));
    }

    function summary() {
        const s = readSummary();
        const recent = [];
        for (const [appid, g] of Object.entries(s.games)) {
            if (g.rarest) g.rarest.icon = steamIcon(g.rarest.icon); // saved before icons moved host
            // what each one is for: summaries saved before descriptions were kept read them from the game's own file
            if ((g.recent || []).some((a) => a.desc === undefined) || (g.rarest && g.rarest.desc === undefined)) {
                const saved = readGame(appid);
                const descOf = (id) => ((saved.schema && saved.schema.list) || []).find((x) => x.id === id)?.desc || (saved.unlocks && saved.unlocks.desc && saved.unlocks.desc[id]) || "";
                for (const a of g.recent || []) if (a.desc === undefined) a.desc = descOf(a.id);
                if (g.rarest && g.rarest.desc === undefined) g.rarest.desc = descOf(g.rarest.id);
            }
            for (const a of g.recent || []) recent.push({ ...a, icon: steamIcon(a.icon), appid, game: g.name });
        }
        recent.sort((a, b) => b.at - a.at);
        return { steamId: !!steamId(), state: s.state || null, games: s.games, recent: recent.slice(0, 40), sweptAt: s.sweptAt || null };
    }

    // ---- the background look at games you've played -------------------------------
    // force: look again at every game you've played (after you change your
    // Steam privacy, say), not only the ones whose playtime changed
    let sweeping = null;
    function sweep({ force = false } = {}) {
        if (sweeping) return sweeping;
        sweeping = (async () => {
            if (!steamId()) return summary();
            const minutes = settings.read().steamPlaytimes || {};
            const s = readSummary();
            const due = Object.entries(minutes)
                .filter(([appid, m]) => validAppId(appid) && m > 0)
                .filter(([appid, m]) => { const g = s.games[appid]; return force || !g || g.playtimeAt !== m || Date.now() - (g.at || 0) > RECHECK_UNCHANGED; })
                .sort((a, b) => b[1] - a[1])
                .slice(0, SWEEP_MAX);
            let fresh = 0, i = 0, stop = false;
            const worker = async () => {
                while (!stop && i < due.length) {
                    const [appid] = due[i++];
                    try {
                        const before = (readSummary().games[appid] || {}).unlocked || 0;
                        const r = await game(appid, { fresh: true }); // played since: ask Steam, not the saved copy
                        if (r.state === "ok") fresh += Math.max(0, r.unlocked - before);
                    } catch (err) {
                        if (err.state === "private" || err.state === "server-update") {
                            stop = true;
                            const now = readSummary(); now.state = err.state; data.writeJson(summaryFile(), now);
                        } else if (err.state === "none") noteSummary(appid, { total: 0 });
                    }
                }
            };
            await Promise.all([worker(), worker(), worker()]);
            const done = readSummary(); done.sweptAt = Date.now();
            if (!stop && force) delete done.state; // Steam answered: whatever stopped it before is gone
            data.writeJson(summaryFile(), done);
            if (fresh > 0) windowRef.send("r2-achievements-changed", { unlocked: fresh });
            return summary();
        })().finally(() => { sweeping = null; });
        return sweeping;
    }
    setTimeout(() => sweep().catch(() => {}), 3 * 60 * 1000);
    setInterval(() => sweep().catch(() => {}), SWEEP_EVERY);

    ipcMain.handle("r2-achievements-game", async (event, appid, opts = {}) => {
        const id = validAppId(appid);
        if (!id) return { state: "none" };
        try { return await game(id, { fresh: !!(opts && opts.fresh) }); }
        catch (err) {
            if (err instanceof Unavailable) return { state: err.state, appid: id };
            console.error(`[achievements] ${id}:`, err.message || err);
            return { state: "error", appid: id };
        }
    });
    ipcMain.handle("r2-achievements-summary", async () => summary());
    ipcMain.handle("r2-achievements-sweep", async (event, opts = {}) => sweep({ force: !!(opts && opts.force) }).catch(() => summary()));
}

module.exports = { register, classify, steamIcon };

}
} };
__defs[41] = { file: "/app/engine/content.js", deps: {"../services/http":16,"../services/anilist":42,"./core/data":27,"./providers":13}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// More to discover, from three public sources that need no key:
//   Steam news   the latest announcements and patch notes of a Steam game
//                (its developers' own posts, not press articles)
//   Jikan        this season's anime, from MyAnimeList, with when each new
//                episode airs
//   LibriVox     free public-domain audiobooks, read by volunteers
//
// What's kept (in the data folder): each game's news for 6 hours, the season
// for 12 hours, the audiobooks for a day. When a source doesn't answer, the
// saved copy is shown (and says so). Nothing is fetched for a row you've hidden:
// the interface only asks when a row is on screen.
"use strict";
const { httpsGetJsonPlain } = require("../services/http");
const anilist = require("../services/anilist");
const data = require("./core/data");
const providers = require("./providers");

const HOUR = 3600e3;
const NEWS_FILE = "cache-steam-news.json", NEWS_TTL = 6 * HOUR, NEWS_GAMES_MAX = 10, NEWS_DAYS = 30;
const ANIME_FILE = "cache-anime-season.json", ANIME_TTL = 12 * HOUR;
const BOOKS_FILE = "cache-audiobooks.json", BOOKS_TTL = 24 * HOUR;

const validAppId = (v) => (/^\d{1,10}$/.test(String(v)) ? String(v) : null);

// Steam posts are BBCode and HTML; a card wants a sentence of plain text
function plain(s, max = 260) {
    const t = String(s || "")
        .replace(/\{STEAM_CLAN_IMAGE\}[^\s"]*/g, " ")
        .replace(/\[(img|video|previewyoutube)[^\]]*\][\s\S]*?\[\/\1\]/gi, " ")
        .replace(/\[\/?[a-z0-9*]+(=[^\]]*)?\]/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/https?:\/\/\S+/g, " ")
        .replace(/\s+/g, " ").trim();
    return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : t;
}

// A list kept on disk: fresh enough -> as is; otherwise ask, and on a failure
// fall back to the saved copy
async function kept(file, key, ttl, fetcher) {
    const all = data.loadCache(file) || {};
    const saved = all[key];
    if (saved && Date.now() - (saved.at || 0) < ttl) return saved.value;
    try {
        const value = await fetcher();
        const now = data.loadCache(file) || {};
        now[key] = { at: Date.now(), value };
        data.saveCache(file, now);
        return value;
    } catch (err) {
        if (saved) { providers.servedSaved(saved.at); return saved.value; }
        throw err;
    }
}

// ---- Steam news ----------------------------------------------------------------
async function steamNews(appid) {
    return kept(NEWS_FILE, appid, NEWS_TTL, async () => {
        const r = await httpsGetJsonPlain(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appid}&count=6&maxlength=600&feeds=steam_community_announcements&format=json`, 12000);
        return (((r && r.appnews) || {}).newsitems || []).map((n) => ({
            id: String(n.gid), title: String(n.title || "").trim(), url: n.url || null,
            at: (Number(n.date) || 0) * 1000, text: plain(n.contents),
            patch: Array.isArray(n.tags) && n.tags.some((t) => /patchnotes/i.test(t))
        })).filter((n) => n.title && n.url && /^https:\/\//i.test(n.url));
    });
}

// ---- This season's anime (AniList first, Jikan / MyAnimeList as backup) --------------
// AniList answers quickly and reliably; Jikan, an unofficial MyAnimeList
// service, is often slow, so it's only asked when AniList can't answer.
const JST_DAYS = { Mondays: 1, Tuesdays: 2, Wednesdays: 3, Thursdays: 4, Fridays: 5, Saturdays: 6, Sundays: 0 };
async function animeSeason() {
    return kept(ANIME_FILE, "now", ANIME_TTL, async () => {
        try {
            const shows = await anilist.seasonNow();
            const seen = new Set();
            return shows.filter((a) => !seen.has(a.malId) && seen.add(a.malId)).sort((x, y) => y.members - x.members);
        } catch (err) {
            console.warn("[anime] AniList didn't answer, trying Jikan:", err.message || err);
        }
        const out = [];
        for (let page = 1; page <= 2; page++) {
            const r = await httpsGetJsonPlain(`https://api.jikan.moe/v4/seasons/now?sfw=true&limit=25&page=${page}`, 15000);
            for (const a of (r && r.data) || []) {
                if (!a || a.type === "Music" || a.type === "PV" || a.type === "CM") continue;
                const b = a.broadcast || {};
                out.push({
                    malId: a.mal_id, url: a.url || null,
                    title: a.title_english || a.title || "", titleJa: a.title || "",
                    image: (a.images && a.images.webp && a.images.webp.large_image_url) || (a.images && a.images.jpg && a.images.jpg.large_image_url) || null,
                    synopsis: String(a.synopsis || "").replace(/\s*\[Written by MAL Rewrite\]\s*$/i, "").trim(),
                    score: typeof a.score === "number" ? a.score : null, members: a.members || 0,
                    episodes: a.episodes || null, airing: !!a.airing, type: a.type || null,
                    // when a new episode airs, in Japan time (the interface shows it in yours)
                    broadcast: b.day in JST_DAYS && /^\d{2}:\d{2}$/.test(b.time || "") ? { day: JST_DAYS[b.day], time: b.time } : null,
                    genres: (a.genres || []).map((g) => g.name).filter(Boolean),
                    studios: (a.studios || []).map((s) => s.name).filter(Boolean),
                    trailer: (a.trailer && a.trailer.youtube_id) || null,
                    source: "MyAnimeList"
                });
            }
            if (!(r && r.pagination && r.pagination.has_next_page)) break;
            await new Promise((res) => setTimeout(res, 450)); // Jikan: no more than 3 requests a second
        }
        const seen = new Set();
        return out.filter((a) => a.title && !seen.has(a.malId) && seen.add(a.malId)).sort((x, y) => y.members - x.members);
    });
}

// ---- Free audiobooks (LibriVox) --------------------------------------------------
async function audiobooks() {
    return kept(BOOKS_FILE, "latest", BOOKS_TTL, async () => {
        const r = await httpsGetJsonPlain("https://librivox.org/api/feed/audiobooks/?format=json&extended=1&coverart=1&limit=120&sort_order=desc", 25000);
        return ((r && r.books) || [])
            .filter((b) => b && b.title && /^english$/i.test(b.language || "") && Number(b.totaltimesecs) > 0 && b.url_librivox)
            .map((b) => ({
                id: String(b.id), title: plain(b.title, 140),
                author: (b.authors || []).map((a) => [a.first_name, a.last_name].filter(Boolean).join(" ").trim()).filter(Boolean).join(", "),
                description: plain(b.description, 700),
                cover: b.coverart_jpg || b.coverart_thumbnail || null,
                url: b.url_librivox, totalTime: b.totaltime || null, seconds: Number(b.totaltimesecs) || 0,
                year: /^\d{3,4}$/.test(String(b.copyright_year || "")) ? String(b.copyright_year) : null,
                genres: (b.genres || []).map((g) => g.name).filter(Boolean)
            }))
            .slice(0, 60);
    });
}

function register(ipcMain) {
    ipcMain.handle("r2-steam-news", async (event, appid) => {
        const id = validAppId(appid);
        return id ? steamNews(id) : [];
    });
    // the newest post of each game you've played lately (the newest first)
    ipcMain.handle("r2-steam-news-recent", async (event, appids) => {
        const ids = [...new Set((Array.isArray(appids) ? appids : []).map(validAppId).filter(Boolean))].slice(0, NEWS_GAMES_MAX);
        const since = Date.now() - NEWS_DAYS * 24 * HOUR;
        const all = await Promise.all(ids.map((id) => steamNews(id).then((l) => ({ id, l }), () => ({ id, l: [] }))));
        return all.map(({ id, l }) => { const n = l.find((x) => x.at >= since); return n ? { ...n, appid: id } : null; })
            .filter(Boolean).sort((a, b) => b.at - a.at);
    });
    ipcMain.handle("r2-anime-season", async () => animeSeason());
    ipcMain.handle("r2-audiobooks", async () => audiobooks());
}

module.exports = { register, plain };

}
} };
__defs[42] = { file: "/app/services/anilist.js", deps: {"./http":16}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// This season's anime from AniList (graphql.anilist.co): free, no key, and
// quick. Answers in the same shape the Jikan (MyAnimeList) list used, so
// engine/content.js can use either; MyAnimeList links are kept whenever
// AniList knows the show's MyAnimeList number.
"use strict";
const { httpsPostJsonRaw } = require("./http");

const QUERY = `query ($season: MediaSeason, $year: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    media(season: $season, seasonYear: $year, type: ANIME, isAdult: false, sort: POPULARITY_DESC) {
      id idMal title { romaji english native } coverImage { extraLarge large }
      description(asHtml: false) averageScore popularity episodes status format genres siteUrl
      trailer { id site } studios(isMain: true) { nodes { name } } nextAiringEpisode { airingAt }
    }
  }
}`;

const TYPE = { TV: "TV", TV_SHORT: "TV", MOVIE: "Movie", SPECIAL: "Special", OVA: "OVA", ONA: "ONA", MUSIC: "Music" };

// the season a date falls in, as AniList names it
function seasonOf(d = new Date()) {
    const m = d.getUTCMonth();
    return { season: m < 3 ? "WINTER" : m < 6 ? "SPRING" : m < 9 ? "SUMMER" : "FALL", year: d.getUTCFullYear() };
}

const stripTags = (s) => { let prev; do { prev = s; s = s.replace(/<[^>]*>/g, ""); } while (s !== prev); return s.replace(/</g, ""); };
const plain = (s) => stripTags(String(s || "").replace(/<br\s*\/?>/gi, "\n"))
    .replace(/&quot;/g, "\"").replace(/&#039;/g, "'").replace(/&amp;/g, "&").replace(/\s*\(Source:[^)]*\)\s*$/i, "").replace(/\n{3,}/g, "\n\n").trim();

// when the next episode airs, as a day and time in Japan (what the Jikan list gave)
function broadcastOf(next) {
    if (!next || !Number.isFinite(next.airingAt)) return null;
    const jst = new Date((next.airingAt + 9 * 3600) * 1000);
    return { day: jst.getUTCDay(), time: `${String(jst.getUTCHours()).padStart(2, "0")}:${String(jst.getUTCMinutes()).padStart(2, "0")}` };
}

function mapShow(a) {
    const type = TYPE[a.format] || null;
    if (!a || type === "Music") return null;
    const title = (a.title && (a.title.english || a.title.romaji)) || "";
    if (!title) return null;
    return {
        malId: a.idMal || `anilist-${a.id}`, url: a.idMal ? `https://myanimelist.net/anime/${a.idMal}` : (a.siteUrl || null),
        title, titleJa: (a.title && (a.title.romaji || a.title.native)) || "",
        image: (a.coverImage && (a.coverImage.extraLarge || a.coverImage.large)) || null,
        synopsis: plain(a.description).slice(0, 2000),
        score: typeof a.averageScore === "number" ? Math.round(a.averageScore) / 10 : null,
        members: a.popularity || 0,
        episodes: a.episodes || null, airing: a.status === "RELEASING", type,
        broadcast: broadcastOf(a.nextAiringEpisode),
        genres: (a.genres || []).filter(Boolean),
        studios: ((a.studios && a.studios.nodes) || []).map((s) => s.name).filter(Boolean),
        trailer: a.trailer && a.trailer.site === "youtube" && /^[\w-]{6,20}$/.test(a.trailer.id || "") ? a.trailer.id : null,
        source: "AniList"
    };
}

async function seasonNow(now = new Date(), pages = 2) {
    const { season, year } = seasonOf(now);
    const out = [];
    for (let page = 1; page <= pages; page++) {
        const r = await httpsPostJsonRaw("https://graphql.anilist.co", { query: QUERY, variables: { season, year, page } }, 15000);
        if (r.statusCode < 200 || r.statusCode >= 300) throw new Error(`HTTP ${r.statusCode}`);
        const j = JSON.parse(r.body || "{}");
        if (j.errors && j.errors.length) throw new Error(String(j.errors[0].message || "AniList error"));
        const p = j.data && j.data.Page;
        for (const a of (p && p.media) || []) { const m = mapShow(a); if (m) out.push(m); }
        if (!(p && p.pageInfo && p.pageInfo.hasNextPage)) break;
    }
    if (!out.length) throw new Error("AniList answered with no shows");
    return out;
}

module.exports = { seasonNow, seasonOf, mapShow, broadcastOf };

}
} };
__defs[43] = { file: "/app/engine/game-saves.js", deps: {"electron":1,"fs":4,"os":44,"path":3,"https":7,"zlib":45,"../services/save-manifest":46,"./core/data":27,"./providers":13}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Your games' save files, found with the Ludusavi manifest (where thousands
// of games keep their saves; services/save-manifest.js reads it) so backups
// can carry them and put them back. The manifest is downloaded when it's
// first needed and at most once a week after that (only if it changed), and
// kept compressed in the data folder. Only games in your Library are looked
// for; registry saves aren't copied.
//
// In a backup, a save file lives at saves/<game>/<where>/<path>, where
// <where> is the kind of folder it came from (home, winAppData, base = the
// game's install folder…), so it can go back to the same kind of folder on
// another PC.
"use strict";
const { app } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");
const zlib = require("zlib");
const sm = require("../services/save-manifest");
const data = require("./core/data");
const providers = require("./providers");

const URL = "https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/master/data/manifest.yaml";
const MANIFEST = () => data.file("cache-save-manifest.yaml.gz");
const META = "cache-save-manifest.json";
const FOUND = "cache-game-saves.json";
const WEEK = 7 * 86400e3;
const GAME_MAX = 300 * 1024 ** 2, ALL_MAX = 2 * 1024 ** 3, FILES_MAX = 20000;

// ---- The manifest ------------------------------------------------------------------------------
function download(etag) {
    return new Promise((resolve, reject) => {
        const req = https.get(URL, { headers: { "User-Agent": "RiftgateApp/1.0", "Accept-Encoding": "gzip", ...(etag ? { "If-None-Match": etag } : {}) } }, (res) => {
            if (res.statusCode === 304) { res.resume(); return resolve({ same: true }); }
            if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
            const chunks = [];
            const body = res.headers["content-encoding"] === "gzip" ? res.pipe(zlib.createGunzip()) : res;
            body.on("data", (c) => chunks.push(c));
            body.on("end", () => resolve({ text: Buffer.concat(chunks).toString("utf8"), etag: res.headers.etag || null }));
            body.on("error", reject);
        });
        req.on("error", reject);
        req.setTimeout(120000, () => req.destroy(new Error("Request timed out")));
    });
}

let idxP = null, releaseTimer = null;
async function manifest({ fresh = false } = {}) {
    if (idxP && !fresh) return idxP;
    idxP = (async () => {
        const meta = data.loadCache(META) || {};
        const have = fs.existsSync(MANIFEST());
        let text = null;
        if (!have || fresh || Date.now() - (meta.at || 0) > WEEK) {
            try {
                const r = await download(have ? meta.etag : null);
                if (r.text) { fs.writeFileSync(MANIFEST(), zlib.gzipSync(r.text)); text = r.text; }
                data.saveCache(META, { at: Date.now(), etag: r.etag || meta.etag || null });
            } catch (err) {
                if (!have) throw new Error("The list of where games keep their saves couldn't be downloaded. Check your connection.");
                providers.servedSaved(meta.at);
            }
        }
        if (!text) text = zlib.gunzipSync(fs.readFileSync(MANIFEST())).toString("utf8");
        return sm.index(text);
    })().catch((err) => { idxP = null; throw err; });
    return idxP;
}

// ---- This PC's folders -------------------------------------------------------------------------
function steamLibraries() {
    const roots = ["C:\\Program Files (x86)\\Steam", "C:\\Program Files\\Steam", path.join(process.env.ProgramFiles || "", "Steam")].filter((p, i, a) => p && a.indexOf(p) === i && fs.existsSync(p));
    const libs = new Set(roots.map((r) => path.join(r, "steamapps")));
    for (const r of roots) {
        try {
            const vdf = fs.readFileSync(path.join(r, "steamapps", "libraryfolders.vdf"), "utf8");
            for (const m of vdf.matchAll(/"path"\s*"([^"]*)"/gi)) libs.add(path.join(m[1].replace(/\\\\/g, "\\"), "steamapps"));
        } catch (e) { /* no library list */ }
    }
    return { roots, libs: [...libs].filter((l) => fs.existsSync(l)) };
}
// Where a Steam game is installed, from its appmanifest
function steamInstall(libs, appid) {
    for (const lib of libs) {
        try {
            const acf = fs.readFileSync(path.join(lib, `appmanifest_${appid}.acf`), "utf8");
            const m = /"installdir"\s*"([^"]*)"/i.exec(acf);
            if (m) { const dir = path.join(lib, "common", m[1]); if (fs.existsSync(dir)) return dir; }
        } catch (e) { /* not in this library */ }
    }
    return null;
}

const userDirs = () => ({
    home: [os.homedir()],
    winAppData: [process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming")],
    winLocalAppData: [process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")],
    winDocuments: [app.getPath("documents")],
    winProgramData: [process.env.ProgramData || "C:\\ProgramData"],
    winDir: [process.env.windir || "C:\\Windows"],
    winPublic: [process.env.PUBLIC || "C:\\Users\\Public"]
});

const steamIdOf = (g) => {
    const m = /^steam:\/\/(?:rungameid|run)\/(\d+)/i.exec(g.path || "");
    if (m) return m[1];
    // a Steam desktop shortcut (.url) dropped on Riftgate
    if (/\.url$/i.test(g.path || "")) { try { const u = /^\s*URL\s*=\s*steam:\/\/(?:rungameid|run)\/(\d+)/im.exec(fs.readFileSync(g.path, "utf8")); return u ? u[1] : null; } catch (e) { return null; } }
    return null;
};

// The folders a game's patterns can start from on this PC
function placesFor(g, e, steam) {
    const out = { ...userDirs(), base: [], root: steam.roots };
    const dirs = Object.keys((e && e.installDir) || {});
    const id = steamIdOf(g) || (e && e.steam && e.steam.id && String(e.steam.id));
    const fromSteam = id ? steamInstall(steam.libs, id) : null;
    if (fromSteam) out.base.push(fromSteam);
    if (g.path && !/^[a-z]+:\/\//i.test(g.path)) {
        const parts = g.path.split(/[\\/]/);
        // the folder in the game's path named like its install folder, else the folder its program is in
        const at = parts.findIndex((p) => dirs.some((d) => sm.key(d) === sm.key(p)));
        out.base.push(at > 0 ? parts.slice(0, at + 1).join(path.sep) : parts.slice(0, -1).join(path.sep));
    }
    out.base = out.base.filter((b, i, a) => b && a.indexOf(b) === i && fs.existsSync(b));
    return { places: out, installDir: (fromSteam && path.basename(fromSteam)) || dirs[0] || null };
}

// ---- Finding the files -------------------------------------------------------------------------
function walkFiles(dir, prefix, out, cap) {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const d of list) {
        if (out.length >= cap) return;
        const p = path.join(dir, d.name), r = prefix ? `${prefix}/${d.name}` : d.name;
        if (d.isDirectory()) walkFiles(p, r, out, cap);
        else if (d.isFile()) out.push({ abs: p, rest: r });
    }
}
// One pattern from one starting folder -> [{ abs, rest }] (rest: the path below the starting folder)
function expand(start, segs, cap) {
    let cur = [{ dir: start, rest: "" }];
    for (let i = 0; i < segs.length && cur.length; i++) {
        const seg = segs[i], next = [];
        for (const c of cur) {
            if (seg === "**") {
                const stack = [[c, 0]];
                while (stack.length && next.length < 2000) {
                    const [x, depth] = stack.pop(); next.push(x);
                    if (depth >= 6) continue;
                    let list = []; try { list = fs.readdirSync(x.dir, { withFileTypes: true }); } catch (e) { continue; }
                    for (const d of list) if (d.isDirectory()) stack.push([{ dir: path.join(x.dir, d.name), rest: x.rest ? `${x.rest}/${d.name}` : d.name }, depth + 1]);
                }
            } else if (sm.wild(seg)) {
                const re = sm.segmentRe(seg);
                let list = []; try { list = fs.readdirSync(c.dir); } catch (e) { continue; }
                for (const n of list) if (re.test(n)) next.push({ dir: path.join(c.dir, n), rest: c.rest ? `${c.rest}/${n}` : n });
            } else {
                const p = path.join(c.dir, seg);
                if (fs.existsSync(p)) next.push({ dir: p, rest: c.rest ? `${c.rest}/${seg}` : seg });
            }
        }
        cur = next;
    }
    const files = [];
    for (const c of cur) {
        let st; try { st = fs.statSync(c.dir); } catch (e) { continue; }
        if (st.isFile()) files.push({ abs: c.dir, rest: c.rest });
        else if (st.isDirectory()) walkFiles(c.dir, c.rest, files, cap);
        if (files.length >= cap) break;
    }
    return files;
}

const slug = (s) => sm.key(s).replace(/ /g, "-").slice(0, 60) || "game";
const library = () => (data.readJson(data.file("games.json"), []) || []).filter((g) => g && g.name && (g.category === "game" || g.category === "vr"));

// Every library game's save files: [{ name, slug, bytes, files: [{ abs, zip }], skipped? }]
async function collect({ fresh = false } = {}) {
    if (process.platform !== "win32" && !process.env.RIFTGATE_SAVES_ANY_OS) return [];
    const idx = await manifest({ fresh });
    const steam = steamLibraries();
    const out = [];
    let total = 0, count = 0;
    const seenSlugs = new Set();
    for (const g of library()) {
        const folders = String(g.path || "").split(/[\\/]/).slice(0, -1);
        const e = sm.find(idx, { name: g.name, steamAppId: steamIdOf(g), folders });
        if (!e) continue;
        const { places, installDir } = placesFor(g, e, steam);
        const files = [], seen = new Set();
        let bytes = 0, tooBig = false;
        for (const p of sm.windowsPatterns(e)) {
            const { root, rest } = sm.split(p.pattern, { installDir, userName: os.userInfo().username });
            for (const start of places[root] || []) {
                for (const f of expand(start, rest, FILES_MAX - count)) {
                    if (seen.has(f.abs.toLowerCase())) continue;
                    seen.add(f.abs.toLowerCase());
                    let size = 0; try { size = fs.statSync(f.abs).size; } catch (err) { continue; }
                    if (bytes + size > GAME_MAX || total + size > ALL_MAX) { tooBig = true; continue; }
                    bytes += size; total += size; count++;
                    files.push({ abs: f.abs, root, rest: f.rest, size });
                }
            }
        }
        if (!files.length) continue;
        let s = slug(g.name);
        while (seenSlugs.has(s)) s += "-2";
        seenSlugs.add(s);
        out.push({ name: g.name, slug: s, bytes, tooBig, files: files.map((f) => ({ abs: f.abs, zip: `saves/${s}/${f.root}/${f.rest}`, size: f.size })) });
    }
    data.saveCache(FOUND, { at: Date.now(), games: out.map((x) => ({ name: x.name, files: x.files.length, bytes: x.bytes, tooBig: x.tooBig })) });
    // the manifest is big: let it go a little after it's used
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => { idxP = null; }, 2 * 60 * 1000);
    if (releaseTimer.unref) releaseTimer.unref();
    return out;
}

// Where a save from a backup goes on this PC: saves/<slug>/<root>/<rest> -> absolute path, or null
function placeOnThisPc(zipPath, games) {
    const m = /^saves\/([a-z0-9-]+)\/(\w+)\/(.+)$/.exec(zipPath);
    if (!m || !sm.ROOTS.includes(m[2])) return null;
    const rest = m[3].split("/");
    if (rest.some((p) => !p || p === "." || p === "..")) return null;
    let starts;
    if (m[2] === "base" || m[2] === "root") {
        const info = games.find((x) => x.slug === m[1]);
        const g = info && library().find((x) => x.name === info.name);
        if (!g) return null;
        const steam = steamLibraries();
        const { places } = placesFor(g, null, steam);
        starts = places[m[2]];
    } else starts = userDirs()[m[2]];
    if (!starts || !starts[0]) return null;
    const dest = path.join(starts[0], ...rest);
    return path.relative(starts[0], dest).startsWith("..") ? null : dest;
}

function register(ipcMain) {
    ipcMain.handle("r2-saves-status", async () => data.loadCache(FOUND) || null);
    ipcMain.handle("r2-saves-scan", async () => {
        try {
            const found = await collect();
            return { ok: true, at: Date.now(), games: found.map((x) => ({ name: x.name, files: x.files.length, bytes: x.bytes, tooBig: x.tooBig })) };
        } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
}

module.exports = { register, collect, placeOnThisPc, expand, manifest };

}
} };
__defs[44] = { file: "/app/web/shims/os.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
"use strict";
module.exports = {
    platform: () => "web", type: () => "Web", release: () => "", arch: () => "web", hostname: () => "browser",
    homedir: () => "/home", tmpdir: () => "/tmp", EOL: "\n", endianness: () => "LE",
    cpus: () => Array.from({ length: navigator.hardwareConcurrency || 4 }, () => ({ model: "", speed: 0, times: {} })),
    totalmem: () => (navigator.deviceMemory || 8) * 1024 ** 3, freemem: () => 0, uptime: () => performance.now() / 1000,
    networkInterfaces: () => ({}), userInfo: () => ({ username: "user", homedir: "/home", shell: null, uid: -1, gid: -1 }), loadavg: () => [0, 0, 0],
    version: () => navigator.userAgent, machine: () => "web", constants: { signals: {} }
};

}
} };
__defs[45] = { file: "/app/web/shims/zlib.js", deps: {"./buffer":5,"./events":2}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Only what the web engine meets: gzip data it keeps for itself is kept as is,
// and the proxy already hands responses back unpacked.
"use strict";
const { Buffer } = require("./buffer");
const EventEmitter = require("./events");
const isGz = (b) => b && b[0] === 0x1f && b[1] === 0x8b;
function passthrough() { const s = new EventEmitter(); s.write = (c) => { s.emit("data", c); return true; }; s.end = (c) => { if (c) s.write(c); s.emit("end"); s.emit("finish"); }; s.pipe = (d) => { s.on("data", (c) => d.write(c)); s.on("end", () => d.end && d.end()); return d; }; s.on("pipe", () => {}); return s; }
module.exports = {
    gzipSync: (b) => Buffer.from(b), deflateSync: (b) => Buffer.from(b),
    gunzipSync: (b) => { if (isGz(b)) throw new Error("This compressed file can't be opened in the web version."); return Buffer.from(b); },
    inflateSync: (b) => Buffer.from(b), inflateRawSync: (b) => Buffer.from(b), unzipSync: (b) => Buffer.from(b),
    createGunzip: passthrough, createGzip: passthrough, createInflate: passthrough, createDeflate: passthrough, createUnzip: passthrough,
    constants: {}
};

}
} };
__defs[46] = { file: "/app/services/save-manifest.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate — where games keep their saves, from the Ludusavi manifest
// (github.com/mtkennerly/ludusavi-manifest, MIT; compiled from PCGamingWiki).
// Pure logic: reading the manifest, finding a game in it, and turning its
// path patterns ("<winAppData>/Studio/Game/*.sav") into real places on this
// PC. engine/game-saves.js downloads it and copies the files.


const key = (s) => String(s || "").toLowerCase().replace(/[®™©]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();

// ---- A small YAML reader, for the manifest's shapes only -----------------------------------------
// Maps, lists, "quoted" and 'quoted' strings, numbers, true/false, {} and [].
function scalar(raw) {
    const s = raw.trim();
    if (s === "{}") return {};
    if (s === "[]") return [];
    if (s.startsWith("\"")) { try { return JSON.parse(s); } catch (e) { return s.slice(1, -1); } }
    if (s.startsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if (s === "true") return true;
    if (s === "false") return false;
    if (s === "null" || s === "~") return null;
    return s;
}
// "key": value | key: value  ->  [key, rest]
function splitKey(text) {
    let k, rest;
    if (text.startsWith("\"")) {
        let i = 1;
        while (i < text.length && text[i] !== "\"") { if (text[i] === "\\") i++; i++; }
        k = JSON.parse(text.slice(0, i + 1)); rest = text.slice(i + 1);
    } else if (text.startsWith("'")) {
        let i = 1;
        while (i < text.length && !(text[i] === "'" && text[i + 1] !== "'")) { if (text[i] === "'") i++; i++; }
        k = text.slice(1, i).replace(/''/g, "'"); rest = text.slice(i + 1);
    } else {
        const c = text.indexOf(":");
        if (c < 0) return null;
        k = text.slice(0, c); rest = text.slice(c);
    }
    if (!rest.startsWith(":")) return null;
    return [k, rest.slice(1).trim()];
}
// lines: [{ indent, text }] -> value
function block(lines, start, indent) {
    if (start >= lines.length || lines[start].indent < indent) return [null, start];
    if (lines[start].text.startsWith("- ") || lines[start].text === "-") {
        const list = [];
        let i = start;
        while (i < lines.length && lines[i].indent === indent && (lines[i].text.startsWith("- ") || lines[i].text === "-")) {
            const inner = lines[i].text.slice(2);
            if (!inner.trim()) { const [v, next] = block(lines, i + 1, indent + 2); list.push(v); i = next; continue; }
            const kv = splitKey(inner);
            if (kv) {
                // "- os: windows" then more keys of the same map, two spaces further in
                const sub = [{ indent: indent + 2, text: inner }];
                let j = i + 1;
                while (j < lines.length && lines[j].indent >= indent + 2) { sub.push(lines[j]); j++; }
                list.push(block(sub, 0, indent + 2)[0]);
                i = j;
            } else { list.push(scalar(inner)); i++; }
        }
        return [list, i];
    }
    const map = {};
    let i = start;
    while (i < lines.length && lines[i].indent === indent) {
        const kv = splitKey(lines[i].text);
        if (!kv) { i++; continue; }
        const [k, rest] = kv;
        if (rest) { map[k] = scalar(rest); i++; }
        else {
            const childIndent = i + 1 < lines.length ? lines[i + 1].indent : indent;
            if (childIndent > indent || (childIndent === indent && lines[i + 1] && lines[i + 1].text.startsWith("- "))) {
                const [v, next] = block(lines, i + 1, childIndent); map[k] = v; i = next;
            } else { map[k] = null; i++; }
        }
    }
    return [map, i];
}
function parseBlock(rawLines) {
    const lines = rawLines.filter((l) => l.trim() && !l.trim().startsWith("#")).map((l) => ({ indent: l.length - l.trimStart().length, text: l.trim() }));
    return lines.length ? block(lines, 0, lines[0].indent)[0] : null;
}

// ---- The index: every game's name, Steam ids and install folders -> where its entry is ----------
function index(text) {
    const lines = text.split("\n");
    const starts = [];          // [line, name]
    const byName = new Map(), bySteam = new Map(), bySteamExtra = new Map(), byFolder = new Map(), alias = new Map(), byTight = new Map();
    let cur = -1;
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (!l || l === "---") continue;
        if (l[0] !== " ") {
            const kv = splitKey(l);
            if (!kv) continue;
            cur = starts.length;
            starts.push([i, kv[0]]);
            if (!byName.has(key(kv[0]))) byName.set(key(kv[0]), cur);
            const tight = key(kv[0]).replace(/ /g, "");
            if (!byTight.has(tight)) byTight.set(tight, cur);
            continue;
        }
        if (cur < 0) continue;
        if (l === "  steam:") { const m = /^ {4}id: (\d+)/.exec(lines[i + 1] || ""); if (m) bySteam.set(m[1], cur); }
        else if (l === "    steamExtra:") { for (let j = i + 1; /^ {6}- \d+/.test(lines[j] || ""); j++) bySteamExtra.set(lines[j].trim().slice(2), cur); }
        else if (l === "  installDir:") { for (let j = i + 1; /^ {4}\S/.test(lines[j] || ""); j++) { const kv = splitKey(lines[j].trim()); if (kv) byFolder.set(key(kv[0]), cur); } }
        else if (l.startsWith("  alias: ")) alias.set(cur, scalar(l.slice(9)));
    }
    return { lines, starts, byName, byTight, bySteam, bySteamExtra, byFolder, alias };
}
function entry(idx, n, depth = 0) {
    if (n == null || n < 0 || n >= idx.starts.length) return null;
    const [from, name] = idx.starts[n];
    const to = n + 1 < idx.starts.length ? idx.starts[n + 1][0] : idx.lines.length;
    const value = parseBlock(idx.lines.slice(from + 1, to)) || {};
    // an alias points at the game's real entry
    if (value.alias && depth < 2) { const t = idx.byName.get(key(value.alias)); if (t != null) return entry(idx, t, depth + 1); }
    return { name, ...value };
}
// A Riftgate library game -> its manifest entry, or null
// (its own name first, then its Steam id, then a folder it's installed in;
// a game's extra Steam ids only count when the names share a word)
function find(idx, { name, steamAppId, folders = [] }) {
    const id = steamAppId ? String(steamAppId) : null;
    const n = idx.byName.get(key(name));
    if (n != null) return entry(idx, n);
    if (id && idx.bySteam.has(id)) return entry(idx, idx.bySteam.get(id));
    const t = idx.byTight.get(key(name).replace(/ /g, ""));
    if (t != null) return entry(idx, t);
    if (id && idx.bySteamExtra.has(id)) {
        const e = idx.bySteamExtra.get(id);
        const words = new Set(key(name).split(" ").filter((w) => w.length > 2));
        if (key(idx.starts[e][1]).split(" ").some((w) => words.has(w))) return entry(idx, e);
    }
    for (const f of folders) { const m = idx.byFolder.get(key(f)); if (m != null) return entry(idx, m); }
    return null;
}

// ---- Paths ---------------------------------------------------------------------------------------
// The places on Windows a pattern can start from; <base> and <root> come from the game
const ROOTS = ["home", "winAppData", "winLocalAppData", "winDocuments", "winProgramData", "winDir", "winPublic", "base", "root"];
// The files patterns of an entry that apply on Windows: [{ pattern, tags }]
function windowsPatterns(e) {
    const out = [];
    for (const [pattern, spec] of Object.entries((e && e.files) || {})) {
        const when = spec && Array.isArray(spec.when) ? spec.when : null;
        if (when && !when.some((w) => !w || !w.os || w.os === "windows")) continue;
        if (/<(xdgData|xdgConfig)>/.test(pattern) || /^<home>\/(Library|\.)/.test(pattern)) continue;
        const m = /^<(\w+)>/.exec(pattern);
        if (!m || !ROOTS.includes(m[1])) continue;
        // a whole install or store folder is the game itself, not its saves
        if (/^<(base|root)>\/?$/.test(pattern) || /^<base>\/\*\*?$/.test(pattern)) continue;
        out.push({ pattern, root: m[1], tags: spec && Array.isArray(spec.tags) ? spec.tags : [] });
    }
    return out;
}
// "<winAppData>/Studio/<storeUserId>/*.sav" -> { root: "winAppData", rest: ["Studio", "*", "*.sav"] }
function split(pattern, game) {
    const m = /^<(\w+)>\/?(.*)$/.exec(pattern);
    const rest = (m ? m[2] : pattern).replace(/<storeUserId>|<storeGameId>/g, "*").replace(/<osUserName>/g, game.userName || "*")
        .replace(/<game>/g, game.installDir || "*").split("/").filter(Boolean);
    return { root: m ? m[1] : null, rest };
}
// a path segment with * or ? -> a case-insensitive pattern for one name
function segmentRe(seg) {
    return new RegExp("^" + seg.split("").map((ch) => (ch === "*" ? ".*" : ch === "?" ? "." : ch.replace(/[.+^${}()|[\]\\]/g, "\\$&"))).join("") + "$", "i");
}
const wild = (seg) => /[*?]/.test(seg);

module.exports = { key, parseBlock, index, entry, find, windowsPatterns, split, segmentRe, wild, ROOTS, scalar, splitKey };

}
} };
__defs[47] = { file: "/app/engine/backup.js", deps: {"electron":1,"fs":4,"path":3,"adm-zip":10,"./core/data":27,"./core/settings":26,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate's backups: everything that is yours (Library, Journal, shows,
// eBooks list, wishlist, alerts, themes, covers you picked, settings) in one
// .riftgate-backup file, and putting it back on this PC or a new one.
// Nothing that Riftgate can fetch again goes in (saved lists, downloaded
// covers), and neither does your sign-in. The eBook files themselves go in
// only when you ask (they can be large).
//
// A backup is a zip: manifest.json plus files/<path in the data folder>.
// Restoring keeps a copy of what was there first (before-restore-<date> in
// the data folder), points eBook paths at this PC's data folder, keeps this
// PC's own ids, and restarts Riftgate.
//
// "Keep a copy automatically": once a day at most, a fresh backup goes into
// a folder you choose (OneDrive, Dropbox, a USB drive…), keeping the last 5.
"use strict";
const { app, dialog } = require("electron");
const fs = require("fs");
const path = require("path");
const AdmZip = require("adm-zip");
const data = require("./core/data");
const settings = require("./core/settings");
const windowRef = require("./core/window");

const EXT = "riftgate-backup";
const FORMAT = 1;
const USER_FILES = ["r2-data.json", "games.json", "overrides.json", "r2-covers.json", "r2-categories.json", "watchlist.json", "ebooks.json", "settings.json", "r2-themes.json", "r2-alerts.json", "r2-wishlist.json"];
const EBOOK_FOLDERS = ["Reading Room Dropzone", "downloaded-ebooks"];
// settings that belong to this PC, not to you: never taken from a backup
const THIS_PC = ["usageStats", "usageId", "usageLastWeek", "deviceId", "launchAtStartup", "lastSeenVersion", "autoBackupFolder", "autoBackupEbooks", "lastAutoBackupAt"];
// ...and the ids that don't go into a backup at all
const NOT_SAVED = ["usageId", "usageLastWeek", "deviceId"];
const PICTURE_RE = /^covers\/[^/\\]+\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const ALREADY_SMALL = /\.(jpe?g|png|webp|gif|avif|epub|pdf|mobi|azw3?|cbz|cbr|zip|mp3|m4b)$/i;
const AUTO_KEEP = 5;
const AUTO_EVERY = 24 * 3600e3;
const MAX_BACKUP = 3 * 1024 ** 3;

const posix = (p) => p.split(/[\\/]+/).join("/");
const sameStart = (s, dir) => process.platform === "win32" || /^[a-z]:\\/i.test(dir)
    ? s.toLowerCase().startsWith(dir.toLowerCase()) : s.startsWith(dir);

// every string in a JSON value, changed by fn (or seen, when fn returns nothing)
function mapStrings(v, fn) {
    if (typeof v === "string") { const r = fn(v); return r === undefined ? v : r; }
    if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
    if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v)) o[k] = mapStrings(v[k], fn); return o; }
    return v;
}

// the place inside the data folder a string points at ("covers/x.jpg", or a
// full path into the data folder), as a/b/c -- or null
function inDataFolder(s, dir) {
    if (s.length > 600) return null;
    if (PICTURE_RE.test(s)) return s;
    const root = dir.replace(/[\\/]+$/, "");
    if (!sameStart(s, root) || !/[\\/]/.test(s[root.length] || "")) return null;
    return posix(s.slice(root.length + 1));
}

// a path from a backup that may be written into the data folder
function allowed(rel) {
    if (typeof rel !== "string" || !rel || rel.length > 400 || rel.includes("\0")) return false;
    const parts = rel.split("/");
    if (parts.some((p) => !p || p === "." || p === "..")) return false;
    if (parts.length === 1) return USER_FILES.includes(rel);
    if (PICTURE_RE.test(rel)) return true;
    return EBOOK_FOLDERS.includes(parts[0]);
}

const stamp = (d = new Date()) => {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
};

function listFolder(dir, rel, out) {
    let names = [];
    try { names = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (e) { return; }
    for (const d of names) {
        const r = `${rel}/${d.name}`;
        if (d.isDirectory()) listFolder(dir, r, out);
        else if (d.isFile()) out.add(r);
    }
}

// What a backup made now would hold: { files: [rel], counts, bytes }
function gather({ ebooks = false } = {}) {
    const dir = data.dir();
    const files = new Set();
    const counts = {};
    for (const name of USER_FILES) {
        const p = path.join(dir, name);
        const json = data.readJson(p, undefined);
        if (json === undefined) continue;
        files.add(name);
        if (name === "games.json" && Array.isArray(json)) counts.library = json.length;
        if (name === "watchlist.json" && Array.isArray(json)) counts.shows = json.length;
        if (name === "ebooks.json" && Array.isArray(json)) counts.ebooks = json.length;
        if (name === "r2-data.json" && json && json.journal) counts.journal = Object.keys(json.journal).length;
        if (name === "r2-wishlist.json" && json && Array.isArray(json.items)) counts.wishlist = json.items.length;
        // the covers and eBooks these files point at
        mapStrings(json, (s) => {
            const rel = inDataFolder(s, dir);
            if (!rel || !allowed(rel)) return;
            if (rel.includes("/") && !PICTURE_RE.test(rel) && !ebooks) return;
            if (fs.existsSync(path.join(dir, ...rel.split("/")))) files.add(rel);
        });
    }
    if (ebooks) for (const f of EBOOK_FOLDERS) listFolder(dir, f, files);
    let bytes = 0;
    for (const rel of files) { try { bytes += fs.statSync(path.join(dir, ...rel.split("/"))).size; } catch (e) { files.delete(rel); } }
    counts.pictures = [...files].filter((r) => PICTURE_RE.test(r)).length;
    if (ebooks) counts.ebookFiles = [...files].filter((r) => EBOOK_FOLDERS.includes(r.split("/")[0])).length;
    return { files: [...files].sort(), counts, bytes };
}

// Game saves come from engine/game-saves.js (given by main.js)
let saves = null;

// Writes a backup to target. Resolves to { ok, path, counts, bytes }.
async function create(target, { ebooks = false, gameSaves = false } = {}) {
    const dir = data.dir();
    const { files, counts } = gather({ ebooks });
    if (!files.includes("settings.json") && !files.includes("games.json") && !files.includes("r2-data.json")) return { ok: false, error: "There's nothing to back up yet." };
    const zip = new AdmZip();
    for (const rel of files) {
        let buf = fs.readFileSync(path.join(dir, ...rel.split("/")));
        if (rel === "settings.json") {
            const s = JSON.parse(buf.toString("utf8"));
            for (const k of NOT_SAVED) delete s[k];
            buf = Buffer.from(JSON.stringify(s, null, 2));
        }
        zip.addFile(`files/${rel}`, buf);
        if (ALREADY_SMALL.test(rel)) { const e = zip.getEntry(`files/${rel}`); if (e) e.header.method = 0; }
    }
    // your games' save files, each under saves/<game>/<kind of folder>/<path>
    let savedGames = [];
    if (gameSaves && saves) {
        const found = await saves.collect().catch((err) => { console.error("[backup] game saves:", err.message || err); return []; });
        for (const g of found) {
            const ok = [];
            for (const f of g.files) {
                try { zip.addFile(f.zip, fs.readFileSync(f.abs)); ok.push(f); } catch (err) { /* in use or gone: skipped */ }
            }
            if (ok.length) savedGames.push({ name: g.name, slug: g.slug, files: ok.length, bytes: ok.reduce((n, f) => n + (f.size || 0), 0) });
        }
        if (savedGames.length) counts.saves = savedGames.length;
    }
    const manifest = { riftgateBackup: FORMAT, appVersion: app.getVersion(), createdAt: new Date().toISOString(), platform: process.platform, dataDir: dir, ebooks: !!ebooks, counts, files, saves: savedGames.length ? { games: savedGames } : undefined };
    zip.addFile("manifest.json", Buffer.from(JSON.stringify(manifest, null, 2)));
    const tmp = `${target}.part`;
    await zip.writeZipPromise(tmp);
    fs.renameSync(tmp, target);
    return { ok: true, path: target, counts, bytes: fs.statSync(target).size };
}

// Opens a backup: { manifest, entries: [{ rel, read() }] }. Also takes the
// .json backups Riftgate 1.x made (library, settings, shows and eBooks list).
const LEGACY = { games: "games.json", settings: "settings.json", overrides: "overrides.json", watchlist: "watchlist.json", ebooks: "ebooks.json" };
function open(file) {
    if (!file || fs.statSync(file).size > MAX_BACKUP) throw new Error("too large");
    const head = Buffer.alloc(2);
    const fd = fs.openSync(file, "r");
    try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); }
    if (head.toString() !== "PK") {
        const old = JSON.parse(fs.readFileSync(file, "utf8"));
        if (!old || old.riftgateBackup !== true || !old.data || typeof old.data !== "object") return null;
        const entries = Object.keys(LEGACY).filter((k) => old.data[k] !== undefined).map((k) => ({ rel: LEGACY[k], read: () => Buffer.from(JSON.stringify(old.data[k])) }));
        const d = old.data;
        const counts = { library: Array.isArray(d.games) ? d.games.length : 0, shows: Array.isArray(d.watchlist) ? d.watchlist.length : 0, ebooks: Array.isArray(d.ebooks) ? d.ebooks.length : 0 };
        return { manifest: { riftgateBackup: FORMAT, createdAt: old.exportedAt, appVersion: old.appVersion, counts, legacy: true }, entries };
    }
    const zip = new AdmZip(file);
    const m = zip.getEntry("manifest.json");
    const manifest = m ? JSON.parse(m.getData().toString("utf8")) : null;
    if (!manifest || typeof manifest.riftgateBackup !== "number") return null;
    const entries = zip.getEntries().filter((e) => !e.isDirectory && e.entryName.startsWith("files/") && allowed(e.entryName.slice(6)))
        .map((e) => ({ rel: e.entryName.slice(6), read: () => e.getData() }));
    const saveEntries = zip.getEntries().filter((e) => !e.isDirectory && /^saves\/[a-z0-9-]+\/\w+\/./.test(e.entryName) && !e.entryName.split("/").some((p) => p === ".." || p === "."))
        .map((e) => ({ zip: e.entryName, read: () => e.getData() }));
    return { manifest, entries, saveEntries };
}

// Reads a backup's manifest without changing anything.
function inspect(file) {
    let b;
    try { b = open(file); } catch (err) {
        return { ok: false, error: err.message === "too large" ? "That file is too large to be a Riftgate backup." : "That backup couldn't be read. It may be damaged or not a Riftgate backup." };
    }
    if (!b) return { ok: false, error: "That isn't a Riftgate backup." };
    const m = b.manifest;
    if (m.riftgateBackup > FORMAT) return { ok: false, error: "That backup was made by a newer Riftgate. Update Riftgate first." };
    if (!b.entries.length) return { ok: false, error: "That backup is empty." };
    const savedGames = m.saves && Array.isArray(m.saves.games) ? m.saves.games.map((g) => String(g.name || "")).filter(Boolean).slice(0, 200) : [];
    return { ok: true, path: file, name: path.basename(file), createdAt: m.createdAt || null, appVersion: m.appVersion || null, ebooks: !!m.ebooks, legacy: !!m.legacy, counts: m.counts || {}, files: b.entries.length, saves: (b.saveEntries || []).length ? savedGames : [] };
}

// a path into the backup's data folder (or, for old backups, into any
// Riftgate data folder's eBook folders), pointed at this PC's data folder
function repoint(s, oldDir, dir) {
    if (s.length > 600 || !/[\\/]/.test(s)) return undefined;
    if (oldDir && sameStart(s, oldDir) && /[\\/]/.test(s[oldDir.length] || "")) return path.join(dir, ...s.slice(oldDir.length + 1).split(/[\\/]+/));
    if (sameStart(s, dir)) return undefined;
    const m = /[\\/](Reading Room Dropzone|downloaded-ebooks)[\\/](.+)$/.exec(s);
    return m && /[\\/]riftgate[\\/]?$/i.test(s.slice(0, m.index + 1)) ? path.join(dir, m[1], ...m[2].split(/[\\/]+/)) : undefined;
}

// Puts a backup back. The current files are kept in before-restore-<date>
// first. With gameSaves, the games' save files go back too (a save already
// there is kept aside first, in before-restore-<date>/saves). Resolves to
// { ok, kept, saves: { put, skipped } } (the caller restarts Riftgate).
function restore(file, { gameSaves = false } = {}) {
    const seen = inspect(file);
    if (!seen.ok) return seen;
    const dir = data.dir();
    const { manifest, entries, saveEntries } = open(file);
    const oldDir = typeof manifest.dataDir === "string" ? manifest.dataDir.replace(/[\\/]+$/, "") : "";

    // 1. what's here now, kept aside
    const kept = path.join(dir, `before-restore-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}`);
    fs.mkdirSync(kept, { recursive: true });
    for (const name of USER_FILES) { try { fs.copyFileSync(path.join(dir, name), path.join(kept, name)); } catch (e) { /* not there yet */ } }
    pruneKept(dir);

    // 2. the backup's files, with paths into the old data folder pointed here
    const here = settings.read();
    for (const e of entries) {
        const dest = path.join(dir, ...e.rel.split("/"));
        if (path.relative(dir, dest).startsWith("..")) continue;
        const buf = e.read();
        if (e.rel.endsWith(".json")) {
            let json;
            try { json = JSON.parse(buf.toString("utf8")); } catch (err) { continue; }
            if (oldDir !== dir) json = mapStrings(json, (s) => repoint(s, oldDir, dir));
            if (e.rel === "settings.json") {
                for (const k of THIS_PC) { if (here[k] === undefined) delete json[k]; else json[k] = here[k]; }
            }
            data.writeJson(dest, json);
            continue;
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, buf);
    }

    // 3. the games' save files, into this PC's own folders
    const put = { put: 0, skipped: 0 };
    if (gameSaves && saves && saveEntries && saveEntries.length) {
        const games = manifest.saves && Array.isArray(manifest.saves.games) ? manifest.saves.games : [];
        for (const e of saveEntries) {
            const dest = saves.placeOnThisPc(e.zip, games);
            if (!dest) { put.skipped++; continue; }
            try {
                if (fs.existsSync(dest)) {
                    const aside = path.join(kept, ...e.zip.split("/"));
                    fs.mkdirSync(path.dirname(aside), { recursive: true });
                    fs.copyFileSync(dest, aside);
                }
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                fs.writeFileSync(dest, e.read());
                put.put++;
            } catch (err) { put.skipped++; }
        }
    }
    return { ok: true, kept, saves: put };
}

// keep the three newest before-restore copies
function pruneKept(dir) {
    try {
        const old = fs.readdirSync(dir).filter((n) => n.startsWith("before-restore-")).sort().reverse().slice(3);
        for (const n of old) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
    } catch (e) { /* fine */ }
}

// ---- Keep a copy automatically ------------------------------------------------------
const AUTO_RE = new RegExp(`^Riftgate backup .+\\.${EXT}$`);
async function autoBackup({ force = false } = {}) {
    const s = settings.read();
    const folder = s.autoBackupFolder;
    if (!folder) return { ok: false, skipped: "off" };
    if (!force && s.lastAutoBackupAt && Date.now() - s.lastAutoBackupAt < AUTO_EVERY) return { ok: false, skipped: "recent" };
    if (!fs.existsSync(folder)) return { ok: false, error: "The folder for automatic backups can't be found. Is the drive connected?" };
    const r = await create(path.join(folder, `Riftgate backup ${stamp()}.${EXT}`), { ebooks: !!s.autoBackupEbooks, gameSaves: s.backupGameSaves !== false });
    if (!r.ok) return r;
    settings.update({ lastAutoBackupAt: Date.now() });
    try {
        const mine = fs.readdirSync(folder).filter((n) => AUTO_RE.test(n)).sort().reverse();
        for (const n of mine.slice(AUTO_KEEP)) fs.unlinkSync(path.join(folder, n));
    } catch (e) { /* the copies stay */ }
    return r;
}

function status() {
    const s = settings.read();
    return { folder: s.autoBackupFolder || "", ebooks: !!s.autoBackupEbooks, gameSaves: s.backupGameSaves !== false, lastAt: s.lastAutoBackupAt || null, now: gather({ ebooks: false }), ebookBytes: gather({ ebooks: true }).bytes };
}

function register(ipcMain, deps = {}) {
    saves = deps.saves || null;
    ipcMain.handle("r2-backup-status", async () => status());
    ipcMain.handle("r2-backup-create", async (event, opts = {}) => {
        const r = await dialog.showSaveDialog(windowRef.get(), {
            title: "Back up Riftgate",
            defaultPath: path.join(app.getPath("documents"), `Riftgate backup ${stamp()}.${EXT}`),
            filters: [{ name: "Riftgate backup", extensions: [EXT] }]
        });
        if (r.canceled || !r.filePath) return { ok: false, canceled: true };
        try { return await create(r.filePath, { ebooks: !!(opts && opts.ebooks), gameSaves: !!(opts && opts.gameSaves) }); } catch (err) { return { ok: false, error: `The backup couldn't be saved: ${err.message || err}` }; }
    });
    ipcMain.handle("r2-backup-pick", async () => {
        const r = await dialog.showOpenDialog(windowRef.get(), { title: "Restore from a backup", properties: ["openFile"], filters: [{ name: "Riftgate backup", extensions: [EXT, "json"] }] });
        if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
        return inspect(r.filePaths[0]);
    });
    ipcMain.handle("r2-backup-restore", async (event, file, opts = {}) => {
        let r;
        try { r = restore(String(file || ""), { gameSaves: !!(opts && opts.gameSaves) }); } catch (err) { r = { ok: false, error: `Restoring stopped: ${err.message || err}. What you had is in the before-restore folder.` }; }
        if (r.ok) setTimeout(() => { app.relaunch(); app.exit(0); }, 700);
        return r;
    });
    ipcMain.handle("r2-backup-auto-folder", async (event, opts = {}) => {
        if (opts && opts.off) { settings.update({ autoBackupFolder: "" }); return status(); }
        if (opts && typeof opts.ebooks === "boolean") { settings.update({ autoBackupEbooks: opts.ebooks }); return status(); }
        if (opts && typeof opts.gameSaves === "boolean") { settings.update({ backupGameSaves: opts.gameSaves }); return status(); }
        const r = await dialog.showOpenDialog(windowRef.get(), { title: "Keep Riftgate backups in…", properties: ["openDirectory", "createDirectory"] });
        if (r.canceled || !r.filePaths[0]) return status();
        settings.update({ autoBackupFolder: r.filePaths[0], lastAutoBackupAt: null });
        await autoBackup({ force: true }).catch(() => {});
        return status();
    });
    // once a day, a little after Riftgate opens (and every few hours while it runs)
    const tick = () => autoBackup().catch((err) => console.error("[backup] automatic copy failed:", err.message || err));
    setTimeout(tick, 3 * 60 * 1000);
    setInterval(tick, 6 * 3600e3);
}

module.exports = { register, gather, create, inspect, restore, autoBackup, allowed, repoint, useSaves: (x) => { saves = x; } };

}
} };
__defs[48] = { file: "/app/engine/prices.js", deps: {"../services/http":16,"../services/alerts":34,"./core/data":27,"./core/settings":26,"./providers":13}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// "Buy now or wait?" for a game: its best price right now across the stores
// CheapShark follows, the lowest it has ever been, and a plain verdict; and
// whether it's included with PC Game Pass, so you don't pay for something
// you already have. Prices come in US dollars and are shown in your currency
// (the Deals rate). Each game's answer is kept for 12 hours, the Game Pass
// list for a week.
"use strict";
const { httpsGetJsonPlain } = require("../services/http");
const { findCheapSharkGame, normalizeName } = require("../services/alerts");
const data = require("./core/data");
const settings = require("./core/settings");
const providers = require("./providers");

const PRICE_FILE = "cache-price-check.json", PRICE_TTL = 12 * 3600e3;
const PASS_FILE = "cache-gamepass.json", PASS_TTL = 7 * 86400e3;
const PASS_LIST = "fdd9e2a7-0fee-49f6-ad69-4354098401ff"; // Microsoft's own "All PC games" list
const STORES_FILE = "cache-cheapshark-stores.json", STORES_TTL = 30 * 86400e3;

// The same game across stores: no ™, no "(Game Preview)", no edition name
const EDITIONS = /\b(standard|deluxe|ultimate|gold|premium|definitive|complete|enhanced|anniversary|remastered|game of the year|goty|digital|special|collector'?s)\s+edition\b|\b(for windows( 10| 11)?|pc|windows)\b|\(game preview\)|\(pc\)/g;
function passKey(title) {
    return normalizeName(String(title || "").toLowerCase().replace(/[™®©]/g, "").replace(EDITIONS, " "));
}

// What to say about a price: { verdict, saving, overLowest }
// verdict: "lowest" (at or within a hair of its lowest ever), "good" (close to
// it), "wait" (on sale, but it has been much cheaper), "full" (not on sale,
// and it does go on sale), "steady" (it hardly ever changes price)
function verdict({ price, retail, lowest }) {
    if (!(price >= 0)) return null;
    const off = retail > 0 ? Math.round((1 - price / retail) * 100) : 0;
    if (!(lowest >= 0) || lowest >= price) return { verdict: off > 0 ? "lowest" : "steady", off };
    const over = price - lowest;
    if (over <= Math.max(0.5, price * 0.03)) return { verdict: "lowest", off };
    if (retail > 0 && lowest > retail * 0.9) return { verdict: "steady", off };
    if (price <= lowest * 1.3) return { verdict: "good", off };
    return { verdict: off > 0 ? "wait" : "full", off, lowestOff: retail > 0 ? Math.round((1 - lowest / retail) * 100) : null };
}

async function storeNames() {
    const saved = data.loadCache(STORES_FILE);
    if (saved && Date.now() - (saved.at || 0) < STORES_TTL) return saved.names;
    try {
        const list = await httpsGetJsonPlain("https://www.cheapshark.com/api/1.0/stores", 10000);
        const names = {};
        (Array.isArray(list) ? list : []).forEach((s) => { if (s && s.storeID) names[s.storeID] = s.storeName; });
        data.saveCache(STORES_FILE, { at: Date.now(), names });
        return names;
    } catch (err) { return (saved && saved.names) || {}; }
}

// ---- PC Game Pass ------------------------------------------------------------------
let passLoading = null;
async function gamePass(market) {
    const saved = data.loadCache(PASS_FILE);
    if (saved && saved.market === market && Date.now() - (saved.at || 0) < PASS_TTL) return saved.keys;
    if (passLoading) return passLoading;
    passLoading = (async () => {
        const lang = "en-us";
        const list = await httpsGetJsonPlain(`https://catalog.gamepass.com/sigls/v2?id=${PASS_LIST}&language=${lang}&market=${market}`, 15000);
        const ids = (Array.isArray(list) ? list : []).map((x) => x && x.id).filter((id) => /^[0-9A-Z]{12}$/.test(id || ""));
        if (!ids.length) throw new Error("empty Game Pass list");
        const keys = [];
        for (let i = 0; i < ids.length; i += 100) {
            const r = await httpsGetJsonPlain(`https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${ids.slice(i, i + 100).join(",")}&market=${market}&languages=${lang}`, 20000);
            for (const p of (r && r.Products) || []) {
                const t = p && p.LocalizedProperties && p.LocalizedProperties[0] && p.LocalizedProperties[0].ProductTitle;
                if (t) keys.push(passKey(t));
            }
        }
        data.saveCache(PASS_FILE, { at: Date.now(), market, keys: [...new Set(keys)] });
        return [...new Set(keys)];
    })().catch((err) => {
        if (saved && saved.keys) { providers.servedSaved(saved.at); return saved.keys; }
        throw err;
    }).finally(() => { passLoading = null; });
    return passLoading;
}

// ---- One game's price ----------------------------------------------------------------
async function priceOf({ title, steamAppId }) {
    const key = steamAppId ? `steam:${steamAppId}` : `t:${normalizeName(title)}`;
    const all = data.loadCache(PRICE_FILE) || {};
    const saved = all[key];
    if (saved && Date.now() - (saved.at || 0) < PRICE_TTL) return saved.value;
    try {
        const found = await findCheapSharkGame({ title, steamAppId });
        let value = null;
        if (found) {
            const g = await httpsGetJsonPlain(`https://www.cheapshark.com/api/1.0/games?id=${encodeURIComponent(found.id)}`, 12000);
            const deals = (g && Array.isArray(g.deals) ? g.deals : []).filter((d) => Number(d.price) >= 0);
            if (deals.length) {
                const best = deals.reduce((m, d) => (Number(d.price) < Number(m.price) ? d : m));
                const names = await storeNames();
                value = {
                    id: found.id, name: (g.info && g.info.title) || found.name,
                    price: Number(best.price), retail: Number(best.retailPrice), store: names[best.storeID] || null, dealID: best.dealID,
                    lowest: g.cheapestPriceEver ? Number(g.cheapestPriceEver.price) : null,
                    lowestAt: g.cheapestPriceEver && g.cheapestPriceEver.date ? Number(g.cheapestPriceEver.date) * 1000 : null,
                    stores: deals.length
                };
            }
        }
        const now = data.loadCache(PRICE_FILE) || {};
        now[key] = { at: Date.now(), value };
        // keep the file small: the 300 most recent answers
        const keys = Object.keys(now);
        if (keys.length > 300) keys.sort((a, b) => (now[a].at || 0) - (now[b].at || 0)).slice(0, keys.length - 300).forEach((k) => delete now[k]);
        data.saveCache(PRICE_FILE, now);
        return value;
    } catch (err) {
        if (saved) { providers.servedSaved(saved.at); return saved.value; }
        throw err;
    }
}

function register(ipcMain, { usdRate, currencyFor }) {
    // { price: {...} | null, verdict, money: { currency, rate }, gamePass: true|false|null }
    ipcMain.handle("r2-price-check", async (event, q = {}) => {
        const title = typeof q.title === "string" ? q.title.trim().slice(0, 200) : "";
        const steamAppId = /^\d{1,10}$/.test(String(q.steamAppId || "")) ? String(q.steamAppId) : null;
        if (!title && !steamAppId) return { price: null, gamePass: null };
        const s = settings.read();
        const market = /^[A-Z]{2}$/.test(s.country || "") ? s.country : "US";
        const [price, pass] = await Promise.all([
            priceOf({ title, steamAppId }).catch(() => null),
            gamePass(market).catch(() => null)
        ]);
        const cur = currencyFor(s.country) || "USD";
        const rate = await Promise.resolve(usdRate(cur)).catch(() => null);
        const want = passKey(title || (price && price.name));
        return {
            price,
            ...(price ? verdict(price) : {}),
            money: typeof rate === "number" ? { currency: cur, rate } : { currency: "USD", rate: 1 },
            gamePass: pass ? (!!want && pass.includes(want)) || (!!price && pass.includes(passKey(price.name))) : null
        };
    });
}

module.exports = { register, verdict, passKey, gamePass, priceOf };

}
} };
__defs[49] = { file: "/app/engine/pc-check.js", deps: {"electron":1,"os":44,"child_process":50,"../services/http":16,"../services/alerts":34,"../services/hardware":51,"./core/data":27,"./providers":13}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// "Will it run on this PC?": this PC's graphics card, processor and memory
// against a game's Steam requirements (services/hardware.js compares them).
// The graphics card comes from Chromium's own GPU report and, on Windows,
// from Windows' list of video cards (a laptop's fast card may not be the one
// Riftgate's window runs on, so the fastest one counts). A game's
// requirements are kept for 30 days; a title Riftgate has no Steam id for is
// looked up on Steam's store search once.
"use strict";
const { app } = require("electron");
const os = require("os");
const { execFile } = require("child_process");
const { httpsGetJsonPlain } = require("../services/http");
const { normalizeName } = require("../services/alerts");
const hw = require("../services/hardware");
const data = require("./core/data");
const providers = require("./providers");

const REQ_FILE = "cache-requirements.json", REQ_TTL = 30 * 86400e3, REQ_KEEP = 400;
const ID_FILE = "cache-steam-ids.json";

// ---- This PC ------------------------------------------------------------------------------------
function videoCards() {
    if (process.platform !== "win32") return Promise.resolve([]);
    return new Promise((resolve) => {
        execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_VideoController).Name"],
            { timeout: 8000, windowsHide: true }, (err, out) => resolve(err ? [] : String(out || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean)));
    });
}

let pcP = null;
function thisPc() {
    if (!pcP) pcP = (async () => {
        const names = new Set();
        try {
            const info = await app.getGPUInfo("complete");
            const r = hw.gpuFromRenderer(info && info.auxAttributes && info.auxAttributes.glRenderer);
            if (r) names.add(r);
        } catch (e) { /* no GPU report */ }
        (await videoCards()).forEach((n) => names.add(n));
        // the fastest card Riftgate recognises (a laptop has a built-in one too)
        const cards = [...names].filter((n) => !/basic display|remote|virtual|parsec|meta virtual/i.test(n)).map((name) => ({ name, score: hw.gpuScore(name) }));
        cards.sort((a, b) => (b.score || 0) - (a.score || 0));
        const cpus = os.cpus();
        const cpuName = cpus.length ? String(cpus[0].model || "").replace(/\s+/g, " ").replace(/\s*\d+-Core Processor$/i, "").trim() : null;
        return {
            gpu: cards[0] || null,
            cpu: cpuName ? { name: cpuName.replace(/\(R\)|\(TM\)/g, "").replace(/\s+CPU\s+@.*$/i, "").replace(/\s+/g, " ").trim(), score: hw.cpuScore(cpuName), threads: cpus.length } : null,
            ramGb: os.totalmem() / 1024 ** 3
        };
    })().catch((err) => { pcP = null; throw err; });
    return pcP;
}

// ---- A game's requirements ---------------------------------------------------------------------
async function steamIdFor(title) {
    const key = normalizeName(title);
    if (!key) return null;
    const all = data.loadCache(ID_FILE) || {};
    if (key in all) return all[key];
    const r = await httpsGetJsonPlain(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(String(title).slice(0, 80))}&cc=us&l=english`, 10000);
    const hit = ((r && r.items) || []).find((it) => normalizeName(it.name) === key);
    const now = data.loadCache(ID_FILE) || {};
    now[key] = hit ? String(hit.id) : null;
    data.saveCache(ID_FILE, now);
    return now[key];
}

async function requirements(appid) {
    const all = data.loadCache(REQ_FILE) || {};
    const saved = all[appid];
    if (saved && Date.now() - (saved.at || 0) < REQ_TTL) return saved.value;
    try {
        const r = await httpsGetJsonPlain(`https://store.steampowered.com/api/appdetails?appids=${appid}&l=english`, 12000);
        const d = r && r[appid] && r[appid].success ? r[appid].data : null;
        const req = d && d.pc_requirements && !Array.isArray(d.pc_requirements) ? d.pc_requirements : null;
        const value = req ? { minimum: req.minimum || "", recommended: req.recommended || "" } : null;
        const now = data.loadCache(REQ_FILE) || {};
        now[appid] = { at: Date.now(), value };
        const keys = Object.keys(now);
        if (keys.length > REQ_KEEP) keys.sort((a, b) => (now[a].at || 0) - (now[b].at || 0)).slice(0, keys.length - REQ_KEEP).forEach((k) => delete now[k]);
        data.saveCache(REQ_FILE, now);
        return value;
    } catch (err) {
        if (saved) { providers.servedSaved(saved.at); return saved.value; }
        throw err;
    }
}

// Extra lines from the requirements worth knowing ("SSD required", 64-bit only)
function notesOf(html) {
    const t = hw.plain(html);
    const out = [];
    if (/ssd required|requires? (an )?ssd/i.test(t)) out.push("Needs an SSD.");
    if (/requires a 64-bit/i.test(t) && process.arch !== "x64" && process.arch !== "arm64") out.push("Needs a 64-bit Windows.");
    return out.join(" ");
}

function register(ipcMain) {
    ipcMain.handle("r2-pc-info", async () => thisPc().catch(() => null));
    // { verdict, parts, weakest, notes, appid } or { verdict: null }
    ipcMain.handle("r2-pc-check", async (event, q = {}) => {
        let appid = /^\d{1,10}$/.test(String(q.steamAppId || "")) ? String(q.steamAppId) : null;
        const title = typeof q.title === "string" ? q.title.trim().slice(0, 200) : "";
        try {
            if (!appid && title) appid = await steamIdFor(title);
            if (!appid) return { verdict: null };
            const [req, pc] = await Promise.all([requirements(appid), thisPc()]);
            if (!req || (!req.minimum && !req.recommended)) return { verdict: null, appid };
            const result = hw.compare(pc, hw.readRequirements(req.minimum), hw.readRequirements(req.recommended));
            return { ...result, notes: notesOf(req.minimum + " " + req.recommended) || null, appid };
        } catch (err) {
            return { verdict: null };
        }
    });
}

module.exports = { register, thisPc };

}
} };
__defs[50] = { file: "/app/web/shims/child_process.js", deps: {"./events":2}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// No programs can be started from a web page.
"use strict";
const EventEmitter = require("./events");
const NOPE = () => Object.assign(new Error("Starting programs only works in the Riftgate app on your computer."), { code: "ENOSYS" });
function fakeChild() { const c = new EventEmitter(); c.pid = 0; c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.stdin = { write() {}, end() {} }; c.kill = () => false; c.unref = () => c; c.ref = () => c; setTimeout(() => { c.emit("error", NOPE()); c.emit("exit", 1); c.emit("close", 1); }); return c; }
module.exports = {
    execFile: (...a) => { const cb = a.find((x) => typeof x === "function"); if (cb) setTimeout(() => cb(NOPE(), "", "")); return fakeChild(); },
    exec: (...a) => { const cb = a.find((x) => typeof x === "function"); if (cb) setTimeout(() => cb(NOPE(), "", "")); return fakeChild(); },
    spawn: () => fakeChild(), fork: () => fakeChild(),
    execSync: () => { throw NOPE(); }, execFileSync: () => { throw NOPE(); }, spawnSync: () => ({ status: 1, stdout: "", stderr: "", error: NOPE() })
};

}
} };
__defs[51] = { file: "/app/services/hardware.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate — how fast a graphics card or a processor is, roughly, and what a
// game's requirements ask for. Pure logic, no Electron: engine/pc-check.js
// reads this PC and the Steam requirements, this compares them.
//
// Scores are rough relative performance for games (GeForce GTX 1060 6GB =
// 100 for graphics cards, Core i5-8400 = 100 for processors), from public
// benchmarks rounded to tiers. Close calls are treated as close: something
// needs to be clearly slower (under 90% of what's asked) to count as "below".

const norm = (s) => String(s || "").toLowerCase().replace(/\(r\)|\(tm\)|®|™/g, " ").replace(/[^a-z0-9+]+/g, " ").replace(/\s+/g, " ").trim();

// ---- Graphics cards -------------------------------------------------------------------------
// [pattern on the normalised name, score]. More specific patterns first.
const GPUS = [
    // NVIDIA RTX 50 / 40 / 30 / 20
    [/rtx 5090/, 620], [/rtx 5080/, 470], [/rtx 5070 ti/, 430], [/rtx 5070/, 360], [/rtx 5060 ti/, 290], [/rtx 5060/, 250], [/rtx 5050/, 200],
    [/rtx 4090/, 530], [/rtx 4080 super/, 430], [/rtx 4080/, 420], [/rtx 4070 ti super/, 375], [/rtx 4070 ti/, 350], [/rtx 4070 super/, 330], [/rtx 4070/, 290],
    [/rtx 4060 ti/, 235], [/rtx 4060/, 195], [/rtx 4050/, 160],
    [/rtx 3090 ti/, 370], [/rtx 3090/, 340], [/rtx 3080 ti/, 330], [/rtx 3080/, 300], [/rtx 3070 ti/, 255], [/rtx 3070/, 240], [/rtx 3060 ti/, 210], [/rtx 3060/, 170],
    [/rtx 3050 6 ?gb/, 105], [/rtx 3050/, 130],
    [/rtx 2080 ti/, 265], [/rtx 2080 super/, 225], [/rtx 2080/, 215], [/rtx 2070 super/, 200], [/rtx 2070/, 180], [/rtx 2060 super/, 170], [/rtx 2060/, 150],
    [/titan rtx/, 280], [/titan v\b/, 250],
    // GTX 16 / 10 / 9 / 7 / 6 / 5 / 4
    [/gtx 1660 ti/, 125], [/gtx 1660 super/, 120], [/gtx 1660/, 110], [/gtx 1650 super/, 95], [/gtx 1650/, 70], [/gtx 1630/, 50],
    [/gtx 1080 ti/, 215], [/titan xp|titan x pascal/, 225], [/gtx 1080/, 165], [/gtx 1070 ti/, 150], [/gtx 1070/, 135],
    [/gtx 1060 3 ?gb/, 93], [/gtx 1060/, 100], [/gtx 1050 ti/, 55], [/gtx 1050/, 45], [/gt 1030/, 20],
    [/gtx 980 ti/, 115], [/titan x\b/, 118], [/gtx 980/, 92], [/gtx 970/, 78], [/gtx 960/, 55], [/gtx 950/, 45],
    [/gtx 780 ti/, 75], [/gtx titan/, 70], [/gtx 780/, 65], [/gtx 770/, 58], [/gtx 760/, 48], [/gtx 750 ti/, 35], [/gtx 750/, 30],
    [/gtx 690/, 70], [/gtx 680/, 56], [/gtx 670/, 52], [/gtx 660 ti/, 45], [/gtx 660/, 40], [/gtx 650 ti/, 27], [/gtx 650/, 20],
    [/gtx 590/, 50], [/gtx 580/, 38], [/gtx 570/, 35], [/gtx 560 ti/, 30], [/gtx 560/, 26], [/gtx 550 ti/, 20], [/gtx 480/, 33], [/gtx 470/, 28], [/gtx 460/, 22],
    [/gt (7|6)[34]0/, 12], [/gts 450/, 16], [/gts 250|9800 gtx/, 12], [/8800 gt/, 10],
    [/mx ?5[57]0/, 45], [/mx ?450/, 40], [/mx ?350/, 30], [/mx ?330/, 28], [/mx ?250/, 27], [/mx ?230/, 22], [/mx ?150/, 25], [/mx ?130/, 18], [/mx ?110/, 14],
    [/quadro rtx 6000|rtx a6000/, 300], [/quadro p4000/, 120], [/quadro p2000/, 70],
    // AMD RX 9000 / 7000 / 6000 / 5000 / 500 / 400, R9/R7, HD
    [/rx 9070 xt/, 440], [/rx 9070/, 400], [/rx 9060 xt/, 270], [/rx 9060/, 230],
    [/rx 7900 xtx/, 450], [/rx 7900 xt/, 400], [/rx 7900 gre/, 350], [/rx 7800 xt/, 330], [/rx 7700 xt/, 280], [/rx 7700/, 260], [/rx 7600 xt/, 210], [/rx 7600/, 200],
    [/rx 6950 xt/, 370], [/rx 6900 xt/, 350], [/rx 6800 xt/, 330], [/rx 6800/, 290], [/rx 6750 xt/, 245], [/rx 6700 xt/, 235], [/rx 6700/, 215],
    [/rx 6650 xt/, 200], [/rx 6600 xt/, 190], [/rx 6600/, 170], [/rx 6500 xt/, 80], [/rx 6400/, 70],
    [/rx 5700 xt/, 185], [/rx 5700/, 165], [/rx 5600 xt/, 145], [/rx 5600/, 135], [/rx 5500 xt/, 95], [/rx 5500/, 85], [/rx 5300/, 75],
    [/radeon vii/, 190], [/vega 64/, 160], [/vega 56/, 145],
    [/rx 590/, 110], [/rx 580/, 100], [/rx 570/, 90], [/rx 560/, 45], [/rx 550/, 30], [/rx 480/, 95], [/rx 470/, 85], [/rx 460/, 40],
    [/r9 fury x/, 125], [/r9 fury/, 120], [/r9 nano/, 115], [/r9 390x/, 105], [/r9 390/, 100], [/r9 380x/, 78], [/r9 380/, 70],
    [/r9 290x/, 95], [/r9 290/, 88], [/r9 285/, 68], [/r9 280x/, 72], [/r9 280/, 65], [/r9 270x/, 55], [/r9 270/, 50],
    [/r7 370/, 45], [/r7 360/, 35], [/r7 265/, 42], [/r7 260x/, 35], [/r7 260/, 30], [/r7 250/, 20],
    [/hd 7990/, 110], [/hd 7970/, 70], [/hd 7950/, 62], [/hd 7870/, 55], [/hd 7850/, 45], [/hd 7790/, 35], [/hd 7770/, 30], [/hd 7750/, 22],
    [/hd 6990/, 75], [/hd 6970/, 45], [/hd 6950/, 42], [/hd 6870/, 35], [/hd 6850/, 30], [/hd 6790/, 26], [/hd 6770|hd 5770/, 25], [/hd 6670/, 16], [/hd 5870/, 36], [/hd 5850/, 32],
    [/890m/, 95], [/880m/, 90], [/780m/, 80], [/760m/, 70], [/680m/, 65], [/660m/, 55], [/610m/, 20], [/vega 11|rx vega 10/, 33], [/vega 8|vega 7/, 28], [/vega 6|vega 3/, 18],
    // Intel
    [/arc b580/, 260], [/arc b570/, 230], [/arc a770/, 215], [/arc a750/, 200], [/arc a580/, 170], [/arc a380/, 85], [/arc a310/, 55],
    [/arc 140v|arc 130v/, 70], [/arc graphics|intel arc\b/, 60], [/iris xe/, 35], [/iris plus/, 22], [/iris pro/, 20], [/iris/, 18],
    [/uhd (graphics )?7[0-9]{2}/, 22], [/uhd (graphics )?6[0-9]{2}|uhd graphics/, 16], [/hd graphics 6[0-9]{2}|hd 6[0-9]{2}\b/, 15], [/hd graphics 5[0-9]{2}|hd 5[0-9]{2}\b/, 13],
    [/hd graphics 4600|hd 4600/, 12], [/hd graphics 4[0-9]{3}|hd 4[0-9]{3}/, 9], [/hd graphics 3000/, 5], [/hd graphics 2000/, 4]
];
const LAPTOP = /laptop|mobile|max ?q|notebook|(gtx|rtx) \d{3,4}m\b/;

function gpuScore(name) {
    const n = norm(name);
    if (!n) return null;
    for (const [re, score] of GPUS) {
        if (re.test(n)) {
            // a laptop's chip is slower than the desktop card of the same name (not the built-in Radeon ...M chips)
            const mobile = LAPTOP.test(n);
            return Math.round(score * (mobile ? 0.75 : 1));
        }
    }
    return null;
}

// ---- Processors -------------------------------------------------------------------------------
const INTEL_GEN = { 1: 0.4, 2: 0.45, 3: 0.5, 4: 0.55, 5: 0.58, 6: 0.65, 7: 0.7, 8: 1.0, 9: 1.05, 10: 1.15, 11: 1.3, 12: 1.7, 13: 1.95, 14: 2.0 };
const INTEL_TIER = { 3: 0.7, 5: 1.0, 7: 1.25, 9: 1.45 };
const RYZEN_SERIES = { 1: 0.9, 2: 1.0, 3: 1.2, 4: 1.3, 5: 1.55, 6: 1.6, 7: 1.95, 8: 1.9, 9: 2.15 };
const RYZEN_TIER = { 3: 0.7, 5: 1.0, 7: 1.25, 9: 1.45 };
// laptop and low-power chips (U, Y, H, HS…)
function suffixFactor(s) {
    if (/^(u|y|e|g\d?)$/.test(s)) return 0.6;
    if (/^(h|hs|hx|hk|hq|p)$/.test(s)) return /hx/.test(s) ? 0.95 : 0.85;
    return 1;
}

function cpuScore(name) {
    const n = norm(name);
    if (!n) return null;
    let m;
    // Intel Core Ultra 5 245K (Series 2), Ultra 7 155H (Series 1)
    if ((m = /core ultra ([579]) (\d)(\d{2})([a-z]*)/.exec(n))) {
        const base = m[2] === "1" ? 1.6 : 2.0;
        return Math.round(100 * base * (INTEL_TIER[m[1]] || 1) * suffixFactor(m[4]));
    }
    // Intel Core i3/i5/i7/i9 + model (i5-8400, i7 4790K, i9-13900K, i5 650)
    if ((m = /(?:core )?i([3579])[ -]?(\d{3,5})([a-z]*)/.exec(n))) {
        const num = m[2];
        // i9-13900K and i5-10400: 5 digits, 2 for the generation; a laptop's i5-1235U or i7-1165G7: 4 digits starting with 1x
        const gen = num.length === 5 || (num.length === 4 && num[0] === "1") ? Number(num.slice(0, 2)) : num.length === 4 ? Number(num[0]) : 1;
        const f = INTEL_GEN[gen] || (gen > 14 ? 2.0 : 0.5);
        return Math.round(100 * f * (INTEL_TIER[m[1]] || 1) * suffixFactor(m[3]));
    }
    // AMD Ryzen 3/5/7/9 + model (Ryzen 5 1600, Ryzen 7 7800X3D, Ryzen 9 5900HX)
    if ((m = /ryzen ([3579])(?: pro)? (\d)(\d{3})([a-z0-9]*)/.exec(n))) {
        const series = Number(m[2]);
        const x3d = /x3d/.test(m[4]);
        let suffix = m[4].replace("x3d", "");
        if (/^(x|xt|f|e)?$/.test(suffix)) suffix = suffix === "e" ? "e" : "";
        return Math.round(100 * (RYZEN_SERIES[series] || 1) * (RYZEN_TIER[m[1]] || 1) * (x3d ? 1.1 : 1) * suffixFactor(suffix));
    }
    if ((m = /ryzen ai (?:9|7|5)/.exec(n))) return 220;
    if ((m = /threadripper/.exec(n))) return 260;
    // older AMD and Intel
    if ((m = /fx ?-?(\d)(\d{3})/.exec(n))) return { 4: 30, 6: 38, 8: 50, 9: 55 }[m[1]] || 35;
    if (/phenom ii x6/.test(n)) return 35; if (/phenom ii x4/.test(n)) return 27; if (/phenom/.test(n)) return 20;
    if (/athlon ii x4|athlon x4/.test(n)) return 25; if (/athlon/.test(n)) return 20;
    if (/core 2 quad|q[89]\d{3}/.test(n)) return 20; if (/core 2 duo|e[78]\d{3}/.test(n)) return 12;
    if (/pentium|celeron/.test(n)) return /g[67]\d{3}|gold/.test(n) ? 45 : 25;
    if (/xeon/.test(n)) return null; // too varied to guess
    return null;
}

// ---- Memory -------------------------------------------------------------------------------------
function ramGb(text) {
    const m = /(\d+(?:[.,]\d+)?)\s*(gb|mb|g)\b/i.exec(String(text || ""));
    if (!m) return null;
    const v = Number(m[1].replace(",", "."));
    return /mb/i.test(m[2]) ? v / 1024 : v;
}

// ---- Steam's requirements -------------------------------------------------------------------
const plain = (html) => String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/li>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

// "Graphics: GeForce GTX 1060 6GB or Radeon RX 580 8GB" -> { text, options: [names] }
function field(text, labels) {
    const re = new RegExp(`^\\s*(?:${labels})\\s*:\\s*(.+)$`, "im");
    const m = re.exec(text);
    return m ? m[1].trim() : null;
}
const options = (s) => String(s || "").split(/\s*(?:\bor\b|\/|\||,|;|\bou\b)\s*/i).map((x) => x.trim()).filter(Boolean);

// One side (minimum or recommended) of Steam's requirements:
// { gpu: { text, score }, cpu: { text, score }, ram: { text, gb } }
function readRequirements(html) {
    const text = plain(html);
    if (!text.trim()) return null;
    const gpuText = field(text, "Graphics|Video Card|Video|GPU");
    const cpuText = field(text, "Processor|CPU");
    const ramText = field(text, "Memory|RAM");
    // any one of the cards or processors named will do: the slowest one recognised sets the bar
    const lowest = (list, score) => {
        const s = list.map(score).filter((x) => typeof x === "number");
        return s.length ? Math.min(...s) : null;
    };
    return {
        gpu: gpuText ? { text: gpuText, score: lowest(options(gpuText), gpuScore) } : null,
        cpu: cpuText ? { text: cpuText, score: lowest(options(cpuText), cpuScore) } : null,
        ram: ramText ? { text: ramText, gb: ramGb(ramText) } : null
    };
}

// How this PC does against one part: "great" (meets recommended), "ok"
// (meets minimum), "below", or "unknown"
function partState(mine, min, rec) {
    if (mine == null || (min == null && rec == null)) return "unknown";
    if (rec != null && mine >= rec * 0.9) return "great";
    if (min != null && mine >= min * 0.9) return "ok";
    if (min == null && rec != null) return mine >= rec * 0.6 ? "ok" : "below";
    return "below";
}

// The whole answer: { verdict, parts: [{id, yours, min, rec, state}], weakest }
function compare(pc, minimum, recommended) {
    const min = minimum || {}, rec = recommended || {};
    const ramRound = (gb) => (gb >= 1 ? `${Math.round(gb)} GB` : `${Math.round(gb * 1024)} MB`);
    const parts = [
        { id: "gpu", yours: pc.gpu && pc.gpu.name, mine: pc.gpu && pc.gpu.score, min: min.gpu, rec: rec.gpu, key: "score" },
        { id: "cpu", yours: pc.cpu && pc.cpu.name, mine: pc.cpu && pc.cpu.score, min: min.cpu, rec: rec.cpu, key: "score" },
        { id: "ram", yours: pc.ramGb ? ramRound(pc.ramGb) : null, mine: pc.ramGb, min: min.ram, rec: rec.ram, key: "gb" }
    ].filter((p) => p.min || p.rec).map((p) => {
        // memory: a 16 GB PC shows 15.8 GB, so round before comparing
        const mine = p.id === "ram" && p.mine ? Math.round(p.mine) : p.mine;
        const state = partState(mine, p.min && p.min[p.key], p.rec && p.rec[p.key]);
        return { id: p.id, yours: p.yours || null, min: p.min ? p.min.text : null, rec: p.rec ? p.rec.text : null, state };
    });
    if (!parts.length) return { verdict: null, parts };
    // the graphics card decides most games: without it, no verdict but "below" when something else is short
    const below = parts.find((p) => p.state === "below");
    const gpu = parts.find((p) => p.id === "gpu");
    let verdict;
    if (below) verdict = "below";
    else if (!gpu || gpu.state === "unknown") verdict = "unknown";
    else if (parts.every((p) => p.state === "great")) verdict = "great";
    else verdict = "ok";
    return { verdict, parts, weakest: below ? below.id : null };
}

// The name Chromium reports: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti SUPER (0x00002705) Direct3D11 vs_5_0 ps_5_0, D3D11)"
function gpuFromRenderer(s) {
    const m = /ANGLE \([^,]*,\s*(.+?)(?:\s*\(0x[0-9a-f]+\))?\s+(?:Direct3D|OpenGL|Vulkan|Metal)/i.exec(String(s || ""));
    return m ? m[1].trim() : null;
}

module.exports = { gpuScore, cpuScore, ramGb, readRequirements, compare, partState, gpuFromRenderer, plain, options };

}
} };
__defs[52] = { file: "/app/engine/game-guides.js", deps: {"../services/http":16,"../services/alerts":34,"../services/game-guides":53,"./core/data":27}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Guides & mods for a game in your Library (services/game-guides.js picks and
// orders them). What this looks up, all free and without keys:
//  * Wikidata, by the game's Steam id: its own wiki, its wiki.gg and Fandom
//    wikis, its PCGamingWiki page, and its mod.io and Thunderstore pages;
//  * Nexus Mods' public list of games (kept a week);
//  * Steam: whether the game has a Workshop.
// What a game has is kept for 30 days, so opening the menu again costs nothing.
"use strict";
const { httpsGetJson, httpsGetJsonPlain } = require("../services/http");
const { normalizeName } = require("../services/alerts");
const guides = require("../services/game-guides");
const data = require("./core/data");

const FILE = "cache-game-guides.json", TTL = 30 * 86400e3, KEEP = 500;
const NEXUS_FILE = "cache-nexus-games.json", NEXUS_TTL = 7 * 86400e3;
const ID_FILE = "cache-steam-ids.json";
const UA = { "User-Agent": "Riftgate/2 (https://github.com/Raidex81/riftgate; game guides)", Accept: "application/sparql-results+json" };

// Wikidata properties: Fandom wiki, wiki.gg wiki, official wiki URL, PCGamingWiki, mod.io, Thunderstore
const PROPS = { P4073: "fandom", P11994: "wikigg", P12203: "official", P6337: "pcgw", P12303: "modio", P13395: "thunderstore" };
async function wikidata(appid) {
    const q = `SELECT ?p ?v WHERE { ?g wdt:P1733 "${appid}" . VALUES ?p { ${Object.keys(PROPS).map((p) => `wdt:${p}`).join(" ")} } ?g ?p ?v . }`;
    const r = await httpsGetJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, UA, 15000);
    const rows = (r && r.results && r.results.bindings) || [];
    const out = { fandom: [], wikigg: [], official: [], pcgw: null, modio: null, thunderstore: null };
    for (const b of rows) {
        const key = PROPS[String(b.p && b.p.value).split("/").pop()];
        const v = b.v && b.v.value;
        if (!key || !v) continue;
        if (Array.isArray(out[key])) { if (!out[key].includes(v)) out[key].push(v); } else if (!out[key]) out[key] = v;
    }
    return out;
}

let nexusP = null;
function nexusGames() {
    const saved = data.loadCache(NEXUS_FILE);
    if (saved && Date.now() - (saved.at || 0) < NEXUS_TTL) return Promise.resolve(saved.games);
    if (!nexusP) nexusP = httpsGetJsonPlain("https://data.nexusmods.com/file/nexus-data/games.json", 20000)
        .then((list) => {
            const games = (Array.isArray(list) ? list : []).filter((g) => g && g.domain_name && g.name && (g.mods || 0) > 0)
                .map((g) => ({ name: g.name, domain_name: g.domain_name, mods: g.mods }));
            data.saveCache(NEXUS_FILE, { at: Date.now(), games });
            return games;
        })
        .catch(() => (saved ? saved.games : []))
        .finally(() => { nexusP = null; });
    return nexusP;
}

async function workshopOf(appid) {
    const r = await httpsGetJsonPlain(`https://store.steampowered.com/api/appdetails?appids=${appid}&l=english`, 12000);
    const d = r && r[appid] && r[appid].success ? r[appid].data : null;
    return !!(d && Array.isArray(d.categories) && d.categories.some((c) => c && c.id === 30));
}

async function steamIdFor(title) {
    const key = normalizeName(title);
    if (!key) return null;
    const all = data.loadCache(ID_FILE) || {};
    if (key in all) return all[key];
    const r = await httpsGetJsonPlain(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(String(title).slice(0, 80))}&cc=us&l=english`, 10000);
    const hit = ((r && r.items) || []).find((it) => normalizeName(it.name) === key);
    const now = data.loadCache(ID_FILE) || {};
    now[key] = hit ? String(hit.id) : null;
    data.saveCache(ID_FILE, now);
    return now[key];
}

// What a game has (kept 30 days); a part that couldn't be looked up is tried again next time
async function factsFor(title, appid) {
    const key = appid ? `steam:${appid}` : `name:${normalizeName(title)}`;
    const all = data.loadCache(FILE) || {};
    const saved = all[key];
    if (saved && Date.now() - (saved.at || 0) < TTL && saved.complete) return saved;
    const [wd, workshop, games] = await Promise.all([
        appid ? wikidata(appid).catch(() => undefined) : null,
        appid ? workshopOf(appid).catch(() => undefined) : false,
        nexusGames()
    ]);
    const index = guides.nexusIndex(games);
    const nexus = index.get(guides.norm(title)) || index.get(guides.norm(String(title).replace(/^the /i, ""))) || null;
    const facts = { at: Date.now(), wd: wd === undefined ? (saved && saved.wd) || null : wd, workshop: workshop === undefined ? !!(saved && saved.workshop) : workshop, nexus, complete: wd !== undefined && workshop !== undefined };
    const now = data.loadCache(FILE) || {};
    now[key] = facts;
    const keys = Object.keys(now);
    if (keys.length > KEEP) keys.sort((a, b) => (now[a].at || 0) - (now[b].at || 0)).slice(0, keys.length - KEEP).forEach((k) => delete now[k]);
    data.saveCache(FILE, now);
    return facts;
}

function register(ipcMain) {
    // { best, groups: [{ id, label, links: [{ label, url, note }] }] }
    ipcMain.handle("r2-game-guides", async (event, q = {}) => {
        const title = typeof q.title === "string" ? q.title.trim().slice(0, 200) : "";
        if (!title) return null;
        let appid = /^\d{1,10}$/.test(String(q.steamAppId || "")) ? String(q.steamAppId) : null;
        const lang = typeof q.lang === "string" && /^[a-z]{2}$/.test(q.lang) ? q.lang : "en";
        try { if (!appid) appid = await steamIdFor(title); } catch (e) { /* no Steam id: the rest still works */ }
        const f = await factsFor(title, appid).catch(() => ({}));
        return guides.build({ title, appid, wd: f.wd || null, nexus: f.nexus || null, workshop: !!f.workshop, lang });
    });
}

module.exports = { register };

}
} };
__defs[53] = { file: "/app/services/game-guides.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Guides & mods for a game: the sites worth opening while you play it (wikis
// and databases), where its mods are, and its community guides. Pure data
// and matching, no network (engine/game-guides.js fetches what this needs:
// the wiki ids Wikidata keeps for each Steam game, Nexus Mods' list of
// games, Steam's Workshop flag).
//
// The best site comes first. For the games below it's picked by hand (the
// database players actually use, like Method.gg's for Dune: Awakening);
// otherwise it's the game's own wiki, then its wiki.gg or Fandom wiki.
"use strict";

const norm = (s) => String(s || "").toLowerCase().replace(/[™®©]/g, "").replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();

// Picked by hand: the sites players use for these games. steam: Steam app ids;
// names: for copies that aren't from Steam (normalised, as norm() gives).
const G = (label, url, note) => ({ label, url, note });
const CURATED = [
    { steam: ["1172710"], names: ["dune awakening"], guides: [G("Method.gg database", "https://www.method.gg/dune-awakening/database", "Weapons, armour, items, augmentations, crafting")] },
    { steam: ["1245620"], names: ["elden ring"], guides: [G("Elden Ring Wiki (Fextralife)", "https://eldenring.wiki.fextralife.com/Elden+Ring+Wiki", "Weapons, builds, bosses, maps, quests")] },
    { steam: ["374320"], names: ["dark souls iii", "dark souls 3"], guides: [G("Dark Souls 3 Wiki (Fextralife)", "https://darksouls3.wiki.fextralife.com/Dark+Souls+3+Wiki", "Weapons, builds, bosses, maps")] },
    { steam: ["435150"], names: ["divinity original sin 2", "divinity original sin 2 definitive edition"], guides: [G("Divinity: Original Sin 2 Wiki (Fextralife)", "https://divinityoriginalsin2.wiki.fextralife.com/Divinity+Original+Sin+2+Wiki", "Builds, skills, quests, items")] },
    { steam: ["2344520"], names: ["diablo iv", "diablo 4"], guides: [G("Maxroll (Diablo IV)", "https://maxroll.gg/d4", "Builds, tier lists, items, planners")] },
    { steam: ["238960"], names: ["path of exile"], guides: [G("PoE Wiki", "https://www.poewiki.net/", "The community wiki"), G("PoEDB", "https://poedb.tw/us/", "Items, mods, skills, passives"), G("Maxroll (Path of Exile)", "https://maxroll.gg/poe", "Builds and guides")] },
    { steam: ["2694490"], names: ["path of exile 2"], guides: [G("PoE2DB", "https://poe2db.tw/us/", "Items, mods, skills, passives"), G("Maxroll (Path of Exile 2)", "https://maxroll.gg/poe2", "Builds and guides")] },
    { steam: ["1599340"], names: ["lost ark"], guides: [G("Maxroll (Lost Ark)", "https://maxroll.gg/lost-ark", "Builds, engravings, guides")] },
    { steam: ["899770"], names: ["last epoch"], guides: [G("Last Epoch Tools", "https://www.lastepochtools.com/", "Items, skills, planner"), G("Maxroll (Last Epoch)", "https://maxroll.gg/last-epoch", "Builds and guides")] },
    { steam: ["219990"], names: ["grim dawn"], guides: [G("GrimTools", "https://www.grimtools.com/", "Items, monsters, build calculator")] },
    { steam: ["1086940"], names: ["baldur s gate 3"], guides: [G("bg3.wiki", "https://bg3.wiki/", "Classes, items, quests, builds")] },
    { steam: ["230410"], names: ["warframe"], guides: [G("Warframe Wiki", "https://wiki.warframe.com/", "Frames, weapons, mods, drops")] },
    { steam: ["1085660"], names: ["destiny 2"], guides: [G("light.gg", "https://www.light.gg/", "Weapons, rolls, armour database")] },
    { steam: ["582010"], names: ["monster hunter world"], guides: [G("Kiranico (Monster Hunter: World)", "https://mhworld.kiranico.com/", "Monsters, weapons, armour, items")] },
    { steam: ["427520"], names: ["factorio"], guides: [G("Factorio Wiki", "https://wiki.factorio.com/", "The official wiki")] },
    { steam: ["294100"], names: ["rimworld"], guides: [G("RimWorld Wiki", "https://rimworldwiki.com/", "The official wiki")] },
    { steam: ["440"], names: ["team fortress 2"], guides: [G("Team Fortress Wiki", "https://wiki.teamfortress.com/", "The official wiki")] },
    { steam: ["72850", "489830"], names: ["the elder scrolls v skyrim", "the elder scrolls v skyrim special edition", "skyrim"], guides: [G("UESP (Skyrim)", "https://en.uesp.net/wiki/Skyrim:Skyrim", "Quests, items, places, characters")] },
    { steam: ["252490"], names: ["rust"], guides: [G("Rust wiki (RustClash)", "https://wiki.rustclash.com/", "Items, raiding costs, crafting")] },
    { steam: ["1063730"], names: ["new world", "new world aeternum"], guides: [G("NWDB", "https://nwdb.info/", "Items, recipes, maps")] },
    { steam: ["1284210"], names: ["guild wars 2"], guides: [G("Guild Wars 2 Wiki", "https://wiki.guildwars2.com/", "The official wiki")] },
    { steam: ["570"], names: ["dota 2"], guides: [G("Liquipedia (Dota 2)", "https://liquipedia.net/dota2/", "Heroes, items, tournaments")] },
    { steam: ["730"], names: ["counter strike 2", "counter strike global offensive"], guides: [G("Liquipedia (Counter-Strike)", "https://liquipedia.net/counterstrike/", "Maps, weapons, teams, tournaments")] },
    { steam: ["1623730"], names: ["palworld"], guides: [G("Palworld Wiki", "https://palworld.wiki.gg/", "Pals, breeding, items, maps")] },
    { steam: ["553850"], names: ["helldivers 2"], guides: [G("Helldivers Wiki", "https://helldivers.wiki.gg/", "Stratagems, weapons, enemies")] },
    // not on Steam
    { names: ["world of warcraft"], guides: [G("Wowhead", "https://www.wowhead.com/", "Items, quests, guides, talents")], mods: [G("CurseForge (WoW add-ons)", "https://www.curseforge.com/wow", "Add-ons")] },
    { names: ["minecraft", "minecraft launcher"], guides: [G("Minecraft Wiki", "https://minecraft.wiki/", "The community wiki")], mods: [G("Modrinth", "https://modrinth.com/mods", "Mods, mod packs, shaders"), G("CurseForge (Minecraft)", "https://www.curseforge.com/minecraft", "Mods and mod packs")] },
    { names: ["league of legends"], guides: [G("League of Legends Wiki", "https://wiki.leagueoflegends.com/", "Champions, items, runes")] },
    { names: ["escape from tarkov"], guides: [G("tarkov.dev", "https://tarkov.dev/", "Ammo, items, prices, maps, quests"), G("Escape from Tarkov Wiki", "https://escapefromtarkov.fandom.com/", "The community wiki")] }
];
const BY_STEAM = new Map(), BY_NAME = new Map();
CURATED.forEach((c) => { (c.steam || []).forEach((id) => BY_STEAM.set(id, c)); (c.names || []).forEach((n) => BY_NAME.set(n, c)); });
const curatedFor = (title, appid) => (appid && BY_STEAM.get(String(appid))) || BY_NAME.get(norm(title)) || null;

// a wiki id that is the game's name ("eldenring" for Elden Ring), not a side wiki ("stardewmodding")
const sameName = (id, title) => { const a = norm(id).replace(/ /g, ""), b = norm(title).replace(/ /g, ""); return !!a && (a === b || b.startsWith(a) || a.startsWith(b)); };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
// a wiki in your language if there's one, else the English (or first) one.
// Fandom ids are "eldenring" or "pt-br.valheim"; wiki URLs have a language before the host ("pt.stardewvalleywiki.com")
function pickLang(list, lang, langOf) {
    if (!list || !list.length) return null;
    const mine = lang && lang !== "en" ? list.find((x) => { const l = langOf(x); return l && (l === lang || l.startsWith(lang + "-")); }) : null;
    return mine || list.find((x) => !langOf(x)) || null; // never a third language
}
const fandomLang = (id) => (String(id).includes(".") ? String(id).split(".")[0] : null);
const urlLang = (u) => { const h = host(u).split("."); return h.length > 2 && /^[a-z]{2}(-[a-z]{2})?$/.test(h[0]) ? h[0] : null; };

// wd: what Wikidata keeps for the game ({ fandom: [], wikigg: [], official: [], pcgw, modio, thunderstore })
// nexus: { domain, mods } on Nexus Mods; workshop: the game has a Steam Workshop
function build({ title, appid = null, wd = null, nexus = null, workshop = false, lang = "en" } = {}) {
    const guides = [], mods = [], community = [];
    const seen = new Set();
    const add = (list, l) => { const k = host(l.url) + new URL(l.url).pathname.replace(/\/+$/, ""); if (seen.has(k)) return; seen.add(k); list.push(l); };
    const cur = curatedFor(title, appid);
    if (cur) { (cur.guides || []).forEach((l) => add(guides, l)); (cur.mods || []).forEach((l) => add(mods, l)); }
    if (wd) {
        // English first (usually the fullest), then the one in your language if there is one
        const both = (list, langOf) => [pickLang(list, "en", langOf), lang !== "en" ? pickLang(list, lang, langOf) : null].filter((x, i, a) => x && a.indexOf(x) === i);
        const yours = (x, langOf) => (langOf(x) ? ` · in your language (${langOf(x)})` : "");
        both(wd.official, urlLang).forEach((u) => add(guides, G(`${title} wiki`, u, `The game's own wiki · ${host(u)}${yours(u, urlLang)}`)));
        const gg = (wd.wikigg || []).find((id) => /^[a-z0-9-]+$/i.test(id));
        if (gg) add(guides, G(sameName(gg, title) ? `${title} Wiki (wiki.gg)` : `${gg}.wiki.gg`, `https://${gg}.wiki.gg/`, `Community wiki · ${gg}.wiki.gg`));
        both(wd.fandom, fandomLang).forEach((fd) => {
            const base = String(fd).split(".").pop(), l = fandomLang(fd);
            add(guides, G(sameName(base, title) ? `${title} Wiki (Fandom)` : `${base}.fandom.com`, `https://${base}.fandom.com/${l ? l + "/" : ""}`, `Community wiki · ${base}.fandom.com${l ? "/" + l : ""}${yours(fd, fandomLang)}`));
        });
        if (wd.pcgw) add(guides, G("PCGamingWiki", `https://www.pcgamingwiki.com/wiki/${encodeURIComponent(wd.pcgw).replace(/%2F/g, "/")}`, "Fixes, settings, where saves live"));
        if (wd.modio) add(mods, G("mod.io", `https://mod.io/g/${encodeURIComponent(wd.modio)}`, "Mods for this game"));
        if (wd.thunderstore) add(mods, G("Thunderstore", `https://thunderstore.io/c/${encodeURIComponent(wd.thunderstore)}/`, "Mods, with a mod manager"));
    }
    if (!(wd && wd.pcgw) && appid) add(guides, G("PCGamingWiki", `https://www.pcgamingwiki.com/api/appid.php?appid=${appid}`, "Fixes, settings, where saves live"));
    if (nexus && nexus.domain) add(mods, G("Nexus Mods", `https://www.nexusmods.com/${nexus.domain}/mods/`, nexus.mods ? `${nexus.mods.toLocaleString("en-US")} mods` : "Mods for this game"));
    if (appid && workshop) add(mods, G("Steam Workshop", `https://steamcommunity.com/app/${appid}/workshop/`, "Mods and maps, installed by Steam"));
    if (appid) {
        add(community, G("Steam guides", `https://steamcommunity.com/app/${appid}/guides/`, "Written by players"));
        add(community, G("Steam discussions", `https://steamcommunity.com/app/${appid}/discussions/`, "Questions and answers"));
    }
    const q = encodeURIComponent(`${title} wiki`);
    community.push(G("Search the web", `https://duckduckgo.com/?q=${q}`, `"${title} wiki"`));
    // the best: a hand-picked site, else the game's own wiki, else a community wiki (PCGamingWiki is for fixes, not for playing)
    const best = guides.find((l) => l.label !== "PCGamingWiki") || null;
    return {
        best,
        groups: [
            { id: "guides", label: "Wikis & databases", links: guides },
            { id: "mods", label: "Mods", links: mods },
            { id: "community", label: "Community", links: community }
        ].filter((g) => g.links.length)
    };
}

// Nexus Mods' list of games, by normalised name (and without a subtitle's "the")
function nexusIndex(games) {
    const m = new Map();
    for (const g of games || []) {
        if (!g || !g.domain_name || !g.name) continue;
        const v = { domain: g.domain_name, mods: g.mods || 0 };
        const k = norm(g.name);
        if (!m.has(k) || (m.get(k).mods || 0) < v.mods) m.set(k, v);
    }
    return m;
}

module.exports = { build, nexusIndex, curatedFor, norm, CURATED };

}
} };
__defs[54] = { file: "/app/engine/videos.js", deps: {"../services/http":16,"../services/videos":55,"./core/data":27,"./providers":13}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// The Watch page: the most watched videos of the last two weeks from hand-picked
// game, film, TV and book channels (services/videos.js). Read from YouTube's
// public channel feeds, which are free and need no key: the page never touches
// the YouTube search quota that trailers and boss videos share. Kept for two
// hours; if YouTube can't be reached, the last ones are shown.
"use strict";
const { httpsGetTextPlain, runWithConcurrencyLimit } = require("../services/http");
const videos = require("../services/videos");
const data = require("./core/data");
const providers = require("./providers");

const FILE = "cache-videos.json", TTL = 2 * 3600e3, V = 2;

let pending = null;
async function readAll() {
    const jobs = [...videos.SECTIONS.flatMap((s) => s.channels.map(([id, name]) => ({ section: s.id, id, name }))),
        ...videos.TOPICS.flatMap((t) => t.channels.map(([id, name]) => ({ section: `topic:${t.id}`, id, name })))];
    const got = await runWithConcurrencyLimit(jobs, 6, async (j) => {
        const r = await httpsGetTextPlain(videos.feedUrl(j.id), 12000);
        if (!r || r.statusCode !== 200) throw new Error(`YouTube answered ${r && r.statusCode}`);
        return videos.parseFeed(r.body).map((v) => ({ ...v, channel: v.channel || j.name, channelId: v.channelId || j.id }));
    });
    const by = {};
    let ok = 0;
    got.forEach((g, i) => { const sec = jobs[i].section; by[sec] = by[sec] || []; if (g.status === "fulfilled") { ok++; by[sec].push(...g.value); } });
    if (!ok) throw new Error("YouTube's channel feeds didn't answer");
    return { at: Date.now(), v: V, all: by };
}

function load({ fresh = false } = {}) {
    const saved = data.loadCache(FILE);
    if (!fresh && saved && saved.all && saved.v === V && Date.now() - (saved.at || 0) < TTL) return Promise.resolve(saved);
    if (!pending) pending = readAll().then((v) => { data.saveCache(FILE, v); return v; })
        .catch((err) => { if (saved && saved.all) { providers.servedSaved(saved.at); return saved; } throw err; })
        .finally(() => { pending = null; });
    return pending;
}

function register(ipcMain) {
    // { at, sections: [{ id, label, interest, videos }], trending: [{ id, label, interests, videos }], yours } (days: 7, 14 or 31; titles: your games and shows, for "About yours")
    ipcMain.handle("r2-videos", async (event, q = {}) => {
        const days = [7, 14, 31].includes(Number(q && q.days)) ? Number(q.days) : 14;
        const titles = Array.isArray(q && q.titles) ? q.titles.filter((t) => typeof t === "string").slice(0, 400).map((t) => t.slice(0, 120)) : [];
        try {
            const v = await load({ fresh: !!(q && q.fresh) });
            const sections = videos.SECTIONS.map((s) => ({ id: s.id, label: s.label, interest: s.interest, channels: s.channels.map(([, n]) => n),
                videos: videos.mostWatched(v.all[s.id] || [], { days, max: 24 }) }));
            const everything = Object.values(v.all).flat();
            const recent = videos.mostWatched(everything, { days: 31, max: 400 });
            // trending, per topic: the topic's own channels and the Watch sections' that belong to it
            const per = {};
            for (const [key, list] of Object.entries(v.all)) for (const x of list) {
                const t = key.startsWith("topic:") ? key.slice(6) : videos.topicOf(key, x.channelId);
                if (t) (per[t] = per[t] || []).push({ ...x, topic: t });
            }
            const trending = videos.TOPICS.map((t) => ({ id: t.id, label: t.label, interests: t.interests, videos: videos.trending(per[t.id] || [], { max: 30 }) }));
            return { at: v.at, days, sections, trending, yours: videos.aboutYours(recent, titles, 12) };
        } catch (err) { return { error: err.message || "YouTube couldn't be reached" }; }
    });
}

module.exports = { register };

}
} };
__defs[55] = { file: "/app/services/videos.js", deps: {}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// The Watch page's videos (engine/videos.js fetches them). Pure: which YouTube
// channels each section follows, reading a channel's public feed, and picking
// the most watched videos of the last days. YouTube's channel feeds
// (youtube.com/feeds/videos.xml) are free and need no key, so the page costs
// none of the YouTube search quota that trailers share.
"use strict";

// Hand-picked channels per section (every id checked against its channel's feed).
// A section's videos are the most watched of all its channels together.
const SECTIONS = [
    { id: "games", label: "Games", interest: "games", channels: [
        ["UCKy1dAqELo0zrOtPkf0eTMw", "IGN"], ["UCbu2SsF-Or3Rsn3NxqODImw", "GameSpot"], ["UC-2Y8dQb0S6DtpxNgAKoJKA", "PlayStation"],
        ["UCjBp_7RuDBUYbd1LegWEJ8g", "Xbox"], ["UCGIY_O-8vW4rfX98KlMkvRg", "Nintendo of America"], ["UChmZ6QbxgHlmX3ISIHxIpQQ", "Steam"],
        ["UCgaPRP68bbyHnfkPhWWBrNw", "PC Gamer"], ["UCJx5KP-pCUmL9eZUv-mIcNw", "GameTrailers"]] },
    { id: "free", label: "Free to play", interest: "free", channels: [
        ["UC5Qk8mWBwtMyEj7iQQYRk1A", "Epic Games"], ["UClG8odDC8TS6Zpqk9CGVQiQ", "Fortnite"], ["UC2t5bjwHdUX4vM2g8TRDq5g", "League of Legends"],
        ["UC8CX0LD98EDXl4UYX1MDCXg", "VALORANT"], ["UCiS882YPwZt1NfaM0gR0D9Q", "Genshin Impact"], ["UC2PeMPA8PAOp-bynLoCeMLA", "Honkai: Star Rail"],
        ["UCWzmOSSiSPbVnVu3ZAyDx2w", "Marvel Rivals"], ["UC0ZV6M2THA81QT9hrVWJG3A", "Apex Legends"], ["UCBIdHvSAyoud-CNZOVKW2-w", "Warframe"],
        ["UCBjQwd62OJgixzW49TKGERg", "Rocket League"], ["UCjiPEaapiHbJMoAdi_L8fNA", "Roblox"]] },
    { id: "movies", label: "Movies", interest: "screen", channels: [
        ["UCjmJDM5pRKbUlVIzDYYWb6g", "Warner Bros."], ["UCq0OueAsdxH6b8nyAspwViw", "Universal Pictures"], ["UCz97F7dMxBNOfGYu3rx8aCw", "Sony Pictures"],
        ["UCF9imwPMSGz4Vq1NiTWCC7g", "Paramount Pictures"], ["UCvC4D8onUfXzvjTOM-dBfEA", "Marvel Entertainment"], ["UCuPivVjnfNo4mb3Oog_frZg", "A24"],
        ["UCi8e0iOVk1fEOogdfu4YgfA", "Rotten Tomatoes Trailers"]] },
    { id: "series", label: "Series", interest: "screen", channels: [
        ["UCWOA1ZGywLbqmigxE4Qlvuw", "Netflix"], ["UCQJWtTnAHhEG5w4uN0udnUQ", "Prime Video"], ["UCx-KWLTKlB83hDI6UKECtJQ", "HBO Max"],
        ["UCVTQuK2CaWaTgSsoNkn5AiQ", "HBO"], ["UC1Myj674wRVXB9I4c6Hm5zA", "Apple TV"], ["UCIrgJInjLS2BhlHOMDW7v0g", "Disney Plus"],
        ["UCE5mQnNl8Q4H2qcv4ikaXeA", "Hulu"], ["UC6pGDc4bFGD1_36IKv3FnYg", "Crunchyroll"], ["UCBSs9x2KzSLhyyA9IKyt4YA", "Netflix Anime"]] },
    { id: "books", label: "Books", interest: "books", channels: [
        ["UCw--xPGVVxYzRsWyV1nFqgg", "Daniel Greene"], ["UCy6Qlkv2hif7KPtmMmNUGUw", "PeruseProject"], ["UCmT3SYwGCZvzFLTo_18Cvnw", "BooksandLala"],
        ["UCW5R53ckTBE4JJtUmc64lng", "BookswithEmilyFox"], ["UCOkc2PP2lPDUMLg0p6rGGDQ", "polandbananasBOOKS"], ["UC6i_QSkT7pCQH1llVVGd6cA", "readwithcindy"]] }
];

// Trending: news, review and fan channels about each topic Riftgate covers (not only the
// studios' own), so a video about any game, film, series, anime or book can show up,
// whether or not it's in Riftgate. Every id checked against its channel's feed.
const TOPICS = [
    { id: "games", label: "Games", interests: ["games", "free"], channels: [
        ["UCNvzD7Z-g64bPXxGzaQaa4g", "gameranx"], ["UCZ7AeeVbyslLM_8-nVy2B8Q", "Skill Up"], ["UC9PBzalIcEQCsiIkq36PyUA", "Digital Foundry"],
        ["UCo_IB5145EVNcf8hw1Kku7w", "The Game Theorists"], ["UCsvn_Po0SmunchJYOWpOxMg", "videogamedunkey"], ["UCXIvhdNOzEdpdCSxTzsJm6w", "LegacyKillaHD"],
        ["UCmXH6CX_juGwNFTj3PESdoA", "MrMattyPlays"], ["UCK9_x1DImhU-eolIay5rb2Q", "ACG"], ["UCT6QFE3peNry9PdO5uGj96g", "Kinda Funny Games"],
        ["UCl7ZXbZUCWI2Hz--OrO4bsA", "Nintendo Life"], ["UCK-65DO2oOxxMwphl2tYtcw", "Game Informer"], ["UCciKycgzURdymx-GRSY2_dA", "Eurogamer"],
        ["UCuVxaQDraOja6xKidcmoufA", "Polygon"], ["UC0fDG3byEcMtbOqPMymDNbw", "/noclip"]] },
    { id: "screen", label: "Films & series", interests: ["screen"], channels: [
        ["UCSJPFQdZwrOutnmSFYtbstA", "The Critical Drinker"], ["UC7v3-2K1N84V67IF-WTRG-Q", "Jeremy Jahns"], ["UC7yRILFFJ2QZCykymr8LPwA", "New Rockstars"],
        ["UCL8h3ri2WN_-IbviBlWtUcQ", "CinemaWins"], ["UC3sznuotAs2ohg_U__Jzj_Q", "The Film Theorists"], ["UCYUQQgogVeQY8cMQamhHJcg", "CinemaSins"],
        ["UCCqEeDAUf4Mg0GgEN658tkA", "Chris Stuckmann"], ["UCgRQHK8Ttr1j9xCEpCAlgbQ", "Variety"], ["UC_vz6SvmIkYs1_H3Wv2SKlg", "IMDb"],
        ["UCq-O4Sq5kfgFgJN2jcgo8hw", "CinemaBlend"], ["UC2iUwfYi_1FCGGqhOUNx-iA", "ScreenRant"]] },
    { id: "anime", label: "Anime", interests: ["anime"], channels: [
        ["UCcmxOGYGF51T1XsqQLewGtQ", "Trash Taste"], ["UCBs2Y3i14e1NWQxOGliatmg", "Mother's Basement"], ["UC7dF9qfBMXrSlaaFFDvV_Yg", "Gigguk"],
        ["UC14Yc2Qv92DMuyNRlHvpo2Q", "TOHO animation"], ["UCDb0peSmF5rLX7BvuTcJfCw", "Aniplex USA"], ["UC3ETCazlHenpXEsrEJH-k5A", "The Anime Man"]] },
    { id: "books", label: "Books", interests: ["books"], channels: [
        ["UCkSMDOtrKr43OGSSmKnx6tQ", "The Book Leo"], ["UCRfzPJWEHvpak4D4L8HD9hQ", "Bookborn"], ["UCm_DGonIiSrLBGLz0ProiWA", "Mike's Book Reviews"],
        ["UCDPo9-NZFNi2Gwe8LnlvAUQ", "jessethereader"]] }
];
// the Watch sections' channels count for trending too: which topic each belongs to
const SECTION_TOPIC = { games: "games", free: "games", movies: "screen", series: "screen", books: "books" };
const ANIME_CHANNELS = new Set(["UC6pGDc4bFGD1_36IKv3FnYg", "UCBSs9x2KzSLhyyA9IKyt4YA"]); // Crunchyroll, Netflix Anime
const topicOf = (section, channelId) => (ANIME_CHANNELS.has(channelId) ? "anime" : SECTION_TOPIC[section] || null);

const feedUrl = (channelId) => `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;

const XML = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&apos;": "'" };
const unxml = (s) => String(s || "").replace(/&(amp|lt|gt|quot|apos|#39);/g, (m) => XML[m]).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).trim();
const tag = (xml, name) => { const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml); return m ? unxml(m[1]) : null; };
const attr = (xml, name, a) => { const m = new RegExp(`<${name}\\s[^>]*\\b${a}="([^"]*)"`).exec(xml); return m ? unxml(m[1]) : null; };

// A channel's feed: its latest videos (Shorts left out: they're made for phones, and the page plays full videos)
function parseFeed(xml) {
    const channel = tag(String(xml || "").split("<entry>")[0], "title");
    return String(xml || "").split("<entry>").slice(1).map((e) => {
        const id = tag(e, "yt:videoId");
        if (!id || !/^[\w-]{11}$/.test(id)) return null;
        const link = attr(e, "link", "href") || "";
        return {
            id, title: tag(e, "title") || "", channel: tag(tag(e, "author") || "", "name") || channel || "",
            channelId: tag(e, "yt:channelId") || null, published: tag(e, "published"),
            views: Number(attr(e, "media:statistics", "views")) || 0,
            short: /\/shorts\//.test(link),
            description: (tag(e, "media:description") || "").slice(0, 400)
        };
    }).filter(Boolean);
}

// The most watched of a section's videos published in the last `days` days (or, when that's
// too few, the last month's), one channel never filling more than a third of the row
function mostWatched(videos, { days = 14, max = 24, now = Date.now() } = {}) {
    const fresh = (d) => (videos || []).filter((v) => v && !v.short && v.published && now - Date.parse(v.published) <= d * 86400e3 && now >= Date.parse(v.published) - 3600e3);
    let pool = fresh(days);
    if (pool.length < 8) pool = fresh(Math.max(days, 31));
    const seen = new Set(), perChannel = new Map(), cap = Math.max(3, Math.ceil(max / 3));
    return pool.slice().sort((a, b) => b.views - a.views || Date.parse(b.published) - Date.parse(a.published))
        .filter((v) => { if (seen.has(v.id)) return false; seen.add(v.id); const n = perChannel.get(v.channel) || 0; if (n >= cap) return false; perChannel.set(v.channel, n + 1); return true; })
        .slice(0, max);
}

// Videos about what's yours: a title naming one of your games or shows (whole words, at least
// 4 letters, so "It" or "Up" don't match everything)
function aboutYours(videos, titles, max = 12) {
    const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
    const names = new Map();
    (titles || []).forEach((t) => { const n = norm(t); if (n.length >= 4 && !names.has(n)) names.set(n, String(t).trim()); });
    if (!names.size) return [];
    const out = [];
    for (const v of videos || []) {
        const t = ` ${norm(v.title)} `;
        const hit = [...names.keys()].find((n) => t.includes(` ${n} `));
        if (hit && !out.some((x) => x.id === v.id)) out.push({ ...v, about: names.get(hit) });
    }
    return out.sort((a, b) => b.views - a.views).slice(0, max);
}

// Trending: the videos of the last few days getting the most views an hour (a big video from
// last week and one that took off this morning both count), at most `perChannel` from a channel.
// When the last `hours` hold too few, the last week's.
function trending(videos, { hours = 72, max = 30, perChannel = 3, now = Date.now() } = {}) {
    const age = (v) => (now - Date.parse(v.published)) / 3600e3;
    const fresh = (h) => (videos || []).filter((v) => v && !v.short && v.published && v.views > 0 && age(v) <= h && age(v) >= -1);
    let pool = fresh(hours);
    if (pool.length < 12) pool = fresh(Math.max(hours, 168));
    const seen = new Set(), by = new Map();
    return pool.map((v) => ({ ...v, perHour: Math.round(v.views / (Math.max(age(v), 0) + 2)) }))
        .sort((a, b) => b.perHour - a.perHour || b.views - a.views)
        .filter((v) => { if (seen.has(v.id)) return false; seen.add(v.id); const n = by.get(v.channel) || 0; if (n >= perChannel) return false; by.set(v.channel, n + 1); return true; })
        .slice(0, max);
}

module.exports = { SECTIONS, TOPICS, topicOf, feedUrl, parseFeed, mostWatched, aboutYours, trending, unxml };

}
} };
__defs[56] = { file: "/app/engine/companions.js", deps: {"electron":1}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Companion apps: a game's companion that's an app of its own (the Dune: Awakening
// companion is github.com/Raidex81/dune-companion). Riftgate tells whether it's
// installed on this PC (the app answers its own dune-companion:// links) and opens it.
"use strict";
const { app, shell } = require("electron");

const KNOWN = { dune: { scheme: "dune-companion", download: "https://github.com/Raidex81/dune-companion/releases/latest" } };

function register(ipcMain) {
    ipcMain.handle("r2-companion-status", async (event, id) => {
        const c = KNOWN[id];
        if (!c) return { installed: false };
        let name = "";
        try { name = app.getApplicationNameForProtocol(`${c.scheme}://`) || ""; } catch (e) { name = ""; }
        return { installed: !!name, download: c.download };
    });
    ipcMain.handle("r2-companion-open", async (event, id) => {
        const c = KNOWN[id];
        if (!c) return false;
        try { await shell.openExternal(`${c.scheme}://open`); return true; } catch (e) { return false; }
    });
}

module.exports = { register };

}
} };
__defs[57] = { file: "/app/engine/suggestions.js", deps: {"electron":1,"../services/supabase":11,"./core/data":27,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// New suggestions, for admins: while an admin is signed in, Riftgate looks
// for suggestions made since they last opened Suggestions (every 10 minutes,
// one small request for the newest 20), tells the window how many are new
// (the Suggestions button blinks) and shows a Windows notification for each
// new batch. Nothing is asked when no admin is signed in. What was seen and
// notified is kept per PC in r2-suggestions-seen.json.
"use strict";
const { Notification } = require("electron");
const { supabaseRequest } = require("../services/supabase");
const data = require("./core/data");
const windowRef = require("./core/window");

const FILE = () => data.file("r2-suggestions-seen.json");
const EVERY = 10 * 60 * 1000;
const PATH = "suggestions?select=id,username,suggestion_text,created_at&order=created_at.desc&limit=20";

// "[Bug] It crashes" -> { kind: "Bug", text: "It crashes" }
function parse(raw) {
    const text = String(raw || "");
    const m = /^\[(Bug|Feature Request|Other|App submission)\]\s*/.exec(text);
    return m ? { kind: m[1] === "Feature Request" ? "Feature request" : m[1], text: text.slice(m[0].length) } : { kind: null, text };
}

// The suggestions newer than `since` that someone else made
function fresh(list, since, me) {
    const mine = String(me || "").replace(/_(adm|root)$/i, "").toLowerCase();
    return (Array.isArray(list) ? list : [])
        .filter((s) => s && Date.parse(s.created_at) > since)
        .filter((s) => !mine || String(s.username || "").replace(/_(adm|root)$/i, "").toLowerCase() !== mine);
}

function register(ipcMain, { iconPath }) {
    let watching = null; // the admin's username while one is signed in
    let timer = null;
    let lastCount = 0;

    const state = () => data.readJson(FILE(), null) || {};
    const save = (patch) => data.writeJson(FILE(), { ...state(), ...patch });

    function notify(news) {
        try {
            if (!Notification.isSupported()) return;
            const first = news[0], p = parse(first.suggestion_text);
            const who = first.username || "Someone";
            const n = new Notification({
                title: news.length === 1 ? `New suggestion from ${who}` : `${news.length} new suggestions`,
                body: news.length === 1 ? `${p.kind ? p.kind + ": " : ""}${p.text}`.slice(0, 180) : news.slice(0, 3).map((s) => `${s.username || "Someone"}: ${parse(s.suggestion_text).text}`.slice(0, 60)).join("\n"),
                icon: iconPath(),
                silent: false
            });
            n.on("click", () => { windowRef.show(); windowRef.send("r2-alert-open", { view: "suggestions" }); });
            n.show();
        } catch (e) { console.error("[suggestions] notification failed:", e.message || e); }
    }

    async function check() {
        if (!watching) return { count: 0 };
        const st = state();
        // the first time on this PC: start from now, don't announce the whole history
        if (!st.seenAt) { save({ seenAt: Date.now(), notifiedAt: Date.now() }); return { count: 0 }; }
        let r;
        try { r = await supabaseRequest(PATH, "GET"); } catch (e) { return { count: lastCount }; }
        if (!r || r.statusCode !== 200) return { count: lastCount };
        const unseen = fresh(r.body, st.seenAt, watching);
        const toTell = fresh(r.body, st.notifiedAt || st.seenAt, watching);
        lastCount = unseen.length;
        windowRef.send("r2-suggestions-new", { count: lastCount, latest: toTell.length ? { username: toTell[0].username || null, text: parse(toTell[0].suggestion_text).text.slice(0, 140) } : null, told: toTell.length });
        if (toTell.length) {
            save({ notifiedAt: Math.max(...toTell.map((s) => Date.parse(s.created_at))) });
            notify(toTell);
        }
        return { count: lastCount };
    }

    // the window says who's signed in, and whether they're an admin
    ipcMain.handle("r2-suggestions-watch", async (event, who) => {
        const name = typeof who === "string" && /^[\w.-]{1,40}$/.test(who) ? who : null;
        watching = name;
        clearInterval(timer); timer = null;
        if (!watching) { lastCount = 0; return { count: 0 }; }
        timer = setInterval(() => check().catch(() => {}), EVERY);
        return check();
    });
    // the admin opened Suggestions: everything up to now is seen
    ipcMain.handle("r2-suggestions-seen", async () => {
        save({ seenAt: Date.now(), notifiedAt: Math.max(Date.now(), state().notifiedAt || 0) });
        lastCount = 0;
        return { count: 0 };
    });
}

module.exports = { register, parse, fresh };

}
} };
__defs[58] = { file: "/app/engine/imports.js", deps: {"electron":1,"fs":4,"path":3,"zlib":45,"adm-zip":10,"../services/http":16,"./core/data":27,"./core/settings":26,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Bringing your history in from other sites: the export files Letterboxd,
// Goodreads, IMDb and MyAnimeList give you for free, and your public Steam
// wishlist. Each file becomes a list of plain items (what it is, its title,
// your status, rating and dates); the interface turns them into Journal
// entries without touching anything you already set in Riftgate.
//
// Films and series are matched to TMDB once (so they open like any other
// film in Riftgate), a few at a time; every match is remembered in
// cache-import-matches.json, so importing the same file again asks nothing.
// Books need no lookup (their cover comes from Open Library by ISBN).
"use strict";
const { dialog } = require("electron");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const AdmZip = require("adm-zip");
const { httpsGetJsonPlain } = require("../services/http");
const data = require("./core/data");
const settings = require("./core/settings");
const windowRef = require("./core/window");

const MAX_ITEMS = 5000;
const MAX_FILE = 60 * 1024 * 1024;
const MATCH_FILE = "cache-import-matches.json";

// ---- Reading the files ------------------------------------------------------------
// CSV with quotes, doubled quotes and line breaks inside quotes -> [{ column: value }]
function parseCsv(text) {
    text = String(text || "").replace(/^﻿/, "");
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) {
            if (c === "\"") { if (text[i + 1] === "\"") { cell += "\""; i++; } else q = false; }
            else cell += c;
        } else if (c === "\"") q = true;
        else if (c === ",") { row.push(cell); cell = ""; }
        else if (c === "\n" || c === "\r") {
            if (c === "\r" && text[i + 1] === "\n") i++;
            row.push(cell); cell = "";
            if (row.length > 1 || row[0] !== "") rows.push(row);
            row = [];
        } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    const head = (rows.shift() || []).map((h) => h.trim());
    return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
}

const clean = (s, max = 300) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
const year = (s) => { const m = /\b(1[89]\d\d|20\d\d)\b/.exec(String(s || "")); return m ? Number(m[1]) : null; };
const when = (s) => { const t = Date.parse(String(s || "").replace(/\//g, "-")); return Number.isFinite(t) && t > 0 ? t : null; };
const gems = (v, outOf) => { const n = Number(v); return n > 0 ? Math.min(5, Math.max(1, Math.round((n / outOf) * 5))) : 0; };

// Letterboxd: watched, ratings, diary, reviews, likes and watchlist (the
// export's CSV files, from the zip or picked one by one)
function letterboxd(files) {
    const films = new Map();
    const film = (r) => {
        const title = clean(r.Name), y = year(r.Year);
        if (!title) return null;
        const k = `${title.toLowerCase()}|${y || ""}`;
        if (!films.has(k)) films.set(k, { type: "film", title, year: y, url: /^https:\/\/(boxd\.it|letterboxd\.com)\//.test(r["Letterboxd URI"] || "") ? r["Letterboxd URI"] : null });
        return films.get(k);
    };
    const done = (f, r) => { f.status = "completed"; const t = when(r["Watched Date"]) || when(r.Date); if (t && (!f.at || t > f.at)) f.at = t; };
    for (const r of files["watched.csv"] || []) { const f = film(r); if (f) done(f, r); }
    for (const r of files["diary.csv"] || []) { const f = film(r); if (f) { done(f, r); if (r.Rating) f.rating = gems(r.Rating, 5); } }
    for (const r of files["ratings.csv"] || []) { const f = film(r); if (f) { f.rating = gems(r.Rating, 5) || f.rating; if (!f.status) done(f, r); } }
    for (const r of files["reviews.csv"] || []) { const f = film(r); if (f && r.Review) f.note = clean(r.Review, 1500); }
    for (const r of files["likes/films.csv"] || files["films.csv"] || []) { const f = film(r); if (f) f.favourite = true; }
    for (const r of files["watchlist.csv"] || []) { const f = film(r); if (f && !f.status) { f.status = "planned"; f.added = when(r.Date); } }
    return [...films.values()];
}

// Goodreads: "Export Library" (goodreads_library_export.csv)
const SHELF = { read: "completed", "currently-reading": "progress", "to-read": "planned", "did-not-finish": "dropped", dnf: "dropped", abandoned: "dropped", "on-hold": "hold" };
function goodreads(rows) {
    return rows.map((r) => {
        const title = clean(String(r.Title || "").replace(/\s*\([^()]*#[\d.]+\)\s*$/, ""));
        if (!title) return null;
        const isbn = String(r.ISBN13 || r.ISBN || "").replace(/[^0-9X]/gi, "");
        const shelf = String(r["Exclusive Shelf"] || "").toLowerCase();
        return {
            type: "book", title, author: clean(r.Author, 120), year: year(r["Original Publication Year"]) || year(r["Year Published"]),
            status: SHELF[shelf] || (shelf ? "planned" : null), rating: gems(r["My Rating"], 5),
            at: shelf === "read" ? when(r["Date Read"]) || when(r["Date Added"]) : null, added: when(r["Date Added"]),
            note: clean(r["My Review"], 1500) || undefined, isbn: isbn.length >= 10 ? isbn : null,
            url: /^\d+$/.test(r["Book Id"] || "") ? `https://www.goodreads.com/book/show/${r["Book Id"]}` : null
        };
    }).filter(Boolean);
}

// IMDb: your ratings, your watchlist or any of your lists (CSV export)
const IMDB_TYPE = { movie: "film", tvmovie: "film", video: "film", short: "film", tvspecial: "film", tvshort: "film", tvseries: "series", tvminiseries: "series", videogame: "game" };
function imdb(rows) {
    return rows.map((r) => {
        const type = IMDB_TYPE[String(r["Title Type"] || "").toLowerCase().replace(/[^a-z]/g, "")];
        const title = clean(r.Title);
        if (!type || !title) return null;
        const rating = gems(r["Your Rating"], 10);
        const rated = rating > 0;
        return {
            type, title, year: year(r.Year), imdbId: /^tt\d+$/.test(r.Const || "") ? r.Const : null,
            status: rated ? "completed" : "planned", rating,
            at: rated ? when(r["Date Rated"]) : null, added: when(r.Created) || when(r["Date Rated"]),
            url: /^tt\d+$/.test(r.Const || "") ? `https://www.imdb.com/title/${r.Const}/` : null
        };
    }).filter(Boolean);
}

// MyAnimeList: Export → Anime list (animelist_….xml, or the .xml.gz)
const MAL_STATUS = { completed: "completed", watching: "progress", "plan to watch": "planned", "on-hold": "hold", dropped: "dropped" };
function myAnimeList(xml) {
    const out = [];
    const tag = (block, name) => { const m = new RegExp(`<${name}>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))\\s*</${name}>`).exec(block); return m ? (m[1] !== undefined ? m[1] : m[2]).trim() : ""; };
    const ents = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    for (const m of String(xml).matchAll(/<anime>([\s\S]*?)<\/anime>/g)) {
        const b = m[1];
        const title = clean(ents(tag(b, "series_title")));
        if (!title) continue;
        const id = tag(b, "series_animedb_id");
        const st = MAL_STATUS[tag(b, "my_status").toLowerCase()] || null;
        const eps = Number(tag(b, "series_episodes")) || 0, seen = Number(tag(b, "my_watched_episodes")) || 0;
        out.push({
            type: "anime", title, malId: /^\d+$/.test(id) ? id : null, status: st, rating: gems(tag(b, "my_score"), 10),
            progress: st === "progress" && eps ? Math.round((seen / eps) * 100) : undefined,
            at: st === "completed" ? when(tag(b, "my_finish_date")) : null, added: when(tag(b, "my_start_date")),
            url: /^\d+$/.test(id) ? `https://myanimelist.net/anime/${id}` : null
        });
    }
    return out;
}

// What a file is, and its items: { source, items } or { error }
function readFile(file) {
    const st = fs.statSync(file);
    if (st.size > MAX_FILE) return { error: "That file is too large." };
    const name = path.basename(file).toLowerCase();
    let buf = fs.readFileSync(file);
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
    // a zip: Letterboxd's export (or a zipped MyAnimeList/Goodreads file)
    if (buf[0] === 0x50 && buf[1] === 0x4b) {
        const zip = new AdmZip(buf);
        const files = {};
        for (const e of zip.getEntries()) {
            if (e.isDirectory || e.header.size > MAX_FILE) continue;
            const n = e.entryName.toLowerCase().replace(/^[^/]*letterboxd[^/]*\//, "");
            if (/\.csv$/.test(n)) files[n] = e;
            else if (/\.xml(\.gz)?$/.test(n) && !files.xml) files.xml = e;
        }
        if (files["watched.csv"] || files["ratings.csv"] || files["diary.csv"] || files["watchlist.csv"]) {
            const csvs = {};
            for (const k of ["watched.csv", "diary.csv", "ratings.csv", "reviews.csv", "likes/films.csv", "watchlist.csv"]) if (files[k]) csvs[k] = parseCsv(files[k].getData().toString("utf8"));
            return { source: "letterboxd", items: letterboxd(csvs) };
        }
        const inner = files.xml || Object.values(files)[0];
        if (!inner) return { error: "That zip doesn't hold an export Riftgate knows." };
        buf = inner.getData();
        if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
    }
    const text = buf.toString("utf8");
    if (/<myanimelist>/i.test(text.slice(0, 4000))) {
        if (!/<anime>/.test(text)) return { error: "That's a MyAnimeList manga list. Export your anime list instead." };
        return { source: "myanimelist", items: myAnimeList(text) };
    }
    const rows = parseCsv(text);
    const cols = new Set(Object.keys(rows[0] || {}));
    if (cols.has("Exclusive Shelf") && cols.has("Title")) return { source: "goodreads", items: goodreads(rows) };
    if (cols.has("Const") && cols.has("Title Type")) return { source: "imdb", items: imdb(rows) };
    if (cols.has("Letterboxd URI") && cols.has("Name")) {
        const kind = cols.has("Review") ? "reviews.csv" : cols.has("Watched Date") ? "diary.csv" : cols.has("Rating") ? "ratings.csv" : /watchlist/.test(name) ? "watchlist.csv" : /like/.test(name) ? "likes/films.csv" : "watched.csv";
        return { source: "letterboxd", items: letterboxd({ [kind]: rows }) };
    }
    return { error: "Riftgate doesn't recognise that file. Use the export from Letterboxd, Goodreads, IMDb or MyAnimeList." };
}

function summary(items) {
    const counts = {};
    for (const it of items) counts[it.type] = (counts[it.type] || 0) + 1;
    return {
        counts,
        rated: items.filter((i) => i.rating).length,
        completed: items.filter((i) => i.status === "completed").length,
        planned: items.filter((i) => i.status === "planned").length
    };
}

// ---- Matching films and series to TMDB -------------------------------------------
const tmdbImage = (p, size = "w500") => (p ? `https://image.tmdb.org/t/p/${size}${p}` : null);
async function matchOne(it, tmdb) {
    if (it.type === "film") {
        const q = { query: it.title, include_adult: "false" };
        if (it.year) q.year = String(it.year);
        let r = await tmdb("/search/movie", q);
        let list = (r && r.results) || [];
        if (!list.length && it.year) { r = await tmdb("/search/movie", { query: it.title, include_adult: "false" }); list = (r && r.results) || []; }
        const y = (m) => year(m.release_date);
        const best = list.find((m) => it.year && y(m) === it.year) || list.find((m) => it.year && Math.abs((y(m) || 0) - it.year) === 1) || list[0];
        return best ? { tmdbId: best.id, title: best.title, image: tmdbImage(best.poster_path), backdrop: tmdbImage(best.backdrop_path, "w1280"), date: best.release_date || null, genreIds: (best.genre_ids || []).slice(0, 6) } : null;
    }
    if (it.type === "series" || it.type === "anime") {
        const q = { query: it.title, include_adult: "false" };
        if (it.year && it.type === "series") q.first_air_date_year = String(it.year);
        const r = await tmdb("/search/tv", q);
        const list = (r && r.results) || [];
        const best = it.type === "anime" ? list.find((s) => (s.genre_ids || []).includes(16)) || null : list.find((s) => !it.year || year(s.first_air_date) === it.year) || list[0];
        return best ? { tmdbShowId: best.id, title: best.name, image: tmdbImage(best.poster_path), backdrop: tmdbImage(best.backdrop_path, "w1280"), date: best.first_air_date || null, genreIds: (best.genre_ids || []).slice(0, 6) } : null;
    }
    return null;
}

const matchKey = (it) => `${it.type}|${it.title.toLowerCase()}|${it.year || ""}`;
async function match(items, tmdb, onProgress = () => {}) {
    const memo = data.loadCache(MATCH_FILE) || {};
    const todo = items.filter((it) => (it.type === "film" || it.type === "series" || it.type === "anime") && !(matchKey(it) in memo));
    let done = 0, failed = 0, i = 0;
    onProgress({ done: 0, total: todo.length });
    const worker = async () => {
        while (i < todo.length) {
            const it = todo[i++];
            try { memo[matchKey(it)] = await matchOne(it, tmdb); } catch (err) { failed++; }
            done++;
            if (done % 5 === 0 || done === todo.length) onProgress({ done, total: todo.length });
            if (done % 50 === 0) data.saveCache(MATCH_FILE, memo);
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (todo.length) data.saveCache(MATCH_FILE, memo);
    return { items: items.map((it) => { const m = memo[matchKey(it)]; return m ? { ...it, match: m } : it; }), failed };
}

// ---- Your Steam wishlist (public profiles) ----------------------------------------
async function steamWishlist() {
    const id = String(settings.read().steamId64 || "");
    if (!/^\d{17}$/.test(id)) return { error: "Add your SteamID64 under Settings → Steam playtime first." };
    let r;
    try { r = await httpsGetJsonPlain(`https://api.steampowered.com/IWishlistService/GetWishlist/v1/?steamid=${id}`, 15000); } catch (err) { return { error: "Steam didn't answer. Try again in a moment." }; }
    const ids = (((r && r.response) || {}).items || []).sort((a, b) => (a.priority || 0) - (b.priority || 0)).map((x) => String(x.appid)).filter((x) => /^\d{1,10}$/.test(x)).slice(0, 300);
    if (!ids.length) return { error: "Steam shows no wishlist for your profile. It may be empty, or private: in Steam, Edit Profile → Privacy Settings → Game details: Public." };
    const names = {};
    for (let i = 0; i < ids.length; i += 100) {
        const input = { ids: ids.slice(i, i + 100).map((appid) => ({ appid: Number(appid) })), context: { language: "english", country_code: "US" }, data_request: { include_assets: true } };
        try {
            const g = await httpsGetJsonPlain(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`, 15000);
            for (const s of ((g && g.response) || {}).store_items || []) {
                const a = s.assets || {};
                const file = a.library_capsule || a.header;
                names[s.appid] = { title: clean(s.name, 200), image: a.asset_url_format && file ? `https://shared.fastly.steamstatic.com/store_item_assets/${a.asset_url_format.replace("${FILENAME}", file)}` : `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${s.appid}/header.jpg` };
            }
        } catch (err) { /* those keep their number only, and are left out */ }
    }
    const items = ids.filter((x) => names[x] && names[x].title).map((appid) => ({ steamAppId: appid, ...names[appid] }));
    return items.length ? { items } : { error: "Steam didn't say which games those are. Try again in a moment." };
}

function register(ipcMain, { tmdb }) {
    ipcMain.handle("r2-import-pick", async () => {
        const r = await dialog.showOpenDialog(windowRef.get(), {
            title: "Import your history",
            properties: ["openFile"],
            filters: [{ name: "Exports from Letterboxd, Goodreads, IMDb or MyAnimeList", extensions: ["zip", "csv", "xml", "gz"] }]
        });
        if (r.canceled || !r.filePaths[0]) return { canceled: true };
        try {
            const got = readFile(r.filePaths[0]);
            if (got.error) return got;
            const items = got.items.slice(0, MAX_ITEMS);
            if (!items.length) return { error: "There's nothing in that file to bring in." };
            return { source: got.source, name: path.basename(r.filePaths[0]), items, ...summary(items) };
        } catch (err) {
            return { error: "That file couldn't be read. Is it the export, unchanged?" };
        }
    });
    ipcMain.handle("r2-import-match", async (event, items) => {
        if (!Array.isArray(items)) return { items: [], failed: 0 };
        return match(items.slice(0, MAX_ITEMS), tmdb, (p) => windowRef.send("r2-import-progress", p));
    });
    ipcMain.handle("r2-import-steam-wishlist", async () => steamWishlist());
}

module.exports = { register, parseCsv, readFile, letterboxd, goodreads, imdb, myAnimeList, match, steamWishlist };

}
} };
__defs[59] = { file: "/app/engine/apps.js", deps: {"../services/github":18,"../services/http":16,"../services/supabase":11,"./core/session":37}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Applications: community-recommended apps.
// A public, browsable list of third-party apps recommended by admins —
// this is open content for everyone (like Free Games or Theatre), not
// gated like The Vault. Only adding an app, editing its description, or
// removing it requires admin credentials, checked server-side via the
// exact same verify_admin_login every other admin-gated action in this
// app already uses (so this works for regular admins and super admins
// alike, matching the "admins or super admins" requirement with zero
// extra logic).
//
// Promoting your own app:
// Anyone can put an app they made forward for Applications. Publishing
// stays with admins (add-community-app needs their credentials), so a
// submission goes into the existing suggestions queue, clearly marked, for
// an admin to review and publish with the tools they already have.
// r2-app-preview fills the form from a GitHub link (owner, description, stars).
"use strict";
const github = require("../services/github");
const { fetchWithRetry } = require("../services/http");
const { callAdminRpc, supabaseRequest } = require("../services/supabase");
const { currentSession } = require("./core/session");

// A cover: a picture the app shrank (data:image/…, under 450 KB) or an https:// link; "" takes it away
const COVER_MAX = 460000;
function cleanCover(cover) {
    if (cover === null || cover === "") return "";
    const c = String(cover || "").trim();
    if (c.length > COVER_MAX) return null;
    return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(c) || /^https:\/\/[^\s"'<>]+$/.test(c) ? c : null;
}
const coverMissing = (r) => !r.success && /function|schema|column|PGRST202|Could not find/i.test(String(r.error || ""));
async function appIdByUrl(url) {
    const r = await supabaseRequest(`community_apps?select=id&url=eq.${encodeURIComponent(url)}&order=created_at.desc&limit=1`, "GET").catch(() => null);
    return r && r.statusCode === 200 && Array.isArray(r.body) && r.body[0] ? r.body[0].id : null;
}

function register(ipcMain) {
    ipcMain.handle("get-community-apps", async () => {
        try {
            const result = await supabaseRequest("community_apps?select=*&order=created_at.desc", "GET");
            if (result.statusCode !== 200 || !Array.isArray(result.body)) {
                return { success: false, apps: [] };
            }
            return { success: true, apps: result.body };
        } catch (err) {
            console.error("[apps] fetch failed:", err.message || err);
            return { success: false, apps: [] };
        }
    });

    // (Riftgate 1.x sent adminUsername/adminPassword; 2.x's admin.run sends username/password)
    ipcMain.handle("add-community-app", async (event, { adminUsername, adminPassword, username, password, name, url, author, description, cover, owner } = {}) => {
        adminUsername = adminUsername || username; adminPassword = adminPassword || password;
        const trimmedName = (name || "").trim();
        const trimmedUrl = (url || "").trim();

        if (!trimmedName || !trimmedUrl) {
            return { success: false, error: "Both a name and a link are required." };
        }

        try {
            new URL(trimmedUrl);
        } catch (err) {
            return { success: false, error: "That doesn't look like a valid link — make sure it includes https://." };
        }

        // The repo owner IS the author for a GitHub link — no extra request
        // needed, it's already right there in the URL.
        const repoPath = github.extractRepoPath(trimmedUrl);
        let finalAuthor = (author || "").trim() || null;
        if (!finalAuthor && repoPath) {
            finalAuthor = repoPath.split("/")[0];
        }

        let finalDescription = (description || "").trim() || null;
        if (!finalDescription) {
            finalDescription = await github.fetchRepoDescription(trimmedUrl);
        }

        const result = await callAdminRpc("add_community_app", {
            p_admin_username: adminUsername,
            p_admin_password: adminPassword,
            p_name: trimmedName,
            p_url: trimmedUrl,
            p_author: finalAuthor,
            p_description: finalDescription
        });

        if (!result.success) return result;
        if (result.result === null) return { success: false, error: "Not authorized." };
        // its cover and its owner (Riftgate 2.0.8, supabase migration 0012)
        let note = null;
        const c = cover ? cleanCover(cover) : "";
        const o = typeof owner === "string" ? owner.trim().slice(0, 40) : "";
        if (c || o) {
            const id = await appIdByUrl(trimmedUrl);
            if (id == null) note = "Published. Its cover can be added from its page in a moment.";
            else {
                if (c) { const r = await callAdminRpc("r2_app_cover", { p_admin_username: adminUsername, p_admin_password: adminPassword, p_app_id: id, p_cover: c }); if (coverMissing(r)) note = "Published, without its cover: Riftgate's server needs its update for covers (0012)."; else if (!r.result) note = "Published, but the cover wasn't saved. Try it from the app's page."; }
                if (o) { const r = await callAdminRpc("r2_app_set_owner", { p_admin_username: adminUsername, p_admin_password: adminPassword, p_app_id: id, p_owner: o }); if (!coverMissing(r) && !r.result) note = `Published, but there's no Riftgate account called ${o} to make it theirs.`; }
            }
        }
        return { success: true, autoAuthor: finalAuthor, autoDescription: finalDescription, note };
    });

    ipcMain.handle("update-community-app-details", async (event, { adminUsername, adminPassword, appId, author, description }) => {
        const result = await callAdminRpc("update_community_app_details", {
            p_admin_username: adminUsername,
            p_admin_password: adminPassword,
            p_app_id: appId,
            p_author: (author || "").trim() || null,
            p_description: (description || "").trim() || null
        });
        return { success: result.success && !!result.result, error: result.error };
    });

    // (Riftgate 1.x sent adminUsername/adminPassword; 2.x's admin.run sends username/password)
    ipcMain.handle("delete-community-app", async (event, { adminUsername, adminPassword, username, password, appId } = {}) => {
        adminUsername = adminUsername || username; adminPassword = adminPassword || password;
        const result = await callAdminRpc("delete_community_app", {
            p_admin_username: adminUsername,
            p_admin_password: adminPassword,
            p_app_id: appId
        });
        return { success: result.success && !!result.result, error: result.error };
    });

    // Admin actions in Applications use the login session (supabase 0013): an admin signed in
    // isn't asked for their password. Until the server has 0013, { needsPassword: true } sends the
    // window back to the password route (add-community-app / delete-community-app / password below).
    const sessionRpc = async (fn, params) => {
        const s = currentSession();
        if (!s) return { signIn: true, error: "Sign in again to do that." };
        const r = await callAdminRpc(fn, { input_username: s.username, input_token: s.token, ...params });
        if (coverMissing(r)) return { needsPassword: true };
        if (!r.success) return { error: "Riftgate's server didn't answer. Try again in a moment." };
        return { result: r.result };
    };
    // what the server now shows for an app's cover (so "changed" is only said when it really is)
    async function coverOnServer(appId) {
        const r = await supabaseRequest(`community_apps?select=cover&id=eq.${encodeURIComponent(appId)}`, "GET").catch(() => null);
        if (!r || r.statusCode !== 200 || !Array.isArray(r.body) || !r.body[0]) return { unknown: true };
        return { cover: "cover" in r.body[0] ? r.body[0].cover : undefined };
    }

    ipcMain.handle("r2-app-publish", async (event, { name, url, author, description, cover, owner, platform } = {}) => {
        const n = String(name || "").trim().slice(0, 80), u = String(url || "").trim().slice(0, 300);
        if (!n || !/^https:\/\/\S+$/.test(u)) return { success: false, error: "An app needs a name and an https:// link." };
        const c = cover ? cleanCover(cover) : "";
        if (c === null) return { success: false, error: "That picture can't be used. Try a PNG or JPEG." };
        let a = String(author || "").trim().slice(0, 80) || null, d = String(description || "").trim().slice(0, 600) || null;
        const repoPath = github.extractRepoPath(u);
        if (!a && repoPath) a = repoPath.split("/")[0];
        if (!d) d = await github.fetchRepoDescription(u).catch(() => null);
        const r = await sessionRpc("r2_app_publish", { p_name: n, p_url: u, p_author: a, p_description: d, p_cover: c || null, p_owner: String(owner || "").trim().slice(0, 40) || null });
        if (!("result" in r)) return { success: false, ...r };
        if (!(r.result && r.result.success)) return { success: false, error: (r.result && r.result.error) || "It wasn't published." };
        // a web or Android app goes to its own section of Applications
        if (r.result.id != null && (platform === "web" || platform === "android")) await sessionRpc("r2_app_platform_set", { p_app_id: r.result.id, p_platform: platform }).catch(() => null);
        return { success: true, id: r.result.id };
    });
    // what kind of app it is (for your computer, Android, the web): an admin or the app's owner
    ipcMain.handle("r2-app-platform", async (event, { appId, platform } = {}) => {
        if (appId == null || !/^[\w-]{1,64}$/.test(String(appId)) || !["desktop", "web", "android"].includes(platform)) return { success: false, error: "Unknown app." };
        const r = await sessionRpc("r2_app_platform_set", { p_app_id: appId, p_platform: platform });
        if (!("result" in r)) return { success: false, ...r };
        return r.result === true ? { success: true } : { success: false, error: "Only admins (or the app's owner) can change this." };
    });
    ipcMain.handle("r2-app-remove", async (event, { appId } = {}) => {
        if (appId == null || !/^[\w-]{1,64}$/.test(String(appId))) return { success: false, error: "Unknown app." };
        const r = await sessionRpc("r2_app_remove", { p_app_id: appId });
        if (!("result" in r)) return { success: false, ...r };
        return r.result === true ? { success: true } : { success: false, error: "Only admins can remove an app. Sign in again if you are one." };
    });
    // An app's cover: by the login session (an admin, or the app's owner); with username/password
    // (admin.run), the older admin route. Afterwards the server is read again to make sure.
    ipcMain.handle("r2-app-cover", async (event, { appId, cover, username, password } = {}) => {
        if (appId == null || !/^[\w-]{1,64}$/.test(String(appId))) return { success: false, error: "Unknown app." };
        const c = cleanCover(cover);
        if (c === null) return { success: false, error: "That picture can't be used. Try a PNG or JPEG." };
        let ok;
        if (password) {
            const r = await callAdminRpc("r2_app_cover", { p_admin_username: username, p_admin_password: password, p_app_id: appId, p_cover: c || null });
            if (coverMissing(r)) return { success: false, error: "Covers need an update to Riftgate's server first (0012)." };
            if (!r.success) return { success: false, error: "Riftgate's server didn't answer. Try again in a moment." };
            ok = r.result === true;
            if (!ok) return { success: false, error: "Not authorized." };
        } else {
            const r = await sessionRpc("r2_app_cover_set", { p_app_id: appId, p_cover: c || null });
            if (r.needsPassword) {
                // no 0013 yet: the owner's own route from 0012, else the admin password
                const s = currentSession();
                const m = s ? await callAdminRpc("r2_app_cover_mine", { input_username: s.username, input_token: s.token, p_app_id: appId, p_cover: c || null }) : { success: false };
                if (m.success && m.result === true) ok = true;
                else return { success: false, needsPassword: true };
            } else if (!("result" in r)) return { success: false, ...r };
            else if (r.result !== true) return { success: false, error: "Only the app's owner or an admin can change its cover." };
            else ok = true;
        }
        const back = await coverOnServer(appId);
        if (back.unknown) return { success: true };
        if (back.cover === undefined) return { success: false, error: "The cover was saved, but Riftgate's server doesn't let the app read it yet: run the server update 0013 in Supabase." };
        if ((back.cover || "") !== (c || "")) return { success: false, error: "The server didn't keep the new cover. Try again." };
        return { success: true };
    });

    // Public counter, not admin-gated — anyone browsing Applications can bump
    // this just by clicking Visit, same as request-share-access above is a
    // public RPC call with no admin credentials. The RPC itself (see
    // community-apps-visits.sql) only ever adds exactly 1 to exactly one row,
    // so there's no arbitrary-write risk in leaving this open to every client.
    ipcMain.handle("increment-community-app-visit", async (event, appId) => {
        try {
            const result = await supabaseRequest("rpc/increment_community_app_visit", "POST", { p_app_id: appId });
            if (result.statusCode !== 200) return { success: false };
            return { success: true, visitCount: typeof result.body === "number" ? result.body : null };
        } catch (err) {
            console.error("[apps] visit increment failed:", err.message || err);
            return { success: false };
        }
    });

    let r2LastAppSubmitAt = 0;
    ipcMain.handle("r2-app-preview", async (event, rawUrl) => {
        const repoPath = typeof rawUrl === "string" ? github.extractRepoPath(rawUrl.trim()) : null;
        if (!repoPath) return { github: false };
        try {
            const data = await fetchWithRetry(`https://api.github.com/repos/${repoPath}`, 8000, 1);
            // an Electron app's own name (package.json's productName: "Yliop", not the repository's "daybook")
            let product = null;
            try { const pkg = await fetchWithRetry(`https://raw.githubusercontent.com/${repoPath}/HEAD/package.json`, 8000, 1); product = pkg && typeof pkg.productName === "string" ? pkg.productName.trim().slice(0, 80) : null; } catch (e) { /* not a Node app */ }
            return {
                github: true,
                name: product || (data && data.name ? String(data.name) : repoPath.split("/")[1]),
                author: repoPath.split("/")[0],
                description: (data && typeof data.description === "string" && data.description.trim()) || null,
                stars: data && typeof data.stargazers_count === "number" ? data.stargazers_count : null,
                language: (data && data.language) || null,
                homepage: (data && data.homepage) || null
            };
        } catch (err) {
            return { github: true, author: repoPath.split("/")[0], name: repoPath.split("/")[1] };
        }
    });
    ipcMain.handle("r2-submit-app", async (event, { name, url, author, description, contact } = {}) => {
        const clip = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
        const n = clip(name, 80), u = clip(url, 300), a = clip(author, 80), d = clip(description, 600), c = clip(contact, 120);
        if (!n || !u) return { success: false, error: "Your app needs a name and a link." };
        let parsed;
        try { parsed = new URL(u); } catch { return { success: false, error: "That link doesn't look right. Include https://" }; }
        if (parsed.protocol !== "https:") return { success: false, error: "Use an https:// link." };
        if (Date.now() - r2LastAppSubmitAt < 60 * 1000) return { success: false, error: "One moment: wait a minute between submissions." };
        const lines = [
            "[App submission]",
            `Name: ${n}`,
            `Link: ${u}`,
            `Author: ${a || github.extractRepoPath(u)?.split("/")[0] || "not given"}`,
            `Description: ${d || "not given"}`,
            c ? `Contact: ${c}` : null,
            currentSession() ? `Riftgate account: ${currentSession().username} (make it the app's owner, so they can change its cover)` : null,
            "Sent from Riftgate (Applications > Promote your app). Add it under Applications when approved."
        ].filter(Boolean);
        try {
            const result = await supabaseRequest("suggestions", "POST", { username: a || null, suggestion_text: lines.join("\n") });
            if (result.statusCode === 201) { r2LastAppSubmitAt = Date.now(); return { success: true }; }
            return { success: false, error: "The submission didn't go through. Try again in a moment." };
        } catch (err) {
            console.error("[apps] submission failed:", err.message || err);
            return { success: false, error: "Couldn't reach the server. Check your connection and try again." };
        }
    });
}

module.exports = { register };

}
} };
__defs[60] = { file: "/app/engine/account.js", deps: {"electron":1,"../services/supabase":11,"./core/session":37}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// The Riftgate account in Riftgate 2: sign up, sign in, set a password,
// sign out, and restoring the session at start.
// One Riftgate account for both apps (same server). The password goes to
// the server once and is swapped for a session token; only that token is
// kept, encrypted with the OS (session.dat), and it never reaches the
// interface: the interface only ever learns the username.
"use strict";
const { safeStorage } = require("electron");
const { callAdminRpc, supabaseRequest } = require("../services/supabase");
const {
    readSessionFile, writeSessionFile, deleteSessionFile, createServerSession, revokeServerSession,
    ensureDeviceId, hasReservedAdminSuffix, currentSession
} = require("./core/session");

const R2_USERNAME_RE = /^[A-Za-z0-9_.-]{3,24}$/;

function register(ipcMain) {
    async function r2StartSession(username, password) {
        if (!safeStorage.isEncryptionAvailable()) return { ok: true, username, remembered: false };
        const created = await createServerSession(username, password);
        if (!created.ok) return created.refused ? { ok: false, error: "Wrong username or password." } : { ok: false, error: "Couldn't reach the server. Check your connection." };
        const previous = readSessionFile();
        if (previous && previous.token) revokeServerSession(previous.username, previous.token);
        writeSessionFile({ username, token: created.token });
        return { ok: true, username, remembered: true };
    }

    ipcMain.handle("r2-account-restore", async () => {
        const s = currentSession();
        if (!s) return { signedIn: false };
        const r = await callAdminRpc("redeem_login_session", { input_username: s.username, input_token: s.token });
        if (!r.success) return { signedIn: true, username: s.username, offline: true }; // can't check now: trust it until we can
        if (r.result !== true) { deleteSessionFile(); return { signedIn: false, expired: true }; }
        return { signedIn: true, username: s.username };
    });

    ipcMain.handle("r2-account-sign-in", async (event, { username, password } = {}) => {
        username = String(username || "").trim();
        if (!username || typeof password !== "string" || !password) return { ok: false, error: "Enter your username and password." };
        const setup = await callAdminRpc("login_needs_password_setup", { input_username: username });
        if (setup.success && setup.result === true) return { ok: false, needsSetup: true, username };
        return r2StartSession(username, password);
    });

    ipcMain.handle("r2-account-sign-up", async (event, { username, password, dateOfBirth } = {}) => {
        username = String(username || "").trim();
        if (!R2_USERNAME_RE.test(username)) return { ok: false, error: "Usernames are 3 to 24 letters, numbers, dots, dashes or underscores." };
        if (hasReservedAdminSuffix(username)) return { ok: false, error: "That ending is reserved for admins. Pick another username." };
        if (typeof password !== "string" || password.length < 8) return { ok: false, error: "Use at least 8 characters for your password." };
        if (dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return { ok: false, error: "That date of birth doesn't look right." };
        try {
            // one server call that checks everything and keeps the password only as a bcrypt hash;
            // the usernames table itself takes no writes from the apps (migration 20261210001800)
            const deviceId = await ensureDeviceId();
            const reg = await callAdminRpc("r2_register", { input_username: username, input_password: password, input_device_id: deviceId, input_date_of_birth: dateOfBirth || null });
            if (!reg.success) return { ok: false, error: "Couldn't create the account. Try again in a moment." };
            const res = reg.result || {};
            if (res.success !== true) return { ok: false, error: res.error || "Couldn't create the account. Try again in a moment." };
            return r2StartSession(username, password);
        } catch (err) {
            console.error("[account] sign-up failed:", err.message || err);
            return { ok: false, error: "Couldn't reach the server. Check your connection." };
        }
    });

    // An account registered in Riftgate without a password yet (same device only)
    ipcMain.handle("r2-account-set-password", async (event, { username, password } = {}) => {
        if (typeof password !== "string" || password.length < 8) return { ok: false, error: "Use at least 8 characters for your password." };
        const deviceId = await ensureDeviceId();
        const r = await callAdminRpc("set_own_login_password", { input_username: String(username || ""), new_password: password, input_device_id: deviceId });
        if (!r.success || r.result !== true) return { ok: false, error: "This account's password can only be set from the computer that created it." };
        return r2StartSession(String(username), password);
    });

    ipcMain.handle("r2-account-sign-out", async () => {
        const s = currentSession();
        if (s) await revokeServerSession(s.username, s.token);
        deleteSessionFile();
        return { ok: true };
    });
}

module.exports = { register };

}
} };
__defs[61] = { file: "/app/engine/themes.js", deps: {"electron":1,"fs":4,"path":3,"../services/supabase":11,"./core/session":37,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Themes: pictures and theme files through the system file dialogs, and the
// community gallery.
// Pictures and theme files come through the system file dialogs; the
// community gallery lives in public.r2_themes (supabase migration 0009).
// Publishing is checked against the signed-in session on the server.
"use strict";
const { dialog } = require("electron");
const fs = require("fs");
const path = require("path");
const { callAdminRpc, supabaseRequest } = require("../services/supabase");
const { currentSession } = require("./core/session");
const windowRef = require("./core/window");

const R2_IMAGE_TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp", ".avif": "image/avif" };
function r2ThemesMissing(res) {
    const b = res && res.body;
    return res && (res.statusCode === 404 || (b && (b.code === "42P01" || b.code === "PGRST205" || b.code === "PGRST202")));
}

function register(ipcMain) {
    ipcMain.handle("r2-theme-pick-picture", async () => {
        const r = await dialog.showOpenDialog(windowRef.get(), { title: "Choose a picture for your theme", properties: ["openFile"], filters: [{ name: "Pictures", extensions: Object.keys(R2_IMAGE_TYPES).map((e) => e.slice(1)) }] });
        if (r.canceled || !r.filePaths[0]) return null;
        const file = r.filePaths[0];
        const type = R2_IMAGE_TYPES[path.extname(file).toLowerCase()];
        if (!type) return { error: "That isn't a picture Riftgate can use." };
        if (fs.statSync(file).size > 30 * 1024 * 1024) return { error: "That picture is over 30 MB. Pick a smaller one." };
        return { dataUrl: `data:${type};base64,${fs.readFileSync(file).toString("base64")}`, name: path.basename(file) };
    });
    ipcMain.handle("r2-theme-export", async (event, { name, theme } = {}) => {
        const safe = String(name || "theme").replace(/[^\w .-]+/g, "").trim().slice(0, 60) || "theme";
        const r = await dialog.showSaveDialog(windowRef.get(), { title: "Share this theme as a file", defaultPath: `${safe}.riftgate-theme`, filters: [{ name: "Riftgate theme", extensions: ["riftgate-theme"] }] });
        if (r.canceled || !r.filePath) return { ok: false, canceled: true };
        fs.writeFileSync(r.filePath, JSON.stringify({ riftgateTheme: 1, theme }, null, 1));
        return { ok: true, path: r.filePath };
    });
    ipcMain.handle("r2-theme-import", async () => {
        const r = await dialog.showOpenDialog(windowRef.get(), { title: "Open a Riftgate theme", properties: ["openFile"], filters: [{ name: "Riftgate theme", extensions: ["riftgate-theme", "json"] }] });
        if (r.canceled || !r.filePaths[0]) return null;
        try {
            if (fs.statSync(r.filePaths[0]).size > 40 * 1024 * 1024) return { error: "That file is too big to be a theme." };
            const data = JSON.parse(fs.readFileSync(r.filePaths[0], "utf8"));
            if (!data || data.riftgateTheme !== 1 || typeof data.theme !== "object") return { error: "That file isn't a Riftgate theme." };
            return { theme: data.theme };
        } catch (err) {
            return { error: "That file couldn't be read as a theme." };
        }
    });
    ipcMain.handle("r2-themes-gallery", async (event, { sort, query, page } = {}) => {
        const order = sort === "new" ? "created_at.desc" : "uses.desc,created_at.desc";
        const p = Math.max(0, Math.min(200, parseInt(page, 10) || 0));
        let q = `r2_themes?select=id,author,name,theme,thumb,uses,created_at&order=${order}&limit=48&offset=${p * 48}`;
        const text = String(query || "").replace(/[^\w .-]/g, "").trim().slice(0, 40);
        if (text) q += `&or=(name.ilike.*${encodeURIComponent(text)}*,author.ilike.*${encodeURIComponent(text)}*)`;
        try {
            const res = await supabaseRequest(q, "GET");
            if (r2ThemesMissing(res)) return { available: false, themes: [] };
            if (res.statusCode !== 200 || !Array.isArray(res.body)) return { available: true, themes: [], error: "The gallery didn't answer. Try again in a moment." };
            return { available: true, themes: res.body };
        } catch (err) {
            return { available: true, themes: [], error: "Couldn't reach the gallery. Check your connection." };
        }
    });
    ipcMain.handle("r2-theme-download", async (event, id) => {
        const n = parseInt(id, 10);
        if (!(n > 0)) return null;
        try {
            const res = await supabaseRequest(`r2_themes?id=eq.${n}&select=wallpaper`, "GET");
            supabaseRequest("rpc/r2_use_theme", "POST", { p_id: n }).catch(() => {});
            return { wallpaper: res.statusCode === 200 && Array.isArray(res.body) && res.body[0] ? res.body[0].wallpaper || null : null };
        } catch (err) {
            return { wallpaper: null };
        }
    });
    ipcMain.handle("r2-theme-publish", async (event, { name, theme, thumb, wallpaper } = {}) => {
        const s = currentSession();
        if (!s) return { ok: false, signIn: true, error: "Sign in to share themes with everyone." };
        const json = JSON.stringify(theme || {});
        if (json.length > 16000) return { ok: false, error: "This theme has too much in it to share." };
        if (wallpaper && String(wallpaper).length > 700000) return { ok: false, error: "The picture is too large to share. Try a smaller one." };
        const r = await callAdminRpc("r2_publish_theme", {
            input_username: s.username, input_token: s.token,
            p_name: String(name || "").trim().slice(0, 40), p_theme: theme || {},
            p_thumb: thumb || null, p_wallpaper: wallpaper || null
        });
        if (!r.success) return { ok: false, error: r.error && /function|schema/i.test(String(r.error)) ? "The community gallery isn't switched on yet." : "Couldn't share the theme. Try again in a moment." };
        const out = r.result || {};
        return out.success ? { ok: true, id: out.id } : { ok: false, error: out.error || "Couldn't share the theme." };
    });
    ipcMain.handle("r2-theme-unpublish", async (event, id) => {
        const s = currentSession();
        if (!s) return { ok: false, signIn: true };
        const r = await callAdminRpc("r2_delete_theme", { input_username: s.username, input_token: s.token, p_id: parseInt(id, 10) || 0 });
        return { ok: !!(r.success && r.result === true) };
    });
}

module.exports = { register };

}
} };
__defs[62] = { file: "/app/services/r2-store.js", deps: {"fs":4,"path":3}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Riftgate's own data: the cross-media Journal (status, rating, progress
// and a note for any game, film, series, anime or book) and interface
// preferences. Kept in one JSON file in the app's data folder, written
// atomically (temp file + rename) so a crash mid-save can't corrupt it.
//
// Also the one-time "Import from Riftgate": copies (never moves or shares)
// the original app's library, shows, books, settings and covers into this
// app's own data folder, so Riftgate starts with the user's real data
// while the original keeps working untouched.

const fs = require("fs");
const path = require("path");

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const SECTIONS = new Set(["journal", "prefs"]);
const KEY_RE = /^[a-z]+:[^\s]{1,400}$/i;

// Files from the original Riftgate worth bringing over: user data, plus
// (CACHE_RE) its last known lists, copied only where Riftgate has none.
const IMPORT_FILES = ["games.json", "watchlist.json", "ebooks.json", "settings.json", "overrides.json", "trailer-cache.json", "freegames-vr.json", "freegames-verified.json"];
const CACHE_RE = /^(cache-[\w-]+|freegames-[\w-]+|store-deals-[\w-]+)\.json$/;
const IMPORT_FOLDERS = ["covers", "downloaded-ebooks"];

function register(ipcMain, app) {
    const dataFile = () => path.join(app.getPath("userData"), "r2-data.json");

    const read = () => {
        try {
            const raw = fs.readFileSync(dataFile(), "utf8");
            const data = JSON.parse(raw);
            return { journal: data.journal || {}, prefs: data.prefs || {}, tombs: data.tombs || {} };
        } catch (err) {
            return { journal: {}, prefs: {}, tombs: {} };
        }
    };
    // told after every change (the account sync, engine/sync.js, sends it to your other devices)
    const changeListeners = new Set();
    const changed = (section, key) => { for (const fn of changeListeners) { try { fn(section, key); } catch (e) { /* keep going */ } } };
    const write = (data) => {
        // keep the sync's own notes (engine/sync.js) when the Journal is saved
        try { const old = JSON.parse(fs.readFileSync(dataFile(), "utf8")); if (old && old.sync && !data.sync) data = { ...data, sync: old.sync }; } catch (e) { /* first save */ }
        const json = JSON.stringify(data);
        if (Buffer.byteLength(json) > MAX_FILE_BYTES) throw new Error("Your Journal data is too large to save");
        const tmp = dataFile() + ".tmp";
        fs.writeFileSync(tmp, json);
        fs.renameSync(tmp, dataFile());
    };

    ipcMain.handle("r2-store-get", () => { const d = read(); return { journal: d.journal, prefs: d.prefs }; });

    // set: { section: "journal"|"prefs", key, value } — value null deletes.
    ipcMain.handle("r2-store-set", (event, args) => {
        const { section, key, value } = args || {};
        if (!SECTIONS.has(section) || typeof key !== "string" || !KEY_RE.test(key)) return { ok: false, error: "Invalid key" };
        if (value !== null && (typeof value !== "object" || Array.isArray(value))) return { ok: false, error: "Invalid value" };
        if (value && JSON.stringify(value).length > 20000) return { ok: false, error: "Entry too large" };
        const data = read();
        // a deletion leaves a dated note, so your other devices delete it too instead of bringing it back
        if (value === null) { delete data[section][key]; data.tombs[section + "|" + key] = Date.now(); }
        else { data[section][key] = { ...value, updatedAt: Date.now() }; delete data.tombs[section + "|" + key]; }
        try { write(data); changed(section, key); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
    });

    // merge: { section: "journal", entries: { key: value } } — many at once
    // (imports), in one write. An entry's own updatedAt is kept when given.
    ipcMain.handle("r2-store-merge", (event, args) => {
        const { section, entries } = args || {};
        if (section !== "journal" || !entries || typeof entries !== "object" || Array.isArray(entries)) return { ok: false, error: "Invalid entries" };
        const keys = Object.keys(entries);
        if (keys.length > 6000) return { ok: false, error: "Too many entries at once" };
        const data = read();
        let n = 0;
        for (const key of keys) {
            const value = entries[key];
            if (!KEY_RE.test(key) || !value || typeof value !== "object" || Array.isArray(value) || JSON.stringify(value).length > 20000) continue;
            data.journal[key] = { ...value, updatedAt: Number.isFinite(value.updatedAt) && value.updatedAt > 0 ? value.updatedAt : Date.now() };
            delete data.tombs["journal|" + key];
            n++;
        }
        try { write(data); if (n) changed("journal", "*"); return { ok: true, saved: n }; } catch (err) { return { ok: false, error: err.message }; }
    });

    const originalDataDirs = () => {
        const appData = app.getPath("appData");
        return ["Riftgate", "riftgate"].map((n) => path.join(appData, n))
            .filter((d, i, all) => all.findIndex((x) => x.toLowerCase() === d.toLowerCase()) === i)
            .filter((d) => path.resolve(d).toLowerCase() !== path.resolve(app.getPath("userData")).toLowerCase())
            .filter((d) => fs.existsSync(path.join(d, "games.json")) || fs.existsSync(path.join(d, "settings.json")));
    };

    const countJson = (file) => {
        try { const v = JSON.parse(fs.readFileSync(file, "utf8")); return Array.isArray(v) ? v.length : 1; } catch (err) { return 0; }
    };

    ipcMain.handle("r2-riftgate-available", () => {
        const dir = originalDataDirs()[0];
        if (!dir) return { available: false };
        return {
            available: true,
            games: countJson(path.join(dir, "games.json")),
            shows: countJson(path.join(dir, "watchlist.json")),
            books: countJson(path.join(dir, "ebooks.json")),
            alreadyImported: !!read().prefs["import:riftgate"]
        };
    });

    // Your themes (with their pictures) live in their own file, so the
    // Journal file stays small and quick to save.
    const themesFile = () => path.join(app.getPath("userData"), "r2-themes.json");
    ipcMain.handle("r2-themes-local-get", () => {
        try { const t = JSON.parse(fs.readFileSync(themesFile(), "utf8")); return Array.isArray(t) ? t : []; } catch { return []; }
    });
    ipcMain.handle("r2-themes-local-set", (event, themes) => {
        if (!Array.isArray(themes) || themes.length > 200) return { ok: false, error: "Too many themes." };
        const json = JSON.stringify(themes);
        if (json.length > 80 * 1024 * 1024) return { ok: false, error: "Your themes' pictures are too large together. Remove one." };
        const tmp = themesFile() + ".tmp";
        fs.writeFileSync(tmp, json);
        fs.renameSync(tmp, themesFile());
        return { ok: true };
    });

    ipcMain.handle("r2-import-riftgate", () => {
        const dir = originalDataDirs()[0];
        if (!dir) return { ok: false, error: "Riftgate's data folder wasn't found on this computer." };
        const dest = app.getPath("userData");
        const copied = [];
        try {
            for (const f of IMPORT_FILES) {
                const src = path.join(dir, f);
                if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(dest, f)); copied.push(f); }
            }
            // Last known lists (free games, deals, books, films...) so the
            // first launch shows everything at once instead of waiting on
            // every store; Riftgate refreshes them in the background.
            // Never overwrites a list Riftgate already has.
            for (const f of fs.readdirSync(dir)) {
                if (!CACHE_RE.test(f)) continue;
                const to = path.join(dest, f);
                if (!fs.existsSync(to)) { fs.copyFileSync(path.join(dir, f), to); copied.push(f); }
            }
            for (const folder of IMPORT_FOLDERS) {
                const src = path.join(dir, folder);
                if (fs.existsSync(src)) { fs.cpSync(src, path.join(dest, folder), { recursive: true, force: false, errorOnExist: false }); copied.push(folder + "/"); }
            }
            const data = read();
            data.prefs["import:riftgate"] = { at: Date.now(), from: dir, copied };
            write(data);
            return { ok: true, copied };
        } catch (err) {
            return { ok: false, error: err.message, copied };
        }
    });
    // for the account sync (engine/sync.js): everything, and writing back what came from elsewhere
    return {
        readAll: read,
        // small notes the sync keeps for itself in the same file
        getExtra: (name) => { try { return (JSON.parse(fs.readFileSync(dataFile(), "utf8")).sync || {})[name]; } catch (e) { return undefined; } },
        setExtra(name, value) { const raw = (() => { try { return JSON.parse(fs.readFileSync(dataFile(), "utf8")); } catch (e) { return {}; } })(); raw.sync = { ...(raw.sync || {}), [name]: value }; const tmp = dataFile() + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(raw)); fs.renameSync(tmp, dataFile()); },
        // a preference written by the sync itself (no "changed" signal back to the sync)
        setPrefQuiet(key, value) { const data = read(); data.prefs[key] = value; write(data); },
        onChange: (fn) => { changeListeners.add(fn); return () => changeListeners.delete(fn); },
        // merged = { journal, prefs, tombs } for the keys that sync; keys that don't sync are left as they are
        applySynced(merged, syncable) {
            const data = read();
            const before = JSON.stringify(data);
            for (const section of ["journal", "prefs"]) {
                for (const key of Object.keys(data[section])) if (syncable(section, key) && !(key in merged[section])) delete data[section][key];
                for (const [key, v] of Object.entries(merged[section])) data[section][key] = v;
            }
            for (const k of Object.keys(data.tombs)) if (syncable(k.split("|")[0], k.slice(k.indexOf("|") + 1)) && !(k in merged.tombs)) delete data.tombs[k];
            Object.assign(data.tombs, merged.tombs);
            if (JSON.stringify(data) === before) return false;
            write(data);
            return true;
        }
    };
}

module.exports = { register };

}
} };
__defs[63] = { file: "/app/engine/sync.js", deps: {"../services/supabase":11,"./core/session":37,"./core/settings":26,"./core/window":15}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {
{
// Your Journal, your Seals and your preferences on every device you sign in on (the PC app,
// the web version, the Android app). Signed in, Riftgate keeps one copy on the server
// (private.r2_user_sync, reached only through r2_sync_get / r2_sync_put, which check the session)
// and merges it with this device's:
//   - each Journal entry and each preference: the most recently changed one wins;
//   - something deleted stays deleted (a dated "tomb" travels with the data);
//   - Seals: every seal earned anywhere is kept, with the earliest date it was earned.
//   - the seals on the cards (watched films and episodes, read books): each mark on its own,
//     so marking on the phone and unmarking on the PC both carry over;
// Things that belong to one screen stay on it (card size, menu order, the tour, ...).
// Runs when you sign in, when Riftgate starts signed in, a few seconds after a change, and every
// few minutes. The server keeps a version number, so two devices saving at once never lose
// each other's changes (the second one merges again and retries).
"use strict";
const { callAdminRpc } = require("../services/supabase");
const { currentSession } = require("./core/session");
const settingsFile = require("./core/settings");
const windowRef = require("./core/window");

// preferences that belong to one device's screen
// (read books travel as marks, below, not as one preference)
const LOCAL_PREF = /^pref:(tour:|ui:|order:|watch:wide|library:|missing:|seen:version|lastSeenAt|import-dismissed|nexus:|today:recent|read:books$)/;
const syncable = (section, key) => section === "journal" || (section === "prefs" && !LOCAL_PREF.test(key));
const TOMB_DAYS = 120;
const stamp = (v) => (v && Number.isFinite(v.updatedAt) ? v.updatedAt : 0);

function pick(local, remote) {
    const out = { journal: {}, prefs: {}, tombs: {} };
    for (const section of ["journal", "prefs"]) {
        const keys = new Set([...Object.keys(local[section] || {}), ...Object.keys(remote[section] || {})]);
        for (const k of Object.keys(local.tombs || {})) if (k.startsWith(section + "|")) keys.add(k.slice(section.length + 1));
        for (const k of Object.keys(remote.tombs || {})) if (k.startsWith(section + "|")) keys.add(k.slice(section.length + 1));
        for (const key of keys) {
            if (!syncable(section, key)) continue;
            const a = (local[section] || {})[key], b = (remote[section] || {})[key];
            const ta = (local.tombs || {})[section + "|" + key] || 0, tb = (remote.tombs || {})[section + "|" + key] || 0;
            let value = stamp(a) >= stamp(b) ? (a || b) : b;
            // Seals: keep every seal from both, at the earliest date
            if (section === "prefs" && key === "pref:seals" && a && b) {
                const sa = (a.value && typeof a.value === "object") ? a.value : {}, sb = (b.value && typeof b.value === "object") ? b.value : {};
                const all = { ...sb };
                for (const [id, t] of Object.entries(sa)) all[id] = all[id] ? Math.min(all[id], t) : t;
                value = { value: all, updatedAt: Math.max(stamp(a), stamp(b)) };
            }
            const tomb = Math.max(ta, tb);
            if (tomb && tomb >= stamp(value)) { out.tombs[section + "|" + key] = tomb; continue; }
            if (value) out[section][key] = value;
        }
    }
    // old tombs are forgotten (every device has long since seen them)
    const cut = Date.now() - TOMB_DAYS * 864e5;
    for (const [k, t] of Object.entries(out.tombs)) if (t < cut) delete out.tombs[k];
    return out;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- the seals on the cards: "ep|show|season|number", "film|tmdbId", "book|journalKey" ----
function marksHere(store) {
    const s = settingsFile.read();
    const books = ((store.readAll().prefs["pref:read:books"] || {}).value) || {};
    const out = new Map();
    for (const k of Object.keys(s.seenEpisodes || {})) out.set("ep|" + k, true);
    for (const k of Object.keys(s.seenMovies || {})) out.set("film|" + k, true);
    for (const [k, t] of Object.entries(books)) out.set("book|" + k, t);
    return out;
}
// What changed here since the last sync is dated now; what didn't is dated 0 (anything newer wins)
function mergeMarks(here, lastSynced, remote) {
    const now = Date.now(), out = {};
    const was = new Set(lastSynced || []);
    const mine = {};
    for (const k of here.keys()) mine[k] = { on: true, t: lastSynced && was.has(k) ? 0 : now };
    for (const k of was) if (!here.has(k)) mine[k] = { on: false, t: now };
    for (const k of new Set([...Object.keys(mine), ...Object.keys(remote || {})])) {
        const a = mine[k], b = (remote || {})[k];
        const win = !b ? a : !a ? b : (a.t > b.t ? a : b);
        out[k] = { on: !!win.on, t: win.t || 1 };
    }
    const cut = now - TOMB_DAYS * 864e5;
    for (const [k, v] of Object.entries(out)) if (!v.on && v.t < cut) delete out[k];
    return out;
}
function applyMarks(store, ledger, here) {
    const on = Object.keys(ledger).filter((k) => ledger[k].on);
    const want = new Set(on);
    if (want.size === here.size && on.every((k) => here.has(k))) return false;
    const eps = {}, films = {}, books = {};
    for (const k of on) {
        const i = k.indexOf("|"), kind = k.slice(0, i), key = k.slice(i + 1);
        if (kind === "ep") eps[key] = true;
        else if (kind === "film") films[key] = true;
        else if (kind === "book") books[key] = here.get(k) && here.get(k) !== true ? here.get(k) : (ledger[k].t > 1 ? ledger[k].t : Date.now());
    }
    settingsFile.update({ seenEpisodes: eps, seenMovies: films });
    store.setPrefQuiet("pref:read:books", { value: books, updatedAt: Date.now() });
    return true;
}
const sorted = (o) => { const r = { journal: {}, prefs: {}, tombs: {} }; for (const s of Object.keys(r)) for (const k of Object.keys((o && o[s]) || {}).sort()) r[s][k] = o[s][k]; return r; };

function create(store) {
    let busy = null, again = false, timer = null, lastOk = 0, lastError = null;

    async function run() {
        const s = currentSession();
        if (!s || !s.username || !s.token) return { ok: false, signedIn: false };
        const auth = { input_username: s.username, input_token: s.token };
        const got = await callAdminRpc("r2_sync_get", auth);
        if (!got.success || !got.result || got.result.success === false) { lastError = (got.result && got.result.error) || got.error || "sync failed"; return { ok: false, error: lastError }; }
        let remote = got.result.data || {}, version = got.result.version || 0;
        for (let attempt = 0; attempt < 3; attempt++) {
            const local = store.readAll();
            const merged = sorted(pick(local, remote));
            // the seals on the cards, mark by mark
            const here = marksHere(store);
            merged.marks = mergeMarks(here, store.getExtra("marksSynced"), remote.marks);
            const marksChanged = applyMarks(store, merged.marks, here);
            store.setExtra("marksSynced", Object.keys(merged.marks).filter((k) => merged.marks[k].on));
            // this device first: what came from elsewhere is written here
            const mine = sorted(pick(local, { journal: {}, prefs: {}, tombs: {} }));
            let changedHere = marksChanged;
            const { marks, ...rest } = merged;
            if (!same(rest, mine)) { changedHere = store.applySynced(rest, syncable) || changedHere; }
            if (changedHere) windowRef.send("r2-store-synced", { at: Date.now() });
            if (same(rest, sorted(remote)) && same(marks, remote.marks || {})) { lastOk = Date.now(); lastError = null; return { ok: true, changedHere }; }
            const put = await callAdminRpc("r2_sync_put", { ...auth, p_data: merged, p_base: version });
            if (put.success && put.result && put.result.success) { lastOk = Date.now(); lastError = null; return { ok: true, changedHere }; }
            if (put.success && put.result && put.result.conflict) { remote = put.result.data || {}; version = put.result.version || 0; continue; }
            lastError = (put.result && put.result.error) || put.error || "sync failed";
            return { ok: false, error: lastError };
        }
        return { ok: false, error: "busy" };
    }
    function now() {
        if (busy) { again = true; return busy; }
        busy = run().catch((e) => ({ ok: false, error: e.message })).finally(() => { busy = null; if (again) { again = false; soon(1500); } });
        return busy;
    }
    function soon(ms = 6000) { clearTimeout(timer); timer = setTimeout(now, ms); if (timer.unref) timer.unref(); }
    const every = setInterval(() => now(), 4 * 60 * 1000);
    if (every.unref) every.unref();
    return { now, soon, status: () => ({ lastOk, lastError }) };
}

function register(ipcMain, store) {
    const sync = create(store);
    store.onChange((section, key) => { if (syncable(section, key)) sync.soon(); });
    ipcMain.handle("r2-sync-now", () => sync.now());
    ipcMain.handle("r2-sync-status", () => sync.status());
    // started signed in: a first sync shortly after start
    setTimeout(() => sync.now(), 4000);
    return sync;
}

module.exports = { register, _pick: pick };

}
} };
globalThis.__RG_ENGINE = { start: () => __req(0), require: (p) => __req(p) , shim: (n) => { for (let i = 0; i < __defs.length; i++) if (__defs[i].file === "/app/web/shims/" + n + ".js") return __req(i); return null; } };
})();
