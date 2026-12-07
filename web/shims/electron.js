// Electron, as far as the engine needs it, in a browser tab. The engine talks
// to "its window" through these objects; on the web the window is the page
// itself, so webContents.send() reaches the web bridge (web/bridge.js), file
// dialogs become the browser's file picker, and "Save as…" becomes a download.
"use strict";
const EventEmitter = require("./events");
const path = require("./path");
const fs = require("./fs");
const { Buffer } = require("./buffer");

const cfg = () => (globalThis.__RG_WEB || {});
const noop = () => {};
const resolved = (v) => () => Promise.resolve(v);
const PORT = 41414;
const PAGE_URL = `http://127.0.0.1:${PORT}/`;

// ---- ipcMain: handlers the web bridge calls ----
const handlers = new Map();
const listeners = new EventEmitter();
const ipcMain = {
    handle(ch, fn) { handlers.set(ch, fn); },
    handleOnce(ch, fn) { handlers.set(ch, (...a) => { handlers.delete(ch); return fn(...a); }); },
    removeHandler(ch) { handlers.delete(ch); },
    on(ch, fn) { listeners.on(ch, fn); return ipcMain; },
    once(ch, fn) { listeners.once(ch, fn); return ipcMain; },
    off(ch, fn) { listeners.off(ch, fn); return ipcMain; },
    removeListener(ch, fn) { listeners.off(ch, fn); return ipcMain; },
    removeAllListeners(ch) { listeners.removeAllListeners(ch); return ipcMain; },
    __handlers: handlers, __listeners: listeners
};

// ---- nativeImage ----
function image(dataUrl) {
    return { isEmpty: () => !dataUrl, toDataURL: () => dataUrl || "", toPNG: () => Buffer.alloc(0), toJPEG: () => Buffer.alloc(0), getSize: () => ({ width: 0, height: 0 }),
        resize() { return this; }, crop() { return this; }, setTemplateImage: noop, getBitmap: () => Buffer.alloc(0) };
}
const nativeImage = { createFromPath: () => image(""), createFromDataURL: (d) => image(d), createFromBuffer: () => image(""), createEmpty: () => image("") };

