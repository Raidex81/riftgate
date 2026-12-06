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
