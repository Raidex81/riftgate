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
