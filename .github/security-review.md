# Security review log

Kept by the weekly security upkeep. Each CodeQL finding (or deeper-review item) is listed once with the decision, so later weeks do not redo the same work. Findings are identified by rule + file (line numbers move). docs/web/ is the generated web build of the same files: a decision on a source file covers its copy there.

| Date | Finding | Decision |
|---|---|---|
| 2026-12-07 | js/xss-through-dom src/app/dom.js (append) | False alarm: that line appends existing DOM nodes; every string becomes a text node (createTextNode), nothing is parsed as HTML. |
| 2026-12-07 | js/incomplete-multi-character-sanitization main.js (stripHtml), services/hardware.js (plain), src/app/items.js (show description) | False alarm: these turn outside HTML into plain text that is only ever shown through text nodes; the only innerHTML in src/ is the app's own constant SVG art, and the CSP allows no inline script. |
| 2026-12-07 | js/double-escaping engine/content.js, engine/imports.js, services/free-games.js, services/hardware.js, main.js (RSS description) | False alarm in effect: entity decoding order only changes how a stray "&amp;lt;" reads; the result is plain text shown through text nodes, never HTML. |
| 2026-12-07 | js/file-access-to-http services/http.js, services/supabase.js | Intended: saved library items / the vault file the user chose are sent to the providers and to the user's own private vault (signed upload URL checked against the Supabase origin and path). |
| 2026-12-07 | js/log-injection main.js (fetch-online-cover error) | Low: error message written to the app's own console only; no log file parsed by anything. Left. |
| 2026-12-07 | js/missing-origin-check web/sw.js | False alarm: a service worker only receives messages from its own origin's pages, and the handler only calls skipWaiting(). |
| 2026-12-07 | js/regex/missing-regexp-anchor web/build.mjs | False alarm (build script, never ships): the filter is meant to match those folders anywhere in the path, and .py at the end. |
| 2026-12-07 | js/incomplete-sanitization .github/scripts/mac-smoke-test.mjs | Script for the CI only, never ships. Left. |
| 2026-12-07 | js/incomplete-url-substring-sanitization tests/game-guides.test.js, tests/game-check.test.js | Tests only (asserting expected links), never ship. Left. |
| 2026-12-07 | js/file-system-race (47: main.js, engine/backup.js, engine/themes.js, engine/imports.js, services/platform/*, scripts, web/build.mjs) | Not reviewed yet — next weeks (check-then-read/write of the app's own files in its data folder; low risk). |
| 2026-12-07 | Supabase: username-only set_own_date_of_birth / set_own_mature_content_preference used by the app | Fixed: migration 0014 adds r2_set_date_of_birth / r2_set_mature checked against the login session; 2.0.11 uses them. Old versions stay until every install runs ≥ 2.0.11, then revoke them (next step). |
| 2026-12-07 | Supabase: 25 older functions without a fixed search_path | Fixed in 0014 (public, extensions — the path the API already used). |
| 2026-12-07 | java/android/unsafe-content-uri-resolution android/…/MainActivity.java (saving a backup) | Fixed: the file is written only to a document the system's "Save as" picker just returned (content://, a document URI, not this app's own provider). |
| 2026-12-07 | java/android/websettings-javascript-enabled android/…/MainActivity.java | By design: the app is Riftgate's web page. Only https://raidex81.github.io/riftgate/web/ loads inside it (everything else opens outside), no file/content access, no mixed content, Safe Browsing on, debugging off, the native helpers answer only that origin. Left. |
| 2026-12-07 | Hardening: web/sw.js message handler | Now only Riftgate's own pages can ask a new version to take over. |