// ---- the window: the page itself ----
const toPage = new EventEmitter(); // the web bridge listens here
let theWindow = null;
class WebContents extends EventEmitter {
    constructor() { super(); this.id = 1; this.session = session.defaultSession; this._zoom = 1; }
    send(ch, ...args) { toPage.emit("message", ch, args); }
    getURL() { return PAGE_URL; }
    isCrashed() { return false; }
    isDestroyed() { return false; }
    isLoading() { return false; }
    setZoomFactor(z) { this._zoom = z; }
    getZoomFactor() { return this._zoom; }
    executeJavaScript() { return Promise.resolve(); }
    capturePage() { return Promise.resolve(image("")); }
    setWindowOpenHandler() {}
    openDevTools() {} closeDevTools() {} reload() { location.reload(); }
    setBackgroundThrottling() {} setAudioMuted() {} focus() {}
    insertCSS() { return Promise.resolve(""); }
}
class BrowserWindow extends EventEmitter {
    constructor() {
        super();
        this.id = 1; this.webContents = new WebContents(); this._full = false; theWindow = this;
        document.addEventListener("fullscreenchange", () => { this._full = !!document.fullscreenElement; this.emit(this._full ? "enter-full-screen" : "leave-full-screen"); });
    }
    loadURL() { setTimeout(() => { this.emit("ready-to-show"); this.webContents.emit("did-finish-load"); this.webContents.emit("dom-ready"); }); return Promise.resolve(); }
    loadFile(...a) { return this.loadURL(...a); }
    isDestroyed() { return false; } isVisible() { return document.visibilityState === "visible"; } isFocused() { return document.hasFocus(); }
    isMinimized() { return false; } isMaximized() { return true; } isFullScreen() { return !!document.fullscreenElement; }
    setFullScreen(on) { try { if (on && !document.fullscreenElement) document.documentElement.requestFullscreen(); else if (!on && document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* needs a click */ } }
    show() {} hide() {} focus() { window.focus(); } blur() {} restore() {} minimize() {} maximize() {} unmaximize() {} close() {} destroy() {}
    setMenu() {} removeMenu() {} setMenuBarVisibility() {} setAutoHideMenuBar() {} setTitle(t) { document.title = t; } getTitle() { return document.title; }
    setIcon() {} setBounds() {} getBounds() { return { x: 0, y: 0, width: innerWidth, height: innerHeight }; } getSize() { return [innerWidth, innerHeight]; } setSize() {} center() {}
    setMinimumSize() {} setSkipTaskbar() {} setAlwaysOnTop() {} flashFrame() {} setProgressBar() {} setOverlayIcon() {} setThumbarButtons() {} moveTop() {}
    setBackgroundColor() {} setOpacity() {} setResizable() {} setFullScreenable() {}
    static getAllWindows() { return theWindow ? [theWindow] : []; }
    static getFocusedWindow() { return theWindow; }
    static fromWebContents() { return theWindow; }
}

// ---- app ----
const app = new EventEmitter();
const PATHS = { userData: "/userData", appData: "/appData", home: "/home", documents: "/documents", downloads: "/downloads", temp: "/tmp", desktop: "/desktop",
    pictures: "/pictures", music: "/music", videos: "/videos", exe: "/app/Riftgate", logs: "/userData/logs", cache: "/cache", sessionData: "/userData" };
Object.assign(app, {
    name: "Riftgate", isPackaged: true,
    commandLine: { appendSwitch: noop, hasSwitch: () => false, getSwitchValue: () => "" },
    dock: { hide: noop, show: noop, setBadge: noop, bounce: noop },
    getPath: (n) => PATHS[n] || "/" + n,
    setPath: (n, p) => { PATHS[n] = p; },
    getVersion: () => cfg().version || "0.0.0",
    getName: () => "Riftgate",
    getLocale: () => navigator.language || "en-US",
    getSystemLocale: () => navigator.language || "en-US",
    getPreferredSystemLanguages: () => navigator.languages || ["en-US"],
    getAppPath: () => "/app",
    whenReady: () => Promise.resolve(),
    isReady: () => true,
    requestSingleInstanceLock: () => true,
    hasSingleInstanceLock: () => true,
    releaseSingleInstanceLock: noop,
    setLoginItemSettings: noop,
    getLoginItemSettings: () => ({ openAtLogin: false, wasOpenedAtLogin: false }),
    setAppUserModelId: noop, setAsDefaultProtocolClient: () => false, isDefaultProtocolClient: () => false,
    getApplicationNameForProtocol: () => "",
    getGPUInfo: resolved({}), getGPUFeatureStatus: () => ({}),
    getFileIcon: resolved(image("")),
    // "restart Riftgate" (after restoring a backup) = reload the page once everything is saved
    relaunch: () => { app.__relaunch = true; },
    quit: () => { if (app.__relaunch) fs.__flush().then(() => location.reload()); },
    exit: () => { if (app.__relaunch) fs.__flush().then(() => location.reload()); },
    focus: noop, hide: noop, show: noop,
    setBadgeCount: () => false, disableHardwareAcceleration: noop, setAccessibilitySupportEnabled: noop,
    getAppMetrics: () => [], setUserTasks: () => true, setJumpList: noop
});

// ---- dialogs: the browser's file picker, and downloads for "Save as…" ----
let pickSeq = 0;
function pickFiles(opts = {}) {
    const props = opts.properties || ["openFile"];
    if (props.includes("openDirectory")) return Promise.resolve({ canceled: true, filePaths: [], webUnsupported: "folders" });
    return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = props.includes("multiSelections");
        const exts = [].concat(...(opts.filters || []).map((f) => f.extensions || [])).filter((e) => e && e !== "*");
        if (exts.length) input.accept = exts.map((e) => "." + e).join(",");
        input.style.display = "none";
        document.body.appendChild(input);
        let done = false;
        const finish = (r) => { if (done) return; done = true; input.remove(); resolve(r); };
        input.addEventListener("cancel", () => finish({ canceled: true, filePaths: [] }));
        input.addEventListener("change", async () => {
            const list = [...(input.files || [])];
            if (!list.length) return finish({ canceled: true, filePaths: [] });
            const dir = `/picked/${Date.now()}-${++pickSeq}`;
            const paths = [];
            for (const f of list) {
                const p = path.join(dir, f.name.replace(/[\\/]/g, "_"));
                fs.writeFileSync(p, new Uint8Array(await f.arrayBuffer()));
                paths.push(p);
            }
            finish({ canceled: false, filePaths: paths });
        });
        input.click();
    });
}
const dialog = {
    showOpenDialog: (a, b) => pickFiles(b || a),
    showOpenDialogSync: () => undefined,
    showSaveDialog: (a, b) => { const o = b || a || {}; const name = path.basename(o.defaultPath || "riftgate-file") || "riftgate-file"; return Promise.resolve({ canceled: false, filePath: "/downloads/" + name }); },
    showSaveDialogSync: (a, b) => "/downloads/" + path.basename(((b || a || {}).defaultPath) || "riftgate-file"),
    showMessageBox: (a, b) => { const o = b || a || {}; const ok = !o.buttons || o.buttons.length < 2 ? true : window.confirm([o.message, o.detail].filter(Boolean).join("\n\n")); return Promise.resolve({ response: ok ? (o.defaultId || 0) : (o.cancelId != null ? o.cancelId : 1), checkboxChecked: false }); },
    showMessageBoxSync: (a, b) => { const o = b || a || {}; if (!o.buttons || o.buttons.length < 2) return 0; return window.confirm([o.message, o.detail].filter(Boolean).join("\n\n")) ? (o.defaultId || 0) : (o.cancelId != null ? o.cancelId : 1); },
    showErrorBox: (t, c) => console.warn("[Riftgate]", t, c)
};

