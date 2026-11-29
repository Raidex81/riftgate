// Companion apps: a game's companion that's an app of its own (the Dune: Awakening
// companion is github.com/Raidex81/dune-companion). Riftgate tells whether it's
// installed on this PC (the app answers its own dune-companion:// links) and opens it.
"use strict";
const { app, shell } = require("electron");

const KNOWN = { dune: { scheme: "dune-companion", download: "https://github.com/Raidex81/dune-companion/releases/latest" } };

function register(ipcMain) {
    ipcMain.handle("r2-companion-status", async (event, id) => {
        const c = KNOWN[id];
        if (!c) return { installed: false };
        let name = "";
        try { name = app.getApplicationNameForProtocol(`${c.scheme}://`) || ""; } catch (e) { name = ""; }
        return { installed: !!name, download: c.download };
    });
    ipcMain.handle("r2-companion-open", async (event, id) => {
        const c = KNOWN[id];
        if (!c) return false;
        try { await shell.openExternal(`${c.scheme}://open`); return true; } catch (e) { return false; }
    });
}

module.exports = { register };
