// The web proxy (supabase/functions/web-proxy/index.ts) and the Android app's direct requests
// (android/.../Net.java) must allow exactly the same sources, and never an open-ended name
// (anyone can register "overpass.<anything>"; only the real hosts may be listed).
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const ts = fs.readFileSync(path.join(ROOT, "supabase/functions/web-proxy/index.ts"), "utf8");
const java = fs.readFileSync(path.join(ROOT, "android/app/src/main/java/app/riftgate/android/Net.java"), "utf8");

const block = (src, start, end) => { const i = src.indexOf(start); assert.ok(i >= 0, start + " not found"); return src.slice(i, src.indexOf(end, i)); };
const tsHosts = [...block(ts, "const HOSTS", "];").matchAll(/\/((?:\\\/|[^\/\n])+)\/(?=[,\s])/g)].map((m) => m[1]).filter((s) => s.includes("$"));
const javaHosts = [...block(java, "Pattern[] HOSTS", "};").matchAll(/p\("((?:\\"|[^"])*)"\)/g)].map((m) => m[1].replace(/\\\\/g, "\\"));
assert.ok(tsHosts.length > 20, "web-proxy host list not read");
assert.deepStrictEqual(javaHosts, tsHosts, "Net.java HOSTS must match web-proxy HOSTS");

const tsOwn = /OWN_PATHS = \/(.+)\/;/.exec(ts)[1];
const javaOwn = /OWN_PATHS = p\("(.+)"\);/.exec(java)[1].replace(/\\\\/g, "\\");
assert.strictEqual(javaOwn, tsOwn.replace(/\\\//g, "/"), "Net.java OWN_PATHS must match web-proxy OWN_PATHS");

const hosts = tsHosts.map((s) => new RegExp(s));
const listed = (h) => hosts.some((re) => re.test(h));
for (const ok of ["api.themoviedb.org", "overpass-api.de", "overpass.kumi.systems", "overpass.private.coffee", "en.wikipedia.org", "store.steampowered.com"]) assert.ok(listed(ok), ok + " should be listed");
for (const bad of ["overpass.evil.example", "overpass-api.attacker.net", "evilthemoviedb.org", "store.steampowered.com.evil.net", "wikipedia.org.evil.net", "raw.githubusercontent.com.evil.net", "example.com"]) assert.ok(!listed(bad), bad + " must not be listed");

// every answer carries the headers that stop it from running as a page on the function's own address
assert.ok(/"content-security-policy": "default-src 'none'; sandbox/.test(ts) && /"x-content-type-options": "nosniff"/.test(ts), "web-proxy answers must be sandboxed");
assert.ok((ts.match(/\.\.\.SAFE/g) || []).length >= 3, "SAFE headers on refused, single and batch answers");
console.log("web-proxy: ok (" + tsHosts.length + " hosts, Net.java in step)");
