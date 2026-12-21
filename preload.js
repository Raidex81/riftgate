// Riftgate preload script.
//
// This is the ONLY file that runs with Node/Electron access on the renderer
// side. It exposes a narrow, explicitly allow-listed API on `window.riftgate`
// via contextBridge, instead of handing the renderer raw `ipcRenderer` (which
// is what `nodeIntegration: true` / `contextIsolation: false` used to do).
//
// Why an allowlist and not just a passthrough: even with contextIsolation on,
// a passthrough `invoke: (ch, ...a) => ipcRenderer.invoke(ch, ...a)` would let
// any script running in the page (e.g. injected via a future XSS bug in
// third-party HTML/text we render from an API) call ANY ipcMain.handle
// channel, including ones never meant to be reachable from the UI. Checking
// every call against the exact set of channels renderer.js actually uses
// keeps that blast radius at zero.

const { contextBridge, ipcRenderer, clipboard, webUtils } = require("electron");

// Renderer -> main, request/response. Every ipcRenderer.invoke(...) channel
// renderer.js calls.
const INVOKABLE_CHANNELS = new Set([
    "r2-store-get", "r2-store-set", "r2-sync-now", "r2-sync-status", "r2-friends-get", "r2-friends-share", "r2-friend-add", "r2-friend-answer", "r2-friend-remove", "r2-votes-get", "r2-vote", "r2-riftgate-available", "r2-import-riftgate", "r2-tv-providers", "r2-app-preview", "r2-submit-app", "r2-account-restore", "r2-account-sign-in", "r2-account-sign-up", "r2-account-set-password", "r2-account-sign-out", "r2-theme-pick-picture", "r2-theme-export", "r2-theme-import", "r2-themes-gallery", "r2-theme-download", "r2-theme-publish", "r2-theme-unpublish", "r2-themes-local-get", "r2-themes-local-set", "r2-show-in-folder", "r2-find-cover", "r2-detect-category", "r2-landscape-art", "r2-steam-appids", "r2-capture-window",
    "r2-alerts-giveaways", "r2-alerts-claim", "r2-alerts-check", "r2-wishlist-get", "r2-wishlist-add", "r2-wishlist-remove", "r2-save-image", "r2-usage-ping-now", "r2-usage-weekly", "r2-provider-status", "r2-provider-retry", "r2-achievements-game", "r2-achievements-summary", "r2-achievements-sweep", "r2-steam-news", "r2-steam-news-recent", "r2-anime-season", "r2-audiobooks", "r2-backup-status", "r2-backup-create", "r2-backup-pick", "r2-backup-restore", "r2-backup-auto-folder", "r2-import-pick", "r2-saves-status", "r2-saves-scan", "r2-price-check", "r2-pc-check", "r2-pc-info", "r2-game-guides", "r2-videos", "r2-companion-status", "r2-companion-open", "r2-app-cover", "r2-app-publish", "r2-app-platform", "r2-app-remove", "r2-suggestions-watch", "r2-suggestions-seen", "r2-store-merge", "r2-import-match", "r2-import-steam-wishlist",
    "add-admin-reply",
    "add-community-app",
    "add-ebook-to-library",
    "add-shared-link",
    "add-to-share-allowlist",
    "add-to-watchlist",
    "admin-account-exists",
    "admin-remove-item",
    "admin-toggle-item-mature",
    "apply-suggestion",
    "check-allowlist-only",
    "check-for-updates",
    "check-missing-ebooks",
    "check-missing-games",
    "check-username-available",
    "cleanup-expired-shared-files",
    "cleanup-expired-shared-links",
    "clear-login-session",
    "clear-new-section-cache",
    "confirm-password-reset",
    "delete-community-app",
    "delete-reply",
    "delete-shared-file",
    "delete-shared-link",
    "delete-suggestion",
    "dismiss-import",
    "download-free-ebook",
    "download-shared-file",
    "export-suggestions-txt",
    "fetch-description",
    "fetch-online-cover",
    "fetch-trailer",
    "r2-trailer-wrong",
    "find-cover",
    "find-game-cover",
    "get-file-icon",
    "force-clean-shared-folder",
    "force-clean-shared-links",
    "force-refresh-free-games",
    "force-refresh-free-games-platform",
    "force-refresh-store-deals",
    "force-stop-tracking",
    "get-admin-list-detailed",
    "get-all-usernames",
    "get-app-version",
    "get-cached-free-games",
    "get-cached-openlibrary-most-sold",
    "get-cached-openlibrary-new-releases",
    "get-cached-openlibrary-popular",
    "get-cached-popular-ebooks",
    "get-cached-recommended-ebooks",
    "get-cached-store-deals",
    "get-cached-top-downloaded-ebooks",
    "get-community-apps",
    "get-account-profile",
    "get-country-by-ip",
    "get-device-id",
    "get-email-verification-status",
    "get-ebook-metadata",
    "get-ebooks",
    "get-exe-description",
    "get-free-games",
    "get-latest-episodes",
    "get-mature-overrides",
    "get-movie-trailer",
    "get-removed-items",
    "get-new-anime",
    "get-new-tv-shows",
    "get-now-playing-movies",
    "get-openlibrary-description",
    "get-openlibrary-most-sold",
    "get-openlibrary-new-releases",
    "get-manga-books",
    "get-cached-manga-books",
    "get-manga-popular",
    "get-cached-manga-popular",
    "get-manga-bestseller",
    "get-cached-manga-bestseller",
    "get-manga-new-releases",
    "get-cached-manga-new-releases",
    "get-comics-books",
    "get-cached-comics-books",
    "get-comics-popular",
    "get-cached-comics-popular",
    "get-comics-bestseller",
    "get-cached-comics-bestseller",
    "get-comics-new-releases",
    "get-cached-comics-new-releases",
    "get-openlibrary-popular",
    "get-override",
    "get-popular-ebooks",
    "get-recommended-ebooks",
    "get-share-allowlist",
    "request-share-access",
    "get-share-access-requests",
    "approve-share-access-request",
    "deny-share-access-request",
    "get-shared-file-preview-url",
    "get-shared-files",
    "get-shared-links",
    "get-show-meta",
    "get-show-trailer",
    "get-store-deals",
    "get-store-source-counts",
    "get-suggestions",
    "get-top-downloaded-ebooks",
    "get-trending-by-provider",
    "get-tv-show-trailer",
    "get-upcoming-game-details",
    "get-upcoming-games",
    "get-upcoming-movies",
    "get-full-list",
    "get-github-stars",
    "get-cinemas",
    "set-tv-mode",
    "get-watch-providers",
    "get-watchlist",
    "increment-community-app-visit",
    "increment-shared-file-download",
    "increment-shared-link-open",
    "launch-app",
    "launch-ebook",
    "load-games",
    "load-login-session",
    "redeem-login-session",
    "find-ebook-cover",
    "load-settings",
    "login-needs-password-setup",
    "mark-ebook-opened",
    "open-data-folder",
    "open-dropzone-folder",
    "open-external",
    "quit-and-install-update",
    "refresh-metadata",
    "refresh-steam-playtime",
    "register-username",
    "reject-suggestion",
    "remove-ebook",
    "remove-from-share-allowlist",
    "remove-from-watchlist",
    "remove-game",
    "request-email-verification",
    "request-password-reset",
    "resolve-shortcut",
    "save-ebook",
    "save-game",
    "save-login-session",
    "save-override",
    "save-settings",
    "scan-dropzone-folder",
    "scan-new-games",
    "scan-all-installed",
    "search-gutenberg-books",
    "search-gutenberg-filtered",
    "search-openlibrary-books",
    "search-genre-books",
    "search-tv-shows",
    "search-watch-providers",
    "select-cover-image",
    "select-ebook-cover-image",
    "select-ebook-file",
    "select-exe",
    "send-ebook-to-device",
    "set-app-icon",
    "set-launch-at-startup",
    "set-own-login-password",
    "set-account-date-of-birth",
    "set-show-mature-content",
    "set-run-in-background",
    "start-update-download",
    "submit-suggestion",
    "super-add-admin",
    "super-remove-admin",
    "super-set-role",
    "super-trigger-password-reset",
    "toggle-ebook-favorite",
    "web-search-all",
    "toggle-fullscreen",
    "uninstall-game",
    "update-community-app-details",
    "update-ebook-cover",
    "update-game",
    "update-watchlist-item",
    "upload-shared-file",
    "verify-login",
    "r2-open-store",
    "window-close",
    "window-maximize-toggle",
    "window-minimize"
]);

