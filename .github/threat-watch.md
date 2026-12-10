# Threat watch

Attacks other apps are facing, checked against Riftgate, Yliop, Urgências Agora and Dune Companion.
The weekly security task adds to this list; a threat already here is not checked again unless something new about it comes out.

| Date | Threat | Applies? | What was done |
|---|---|---|---|
| 2026-12-10 | Electron 45.7.0 security release (Chromium 156.0.8078.129) | Yes, all 4 desktop apps | All moved to Electron 45.7.0 (Riftgate 2.0.17, Yliop 1.15.2, Urgências Agora 1.0.6, Dune Companion 1.0.5) |
| 2026-12-10 | Chrome zero-day exploited in the wild, fixed in 157.0.8103.50 | Web and Android versions on old browsers | Old-engine notice: MIN_BROWSER 157.0.8103.50 (web/bridge.js, Yliop mobile/mobile.js) |
| 2026-12-10 | Android System WebView critical hole, fixed in 159.0.8154.58 | Riftgate and Yliop Android apps | Old-engine notice: MIN_WEBVIEW 159.0.8154.58, Update opens the WebView page on Play Store |
| 2026-12-10 | npm worms (Shai-Hulud, ChainDrop): stolen maintainer tokens republish packages | Possible through dependencies | package-lock.json committed in every repo, CI installs with npm ci; no affected package found in the lockfiles |
| 2026-12-10 | GitHub Actions tag hijacks and imposter commits (tj-actions, Trivy, actions-cool/issues-helper) | Workflows used tags | Every action pinned to a full commit SHA; top-level permissions: contents: read |
| 2026-12-10 | Supabase databases readable through grants/RLS mistakes (UpGuard, 16,326 databases; Moltbook) | Yes, Riftgate project | usernames table closed (device ids and birth dates no longer readable), sign-up moved to r2_register, 4 unauthenticated functions revoked, write grants removed from admin/share tables. Yliop project: clean |
| 2026-12-10 | Secrets hardcoded in app bundles | Checked | Full git history and built bundles scanned: only public anon keys |
| 2026-12-10 | Desktop apps opening external links (openExternal RCE) | Checked | Already https-only |
| 2026-12-10 | Zip Slip in archive extraction | Checked | Backup restore and game saves already check the path after joining |
| 2026-12-10 | electron-updater CVE-2026-54672 / 54673 | Checked | Already on a fixed version (6.8.11) |
| 2026-12-10 | Infostealers taking GitHub tokens from developers' PCs | Yes: a token is kept in a plain text file | Alfredo to revoke it and delete the file (his Yliop list "Segurança das apps — para fazer no PC") |
