// Riftgate — the bridge to the engine (main process).
// Every call goes through window.riftgate.invoke (preload allowlist). Answers
// are memoised for the session so moving between views is instant; pass
// { fresh: true } to skip the memo (e.g. after a Refresh).

const memo = new Map();
const bridge = () => window.riftgate;

// When the interface is newer than the engine still running in the tray
// (the window reloads from disk, the engine only on a real restart), new
// features fail with "No handler registered" or a blocked channel. Say so.
export const RESTART_HINT = "Riftgate needs a full restart to finish updating: right-click its icon in the system tray, choose Quit, then open it again.";
let warnedOutdated = false;
export function engineOutdated() { return warnedOutdated; }

// Beside each answer the engine can say which outside sources failed while
// answering and whether the answer is a saved copy ({ failed, savedAt,
// offline }; see sources.js). The last word for each channel + arguments is
// kept here for rows and See all to show.
const metas = new Map();
const keyOf = (channel, args) => channel + JSON.stringify(args);
export function metaOf(channel, args = []) { return metas.get(keyOf(channel, args)) || null; }
let noteAnswer = () => {};
export function onAnswerMeta(fn) { noteAnswer = fn; }

export async function call(channel, ...args) {
    try {
        const b = bridge();
        if (!b.invokeMeta) return await b.invoke(channel, ...args);
        const { value, meta } = await b.invokeMeta(channel, ...args);
        metas.set(keyOf(channel, args), meta || null);
        if (meta) noteAnswer(meta);
        return value;
    } catch (err) {
        console.error(`[r2] ${channel} failed:`, err);
        if (/No handler registered|not an allowed invoke channel/i.test(String(err && err.message))) {
            if (!warnedOutdated) window.dispatchEvent(new CustomEvent("r2-engine-outdated"));
            warnedOutdated = true;
        }
        return null;
    }
}

export function cached(channel, args = [], { fresh = false } = {}) {
    const key = channel + JSON.stringify(args);
    if (!fresh && memo.has(key)) return memo.get(key);
    const p = call(channel, ...args).then((v) => {
        if (v === null) memo.delete(key); // don't remember failures
        return v;
    });
    memo.set(key, p);
    return p;
}

export function forget(prefix) {
    for (const k of [...memo.keys()]) if (k.startsWith(prefix)) memo.delete(k);
    for (const k of [...metas.keys()]) if (k.startsWith(prefix)) metas.delete(k);
}

export function on(channel, fn) {
    try { bridge().on(channel, fn); } catch (err) { /* not an allowed channel */ }
}
export function send(channel, ...args) {
    try { bridge().send(channel, ...args); } catch (err) { /* not allowed */ }
}

// Settings + the user's region (films in cinemas, streaming, prices).
let settingsP = null;
export function settings({ fresh = false } = {}) {
    if (!settingsP || fresh) settingsP = call("load-settings").then((s) => s || {});
    return settingsP;
}
export async function saveSettings(partial) {
    const r = await call("save-settings", partial);
    settingsP = null;
    return r;
}

let countryP = null;
export function country() {
    if (!countryP) {
        countryP = settings().then(async (s) => {
            // `country` is the app-wide region; until the user confirms it
            // (locationConfirmed) the "US" default is a guess, so ask by IP.
            const c = s.country;
            if (c && /^[A-Z]{2}$/.test(c) && (s.locationConfirmed || c !== "US")) return c;
            const ip = await call("get-country-by-ip");
            const code = ip && ip.countryCode;
            return typeof code === "string" && /^[A-Z]{2}$/.test(code) ? code : (c || "US");
        });
    }
    return countryP;
}

export function openExternal(url) {
    if (url && /^https?:\/\//i.test(url)) call("open-external", url);
}

// A store page: in the store's own launcher when it's installed (Steam, the
// Epic Games Launcher), otherwise in the browser (engine/store-links.js).
// Answers { via: "launcher", store, page } or { via: "browser" }.
export async function openStore(url) {
    if (!url || !/^https?:\/\//i.test(url)) return null;
    const r = await call("r2-open-store", url).catch(() => null);
    if (r && (r.via === "launcher" || r.via === "browser")) return r;
    openExternal(url); // the web version and Android have no launchers
    return { via: "browser" };
}
