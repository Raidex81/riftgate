// services/alerts.js: new episodes of the shows you follow, and what you planned that's out today
"use strict";
const assert = require("assert");
const a = require("../services/alerts");

const now = new Date(2026, 10, 26, 20, 0).getTime();
const ep = (id, s, n, hoursAgo) => ({ showId: id, showName: `Show ${id}`, season: s, number: n, airstamp: new Date(now - hoursAgo * 3600e3).toISOString() });

{
    const latest = [ep(1, 2, 5, 3), ep(2, 1, 1, 60), ep(3, 4, 2, -5), ep(4, 1, 8, 20)];
    const got = a.newEpisodes(latest, {}, now).map((e) => e.showId);
    assert.deepStrictEqual(got, [1, 4], "aired in the last 36 hours only, not in the future");
    assert.deepStrictEqual(a.newEpisodes(latest, { [a.episodeKey(latest[0])]: now }, now).map((e) => e.showId), [4], "told once");
    assert.deepStrictEqual(a.newEpisodes(null, {}, now), []);
}
{
    const today = a.localDay(now);
    const journal = {
        "game:hades": { status: "planned", item: { title: "Hades III", type: "game", date: today } },
        "film:dune": { status: "progress", item: { title: "Dune: Part Three", type: "film", date: today } },
        "game:fav": { favourite: true, item: { title: "Fav Game", type: "game", date: `${today}T00:00:00Z` } },
        "book:later": { status: "planned", item: { title: "Later", type: "book", date: "2099-01-01" } },
        "game:nodate": { status: "planned", item: { title: "No date", type: "game" } }
    };
    const got = a.outToday(journal, {}, now);
    assert.deepStrictEqual(got.map((x) => x.title), ["Hades III", "Fav Game"]);
    assert.deepStrictEqual(a.outToday(journal, { [got[0].told]: now }, now).map((x) => x.title), ["Fav Game"], "told once a day");
}
{
    const told = { old: now - 40 * 86400e3, fresh: now - 86400e3 };
    assert.deepStrictEqual(Object.keys(a.pruneTold(told, now)), ["fresh"]);
}
console.log("alerts: ok");
