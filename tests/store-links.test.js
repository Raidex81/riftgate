// node tests/store-links.test.js — "Get it free" opens Steam / Epic store pages
// in their launcher when it's installed, builds the launcher link only from the
// game's number or page name, and opens everything else in the browser.
"use strict";
const assert = require("assert");
const Module = require("module");

let handlers = {}, opened = [];
const fake = {
    app: { getApplicationNameForProtocol: (p) => handlers[p] || "" },
    shell: { openExternal: async (u) => { opened.push(u); } },
};
const orig = Module._load;
Module._load = function (req, ...rest) { if (req === "electron") return fake; return orig.call(this, req, ...rest); };
const S = require("../engine/store-links");
const ipc = {}; S.register({ handle: (ch, fn) => { ipc[ch] = fn; } });
const open = (url) => ipc["r2-open-store"]({}, url);

(async () => {
    // no launchers installed: everything in the browser
    assert.strictEqual(await S.launcherFor("https://store.steampowered.com/app/570/Dota_2/"), null);
    let r = await open("https://store.steampowered.com/app/570/Dota_2/");
    assert.deepStrictEqual(r, { via: "browser" });
    assert.strictEqual(opened.pop(), "https://store.steampowered.com/app/570/Dota_2/");

    // with Steam and Epic installed
    handlers = { "steam://": "Steam", "com.epicgames.launcher://": "Epic Games Launcher" };
    r = await open("https://store.steampowered.com/app/570/Dota_2/");
    assert.strictEqual(r.via, "launcher"); assert.strictEqual(r.store, "Steam");
    assert.strictEqual(opened.pop(), "steam://store/570");
    for (const [url, link] of [
        ["https://store.epicgames.com/en-US/p/fortnite", "com.epicgames.launcher://store/p/fortnite"],
        ["https://store.epicgames.com/p/bunnyhop-a179fb", "com.epicgames.launcher://store/p/bunnyhop-a179fb"],
        ["https://store.epicgames.com/pt-BR/p/Rocket-League?lang=pt", "com.epicgames.launcher://store/p/rocket-league"],
        ["https://www.epicgames.com/store/en-US/product/fall-guys/home", "com.epicgames.launcher://store/p/fall-guys"],
    ]) {
        r = await open(url);
        assert.strictEqual(r.via, "launcher", url);
        assert.strictEqual(opened.pop(), link, url);
    }

    // never passes anything odd through to a launcher
    for (const url of [
        "https://store.steampowered.com/app/570abc",
        "https://store.steampowered.com/app/570%22%20-console",
        "https://store.steampowered.com.evil.example/app/570",
        "https://store.epicgames.com/p/fortnite%2F..%2Fapps",
        "https://store.epicgames.com/p/../../apps/x?action=launch",
        "https://evil.example/p/fortnite",
        "http://store.steampowered.com@evil.example/app/570",
    ]) {
        assert.strictEqual(await S.launcherFor(url), null, url);
    }
    // other stores: the browser
    r = await open("https://www.gog.com/en/game/circle_empires");
    assert.strictEqual(r.via, "browser"); assert.strictEqual(opened.pop(), "https://www.gog.com/en/game/circle_empires");
    // not a web link at all: nothing opens
    r = await open("file:///C:/Windows/System32/calc.exe");
    assert.strictEqual(r.via, "none"); assert.strictEqual(opened.length, 0);
    r = await open("steam://run/570");
    assert.strictEqual(r.via, "none"); assert.strictEqual(opened.length, 0);

    console.log("store-links: ok");
})().catch((e) => { console.error(e); process.exit(1); });
