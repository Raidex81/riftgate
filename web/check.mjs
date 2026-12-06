// Quick checks on the web build (run by .github/workflows/web.yml after web/build.mjs):
// every script parses, and the packed engine holds main.js and every shim it needs.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "docs", "web");
for (const f of ["engine.js", "runtime.js", "bridge.js", "sw.js"]) execFileSync(process.execPath, ["--check", path.join(OUT, f)], { stdio: "inherit" });
const engine = fs.readFileSync(path.join(OUT, "engine.js"), "utf8");
for (const need of ['"/app/main.js"', '"/app/web/shims/electron.js"', '"/app/web/shims/fs.js"', '"/app/web/shims/https.js"', '"/app/web/shims/platform.js"']) {
    if (!engine.includes(need)) { console.error("missing from engine.js:", need); process.exit(1); }
}
const html = fs.readFileSync(path.join(OUT, "index.html"), "utf8");
if (!/runtime\.js[\s\S]*engine\.js[\s\S]*bridge\.js[\s\S]*src\/app\/main\.js/.test(html)) { console.error("index.html: scripts out of order"); process.exit(1); }
console.log("web build OK");
