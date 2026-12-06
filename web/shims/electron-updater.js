// The web version is always the newest: GitHub Pages serves it.
"use strict";
const EventEmitter = require("./events");
const autoUpdater = Object.assign(new EventEmitter(), { autoDownload: false, autoInstallOnAppQuit: false, allowPrerelease: false, logger: null,
    checkForUpdates: () => Promise.resolve(null), checkForUpdatesAndNotify: () => Promise.resolve(null), downloadUpdate: () => Promise.resolve([]), quitAndInstall() {}, setFeedURL() {} });
module.exports = { autoUpdater };
