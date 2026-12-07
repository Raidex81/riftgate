// services/platform for the web: there are no installed programs to find or
// start from a browser tab. Steam games can still be opened through Steam
// (a steam:// link), which works when Steam is installed on that computer.
"use strict";
const path = require("./path");
const NOPE = () => Object.assign(new Error("Starting games and programs only works in the Riftgate app on your computer."), { code: "ENOSYS", web: true });
module.exports = {
    platformName: "web",
    scanStoreManifests: () => [],
    scanGenericApps: () => Promise.resolve([]),
    isSteamAppStillInstalled: () => true,
    resolveShortcut: (p) => p,
    steamIdFromUrlFile: () => null,
    getExeDescription: () => Promise.resolve(null),
    isProcessRunning: () => Promise.resolve(false),
    getAllProcesses: () => Promise.resolve([]),
    getLaunchImageName: (p) => Promise.resolve(path.basename(String(p || ""))),
    spawnApp: (exePath) => {
        const m = /^steam:\/\/(rungameid|run)\/(\d+)/i.exec(String(exePath || ""));
        if (m) { if (globalThis.__RG_NATIVE) globalThis.__RG_NATIVE.send({ t: "open", url: `steam://run/${m[2]}` }); else window.open(`steam://run/${m[2]}`, "_self"); return { pid: 0, on() {}, once() {}, unref() {} }; }
        throw NOPE();
    },
    startInstallWatcher: () => ({ close() {}, stop() {} }),
    findRelocatedApp: () => null,
    uninstallApp: () => Promise.reject(NOPE()),
    _internal: {}
};
