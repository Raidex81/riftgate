// node tests/relocated-apps.test.js — a launcher its maker moved (Epic's rebuilt
// launcher, December 2026) is found at its new home instead of being called
// missing, in either direction; Discord-style app-X.Y.Z updates still work.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rg-relocated-"));
const orig = Module._load;
Module._load = function (req, ...rest) { if (req === "electron") return { shell: {} }; return orig.call(this, req, ...rest); };
process.env.LOCALAPPDATA = path.join(tmp, "Local");
process.env.ProgramFiles = path.join(tmp, "PF");
process.env["ProgramFiles(x86)"] = path.join(tmp, "PF86");
const win = require("../services/platform/windows");
const touch = (p) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ""); return p; };

const oldSaved = "C:\\Program Files\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe";

// nothing installed anywhere: still missing
assert.strictEqual(win.findRelocatedApp(oldSaved), null);

// the rebuilt launcher, installed per user
const fresh = touch(path.join(tmp, "Local", "Epic Games", "Launcher", "EpicGamesLauncher.exe"));
assert.strictEqual(win.findRelocatedApp(oldSaved), fresh);
// the name is matched without caring about case
assert.strictEqual(win.findRelocatedApp(oldSaved.toLowerCase()), fresh);
// another program with a different name is never moved onto it
assert.strictEqual(win.findRelocatedApp("C:\\Games\\Something\\Launcher.exe"), null);

// going back to the old launcher: a saved new path finds the old one
fs.rmSync(fresh);
const legacy = touch(path.join(tmp, "PF86", "Epic Games", "Launcher", "Portal", "Binaries", "Win64", "EpicGamesLauncher.exe"));
assert.strictEqual(win.findRelocatedApp("C:\\Users\\someone\\AppData\\Local\\Epic Games\\Launcher\\EpicGamesLauncher.exe"), legacy);

// Discord-style versioned update folders still work as before
const a1 = path.join(tmp, "Discord", "app-1.0.1", "Discord.exe");
const a2 = touch(path.join(tmp, "Discord", "app-1.0.2", "Discord.exe"));
assert.strictEqual(win.findRelocatedApp(a1), a2);

fs.rmSync(tmp, { recursive: true, force: true });
console.log("relocated-apps: ok");
