# Riftgate

**All your worlds. One gateway.**

Riftgate is a free entertainment manager for Windows and Mac, in your browser
and on Android. Your games, films, series, anime, books, apps, free games
and deals live together in one place. Instead of jumping between
launchers, store pages, streaming sites and release calendars, you open
one window and everything is there, up to date and in your region.

![Nexus, Riftgate's home: what's free, in cinemas, new episodes and what you were in the middle of](screenshots/nexus.jpg)

Riftgate tells you the moment a game goes free and reminds you before it
ends, watches your wishlist for price drops, shows what changed while you
were away, and grows with you: everything you finish becomes a relic
orbiting your rift, Seals mark what you achieve, and every December Rift
Rewind looks back on your year. Signed in, your Journal and your Seals are
the same on your PC, in the browser and on your phone.
([Watch the opening](docs/riftgate-opening.mp4))

---

## Download

### 👉 [Download the latest version](https://github.com/Raidex81/riftgate/releases/latest)

[![Latest version](https://img.shields.io/github/v/release/Raidex81/riftgate?label=latest%20version&color=8b3dff)](https://github.com/Raidex81/riftgate/releases/latest)

It's free. On that page, pick the file for your computer at the top of
the notes (or under **Assets**). The other files there (`.zip`,
`.blockmap`, `.yml`) are for automatic updates; you don't need them.

| Computer | File |
|---|---|
| Windows 10/11 | `Riftgate-Setup-<version>.exe` |
| Mac with Apple chip (M1 or newer) | `Riftgate-<version>-arm64.dmg` |
| Mac with Intel chip | `Riftgate-<version>.dmg` |

> **Already using Riftgate on Windows?** You don't need to download
> anything: Riftgate offers each new version by itself, asks before
> installing, and keeps your library, shows, books and settings.
>
> **Windows first install:** Windows may show a blue "Windows protected
> your PC" screen the first time you run the installer. Riftgate isn't
> digitally signed yet, and Windows shows this screen for unsigned apps
> from independent developers. Click **More info → Run anyway**. It only
> happens once, because later updates install through the app itself.
>
> **Not sure which Mac you have?** Apple menu → About This Mac: "Chip:
> Apple M…" means Apple chip, "Processor: Intel…" means Intel.
>
> **Mac first install:** open the `.dmg`, drag Riftgate into
> Applications, then **right-click → Open** the first time (or go to
> System Settings → Privacy & Security → **Open Anyway**). If macOS says
> the app "is damaged", run `xattr -cr /Applications/Riftgate.app` in
> Terminal and open it again. The Mac version isn't signed yet, so it
> can't update itself: download the new `.dmg` for each new version. Your
> library and settings are kept.

You don't need an account: everything works the moment it opens. Signing
in adds the extras: your Journal and Seals on every device, friends,
sharing themes and sending suggestions.

What changed in each version: [CHANGELOG.md](CHANGELOG.md) (the same notes
as **What's new** inside Riftgate).

**Code signing policy:** how Windows releases are built and signed, who
approves a signature, and how to check one:
[Code signing policy](https://raidex81.github.io/riftgate/code-signing.html).
Free code signing provided by [SignPath.io](https://signpath.io),
certificate by [SignPath Foundation](https://signpath.org) (applied for;
until it's accepted, the installer isn't signed yet). What Riftgate keeps
and sends: [Privacy](https://raidex81.github.io/riftgate/privacy.html).

### In your browser

**👉 [raidex81.github.io/riftgate/web](https://raidex81.github.io/riftgate/web/)**: the same Riftgate,
with nothing to install, on any computer or phone: Nexus, Watch, free games, deals, the Theatre, the
Reading room, your Journal, friends and themes. On a phone it takes a phone's shape: a tab bar at the
bottom (Nexus, Watch, Deals, Theatre, More) and cards sized for your thumb.

### On Android

**👉 [raidex81.github.io/riftgate/android](https://raidex81.github.io/riftgate/android/)**: open the
page on your phone and tap **Download**, then open `Riftgate.apk` and allow the install (Android asks
once, because the app doesn't come from Google Play). It's the web version in an app of its own: it
opens faster, has its own icon, and fetches what it shows straight from the phone.

On the phone, **Free games** starts with the Android games: paid games free on Google Play for a
limited time, the big free-to-play games, indie games from itch.io and open-source games from F-Droid.
The PC giveaways follow, and you can still claim them from the phone for your account.

<p align="center"><img src="screenshots/phone-nexus.jpg" alt="Riftgate on an Android phone: Nexus" width="280"> <img src="screenshots/phone-free-games.jpg" alt="Riftgate on an Android phone: free Android games first" width="280"></p>

### Your things on every device

Sign in with the same Riftgate account and your Journal, your Seals and the seals on your cards
(watched films and episodes, read books) follow you between the PC, the browser and the phone, by
themselves. Your Library stays on the PC, where games are found and started; to see it on the web
too, make a backup in the app (Settings › Back up and restore) and restore it there.

### Updates, by themselves

The desktop app on Windows downloads each new version in the background and offers it. The web
version and the Android app fetch the new version in the background and switch to it the next time
you open them (or at once with one tap on **Update**). You never reinstall the Android app to update it.

---

## What's inside

**💠 Nexus** is the home page and shows what matters right now: what's
free to keep this week, what's in cinemas near you and new episodes of
your shows. It also has the best deals, new series and anime, news from the Steam
games you play, and what you were in the middle of. Tell Riftgate what you're into (games, free
games, deals, films and series, anime, books) and it leads with that.
Anything you mark "Not for me" leaves the menu.

**🎲 Surprise me** asks what you're in the mood for: play, play free,
watch, read, or let the rift decide. Narrow it down if you like, and
Riftgate picks the one thing, skipping what you've already finished.

**✨ Ask the Rift** lets you say it in your own words: "a co-op shooter
for friends, no horror", "something funny and short", "a cosy fantasy
book", "a game like Team Fortress 2". It picks three from Riftgate's own
lists, ranked by real reviews and ratings, and tells you why. It's in
Surprise me and in Free games, the Theatre, the Reading room and the
Library, and it runs on your computer: free, and nothing you type leaves
Riftgate.

![Surprise me: pick a mood and the rift picks for you](screenshots/surprise-me.jpg)

**📀 Library** keeps every game, app and VR title you run on one shelf.
To add something, drop a shortcut or `.exe` anywhere on Riftgate, or let
it find your Steam games and installed apps. Riftgate notices what you
install or uninstall later and asks before changing anything. Steam games
show your real Steam hours and **your Steam achievements**, organised for
playing: what's within reach next, your newest, your rarest, each with
its rarity as a gem, and hidden ones kept secret until you choose to
look. Games you've finished 100% wear a trophy, and each Steam game's
details show its latest news and patch notes. You can sort the shelf any
way you like, or drag it into your own order.

![Library](screenshots/library.jpg)

**🎁 Free games** collects thousands of games that are free to keep or
free to play right now. **Riftgate tells you the moment a game goes free to
keep, and reminds you on its last day if you haven't claimed it**: the
giveaways running today come first, with how long each one lasts. The sources include Steam, Epic Games, every free
game on GOG, itch.io, giveaway trackers and the big free-to-play titles.
You get a VR view (native and adapted), genres, popularity and a row for
everything new this week.

![Free games](screenshots/free-games.jpg)

**Android games** have a place of their own, from four sources: paid games
that are free on Google Play for a limited time, the big free-to-play games
(on Google Play and the Epic Games Store), indie games from itch.io and
open-source games from F-Droid. Pick **Android** to see them in those four
sections; on a phone they come first.

![Free Android games, by source](screenshots/free-android.jpg)

**🏷️ Deals** shows the biggest current discounts on PC games from Steam
and dozens of other stores, with review scores and trailers. Prices
follow your region's currency. Put a game on your **wishlist** and
Riftgate tells you when its price drops.

![Deals](screenshots/deals.jpg)

**▶️ Watch** plays the most watched videos of the week, two weeks or month
from game, free-to-play, film, TV and book channels on YouTube, a row for
each, on a big screen inside Riftgate; videos about your own games and shows
come first. **Trending now** shows the videos taking off in the last few
days. It plays the next one by itself, has Watch later and a wide screen,
and reads the channels' public feeds: free, with no quota.

![Watch](screenshots/watch.jpg)

**🎬 Theatre** covers what's in cinemas near you (pick your cinema for
sessions and tickets) and what's coming soon. It shows what's popular on
each streaming service in your country, plus new series and anime with
where they stream, and this season's anime with when new episodes air in
your own time. **My shows** says which episode came out last (season and
episode, and when) and counts down to the next; add any series with Add a
show, and Manage removes the ones you've stopped watching.

![Theatre](screenshots/theatre.jpg)

**📚 Reading room** has best sellers, new releases, free classics, free
audiobooks, manga and comics, plus your own EPUB/PDF library. Drop a book anywhere on
Riftgate to add it. Books you've read get an "Already read" seal
everywhere.

![Reading room](screenshots/reading-room.jpg)

**📓 Journal** tracks anything, whether it's a game, film, series,
anime or book. Mark it as playing, watching, reading, planned, completed,
on hold or dropped, then rate it with gems, follow your progress and keep
a note. Every card in Riftgate shows its status. **Everything you finish
becomes a relic orbiting your rift** on Nexus, **Seals** mark what you
achieve across every world (a few are secret), the **Trophy room**
gathers your Steam achievements from every game, and **Rift Rewind** looks
back on your year every December, with a card of your rift to share.
Signed in, the Journal and Seals are the same on every device you use.

![Journal](screenshots/journal.jpg)

**🎨 Themes** gives you 20 built-in looks, plus a studio for your own:
colours, light or dark, glass, soft, neon, brutal or rounded surfaces,
patterns, fonts and your own picture as the background. "Match the theme to
my picture" builds a theme from the picture's colours. You can share a theme
with everyone or try the ones other people made.

![Themes](screenshots/themes.jpg)

**🧩 Applications** lists apps built by the community, each with a credit
for its creator, in three sections: **for your computer** (Windows or Mac),
**Android (APK)** (open the link on the phone to download and install) and
**on the web** (nothing to install). Riftgate and Yliop are there for
Android and on the web too. Made one yourself? Put it forward from inside
the app.

![Applications](screenshots/applications.jpg)

**And also:**

- **Search everything** (Ctrl K): games, films, series, books and every
  command, from anywhere.
- **Every card opens its details**, with the trailer, where to watch or
  buy, and your Journal.
- **Controller & TV mode**: play from the couch with an Xbox,
  PlayStation or Nintendo controller or a TV remote. The full button
  list is in [CONTROLS.md](CONTROLS.md), and View / Share / F1 shows it
  inside the app.
- **Make it fit**: you can choose the card size, colour cards by kind
  (games, films, series, anime, books, apps), drag sections and rows
  into your own order, and hide any row you don't want (it then loads
  nothing).
- **Did you know?** shows a fact from the world you're in along the
  bottom, and a short tour introduces Riftgate on your first start.
- **While you were away**: come back after a while and the rift shows
  what changed: new free games, the ones about to end, new episodes of
  your shows, price drops on your wishlist.
- **Seasonal events**: Riftgate changes with the year for a while, then
  goes back to your theme by itself. The Hallowed Rift, 22 October to
  3 November, with jack-o'-lanterns, candles, cobwebs, bats and a haunted
  opening. The Christmas Rift, 11 November to 30 December: snow over
  everything, a garland of lights, holly, a Santa hat on the gem, a tree,
  presents, an elf, a snowman and a fireplace with stockings by the Nexus
  rift, Santa's sleigh crossing the opening in front of the gem (with sleigh
  bells) and the app now and then, an advent calendar, presents hidden
  around the app to find, Christmas picks, a Ho ho ho mood, and the
  Humbug, a little snow imp who sneaks in to steal lights, presents and the
  gem's hat, blow out candles and throw snowballs (catch him in the act). Both are
  also themes in Themes, to keep all year, and any theme can carry their
  decorations.
- **Guides & mods**: every game in your Library has a Guides button (and a
  compass on its cover) that opens the best site for it, such as Method.gg's
  database for Dune: Awakening or the game's own wiki, with a list of all the
  others: wikis and databases, its mods on Nexus Mods, Steam Workshop, mod.io
  or Thunderstore, and Steam's community guides.
- **Dune: Awakening companion**: its own app now, the
  [Dune Companion](https://github.com/Raidex81/dune-companion) (builds, weapons and armour
  with every Mk level and augment, where each piece drops, dungeons and boss fights, the
  best skills, in English or Portuguese). With Dune: Awakening in your Library, Riftgate
  opens it, or downloads it.
- **Friends**: add friends by their Riftgate name and see what they're playing, watching and
  reading, their favourites and what they finished; a Nexus row shows what they're into now.
  Sharing is off until you turn it on, only friends see it, and mature titles are never shared.
- **Trending on YouTube**: on Nexus, the videos taking off in the last few days
  about games, films, series, anime and books, from news, review and fan channels too.
- **Votes**: vote for the suggestions you want most; Suggestions sorts by Most wanted.
- **Buy now or wait?** A game's details show its best price across stores,
  the lowest it has ever been and a plain verdict, and say when PC Game
  Pass already includes it.
- **Will it run on this PC?** A game's Steam requirements against your
  graphics card, processor and memory: runs well, runs on lower
  settings, or below the minimum.
- **Your game saves, backed up**: backups carry the save files of the
  games in your Library (found with the Ludusavi manifest) and put them
  back on a new PC.
- **In Portuguese too**: Settings → Language. Riftgate follows Windows'
  language by itself (English and Portuguese for now).
- **Bring your history**: import what you watched, read and rated on
  Letterboxd, Goodreads, IMDb and MyAnimeList (from the export file each
  gives you) into your Journal, and your public Steam wishlist into
  Riftgate's, with price-drop alerts.
- **Back up and restore**: everything that is yours in one file, put
  back on this PC or a new one, and if you like a fresh copy kept every
  day in OneDrive, Dropbox or any folder you choose.
- **Private by design**: your library and everything you do stay on your
  PC, and Ask the Rift runs there too. Your Journal and Seals go to your
  account only when you sign in, so they can follow you to your other
  devices, and only you can read them. The only other thing Riftgate can
  send is an anonymous weekly "this PC used Riftgate", and only if you say
  yes to it.
- **Mature titles** show only to adults who turn them on, based on the
  date of birth on their Riftgate account.
- **Updates itself** on Windows (it always asks first), and in the browser
  and on Android with nothing to do at all.

---

## Contact

Questions, suggestions, or an app you'd like listed in Applications?
Email the Riftgate team at
**[riftgateappdev@zohomail.eu](mailto:riftgateappdev@zohomail.eu)**. Bugs
and feature ideas are also welcome as
[GitHub issues](https://github.com/Raidex81/Riftgate/issues), or from
**Suggestions** inside the app.

## For developers

Riftgate is open source under the [GNU GPL v3.0 or later](LICENSE), and
contributions are welcome: bug reports, ideas, fixes and new features.
Read **[CONTRIBUTING.md](CONTRIBUTING.md)** to get started. Running it
from source is just `npm install` and `npm start`, with no API keys
needed.

It's built with [Electron](https://www.electronjs.org/) for Windows and
macOS from one shared codebase. The interface is plain JavaScript modules
and CSS, with no framework and no build step.
[Supabase](https://supabase.com/) holds the shared data: accounts,
suggestions, Applications, shared themes and the Vault. Third-party media
APIs (TMDB, RAWG, SteamGridDB, YouTube) are proxied server-side, so no
vendor keys ship inside the app. The cinema list comes from
[OpenStreetMap](https://www.openstreetmap.org/copyright) (© OpenStreetMap
contributors).

For how it all fits together (the process model, IPC and security, what's
stored where, data sources, and the build and release pipeline), see
**[ARCHITECTURE.md](ARCHITECTURE.md)**. Riftgate 1.x stays available on
the [`v1` branch](https://github.com/Raidex81/Riftgate/tree/v1).
