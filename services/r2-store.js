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
