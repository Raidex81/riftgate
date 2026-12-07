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