// ---- shell ----
const shell = {
    openExternal: (url) => { try { const u = new URL(url); if (!/^(https?|mailto|steam|com\.epicgames\.launcher):$/.test(u.protocol)) return Promise.resolve(); if (globalThis.__RG_NATIVE) globalThis.__RG_NATIVE.send({ t: "open", url: u.href }); else window.open(u.href, "_blank", "noopener,noreferrer"); } catch (e) { /* not a URL */ } return Promise.resolve(); },
    openPath: () => Promise.resolve("Opening files on your computer only works in the Riftgate app."),
    showItemInFolder: noop, trashItem: (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* gone */ } return Promise.resolve(); },
    beep: noop, readShortcutLink: () => ({})
};

// ---- notifications: the browser's, once allowed ----
class Notification extends EventEmitter {
    constructor(o = {}) { super(); this.o = o; }
    static isSupported() { return !!globalThis.__RG_NATIVE || "Notification" in globalThis; }
    show() {
        if (globalThis.__RG_NATIVE) { globalThis.__RG_NATIVE.send({ t: "notify", title: this.o.title || "Riftgate", body: this.o.body || "" }); this.emit("show"); return; }
        if (!Notification.isSupported()) return;
        const go = () => { try { const n = new globalThis.Notification(this.o.title || "Riftgate", { body: this.o.body || "", icon: "web-icons/icon-192.png", silent: !!this.o.silent }); n.onclick = () => { window.focus(); this.emit("click"); }; n.onclose = () => this.emit("close"); this.emit("show"); } catch (e) { /* not allowed here */ } };
        if (globalThis.Notification.permission === "granted") go();
        else if (globalThis.Notification.permission === "default") globalThis.Notification.requestPermission().then((p) => { if (p === "granted") go(); }).catch(noop);
    }
    close() {}
}