// Main -> renderer, push events (autoupdater status, window state, etc.).
const LISTENABLE_CHANNELS = new Set([
    "r2-store-synced",
    "app-exited",
    "r2-provider-status-changed",
    "r2-achievements-changed",
    "dropzone-file-detected",
    "fullscreen-changed",
    "maximize-changed",
    "new-install-detected", "r2-missing-detected", "r2-farewell", "r2-close-ask", "r2-alerts-changed", "r2-alert-open", "r2-friends-changed", "r2-import-progress", "r2-suggestions-new",
    "update-available",
    "update-download-progress",
    "update-downloaded",
    "update-error",
    "update-not-available"
]);

// Renderer -> main, fire-and-forget.
const SENDABLE_CHANNELS = new Set([
    "renderer-ready-for-updates", "r2-farewell-done", "r2-close-choice"
]);

// When a source failed during a call, or the answer is a saved copy, the
// engine sends { __riftgateMeta: { failed, savedAt, offline }, value }
// (engine/providers.js). invoke() always hands back just the value;
// invokeMeta() hands back { value, meta } for the interface's status display.
const META = "__riftgateMeta";
const split = (res) => (res && typeof res === "object" && !Array.isArray(res) && Object.prototype.hasOwnProperty.call(res, META))
    ? { value: res.value, meta: res[META] }
    : { value: res, meta: null };
function checkedInvoke(channel, args) {
    if (!INVOKABLE_CHANNELS.has(channel)) {
        throw new Error(`Blocked: "${channel}" is not an allowed invoke channel`);
    }
    return ipcRenderer.invoke(channel, ...args).then(split);
}

contextBridge.exposeInMainWorld("riftgate", {
    invoke: (channel, ...args) => checkedInvoke(channel, args).then((r) => r.value),
    invokeMeta: (channel, ...args) => checkedInvoke(channel, args),

    on: (channel, callback) => {
        if (!LISTENABLE_CHANNELS.has(channel)) {
            throw new Error(`Blocked: "${channel}" is not an allowed listen channel`);
        }
        // Strip the raw IpcRendererEvent before handing off — it's an
        // internal Electron object that isn't meant to cross the
        // context-isolation boundary, and renderer.js never used it anyway.
        const listener = (_event, ...args) => callback(...args);
        ipcRenderer.on(channel, listener);
        return () => ipcRenderer.removeListener(channel, listener);
    },

    send: (channel, ...args) => {
        if (!SENDABLE_CHANNELS.has(channel)) {
            throw new Error(`Blocked: "${channel}" is not an allowed send channel`);
        }
        ipcRenderer.send(channel, ...args);
    },

    writeText: (text) => clipboard.writeText(text),

    // The real path of a file dragged onto the window (Electron removed
    // File.path; this is its supported replacement). Only ever called with a
    // File object from a drop event.
    pathForFile: (file) => {
        try { return webUtils.getPathForFile(file) || null; } catch (err) { return null; }
    }
});
