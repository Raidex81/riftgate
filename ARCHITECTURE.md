# Riftgate — Architecture

This is the technical companion to [README.md](README.md). The README
explains what Riftgate is; this page explains how it works. It's for
anyone evaluating the codebase, picking the project back up after time
away, or curious what's underneath an entertainment hub for games, films,
series, anime, books, apps, free games and deals.

Riftgate is an [Electron](https://www.electronjs.org/) desktop app (also
packed for the browser and wrapped as an Android app: see
[The web version and the Android app](#the-web-version-and-the-android-app)) with
three parts:

- a Node.js main process (the "engine"),
- a sandboxed Chromium renderer (the interface),
- a small backend on [Supabase](https://supabase.com/) for data that has
  to be shared or kept centrally: accounts, suggestions, community
  Applications, shared themes and the Vault.

Version 2.0 rebuilt the interface from scratch as small ES modules. The
engine, its security model and the backend carried over from 1.x and
were extended. 1.x stays available on the `v1` branch.

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│  Main process (Node.js), the engine                          │
│                                                              │
│   main.js: start, window, tray, IPC validation, CSP, local   │
│   │        server, and wiring the sections together          │
│   ├─▶ engine/  one section each: alerts, account, themes,    │
│   │            apps, cinemas, install-watch, pictures, usage │
│   ├─▶ engine/providers.js  outside sources: health, backing  │
│   │            off, saved copies                             │
│   ├─▶ engine/core/  shared: data folder, settings, window,   │
│   │            account session                               │
│   └─▶ services/  one outside API each: supabase, http, steam,│
│                tvmaze, books, github, tmdb, free-games,      │
│                cinemas, alerts, r2-store, platform/          │
│                                                              │
│   Serves the UI over http://127.0.0.1:<random port>/         │
└───────────────────────────┬──────────────────────────────────┘
                            │ preload.js (contextBridge, channel allowlists)
┌───────────────────────────▼──────────────────────────────────┐
│  Renderer (sandboxed, contextIsolation, no Node)             │
│  index.html + src/: ES modules and CSS, no framework,        │
│  no bundler, no build step                                   │
│    src/app/         state, data, engine bridge, themes       │
│    src/components/  cards, rows, details, palette, rift…     │
│    src/views/       one module per section                   │
│    src/styles/      design tokens and stylesheets            │
└──────────────────────────────────────────────────────────────┘
                            │
                            ▼ (every external call happens in the
                              main process, never in the renderer)
        ┌───────────────────┴──────────────────────┐
        ▼                                          ▼
  Supabase (accounts, sessions,              Direct HTTP APIs
  suggestions, Applications, themes,         (Steam, SteamSpy,
  Vault: Postgres + RLS + RPC + Storage)     Gutendex, Open Library,
        │                                    TVMaze, GitHub, Epic,
        ▼                                    GOG, itch.io, GamerPower,
  Edge Functions:                            CheapShark, OpenStreetMap)
   media-proxy (TMDB, RAWG, SteamGridDB,
     YouTube; vendor keys live here)
   account-email + verify-email
     (password reset / email confirmation, via Resend)
   vault (signed file links)
```

**Why a local HTTP server instead of `file://`.** Electron's default
`file://` loading breaks YouTube's embedded players, which reject the
`file://` origin outright. So `startLocalServer()` starts a `127.0.0.1`
server on a random port at launch, and the app is loaded from there.
That server also serves cached cover art from the user's
`userData/covers` folder. It sets `Cache-Control: no-store` everywhere so
a stale cached response never hides a real update.

**`covercache://`** is a small custom protocol that downloads cover art
once and serves it from disk afterwards. Because the page decides which
URL to ask for, every download (and every redirect it follows) has to
pass these checks:

- It must be `http(s)`.
- It must resolve only to public internet addresses, never this
  computer, the local network or cloud metadata addresses. This is
  checked at connect time, so a DNS name pointing at `127.0.0.1` is
  refused too.
- It must answer with an image.
- It's capped at 15 MB and 20 seconds.

### Codebase layout

Roughly in the order you'd want to read it:

- `main.js`: the app and window lifecycle, the local server, CSP and
  IPC-sender validation, wiring the engine's sections together, and the
  sections not moved out yet (free games, deals, theatre, books, the
  library, the Vault, updates).
- `engine/*.js`: one section of the engine each (`alerts.js`,
  `account.js`, `themes.js`, `apps.js`, `cinemas.js`,
  `install-watch.js`, `pictures.js`, `usage.js`, `achievements.js`). Each exports
  `register(ipcMain, deps)` and owns its IPC channels and timers.
  Sections never require each other: what one needs from another is
  passed in by `main.js` when it registers it, so every link between
  sections is visible in one place. See [Section boundaries](#section-boundaries).
- `engine/core/`: what every section shares. `data.js` is the data
  folder (atomic writes), `settings.js` the settings and their defaults,
  `window.js` the window, `session.js` the account session.
- `engine/providers.js`: every outside source and how the engine behaves
  when one fails. See [When a source fails](#when-a-source-fails).
- `preload.js`: the only bridge between the engine and the interface. See
  [IPC architecture](#ipc-architecture).
- `services/*.js`: dependency-light modules that hold the actual external
  API calls (`supabase.js`, `http.js`, `steam.js`, `tvmaze.js`, `tmdb.js`,
  `free-games.js`, `books.js`, `github.js`, `cinemas.js`,
  `content-filters.js`). `main.js` owns caching, orchestration and IPC
  wiring. These modules only know how to call an API and shape its
  response.
- `services/r2-store.js`: the Journal and interface preferences
  (`r2-data.json`), your own themes (`r2-themes.json`) and the one-time
  import used by the 2.0 preview. Writes are atomic: a temp file, then a
  rename.
- `services/platform/`: the one place OS-specific code lives. `index.js`
  picks `windows.js` or `mac.js` at require time. Every OS integration
  goes through it: installed-app detection, launching, uninstalling,
  process tracking, and install and uninstall watching.
- `index.html` + `src/`: the interface.
  - `src/app/main.js` is the entry point. It builds the title bar and
    the menu, routes between sections (`#nexus`, `#library`…) and wires
    shortcuts.
  - `api.js` is the bridge to the engine. It memoises answers for the
    session; `{ fresh: true }` skips the memo.
  - `data.js` loads each source and turns it into one `Item` shape
    (`items.js`), so every card, row, detail panel, search result and
    Journal entry works the same for every kind of content.
  - `store.js` is the Journal, `theme.js` the theme engine (a theme is
    plain data turned into CSS custom properties) and `mature.js` the
    age gate and moderation lists.
  - `src/components/` holds the shared pieces: the card, rows, the
    detail panel, the command palette, Surprise me, the rift (a canvas
    portal) and the opening animation.
  - `src/views/` has one module per section. Each exports
    `render(root)` and returns a cleanup function.
  - `src/styles/tokens.css` is the single source of truth for colour,
    type, space, shape and motion. Views only use its variables.
- `supabase/`: the backend as code. It has numbered database migrations
  (each with a rollback script), a local test harness, and the source of
  every Edge Function. See [Supabase backend](#supabase-backend).

The interface has no build step: the files in `src/` are exactly what
runs. That keeps the project approachable and makes every change
reviewable as plain source.

## Electron architecture

The window is created with the hardened settings Electron recommends:

```js
webPreferences: {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    preload: path.join(__dirname, "preload.js")
}
```

The interface's JavaScript has no access to Node or to Electron
internals, and it runs in an OS-level sandboxed process, with the same
isolation Chrome gives any website. Everything it may do goes through
`preload.js`'s `contextBridge`, and only through it.

The window is frameless. Riftgate draws its own title bar (search, the
GitHub star, What's new, and the window buttons), which talk to the
engine through `window-minimize`, `window-maximize-toggle` and
`window-close`.

**Content-Security-Policy** is applied at the network layer, by
rewriting the response header in
`session.defaultSession.webRequest.onHeadersReceived`. A `<meta>` tag
could be stripped or overridden by anything injected into the page; the
header can't. The filter is scoped to `{ urls: ["http://127.0.0.1/*"] }`
plus an exact-port check, so it only touches Riftgate's own page and
never the third-party content embedded in it (mainly the YouTube trailer
player).

The current policy:

- `script-src 'self'`: no remote or inline script ever runs.
- `style-src 'self' 'unsafe-inline'`: the interface sets styles inline.
- `img-src` allows `https:`, `data:` and `covercache:`, because cover
  art comes from too many CDNs to allowlist.
- `frame-src https://www.youtube.com` only.
- `connect-src 'self'`: the renderer never calls `fetch`/`XHR` itself.
- `object-src 'none'`.

**Window and navigation guards:**

- Only one copy of Riftgate can run at a time. A second launch focuses
  the first window.
- No window can navigate away from Riftgate's own page. Links that open
  a new window go to the user's real browser (https only), and other
  navigations are blocked.
- Launching is limited to what's actually in the user's library (plus
  `steam:` links).
- Opening an eBook is limited to `.epub` and `.pdf` files in the library.

**Electron fuses** are flipped on the packaged app at build time
(`build.electronFuses` in `package.json`):

- The installed app can't be started as a plain Node.js runtime and
  ignores `NODE_OPTIONS` and `--inspect` switches.
- It only loads its own `app.asar`, whose integrity is checked at
  startup.
- Cookies are stored encrypted.

**Permission requests** (camera, microphone, geolocation, notifications
and so on) are denied by default. The only exception is `fullscreen`,
for the trailer player.

## IPC architecture

Everything the interface can do to the outside world goes through IPC,
and it's checked at both ends:

1. **`preload.js`** exposes a single `window.riftgate` object, guarded by
   three allowlists of exact channel names: `INVOKABLE_CHANNELS`,
   `LISTENABLE_CHANNELS` and `SENDABLE_CHANNELS`. Anything not on a list
   throws before it reaches the engine.
2. **`main.js`** wraps `ipcMain.handle`/`on`/`once` themselves, so every
   handler is checked without having to remember to add a check inside
   each one:

```js
function isTrustedIpcSender(event) {
    const senderURL = new URL(event.senderFrame.url);
    return senderURL.protocol === "http:"
        && senderURL.hostname === "127.0.0.1"
        && senderURL.port === String(localServerPort);
}
```

`contextIsolation` and `sandbox` stop the page's own scripts from
reaching Node. This check closes a different gap: it rejects any other
frame or window that ends up calling IPC unless its origin is Riftgate's
own local server on its own random port.

Sensitive actions add a third layer. Anything touching accounts, admin
tools or the Vault is re-checked by the server itself against the
account password (see [Accounts & sessions](#accounts--sessions)).

When the interface is newer than the engine still running in the tray
(the window reloads from disk, the engine only on a real restart), a
call to a channel the engine doesn't know fails cleanly. The interface
then says once that Riftgate needs a full restart.

## Security model

The model is defense in depth rather than any single control:

1. **Sandboxed renderer**: no Node, no Electron internals, an OS process
   sandbox.
2. **`contextBridge` allowlists**: only the channels `preload.js`
   exposes.
3. **IPC sender validation**: every handler re-checks the caller.
4. **Scoped CSP**: no remote or inline script, and a narrow `frame-src`.
5. **Deny-by-default permissions.**
6. **No vendor API keys in the app.** TMDB, RAWG, SteamGridDB and YouTube
   keys live in Supabase secrets behind the `media-proxy` Edge Function.
   The app only holds Supabase's public URL and publishable key, which
   are meant to be public; the database is protected by Row-Level
   Security, not by keeping that key secret.
7. **Server-side re-authentication** for sensitive actions.
8. **Hardened packaged app**: Electron fuses, current dependencies, and
   only the app's real files in the installer.
9. **Outside text is never treated as markup.** The interface builds
   every element with `h()` (`src/app/dom.js`) and puts outside text in
   with text nodes, never `innerHTML`.

This list reflects what's been built and verified, not a claim that
everything is covered. See [Known limitations](#known-limitations).

## Accounts & sessions

Riftgate uses its own username accounts (not Supabase Auth), so all
account logic lives in Postgres functions called over RPC:

- **Password storage.** Password hashes, emails and reset/verification
  tokens live in a `private` schema that the public key can't read. Only
  the database's own functions can. Hashes use bcrypt (cost 12, upgraded
  automatically at the next successful login).
- **Lockout.** 10 wrong passwords lock that username for 15 minutes. The
  lock doubles on each further lockout, up to 24 hours.
- **Staying signed in.** Riftgate never stores the password. After you
  sign in, it stores a random session token in `userData/session.dat`,
  encrypted with the operating system's key store (`safeStorage`). The
  server keeps only a hash of that token.
  - Sessions last 30 days, are extended on use, and an account can have
    up to 10.
  - A real password change revokes all of them.
  - Admin tools and the Vault ask for the password once per launch and
    keep it in memory only.
- **Password reset and email confirmation** happen entirely in the
  `account-email` Edge Function. It creates the code or token in the
  database and emails it via Resend, so neither passes through the app.
- **Feature detection.** `get_backend_info()` returns the backend's
  `schema_version`. The app checks it before using newer server features,
  so an older backend or an older app keeps working during an upgrade.

## Mature titles and moderation

Titles the engine's keyword check flags as mature, and titles an admin
marked as mature, show only to adults who turned them on (or to admins):

- "Adult" is 18 or over, from the date of birth on the Riftgate account.
  An account with no date of birth is treated as under 18.
- The choice is saved with the account, so it follows the user to other
  computers.
- Items an admin removed are hidden for everyone.
- Something already in the user's Journal is never hidden from them.

Both lists (`mature_overrides`, `removed_items`) are public to read and
only written through admin RPCs. 1.x and 2.0 share them. This is a
content filter based on a self-declared date of birth, not ID-based age
verification.

## The Vault

The Vault is private file and link sharing with automatic expiry. It's
admin-only in the app for now, and it's the most sensitive surface, so
it gets the most layers:

- Files live in the private Supabase Storage bucket `riftgate-shares`
  (50 MB per file). The bucket has no public storage rules, so the public
  key can't list, read or write it.
- Every file transfer goes through the `vault` Edge Function. It checks
  the account password with the database first, then hands out a
  short-lived **signed** upload or download link (5 minutes, or 1 hour
  for image previews).
  - The server generates each upload's storage name.
  - An upload is only recorded after the server confirms the file exists
    and is within the size limit.
- Deleting, the expiry clean-up and the admin "Clean now" remove the
  database entry and the stored file together, inside the function.
- Files expire after 1, 2, 4, 8, 12 or 24 hours, and links after 90
  days.
- Access is an allowlist managed by admins in **Admin → Vault access**.
  Other users can ask to be let in.

## Data sources

| Source | Used for | How it's reached |
|---|---|---|
| TMDB | Film and series data, posters, backdrops, trailers, streaming providers | `media-proxy` (key server-side) |
| RAWG | Game data, upcoming games | `media-proxy` (key server-side) |
| SteamGridDB | Cover art, wide banner art | `media-proxy` (key server-side) |
| YouTube Data API | Trailer search | `media-proxy` (key server-side) |
| Steam Store / SteamSpy / Steam Web API | Free-to-play listings, app details, VR flags, achievement rarity | Direct |
| Steam Web API (keyed) | Your playtime, your achievements and each game's achievement list | `media-proxy` (key server-side) |
| Gutendex (Project Gutenberg) | Free eBooks | Direct |
| Open Library | Books, manga, comics | Direct |
| TVMaze | Episodes and air dates | Direct |
| GitHub | Applications' project details, the star count | Direct |
| CheapShark | Deals across many stores | Direct |
| Epic Games Store, GOG, itch.io, GamerPower | Free games | Direct (public endpoints, parsed where there's no formal API) |
| OpenStreetMap (Overpass) | Cinemas near your city | Direct, cached two weeks per city |
| Steam news (`ISteamNews`) | Your Steam games' announcements and patch notes (Nexus, a game's details) | Direct, no key, kept 6 hours per game |
| Jikan (MyAnimeList) | This season's anime, with when new episodes air (Theatre) | Direct, no key, kept 12 hours |
| LibriVox | Free public-domain audiobooks (Reading room) | Direct, no key, kept a day |
| Steam wishlist (`IWishlistService`, `IStoreBrowseService`) | Bringing your public Steam wishlist into Riftgate's (Journal → Import) | Direct, no key, only when you ask |
| Xbox Game Pass catalogue (`catalog.gamepass.com`, `displaycatalog.mp.microsoft.com`) | Whether PC Game Pass includes a game | Direct, no key, kept a week |
| Ludusavi manifest (GitHub) | Where games keep their save files, for backups | Direct, no key, at most weekly, only when backing up saves |
| Open Library covers | Covers of books imported from Goodreads, by ISBN | Direct (picture links) |
| Resend | Account emails | `account-email` Edge Function (key server-side) |

The four proxied sources are the ones that need a paid or rate-limited
key, so routing them server-side keeps the key out of everyone's
installed copy. The direct sources are public, keyless APIs.

**Keeping API use low.** Lists are cached on disk and refreshed in the
background only when they're old, and a row you've hidden (the × in its
header; `src/components/shelf.js`) asks for nothing at all:

- free games, deals and books by age,
- episodes for 6 hours per show,
- streaming services' trending lists for 12 hours,
- the GitHub star count for 10 minutes.

A cover found for a title is kept for good, and a miss is retried after
a week. The interface also memoises every answer for the session.

## Steam achievements

`engine/achievements.js` reads three things from Steam: the game's
achievement list (names, descriptions, icons, hidden or not; through
`media-proxy`, kept 30 days), yours (through `media-proxy`, kept an hour)
and how many players have each one (public, kept a week). It needs the
SteamID64 in Settings and the profile's "Game details" set to Public,
like Steam playtime. A summary of every game (`achievements-summary.json`)
is refreshed in the background, but only for games whose Steam playtime
changed since the last look, so idle games cost nothing.

`src/app/achievements.js` decides the order everywhere: Next up (what
you haven't got, the most-earned first), Recent (by day), Rarest, All,
with rarity tiers from Common to Legendary. They show in a Steam game's
details, the Journal's Trophy room, Nexus (Almost 100%), as a trophy on
perfect games' cards, and in two Seals.

## Seasonal events

`src/app/season.js` lists each event with its dates and turns it on and off
by itself (checked hourly; Settings → Seasonal events turns them off). The
Hallowed Rift (22 October to 3 November) lays its colours over your theme,
tints the lightning, adds a haunted layer to the opening's sound
(`intro-sound.js`), bats (`components/bats.js`), jack-o'-lanterns and
candles by the Nexus rift and cobwebs with a spider in the page's corners
(`components/hallowed.js`), a Scary picks row, a Trick or treat mood and
Halloween facts. The Christmas Rift (11 November to 6 January) does the
same in pine, berry red and gold: snow over the whole window, a garland of
lights, holly, a hat on the gem, Santa's sleigh and an elf now and then
(`components/yuletide.js`), a tree, presents, an elf, a snowman and a
fireplace by the Nexus rift, fairy lights round the rift's ring and snow
through it (`rift.js`), the sleigh crossing the opening in front of the gem
(`intro.js`) to sleigh bells (`intro-sound.js`), an advent calendar
(`components/advent.js`), presents hidden on the pages
(`components/present-hunt.js`), Christmas picks, a Ho ho ho mood and
Christmas facts, and the Humbug (`components/humbug.js`), an original snow
imp whose mischief (a stolen light, present or hat, candles blown out, a
snowball on the glass, snow blown upwards) always undoes itself, at once if
he's clicked. Its pictures are drawn once as SVG
(`components/yule-art.js`) and used by the app and the opening's canvas
alike. The decorations never take clicks (the elf's present aside), and
respect reduced motion.

A theme can carry a season (`season: "halloween" | "christmas"`, the
built-in Hallowed Rift and Christmas Rift themes, or Studio → Decorations):
`theme.js` marks it on the page, and `season.js` puts that season's
decorations on all year, in the theme's own colours. The events that belong
to the dates (the advent calendar, the hidden presents, the seals) stay on
their dates (`season.onDates`).

## The opening's sound

Synthesised live with Web Audio (`components/intro-sound.js`), except the
lightning: a recorded thunderclap (`assets/sounds/thunder.mp3`, ten seconds)
breaks on the first bolt and rolls under the rest, and plays again when the
gem in Nexus is clicked. If it can't be loaded, a synthesised electric
crack stands in.

## A game's details: buy now or wait, will it run

`engine/prices.js` finds the game on CheapShark (by Steam id, else by
exact title) and reads every store's price and its cheapest price ever,
kept 12 hours per game. The verdict: within a few cents of the lowest
ever ("lowest"), within 30% of it ("good"), a price that never really
moves ("steady"), otherwise "wait" (on sale) or "full" (not on sale).
Prices are in US dollars and shown in your currency at the Deals rate.
PC Game Pass comes from Microsoft's public catalogue (the "All PC games"
list, then the titles 100 at a time), kept for a week per country and
matched by title without trademarks, "(Game Preview)" or edition names.

`engine/pc-check.js` reads this PC once per run: the graphics card from
Chromium's GPU report and Windows' list of video cards (the fastest one
counts, since a laptop's game card may not be the one the window runs
on), the processor and memory from Node. A game's Steam requirements
(appdetails, kept 30 days; a title without a Steam id is looked up on
Steam's store search once) are compared by `services/hardware.js`, which
scores graphics cards and processors on rough relative tiers (GTX 1060 =
100, Core i5-8400 = 100). Any one of the cards or processors a game names
will do, and a part has to be clearly slower (under 90%) to count as
below. It's labelled as an estimate.

## Guides & mods

A Library game's Guides button (and the compass on its cover) opens the best
site for it and lists the others (`components/game-guides.js`).
`services/game-guides.js` picks and orders them: a hand-picked database for
popular games (Method.gg for Dune: Awakening, Maxroll, Fextralife, PoEDB…),
then the game's own wiki, its wiki.gg and Fandom wikis (English first, then
the reader's language, never a third), PCGamingWiki; its mods (Nexus Mods,
Steam Workshop, mod.io, Thunderstore, CurseForge); Steam's guides and
discussions; and always a web search. `engine/game-guides.js` finds what a
game has with one Wikidata query by its Steam id (wiki ids, PCGamingWiki,
mod.io, Thunderstore), Nexus Mods' public list of games (kept a week) and
Steam's Workshop flag, all free and keyless, kept 30 days per game.

## Watch

`views/watch.js` shows the most watched recent videos of hand-picked YouTube
channels per section (games, free to play, movies, series, books; the list is
in `services/videos.js`, each id checked against its channel's feed).
`engine/videos.js` reads every channel's public feed
(`youtube.com/feeds/videos.xml?channel_id=…`: free, no key, and it carries
each video's view count), at most six at a time, keeps them two hours and
serves the saved ones if YouTube can't be reached. `services/videos.js` drops
Shorts, keeps the last 7, 14 or 31 days (a month when two weeks give too few),
sorts by views with no channel filling more than a third of a row, and finds
videos whose titles name a game in your Library or a show you follow (whole
words). The page never touches the YouTube Data API, so it costs none of the
quota trailers and boss videos share. Videos play in the page's own YouTube
embed (the CSP's `frame-src` already allows youtube.com).

## Checks before a release

Build Check runs every test, and a `pages` job opens the interface in a
headless Chromium with a stand-in for the engine and visits every page of the
rail and Settings (`scripts/smoke.js`): a JavaScript error, or a page showing
"This section couldn't open", fails it. The release workflows refuse to upload
to a version that's already out (anyone who installed it would never be
offered the new build); raise the version, or tick "replace" for a build
nobody can have installed yet.

## Companion apps

A game's companion can be an app of its own. The Dune: Awakening companion is
the Dune Companion (github.com/Raidex81/dune-companion: its code, how it reads
the Dune: Awakening Community Wiki, and its releases). With Dune: Awakening in
the Library, the rail's Dune: Awakening entry opens `views/companion.js`:
`engine/companions.js` tells whether the app is installed (it answers its own
`dune-companion://` links: `app.getApplicationNameForProtocol`) and opens it,
or the page links to its latest release. On its first start the Companion
brings over the builds made in Riftgate (`dune:*` in `r2-data.json`).

## The web version and the Android app

**The web version** (`https://raidex81.github.io/riftgate/web/`) is the
same interface and the same engine as the desktop app, not a rewrite.
`web/build.mjs` packs `main.js`, `engine/` and `services/` (CommonJS) into
`docs/web/engine.js` with small stand-ins for Node and Electron in
`web/shims/`: `fs` is an in-memory file system saved to IndexedDB (the
data folder of the web version), `https` sends requests through the
`web-proxy` Edge Function, `electron` keeps the `ipcMain` handlers and
turns dialogs into the browser's file picker and downloads. The interface
(`src/`) is copied as it is; `web/bridge.js` gives it the same
`window.riftgate` the preload script gives the desktop app, and
`web/mobile.css` / `web/mobile.js` give it a phone's shape on a narrow
screen (a tab bar at the bottom, a More sheet, cards sized for a thumb).
`.github/workflows/web.yml` rebuilds `docs/web/` on every change to main,
and GitHub Pages serves it. Things only a PC can do (finding and starting
installed games, game saves, the tray) are hidden on the web.

**The proxy.** A browser can't read most outside sources directly, so
`supabase/functions/web-proxy` fetches them: only the hosts the engine
already uses (any other host only for a picture of at most 8 MB), https
only, no private addresses, every redirect checked, CORS only for
`raidex81.github.io` and `localhost`. Requests made at the same moment go
together (`?batch=1`, up to 40, the answers streamed back as they arrive),
which keeps the number of connections low on slow and corporate networks.

**Updates.** `web/sw.js` is a service worker that keeps every file of the
current build (the build's hash is its version) and serves them from the
cache, so the web version opens offline and fast. A new build is fetched
in the background; `web/bridge.js` offers **Update**, and applies it by
itself when the page comes back after a while.

**The Android app** (`android/`, package `app.riftgate.android`) is a small
WebView shell around the web version, built by `.github/workflows/android.yml`
and published at `docs/android/` (`Riftgate.apk` and `version.json`). It
only loads `https://raidex81.github.io` (everything else opens outside),
answers the page's messages (`RiftgateAndroid`) only from that origin and
the main frame, and does the web requests natively (`Net.java`, with the
same host rules as the proxy), so they don't travel through Supabase.
It saves backups only to a file the person picked, shows notifications,
and plays videos full screen. The app's content is the web version, so it
updates with it, silently; the shell itself rarely changes. Each build is
signed with a key made for that build (no signing key is stored anywhere),
so installing a new shell means uninstalling the old one first.

**Account sync** (`engine/sync.js`). Signed in, the Journal, preferences
that make sense on every device, the Seals and the seals on cards (watched
films and episodes, read books) are kept in one copy per account on the
server (`private.r2_user_sync`, reached only through the session-checked
functions `r2_sync_get` / `r2_sync_put`). Each device merges: the newest
change of each entry wins, deletions are kept as tombstones for 120 days,
Seals are joined (the earliest date stays). Writes are versioned, so two
devices saving at once never overwrite each other. It runs on sign-in, a
few seconds after start and after a change, and every four minutes;
per-device preferences (the tour, layouts, sizes) stay on each device.

## Friends and votes

Both live on Riftgate's server (supabase migration 0011), every change checked
against the login session. `engine/social.js` calls them; `src/app/friends.js`
makes your "shelf" from the Journal (in progress, favourites, finished, next;
never mature titles) and keeps it up to date while sharing is on (off until
you turn it on, on the Friends page). A friend's shelf comes back only when
you're friends (a request they accepted) and they share. While you're signed
in, new friend requests arrive as a notification (checked every 30 minutes).
Votes: one per account per suggestion; Suggestions sorts by Most wanted.

## Smart alerts

`engine/alerts.js` (every three hours) also tells you when a new episode of a
show you follow airs (from Theatre's episode data: aired in the last 36 hours,
told once; the first check only learns what's out) and on the day something
you planned (or made a favourite) in your Journal comes out (the item's date,
saved with it). Each has its switch in Settings, and the notifications speak
Riftgate's language (English or Portuguese).

## Game saves in backups

`engine/game-saves.js` downloads the Ludusavi manifest (MIT, compiled
from PCGamingWiki; about 18 MB) when it's first needed, then at most once
a week and only if it changed (ETag), and keeps it gzipped in the data
folder. `services/save-manifest.js` indexes it (names, Steam ids, install
folders, aliases) and reads only the entries of the games in your
Library, with a small reader for the manifest's YAML. Windows patterns
are expanded from the user folders, the game's install folder (from its
Steam appmanifest or its path) and Steam's own folder, with `*`, `?` and
`**`; a whole install folder is never taken, and there are caps (300 MB a
game, 2 GB in all). In a backup a file lives at
`saves/<game>/<kind of folder>/<path>`, so restoring puts it in the same
kind of folder on the new PC; a save already there is kept in the
before-restore folder first. Registry saves aren't copied.

## New suggestions, for admins

While an admin is signed in, `engine/suggestions.js` asks for the newest
20 suggestions every 10 minutes (one small request; nothing is asked when
no admin is signed in). Suggestions made by someone else since the admin
last opened Suggestions make the Suggestions button blink with a count,
and each new batch shows a Windows notification (clicking it opens
Suggestions) and a note in the window. What was seen and announced is
kept per PC in `r2-suggestions-seen.json`; the first time on a PC starts
from then, so old suggestions aren't announced.

## Languages

The interface is written in English. `src/app/i18n.js` translates the
window as it's drawn: a `MutationObserver` looks up every text node and
every `placeholder`, `title` and `aria-label` in the language file
(`src/app/lang/<id>.js`, English sentence → translation), so views and
components don't change to be translated. Sentences with something filled
in are patterns (`"{0} days left": "Faltam {0} dias"`), tried only when the
exact sentence isn't there; a pattern that is mostly blanks is never used,
and a short one that starts with a blank only takes a number, so a title
that happens to end in "days" is left alone. Anything inside
`translate="no"` (card titles, a details panel's title and description,
the Nexus banner) is never touched, and anything the file doesn't have
stays in English. Text drawn on a canvas, and `plural()`'s nouns, go
through `t()`. Dates use the language's locale. Settings → Language:
Same as Windows (the default), English, Português; changing it reloads
the window. To add a language: copy `lang/pt.js`, translate the right-hand
side, and list it in `LANGUAGES` and `FILES` in `i18n.js`.

Not translated yet: What's new (the changelog), the engine's own windows
(file dialogs, notifications, the tray menu) and what other sites write
(titles, descriptions, reviews).

## When a source fails

Any of the sources above can be offline, slow, rate-limited or down.
Riftgate handles all of them the same way (`engine/providers.js`,
`src/app/sources.js`):

- **Every request is watched.** `providers.install()` wraps Node's
  `http`/`https` once at start, so every request, from any section or
  service, is attributed to its provider by host (media-proxy requests
  by vendor, through `providers.track()`). A provider's health (last
  answered, last failed and why: offline, timed out, busy, down) is kept
  in `cache-provider-health.json`.
- **A failing host is left alone for a while.** After three network
  failures in a row (not a 404), requests to that host fail at once for
  90 seconds, doubling up to 10 minutes, instead of waiting for a
  timeout each time. One success, or Try again, resets it.
- **Saved copies beat empty rows.** Every list keeps its last good copy.
  When a refresh fails, the saved copy is served (`withDailyRefresh`,
  free games, deals, episodes, trending lists, cinemas, streaming
  services), and a failed refresh never overwrites a good copy. The
  section calls `providers.servedSaved(savedAt)` when it does.
- **The interface is told, beside the answer.** Each IPC call runs in
  its own async context. When a provider failed during it, or a saved
  copy was served, the answer travels as
  `{ __riftgateMeta: { failed, savedAt, offline }, value }`; preload.js
  unwraps it, so `invoke()` always returns the usual value and only
  `invokeMeta()` (used by `api.js`) sees the meta. Return shapes never
  change.
- **One look everywhere.** `sources.js` turns that into three states. A
  row showing a saved copy gets a "Saved 3 h ago" chip beside its title.
  A row with nothing to show says which source didn't answer and why,
  with Try again. Neither applies when all is well. Sections fed by one
  source (Free games, Deals) show the chip once beside their title. A
  small notice under the title bar names the sources that aren't
  answering, and Settings → Sources lists every source's health. Try
  again (anywhere) stops the engine backing off, forgets the session's
  answers and draws the section again; coming back online does that by
  itself.
- **Timeouts everywhere.** Every HTTP helper has one (8 to 15 seconds),
  so no source can hold a row up forever.

`tests/providers.test.js` covers the engine side without a network.

## Section boundaries

New features shouldn't quietly depend on other sections.
`scripts/check-deps.js` enforces the rules in `scripts/deps-rules.js`,
in CI (Build Check) on every push:

- **Engine layers:** `services/` → `engine/core/` → `engine/providers.js`
  → `engine/*.js` sections → `main.js`. A module only requires layers
  below it, and sections never require each other.
- **Interface layers:** `src/app/` (logic, state) → `src/components/`
  (shared pieces) → `src/views/` (sections) → `src/app/main.js`.
  Sections never import each other. The few deliberate exceptions are
  listed with their reason.
- **IPC:** every channel is handled once; everything the interface calls
  is allowed by preload.js and handled; everything the engine sends the
  window can be heard; a new handler that nothing calls is flagged.
- **Messages no import shows:** window events (`CustomEvent`) and
  storage keys shared between files have to be declared, with what they
  connect.

`scripts/engine-surface.js` loads the engine with a stand-in Electron
and records every IPC channel, app event and module it wires up; with
`--call` it also calls each handler with the network cut off and records
the shape of each answer. Comparing two runs proves an engine refactor
changed nothing the interface sees (`--cases` compares answers for given
arguments; `--check` is what CI runs).

## Local vs. cloud data

**Local** data lives in the operating system's per-user app data folder
(`app.getPath("userData")`, `%APPDATA%\Riftgate` on Windows). 1.x and
2.0 use the same folder, so installing 2.0 over 1.x keeps everything:

- the library (`games.json`), tracked shows, eBooks and settings,
- the Journal and interface preferences (`r2-data.json`), your themes
  and their pictures (`r2-themes.json`),
- all caches, downloaded covers and eBooks,
- the encrypted session token,
- the snapshots used to notice installs and uninstalls.

Signed in, the Journal and the Seals are also kept with the account so
they follow you to the web version and the Android app (see
[Account sync](#the-web-version-and-the-android-app)); the rest stays on
this computer. **Settings → Open data folder** shows
where it is.

**Back up and restore** (`engine/backup.js`, Settings → Back up and
restore) puts everything that is yours in one `.riftgate-backup` file: a
zip with `manifest.json` and `files/<path in the data folder>`. That is
the library, Journal, shows, eBooks list, wishlist, alerts, themes,
settings and the covers those files point at; the eBook files only when
asked. Saved lists, covers Riftgate can download again, the session
token and this PC's own ids (`usageId`, `deviceId`) never go in.
Restoring only writes paths it knows (the user files above, `covers/`
pictures, the two eBook folders), keeps what was there in a
`before-restore-<date>` folder (the last three are kept), points eBook
paths at the new PC's data folder, keeps this PC's own settings
(usage count, start with Windows, backup folder) and restarts Riftgate.
It also reads the `.json` backups Riftgate 1.x made. With a folder
chosen (OneDrive, Dropbox, a USB drive), a fresh backup goes there at
most once a day, and only the last five `Riftgate backup …` files are
kept; nothing else in that folder is touched.

People who used the 2.0 preview (installed as "Riftgate 2", with its own
folder) get their newer data brought over once on the first start of
2.0. Any 1.x file it replaces is first copied to a
`backup-before-2.0-<date>` folder, and the preview's folder is left as
it was.

**Imports** (`engine/imports.js`, Journal → Import) read the export
files Letterboxd (zip or CSVs), Goodreads (CSV), IMDb (ratings, watchlist
or list CSV) and MyAnimeList (anime list XML, gzipped or not) give for
free, into plain items. Films, series and anime are matched to TMDB
through the media proxy, four at a time, once: every match is kept in
`cache-import-matches.json`. The interface turns the items into Journal
entries and saves them in one write (`r2-store-merge`): a new entry
keeps the date it had on the other site, and an entry you already have
only gets what it's missing. The Steam wishlist comes from Steam's
public `IWishlistService` and `IStoreBrowseService` (no key), and each
game goes through the normal wishlist add, so it gets price-drop alerts.

**Cloud** (Supabase) holds anything shared or cross-device: accounts and
sessions, the date of birth and mature-title choice, suggestions,
community Applications, shared themes, moderation lists, and the Vault.
Access is governed by Row-Level Security, the RPC re-authentication and
the Edge Functions, not by anything the app enforces.

## Supabase backend

Everything on the Supabase side lives in [`supabase/`](supabase/):

- `migrations/`: numbered SQL changes, applied in order in the Supabase
  SQL Editor. Each file's header explains what it does, how it affects
  older app versions, and how to verify it. `0009` (`r2_themes`) adds the
  shared theme gallery.
- `rollback/`: an undo script for each migration.
- `tests/`: a local harness (`run.sh`) that applies every migration to a
  throwaway Postgres database and checks the results. It's never pointed
  at production.
- `functions/`: the Edge Functions: `media-proxy` (media APIs, allowlisted
  endpoints only), `account-email`, `verify-email` and `vault`.

## Build & release process

```
npm start          # electron .                              — run from source
npm run dist       # electron-builder --publish never        — build the installer locally
npm run release    # electron-builder --publish always       — build + publish (fallback only)
```

(In Windows PowerShell, use `npm.cmd` instead of `npm`.)

`electron-builder` produces a Windows NSIS installer: one-click,
per-user, with desktop and Start Menu shortcuts. It flips the Electron
fuses described above and packs only the app's real files (`build.files`
in `package.json` leaves out docs, `supabase/`, screenshots and local
leftovers).

Releases are built by GitHub Actions, so no token or local build is
needed:

- **Publish Windows Release** (`release-windows.yml`) and **Publish
  macOS Release** (`release-mac.yml`) build on GitHub's own machines and
  upload into the GitHub Release for the version in `package.json`.
- **Build Check** builds both platforms on every push, without
  publishing.
- **Mac Smoke Test** installs a release (or the current code) on GitHub's
  Macs, opens every section and saves screenshots.

Installed Windows copies use `electron-updater` against the same Releases
feed. They check at start and every few hours, and always ask before
downloading. 2.0 keeps 1.x's app identity (`com.riftgate.app`), so 1.x
installs are offered 2.0 as a normal update, and it installs over them.

The installers aren't code-signed. See
[Known limitations](#known-limitations). [`RELEASE.md`](RELEASE.md) has
the actual steps.

## Roadmap

- **Finish splitting `main.js`** into `engine/` sections. Done: core
  (data folder, settings, window, session), alerts, account, themes,
  apps, cinemas, install watching, pictures, usage. Next: free games,
  deals, theatre, books, the library, the Vault, updates.
- **Retire the 1.x-only IPC handlers.** 67 handlers aren't called by
  the 2.x interface (old login and admin flows, the old eBook manager).
  `check-deps.js` keeps that number from growing.
- **Automated tests in CI.** The interface has a Playwright harness
  against a mocked engine, used during development. Running it on every
  push, plus a launch-and-click-through smoke test on Windows, is next.
- **The Vault for everyone** (it's admin-only while it's reworked).
- **Code signing.** It's on hold for Windows over the certificate's
  ongoing cost. Mac signing and notarisation need an Apple Developer
  account, and the CI groundwork is already in `release-mac.yml`.
- **Mac verification** on real hardware (see `MAC_TESTING.md`).

## Known limitations

- **Unsigned installers.** Windows SmartScreen shows a "protected your
  PC" warning on first run, and on a Mac the first launch needs
  right-click → Open. On the Mac this also means automatic updates can't
  install, so Mac users download each new `.dmg`.
- **Account emails only reach the owner for now.** Emails go through
  Resend's test sender until a real sending domain is set up.
- **`main.js` is still large** (~8,800 lines). See [Roadmap](#roadmap).
- **The Mac build is only partly verified.** The Mac Smoke Test checks
  that it installs, launches and loads every section on GitHub's Apple
  silicon and Intel Macs. The hands-on parts of
  `services/platform/mac.js` still need a pass on a real Mac (see
  `MAC_TESTING.md`).
- **Licence.** Open source under GPL-3.0-or-later ([LICENSE](LICENSE)).
  Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).