// ---- the rest: stand-ins that do nothing on the web ----
const session = { defaultSession: {
    webRequest: { onHeadersReceived: noop, onBeforeRequest: noop, onBeforeSendHeaders: noop, onCompleted: noop, onErrorOccurred: noop },
    setPermissionRequestHandler: noop, setPermissionCheckHandler: noop, setDevicePermissionHandler: noop, setDisplayMediaRequestHandler: noop,
    clearCache: resolved(), clearStorageData: resolved(), clearHostResolverCache: resolved(), setProxy: resolved(), setUserAgent: noop, getUserAgent: () => navigator.userAgent,
    cookies: { get: resolved([]), set: resolved(), remove: resolved(), flushStore: resolved() }, protocol: { handle: noop, registerFileProtocol: noop },
    on: noop, once: noop, setSpellCheckerEnabled: noop
}, fromPartition() { return session.defaultSession; } };
class Tray extends EventEmitter { setToolTip() {} setContextMenu() {} setImage() {} destroy() {} isDestroyed() { return false; } displayBalloon() {} setTitle() {} }
const Menu = { buildFromTemplate: (t) => ({ items: t || [], popup: noop, append: noop }), setApplicationMenu: noop, getApplicationMenu: () => null };
class MenuItem { constructor(o) { Object.assign(this, o); } }
const safeStorage = {
    // on the web the session lives in this browser's own storage, like any website's sign-in
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from("rgweb1:" + s),
    decryptString: (b) => { const s = Buffer.from(b).toString(); return s.startsWith("rgweb1:") ? s.slice(7) : s; }
};
const protocol = { registerSchemesAsPrivileged: noop, handle: noop, unhandle: noop, registerFileProtocol: noop, registerBufferProtocol: noop, registerStringProtocol: noop, interceptFileProtocol: noop, isProtocolHandled: () => false };
const clipboard = { writeText: (t) => { navigator.clipboard && navigator.clipboard.writeText(String(t)).catch(noop); }, readText: () => "", writeImage: noop, readImage: () => image(""), clear: noop };
const screen = Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ id: 1, scaleFactor: devicePixelRatio || 1, size: { width: screen_w(), height: screen_h() }, workAreaSize: { width: screen_w(), height: screen_h() }, bounds: { x: 0, y: 0, width: screen_w(), height: screen_h() }, workArea: { x: 0, y: 0, width: screen_w(), height: screen_h() } }), getAllDisplays() { return [this.getPrimaryDisplay()]; }, getDisplayNearestPoint() { return this.getPrimaryDisplay(); }, getDisplayMatching() { return this.getPrimaryDisplay(); }, getCursorScreenPoint: () => ({ x: 0, y: 0 }) });
function screen_w() { return (globalThis.screen && globalThis.screen.width) || innerWidth; }
function screen_h() { return (globalThis.screen && globalThis.screen.height) || innerHeight; }
const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleTime: () => 0, getSystemIdleState: () => "active", isOnBatteryPower: () => false });
const nativeTheme = Object.assign(new EventEmitter(), { get shouldUseDarkColors() { return matchMedia("(prefers-color-scheme: dark)").matches; }, themeSource: "system" });
const globalShortcut = { register: () => false, unregister: noop, unregisterAll: noop, isRegistered: () => false };
const webContents = { getAllWebContents: () => (theWindow ? [theWindow.webContents] : []), getFocusedWebContents: () => theWindow && theWindow.webContents, fromId: () => theWindow && theWindow.webContents };
const desktopCapturer = { getSources: resolved([]) };
const crashReporter = { start: noop };
const contentTracing = {};
const net = { isOnline: () => navigator.onLine, online: navigator.onLine };
const powerSaveBlocker = { start: () => 0, stop: noop, isStarted: () => false };
const systemPreferences = { getAccentColor: () => "2f6fedff", on: noop, isDarkMode: () => nativeTheme.shouldUseDarkColors, getMediaAccessStatus: () => "denied", askForMediaAccess: resolved(false) };

module.exports = { app, BrowserWindow, ipcMain, dialog, shell, Notification, Tray, Menu, MenuItem, nativeImage, safeStorage, protocol, session, clipboard, screen,
    powerMonitor, nativeTheme, globalShortcut, webContents, desktopCapturer, crashReporter, contentTracing, net, powerSaveBlocker, systemPreferences,
    __toPage: toPage, __pageUrl: PAGE_URL };
