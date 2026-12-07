// node tests/free-android.test.js — the Android free games: several sources, each in its own row,
// and never mixed up with the PC listing of a game of the same name.
"use strict";
const assert = require("assert");
const fg = require("../services/free-games");

const curated = fg.getCuratedAlwaysFreeGames();
const android = curated.filter((g) => g.source === "Android");
assert.ok(android.length >= 40, "plenty of always-free Android games");
const kinds = new Set(android.map((g) => g.androidKind));
assert.ok(kinds.has("f2p") && kinds.has("open"), "free-to-play (Google Play / Epic) and open source (F-Droid)");
const stores = new Set(android.map((g) => g.store));
for (const s of ["Google Play", "Epic Games Store", "F-Droid"]) assert.ok(stores.has(s), `has ${s}`);
assert.strictEqual(new Set(curated.map((g) => g.id)).size, curated.length, "ids are unique");
for (const g of android) {
    assert.ok(/^https:\/\/(play\.google\.com\/store\/apps\/details\?id=[\w.]+|f-droid\.org\/packages\/[\w.]+\/|store\.epicgames\.com\/mobile\/android)$/.test(g.url), `safe store link for ${g.name}: ${g.url}`);
    assert.ok(g.alwaysFree && g.description && g.tags.length, `complete entry for ${g.name}`);
}

// Stumble Guys on Steam stays (a different game to claim); a live Android listing of a curated Android game gives way
const live = [
    { id: "steam-1", name: "Stumble Guys", source: "Steam" },
    { id: "gp-android-1", name: "Stumble Guys", source: "Android", androidKind: "giveaway" },
    { id: "gp-android-2", name: "Some Paid Game", source: "Android", androidKind: "giveaway" }
];
const kept = fg.liveWithoutCuratedDuplicates(live, curated).map((g) => g.id);
assert.deepStrictEqual(kept, ["steam-1", "gp-android-2"]);
// and the curated Android entries are never dropped because a PC store lists the same name
const shown = fg.dedupeCuratedAgainstLive(android, live);
assert.strictEqual(shown.length, android.length);

assert.strictEqual(typeof fg.fetchItchAndroidFreeGames, "function");
assert.strictEqual(typeof fg.fetchAndroidLiveFreeGames, "function");
console.log(`free-android: all checks passed (${android.length} always-free Android games)`);
