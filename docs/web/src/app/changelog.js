// Riftgate — what's new, newest first. This version's notes, then every
// 1.x release carried over from the original app (changelog-history.js).
import { HISTORY } from "./changelog-history.js";

export const CURRENT_NOTES = {
    "2.0.24": [
        "Security: descriptions from AniList are cleaned more thoroughly before they are shown, and the app's build and update steps now run with the fewest permissions they need"
    ],
    "2.0.23": [
        "Fixed: free classics come from Project Gutenberg's own catalogue, which answers quickly, instead of a copy of it that was often down (it's still asked if Gutenberg can't answer)",
        "Fixed: this season's anime comes from AniList, which answers quickly; MyAnimeList (Jikan) is only asked when AniList can't",
        "Fixed: where Open Library can't be reached (it's blocked by internet providers in Portugal), books, manga and comics come from Apple Books instead, and Settings → Sources says the site is blocked on your network rather than \"not answering\". Covers for your own eBooks use Apple Books too, so Google Books (which kept running out of free requests) isn't asked any more",
        "New: \"Get it free\" opens Steam and Epic Games Store games in Steam or the Epic Games Launcher when you have it installed, so they go straight to your account there. Other stores, or a launcher you don't have, open in the browser as before, and \"Open in browser\" is always there too",
        "New: smoother, more modern motion: pages glide in from the way you went, a card's cover grows into its details and flies back when you close them, rows settle in card by card, and buttons, cards and dialogs move with a soft spring. With \"reduce motion\" on in Windows everything simply appears",
        "New: under every row, a constellation with one star per item: the stars you can see light up, hover one to preview it, click to jump to it, drag to scrub through the row, or scroll the wheel over it. Rows lean as they move and bend away at the edges",
        "Changed: closing the window with \"Run in the background\" on asks in Riftgate's own style, without the Windows dialog and its sound: keep Riftgate in the background (Enter) or close it completely, or Esc to stay"
    ],
    "2.0.22": [
        "Security: the updater no longer uses a version of a helper library with a known flaw, and the web and Android versions only talk to the exact map servers Riftgate uses"
    ],
    "2.0.21": [
        "Fixed: after Epic's new launcher replaced the old one, Riftgate said the Epic Games Launcher can't be found. It now finds the new launcher by itself (and the old one, if you go back to it)"
    ],
    "2.0.20": [
        "Security: Riftgate now runs on Electron 45.8.2, with every security fix in it (Chromium security releases of 15 to 18 December)"
    ],
    "2.0.18": [
        "Changed: in Applications, each app shows a line on what it's for, and the apps for your computer have covers with their own logo"
    ],
    "2.0.17": [
        "Security: Riftgate now runs on Electron 45.7.0, with the newest Chromium security fixes (Electron's security release of 9 December)",
        "Security: accounts are better protected: nobody can see another account's birth date or device any more, and signing up happens entirely on the server",
        "Security: on the web and in the Android app, an out-of-date browser or Android System WebView (with security holes attackers already use) gets a notice with a link to update it"
    ],
    "2.0.16": [
        "Changed: on a phone, Surprise me fits the screen: the moods are compact tiles, and the random rift's cards and buttons stay on the screen",
        "Changed: on a phone, \"See all\" lists fill the screen, the More menu fits without scrolling, and search drops its keyboard hints",
        "Fixed: Android giveaways from Epic's own store say Epic Games Store, not Google Play"
    ],
    "2.0.15": [
        "Fixed: the Android indie games from itch.io now arrive in Free games, and Google Play giveaways no longer end in \"(Mobile)\"",
        "Fixed: in Themes, your own themes' buttons no longer run into the next card",
        "Fixed: on the web and in the Android app, Free games no longer offers to keep watching from a tray they don't have"
    ],
    "2.0.14": [
        "New: many more free Android games, from four sources, each in its own row: paid Google Play games free for a limited time, the big free-to-play games (Google Play and the Epic Games Store), indie games on itch.io and open-source games on F-Droid. Pick Android in Free games to see them all, in those four sections"
    ],
    "2.0.13": [
        "New: Applications has a section for each kind of app: for your computer, Android (APK) and on the web, with Riftgate and Yliop for Android and on the web",
        "Security: the Android app saves backups only where you choose, and the web version's updates only take orders from Riftgate's own pages"
    ],
    "2.0.12": [
        "New: signed in, your Journal, your Seals and the seals on your cards (watched films and episodes, read books) are the same on every device: this PC, Riftgate on the web and the Android app",
        "New: free Android games (paid Google Play games free for a limited time) in Free games",
        "Riftgate on the web and on Android now update like the desktop app: in the background, one tap (or by themselves when you come back)"
    ],
    "2.0.11": [
        "Security: Riftgate now runs on Electron 45.6.1, with every security fix in it",
        "Security: your date of birth and the mature-content setting can now only be changed from your own signed-in Riftgate"
    ],
    "2.0.10": [
        "New: in Theatre › My shows (and in Manage), every show you follow now shows the season and episode of its latest episode already out, with the date it came out, like \"Latest: S02E07 · 25 May 2025\""
    ],
    "2.0.9": [
        "Security: Riftgate now runs on Electron 45.5.0, the newest version of the engine under it, with every security fix in it",
        "Security: from now on Riftgate is checked every week: when a newer engine or a security fix comes out, it's tested (the app has to open and pass its checks) and arrives as a normal update"
    ],
    "2.0.8": [
        "New: Friends. Add friends by their Riftgate name and see what they're playing, watching and reading, their favourites, what they finished lately and what's next for them; a row on Nexus shows what your friends are into right now, and a friend request arrives as a notification. You share only when you turn it on, only with your friends, and mature titles never",
        "New: vote for the suggestions you want most (one vote each), and sort Suggestions by Most wanted: it's how the next feature gets chosen",
        "New: Trending on YouTube on Nexus, and Trending now in Watch: the videos taking off in the last few days about games, films, series, anime and books, from news, review and fan channels as well as the studios', a tab per topic",
        "New: Watch plays the next video by itself, skips one YouTube only plays on YouTube, has N for next, Wide screen, Seen ticks and Watch later",
        "New: a notification when a new episode of a show you follow airs, and on the day something you planned in your Journal comes out (each can be turned off in Settings). Riftgate's notifications speak Portuguese when Riftgate does",
        "New: Applications gets a Download button for apps on GitHub (their latest release) and covers: a screenshot chosen by the admins or by the app's own maker. Yliop, the digital diary, joins the list",
        "Changed: the Dune: Awakening companion is its own app now, the Dune Companion, with its own updates. With Dune: Awakening in your Library, its page opens the Companion, or downloads it; your builds come along"
    ],
    "2.0.7": [
        "New: Watch. A page of the most watched videos of the week, two weeks or month from game, free-to-play, film, TV and book channels on YouTube, a row for each, with a big screen at the top: pick a video and it plays right here, with Next to go on. Videos about the games in your Library and the shows you follow get a row of their own, first. It reads each channel's public feed, so it costs nothing and never runs out",
        "New: in Watch, the next video starts by itself when one ends (you can turn it off), a video YouTube only plays on YouTube is skipped, N jumps to the next one, Wide screen puts the video across the page, videos you've seen get a tick, and Watch later keeps the ones you save in a row of your own",
        "New: Nexus shows the most watched videos right now; click one and it plays in Watch",
        "Changed: over a picture theme, every page's tabs, buttons, fields and notes sit on dark glass, so a bright picture never makes them hard to read",
        "Changed: the Dune: Awakening companion has the game's Portuguese names of its weapons, armour, utility gear and materials (with the companion in Português), and a link to look any other one up"
    ],
    "2.0.6": [
        "New: a Dune: Awakening companion. With Dune: Awakening in your Library it gets a page of its own, made from the Dune: Awakening Community Wiki and kept up to date with it",
        "New: build loadouts on an equipment screen like the game's: the eight-slot wheel, your gear in two columns and on the character. Save as many builds as you like. Hover a piece for its stats and its hammer for what it takes to craft",
        "New: what to farm for a whole build, down to the raw materials and where to find them, and where each piece comes from: the dungeons and wrecks a Unique's schematic drops in (with the chance), the Exchange, or the tier and Intel to research it",
        "New: weapons ranked best to weakest and armour by protection, with a search that jumps to an item. Click one for every stat at every Mk level side by side, its recipe and the augments it takes, with their icons and grades and the best one suggested",
        "New: every dungeon with its hazard, the gear that suits it, its boss's strategy and a guide to the fight on video (never a stream or a walkthrough), and the Unique schematics that drop there",
        "New: Skills. The best skills for fighting, farming, exploring or crafting, the Landsraad specialization for it, and every archetype's skill tree with where its trainers are",
        "New: the companion speaks English or Portuguese, whatever language the rest of Riftgate is in (the globe at the top). Names are never translated: an item shows the name the game gives it in Portuguese once you set it (open the item), and the wiki's English name until then",
        "New: Guides & mods for every game in your Library. A Guides button in its details, and a compass on its cover, open the best site for it (a game database or its own wiki), and the arrow lists the rest: wikis and databases, its mods on Nexus Mods, Steam Workshop, mod.io or Thunderstore, and Steam's community guides",
        "New: hover an achievement to see how it's earned. For one you have: how you got it, when, and how rare it is. Secrets you haven't revealed stay secret",
        "Fixed: trailers that belonged to another game or show (a fuller name is only used when it's plainly the same title, and a YouTube result has to name the game). The player has Not this game's trailer, which finds another and never picks that one again",
        "Changed: Google Books, only a backup for eBook covers, no longer puts up a not answering notice, and during the Christmas Rift notices sit below the garland"
    ],
    "2.0.5": [
        "New: the Christmas Rift. From 11 November to 6 January Riftgate turns pine green, berry red and gold. Snow falls over the whole app, a garland of lights hangs along the top with holly in the corners, the gem wears a Santa hat, and a tree, presents, an elf, a snowman and a fireplace with stockings and candles stand by the Nexus rift, with fairy lights round its ring",
        "New: Santa's sleigh in the opening. Snow falls while the rift opens, and Santa and his reindeer fly right in front of the gem to the sound of sleigh bells. Now and then the sleigh crosses the app too, and an elf peeks up from the bottom of the window",
        "New: an advent calendar in Nexus. One door a day from 1 to 24 December, each with something for Christmas from your worlds or a Christmas fact; a missed door waits for you until 6 January",
        "New: presents hidden around Riftgate. Look for them on the pages (the elf sometimes has one too); each one opens with a Christmas fact. And watch out for the Humbug, a little snow imp who steals lights, presents and the gem's hat, blows out the candles and throws snowballs at the glass. Click him in the act and he drops what he took",
        "New: Christmas picks in Nexus, a Ho ho ho mood in Surprise me, Christmas facts and new Seals to earn (one of them secret). Settings → Seasonal events has Let it snow, to turn the snow off on its own",
        "New: the Hallowed Rift and Christmas Rift themes, to keep their decorations all year. Any theme can carry them too: Themes → Studio → Decorations",
        "New: Riftgate in Portuguese. Settings → Language: Same as Windows, English or Português, with dates in the language's own format",
        "New: back up and restore. One file with everything that is yours (Library, Journal, shows, eBooks, wishlist, themes, settings and your games' save files), to restore on this PC or a new one, and a copy every day in a folder you choose, such as OneDrive (the last 5 are kept)",
        "New: import your history. Letterboxd, Goodreads, IMDb and MyAnimeList exports go into your Journal, and your public Steam wishlist into Riftgate's",
        "New: Buy now or wait? A game's details show its best price across stores, the lowest it has ever been and a plain verdict, and say when PC Game Pass already includes it",
        "New: Will it run on this PC? A game's details compare its Steam requirements with your graphics card, processor and memory. Settings shows This PC",
        "New: achievements say what you did to earn them, the secret ones you've unlocked included, in the Trophy room too",
        "New: My shows show their rating, like every other series",
        "New: for admins, a new suggestion makes Suggestions blink with a count, with a Windows notification",
        "Changed: the opening is quieter",
        "Fixed: a Steam game added by dropping its desktop shortcut is the Steam game itself, with its achievements and news, and every Steam game shows them even before Steam's playtime has been read"
    ],
    "2.0.4": [
        "New: the Hallowed Rift has spooky decorations. From 22 October to 3 November, glowing jack-o'-lanterns (each with its own carved face) and flickering candles sit by the Nexus rift, cobwebs hang in the corners of the page and a little spider dangles on its thread. They leave by themselves on 4 November (Settings → Seasonal events)",
        "New: the lightning sounds like a real storm. The opening's bolts, and a click on the gem in Nexus, now break into a recorded thunderclap",
        "New: News from your games. Nexus shows the latest update or announcement of each Steam game you play, and a Steam game's details show its developers' last three posts, with patch notes marked",
        "New: Airing this season in the Theatre (if you're into anime): this season's anime from MyAnimeList, with when new episodes air in your own time",
        "New: Free audiobooks in the Reading room: public-domain books read by volunteers (LibriVox), with how long each one is and a Listen free button",
        "New: hide any row you don't want. The × in a row's header hides it, and a hidden row loads nothing at all. The rows you've hidden are listed at the bottom of the page, to bring back with a click",
        "New: Manage My shows. Theatre → My shows → Manage lists every show you follow, each with Remove (and Undo). A followed show's details now say Remove from My shows",
        "Fixed: a trailer that YouTube won't play inside apps is no longer picked, and Watch on YouTube (in YouTube's own error screen, or the new button on every YouTube trailer) opens it in your browser"
    ],
    "2.0.3": [
        "New: your Steam achievements. A Steam game's details show every achievement: what you can get next (the ones most players earn first), what you unlocked by day, your rarest, and the full list. Each one wears a gem in its rarity (Legendary, Epic, Rare, Uncommon, Common), and hidden ones stay veiled until you choose to see them. It needs your SteamID64 in Settings and your Steam profile's Game details set to Public",
        "New: the Trophy room in the Journal. Your achievements across every game: totals, what you unlocked lately, the games closest to 100% and your perfect games. If Steam keeps them private, it says what to change, opens the setting and checks again",
        "New: Almost 100% in Nexus, the games where only a few achievements are left. Perfect games wear a gold trophy on their card, and there are two new Seals: Perfectionist and One in a hundred",
        "New: when a site Riftgate uses isn't answering, it says so. Rows show what Riftgate saved last, with how old it is, a notice names what's down and has Try again, and everything fills back in by itself once you're back online. Settings → Sources shows how each one is doing",
        "Changed: on wide and ultrawide screens the page grows with the screen and stays centred, the Nexus banner spans the full width with the rift beside the words, and Settings flows into columns",
        "Fixed: Deals no longer empties its list when both stores are down at once; it keeps the last one it had",
        "Fixed: new episodes and trending rows show what Riftgate saved when the site behind them doesn't answer, instead of nothing"
    ],
    "2.0.2": [
        "New: never miss a free game. Riftgate tells you the moment a game goes free to keep on Steam, Epic, GOG and more, and reminds you on its last day if you haven't claimed it. Free games opens on Free to keep right now, with how long each one lasts and a Claim button (Settings → Alerts)",
        "New: your wishlist. Add a game from its details and Riftgate tells you when its price drops. It's the first row in Deals",
        "New: While you were away. Come back after a while and the rift shows what changed: new free games, the ones about to end, new episodes of your shows, price drops on your wishlist",
        "New: your rift grows. Everything you finish becomes a relic orbiting the Nexus rift, in its kind's colour",
        "New: Seals. Twenty small achievements across games, films, series and books, in the Journal. Three are secret",
        "New: Rift Rewind. Every December, your year in the rift: what you finished, what you loved, your most-played game, your Seals, and a card of your rift to save and share (and Your year so far in the Journal any time)",
        "New: seasonal events. Riftgate changes with the year for a few days at a time, then goes back to your theme by itself. First: the Hallowed Rift, 22 October to 3 November (Settings → Seasonal events)",
        "New: Ask the Rift learns your taste. What you rate highly nudges its picks (\"Because you loved…\"), what you drop nudges them away, and things you've already rated aren't suggested again",
        "New: Help Riftgate grow. If you say yes, Riftgate counts this PC once a week, anonymously: a random number, the version and Windows or Mac, nothing else (Settings)",
        "Fixed: the opening runs smoothly. Riftgate no longer builds its first page while the rift tears open (it waits for the calm moment once the name has settled), the Nexus banner stays still under the opening instead of animating unseen, the rings and the gem are prepared before they appear, the lightning's glow is drawn in a small layer around each bolt instead of across the whole screen, and the lightning's sound is prepared ahead instead of on the frame it strikes. It looks and sounds exactly the same. The lightning when you click the gem in Nexus is lighter too"
    ],
    "2.0.1": [
        "New: the opening has sound. The tear rips open, the gem bursts through with a boom and a crystal chord, and every bolt of lightning cracks the instant it strikes, then rolls into thunder (Settings → Opening animation: with sound, silently, or skip it)",
        "New: Ask the Rift. Tell it what you feel like in your own words (\"a co-op shooter for friends, no horror\", \"something funny and short\", \"a cosy fantasy book\", \"a game like Team Fortress 2\") and it picks three, ranked by real reviews and ratings, and says why. It's in Surprise me and in Free games, the Theatre, the Reading room and the Library. It runs on your computer: free, and nothing you type leaves Riftgate",
        "Changed: Find tickets only shows for films in cinemas now. A film from a streaming row has Watch on Netflix, YouTube, Prime Video… and opens it there",
        "New: Add a show. Search any series or anime, even one Riftgate doesn't list, and add it to My shows (Theatre → My shows → Add a show, or Ctrl K). Its new episodes show up in Nexus",
        "Changed: \"Your shows\" is now My shows, and a show's Track button takes it out again",
        "Changed: in the opening, the name RIFTGATE stays on screen two seconds once it has fully appeared, before the rift opens onto the app",
        "New: Riftgate says goodbye. When it closes for good, a soft, calm chord fades out as the app closes in on a point of light (Settings → Opening animation → Sound when Riftgate closes)",
        "New: click the gem in Nexus and it strikes, with the opening's lightning",
        "Changed: Find tickets opens a cinema's own website: the cinema you picked in the Theatre, or else the closest cinema to your city that has a website. It only searches Google when no cinema around has one",
        "Fixed: a cinema chain's website is only used in the countries where the chain has cinemas, so Find tickets no longer opens a foreign site that blocks you (like Cinépolis's in Portugal)",
        "Fixed: the taskbar icon is blue too, like the app's icon"
    ],
    "2.0.0": [
        "Riftgate 2.0, rebuilt from the ground up. It installs over your current Riftgate and keeps your library, shows, books and settings",
        "New look, rebuilt from scratch: a living rift portal, gem-cut cards that glow in your theme's colours, and one design across every section",
        "New: What do you want to do today? Pick a mood (Play, Play free, Watch, Read or Surprise me), narrow it down, and the rift picks the one thing for you, skipping what you've finished",
        "New: Nexus, one page with what matters right now: free games, cinema, new episodes, deals, new series and anime, and what you were in the middle of",
        "New: your interests. Tell Riftgate what you love and it leads with that; anything you mark Not for me leaves the menu",
        "New: Themes. 20 built-in themes, plus a studio for your own: colours, light or dark, glass, soft, neon, brutal or rounded surfaces, background patterns, fonts and your own pictures. Share them as files or with everyone in the community gallery",
        "New: the Journal. Mark anything as playing, watching, reading, planned, completed, on hold or dropped, rate it with gems, track progress and keep a note",
        "New: every See all pages through everything available online, about 100 at a time, with no limit",
        "New: rows can be dragged into the order you like in every section",
        "New: Theatre follows where you live (country, your city for showtimes, and the streaming services you have), and new series show where they stream",
        "New: Applications. Anyone can put forward an app they made for the admins to publish",
        "New: Ctrl+K searches everything at once, and goes anywhere",
        "New: Did you know? A fact from the world you're in along the bottom of Riftgate: games, films and series, or books",
        "New: a guided tour on your first start, and a short one whenever something new arrives (Settings replays it)",
        "New: choose the card size, from small to huge, and colour every card by what it is, in Settings",
        "New: mature titles show only to adults who turn them on, from the date of birth on your Riftgate account, as before",
        "New for admins: the Vault (share files for 1 to 24 hours and links for 90 days) and an Admin section to moderate titles and Vault access",
        "Changed: Riftgate's icon is blue, like the gem inside the app",
        "Changed: a picture you choose for a theme fills the whole screen, whatever its shape (Whole picture and Tile are still there)",
        "Changed: trailers play large and sharp; free games and deals appear instantly and refresh in the background",
        "Changed: sign in with your Riftgate account; your password is never stored on your PC"
    ]
};

export const CHANGELOG = { ...CURRENT_NOTES, ...HISTORY };
