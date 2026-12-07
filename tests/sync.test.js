// Account sync (engine/sync.js): two devices and a server that behaves like r2_sync_get / r2_sync_put.
// Two devices + a server that behaves like r2_sync_get / r2_sync_put (version check included).
const Module = require("module"), path = require("path"), fs = require("fs"), os = require("os");
const ROOT = path.resolve(__dirname, "..");
const server = { data: {}, version: 0, puts: 0 };
const rpc = async (fn, p) => {
  if (fn === "r2_sync_get") return { success: true, result: { success: true, data: JSON.parse(JSON.stringify(server.data)), version: server.version } };
  if (fn === "r2_sync_put") { server.puts++; if (p.p_base !== server.version) return { success: true, result: { success: false, conflict: true, data: server.data, version: server.version } }; server.data = JSON.parse(JSON.stringify(p.p_data)); server.version++; return { success: true, result: { success: true, version: server.version } }; }
};
function device(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name + "-"));
  let settings = { seenEpisodes: {}, seenMovies: {} };
  const handlers = {}, ipcMain = { handle: (c, f) => { handlers[c] = f; } };
  const sent = [];
  const stubs = {
    [path.join(ROOT, "services/supabase.js")]: { callAdminRpc: rpc },
    [path.join(ROOT, "engine/core/session.js")]: { currentSession: () => ({ username: "alfredo", token: "t" }) },
    [path.join(ROOT, "engine/core/window.js")]: { send: (c) => sent.push(c) },
    [path.join(ROOT, "engine/core/settings.js")]: { read: () => settings, update: (p) => { settings = { ...settings, ...p }; return settings; } }
  };
  const orig = Module._load;
  Module._load = function (req, parent, isMain) { const f = Module._resolveFilename(req, parent, isMain); if (stubs[f]) return stubs[f]; return orig.apply(this, arguments); };
  for (const k of Object.keys(require.cache)) if (k.startsWith(ROOT)) delete require.cache[k];
  const store = require(path.join(ROOT, "services/r2-store.js")).register(ipcMain, { getPath: () => dir });
  const sync = require(path.join(ROOT, "engine/sync.js")).register(ipcMain, store);
  Module._load = orig;
  const set = (section, key, value) => handlers["r2-store-set"](null, { section, key, value });
  const get = () => handlers["r2-store-get"]();
  return { name, set, get, sync, sent, settings: () => settings, setSettings: (p) => { settings = { ...settings, ...p }; } };
}
const ok = (cond, msg) => { console.log((cond ? "✓ " : "✗ ") + msg); if (!cond) process.exitCode = 1; };
(async () => {
  const pc = device("pc"), phone = device("phone");
  // the PC has history: journal, seals, counters, watched marks, a device-only preference
  pc.set("journal", "game:hades2", { status: "completed", rating: 5, item: { title: "Hades II" } });
  pc.set("prefs", "pref:seals", { value: { "first-step": 1000, "collector": 2000 } });
  pc.set("prefs", "pref:count:marked", { value: 7 });
  pc.set("prefs", "pref:ui:cards", { value: "large" });
  pc.set("prefs", "pref:read:books", { value: { "book:dune": 1500 } });
  pc.setSettings({ seenEpisodes: { "44458|1|1": true, "44458|1|2": true }, seenMovies: { "550": true } });
  await pc.sync.now();
  ok(server.version === 1 && server.data.journal["game:hades2"], "PC uploads its Journal");
  ok(!server.data.prefs["pref:ui:cards"], "card size stays on the PC");
  // the phone signs in with something of its own already
  phone.set("prefs", "pref:seals", { value: { "night-owl": 3000, "collector": 2500 } });
  phone.set("prefs", "pref:ui:cards", { value: "small" });
  await phone.sync.now();
  const ph = phone.get();
  ok(ph.journal["game:hades2"] && ph.journal["game:hades2"].rating === 5, "phone gets the PC's Journal");
  const seals = ph.prefs["pref:seals"].value;
  ok(seals["first-step"] === 1000 && seals["night-owl"] === 3000 && seals["collector"] === 2000, "phone has every seal from both, earliest date kept: " + JSON.stringify(seals));
  ok(ph.prefs["pref:count:marked"] && ph.prefs["pref:count:marked"].value === 7, "seal progress counters come too");
  ok(ph.prefs["pref:ui:cards"].value === "small", "phone keeps its own card size");
  ok(phone.settings().seenEpisodes["44458|1|2"] && phone.settings().seenMovies["550"], "watched episodes and films arrive on the phone");
  ok(ph.prefs["pref:read:books"] && ph.prefs["pref:read:books"].value["book:dune"], "read books arrive on the phone");
  ok(phone.sent.includes("r2-store-synced"), "the phone's screen is told to refresh");
  // changes both ways: phone marks a new episode and unmarks a film; PC deletes a journal entry
  phone.setSettings({ seenEpisodes: { ...phone.settings().seenEpisodes, "44458|1|3": true }, seenMovies: {} });
  await phone.sync.now();
  await new Promise((r) => setTimeout(r, 5));
  pc.set("journal", "game:hades2", null);
  await pc.sync.now();
  ok(pc.settings().seenEpisodes["44458|1|3"] && !pc.settings().seenMovies["550"], "PC gets the phone's new mark and its unmark");
  ok(pc.get().prefs["pref:seals"].value["night-owl"], "PC gets the seal earned on the phone");
  await phone.sync.now();
  ok(!phone.get().journal["game:hades2"], "a Journal entry deleted on the PC is deleted on the phone too (not brought back)");
  // both save at once: the second merges and retries
  pc.set("journal", "film:550", { status: "planned" });
  phone.set("journal", "series:44458", { status: "progress" });
  await Promise.all([pc.sync.now(), phone.sync.now()]);
  await pc.sync.now(); await phone.sync.now();
  ok(pc.get().journal["series:44458"] && phone.get().journal["film:550"], "two devices saving at the same time lose nothing");
  console.log("server version", server.version, "puts", server.puts);
})().catch((e) => { console.error(e); process.exit(1); });
