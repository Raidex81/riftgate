// Builds Riftgate for the web into docs/web/ (served by GitHub Pages at
// https://raidex81.github.io/riftgate/web/).
//
// The same interface (index.html + src/) and the same engine (main.js,
// engine/, services/) as the desktop app: the engine's CommonJS modules are
// packed into one script, with Node and Electron replaced by the small
// browser versions in web/shims/. No npm packages are needed to build it.
//
//   node web/build.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs", "web");
const SHIMS = path.join(ROOT, "web", "shims");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

// Node / Electron / npm modules → their browser versions
const ALIAS = {
    electron: "electron.js", "electron-updater": "electron-updater.js", "adm-zip": "adm-zip.js",
    fs: "fs.js", "fs/promises": "fs.js", path: "path.js", https: "https.js", http: "http.js", crypto: "crypto.js", os: "os.js",
    child_process: "child_process.js", zlib: "zlib.js", net: "net.js", dns: "dns.js", async_hooks: "async_hooks.js", events: "events.js", buffer: "buffer.js"
};
// whole modules replaced on the web
const REPLACE = { [path.join(ROOT, "services", "platform", "index.js")]: path.join(SHIMS, "platform.js") };

const modules = new Map(); // abs path -> { id, code, deps: {spec: id} }
function resolveFile(from, spec) {
    const bare = spec.replace(/^node:/, "");
    if (ALIAS[bare]) return path.join(SHIMS, ALIAS[bare]);
    if (!spec.startsWith(".")) throw new Error(`Can't pack "${spec}" (required from ${path.relative(ROOT, from)}): add a shim for it in web/shims/`);
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + ".js", base + ".json", path.join(base, "index.js")]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return REPLACE[c] || c;
    throw new Error(`Not found: ${spec} from ${path.relative(ROOT, from)}`);
}
const REQ = /\brequire\(\s*(["'])([^"']+)\1\s*\)/g;
function add(file) {
    if (modules.has(file)) return modules.get(file).id;
    const id = modules.size;
    const m = { id, file, code: "", deps: {} };
    modules.set(file, m);
    let code = fs.readFileSync(file, "utf8");
    if (file.endsWith(".json")) code = "module.exports = " + code + ";";
    m.code = code;
    for (const [, , spec] of code.matchAll(REQ)) if (!(spec in m.deps)) m.deps[spec] = add(resolveFile(file, spec));
    return id;
}
add(path.join(ROOT, "main.js"));

const virt = (file) => {
    // where each module "lives" for __dirname: the app at /app, shims beside it
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    return "/app/" + rel;
};
const builtins = {};
for (const [name, file] of Object.entries(ALIAS)) { const m = modules.get(path.join(SHIMS, file)); if (m) builtins[name] = m.id; }
let bundle = `/* Riftgate engine for the web — built by web/build.mjs from main.js, engine/ and services/ (v${pkg.version}). */\n(function () {\nconst __defs = [], __cache = [], __builtins = ${JSON.stringify(builtins)};\n`;
bundle += `function __req(id) { if (__cache[id]) return __cache[id].exports; const d = __defs[id]; const module = { exports: {} }; __cache[id] = module; const N = globalThis.__RG_NODE; d.fn.call(module.exports, (s) => { if (!(s in d.deps)) { if (s === "process") return N.process; if (s in __builtins) return __req(__builtins[s]); throw new Error("web: can't load " + s + " from " + d.file); } return __req(d.deps[s]); }, module, module.exports, d.file, d.file.replace(/\\/[^/]*$/, ""), N.process, N.Buffer, N.global, N.setTimeout, N.setInterval, N.clearTimeout, N.clearInterval, N.setImmediate, N.clearImmediate); return module.exports; }\n`;
for (const m of [...modules.values()].sort((a, b) => a.id - b.id)) {
    bundle += `__defs[${m.id}] = { file: ${JSON.stringify(virt(m.file))}, deps: ${JSON.stringify(m.deps)}, fn: function (require, module, exports, __filename, __dirname, process, Buffer, global, setTimeout, setInterval, clearTimeout, clearInterval, setImmediate, clearImmediate) {\n{\n${m.code}\n}\n} };\n`;
}
bundle += `globalThis.__RG_ENGINE = { start: () => __req(0), require: (p) => __req(p) , shim: (n) => { for (let i = 0; i < __defs.length; i++) if (__defs[i].file === "/app/web/shims/" + n + ".js") return __req(i); return null; } };\n})();\n`;

// ---- output ----
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
// same as the desktop build: the website's banner files aren't part of the app
const copy = (rel) => fs.cpSync(path.join(ROOT, rel), path.join(OUT, rel), { recursive: true, filter: (src) => !/[\\/]assets[\\/](riftgate-banner|controllers[\\/]src)|\.py$/.test(src) });
for (const rel of ["src", "icons", "covers", "assets"]) if (fs.existsSync(path.join(ROOT, rel))) copy(rel);
fs.writeFileSync(path.join(OUT, "engine.js"), bundle);
fs.cpSync(path.join(ROOT, "web", "icons"), path.join(OUT, "web-icons"), { recursive: true });
for (const f of ["runtime.js", "bridge.js", "sw.js", "web.css", "mobile.css", "mobile.js"]) fs.copyFileSync(path.join(ROOT, "web", f), path.join(OUT, f));
fs.writeFileSync(path.join(OUT, "runtime.js"), fs.readFileSync(path.join(OUT, "runtime.js"), "utf8").replace("__VERSION__", pkg.version));

// the page: the app's index.html, with the web runtime loaded first and a CSP
// for a page that is served by GitHub Pages instead of the app's own server
const SUPA = "https://hblndwtdksnxlzlhiqir.supabase.co";
const CSP = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; frame-src https://www.youtube.com https://www.youtube-nocookie.com; connect-src 'self' ${SUPA}; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self';`;
// every interface module, asked for at once (instead of one import after another)
const mods = [];
(function walk(rel) { for (const n of fs.readdirSync(path.join(ROOT, rel)).sort()) { const r = rel + "/" + n; if (fs.statSync(path.join(ROOT, r)).isDirectory()) walk(r); else if (n.endsWith(".js") && !/[\\/]lang[\\/]/.test(r)) mods.push(r); } })("src");
let html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const head = `<meta http-equiv="Content-Security-Policy" content="${CSP}">
    <meta name="theme-color" content="#0b0d14">
    <link rel="manifest" href="manifest.webmanifest">
    <link rel="icon" href="web-icons/icon-192.png">
    <link rel="apple-touch-icon" href="web-icons/icon-192.png">
    <link rel="stylesheet" href="web.css">
    <script src="runtime.js"></script>
    <script src="engine.js"></script>
    <script src="bridge.js"></script>
    ${mods.map((m) => `<link rel="modulepreload" href="${m}">`).join("\n    ")}`;
if (!/<head[^>]*>/i.test(html)) throw new Error("index.html has no <head>");

html = html.replace(/<meta[^>]+Content-Security-Policy[^>]*>\s*/i, "").replace(/<head([^>]*)>/i, (m) => `${m}\n    ${head}`);
// the phone layout comes after the app's own styles, so it wins where they differ
if (!/<\/head>/i.test(html)) throw new Error("index.html has no </head>");
html = html.replace(/<\/head>/i, `    <link rel="stylesheet" href="mobile.css">\n    <script src="mobile.js" defer></script>\n</head>`);
fs.writeFileSync(path.join(OUT, "index.html"), html);
fs.writeFileSync(path.join(OUT, "manifest.webmanifest"), JSON.stringify({
    name: "Riftgate", short_name: "Riftgate", start_url: "./", scope: "./", display: "standalone", background_color: "#0b0d14", theme_color: "#0b0d14",
    description: "Your games, films, series, anime and books in one place.",
    icons: [{ src: "web-icons/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "web-icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }]
}, null, 2));
{
    // a version that changes only when the content does, so a rebuild with no change commits nothing
    const crypto = await import("node:crypto");
    const hash = crypto.createHash("sha256");
    const walk = (d) => { for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (!/^(sw\.js|version\.json)$/.test(n)) hash.update(n).update(fs.readFileSync(p)); } };
    walk(OUT);
    const id = pkg.version + "-" + hash.digest("hex").slice(0, 10);
    fs.writeFileSync(path.join(OUT, "version.json"), JSON.stringify({ version: pkg.version, build: id }));
    // the service worker learns the build from its own file, so a new build replaces the old one
    // every file the app needs to start, saved by the service worker on install
    const pre = ["index.html", "engine.js", "runtime.js", "bridge.js", "web.css", "mobile.css", "mobile.js", "manifest.webmanifest", "web-icons/icon-192.png"];
    const addDir = (rel) => { for (const n of fs.readdirSync(path.join(OUT, rel))) { const r = rel + "/" + n; if (fs.statSync(path.join(OUT, r)).isDirectory()) addDir(r); else if (/\.(js|css|svg|woff2?)$/.test(n)) pre.push(r); } };
    addDir("src");
    const sw = fs.readFileSync(path.join(OUT, "sw.js"), "utf8").replace("__VERSION__", id).replace("__PRECACHE__", JSON.stringify(pre));
    fs.writeFileSync(path.join(OUT, "sw.js"), sw);
}
console.log(`docs/web: ${modules.size} engine modules, engine.js ${(bundle.length / 1024).toFixed(0)} KB, v${pkg.version}`);
