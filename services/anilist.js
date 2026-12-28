// This season's anime from AniList (graphql.anilist.co): free, no key, and
// quick. Answers in the same shape the Jikan (MyAnimeList) list used, so
// engine/content.js can use either; MyAnimeList links are kept whenever
// AniList knows the show's MyAnimeList number.
"use strict";
const { httpsPostJsonRaw } = require("./http");

const QUERY = `query ($season: MediaSeason, $year: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    media(season: $season, seasonYear: $year, type: ANIME, isAdult: false, sort: POPULARITY_DESC) {
      id idMal title { romaji english native } coverImage { extraLarge large }
      description(asHtml: false) averageScore popularity episodes status format genres siteUrl
      trailer { id site } studios(isMain: true) { nodes { name } } nextAiringEpisode { airingAt }
    }
  }
}`;

const TYPE = { TV: "TV", TV_SHORT: "TV", MOVIE: "Movie", SPECIAL: "Special", OVA: "OVA", ONA: "ONA", MUSIC: "Music" };

// the season a date falls in, as AniList names it
function seasonOf(d = new Date()) {
    const m = d.getUTCMonth();
    return { season: m < 3 ? "WINTER" : m < 6 ? "SPRING" : m < 9 ? "SUMMER" : "FALL", year: d.getUTCFullYear() };
}

const stripTags = (s) => { let prev; do { prev = s; s = s.replace(/<[^>]*>/g, ""); } while (s !== prev); return s.replace(/</g, ""); };
const plain = (s) => stripTags(String(s || "").replace(/<br\s*\/?>/gi, "\n"))
    .replace(/&quot;/g, "\"").replace(/&#039;/g, "'").replace(/&amp;/g, "&").replace(/\s*\(Source:[^)]*\)\s*$/i, "").replace(/\n{3,}/g, "\n\n").trim();

// when the next episode airs, as a day and time in Japan (what the Jikan list gave)
function broadcastOf(next) {
    if (!next || !Number.isFinite(next.airingAt)) return null;
    const jst = new Date((next.airingAt + 9 * 3600) * 1000);
    return { day: jst.getUTCDay(), time: `${String(jst.getUTCHours()).padStart(2, "0")}:${String(jst.getUTCMinutes()).padStart(2, "0")}` };
}

function mapShow(a) {
    const type = TYPE[a.format] || null;
    if (!a || type === "Music") return null;
    const title = (a.title && (a.title.english || a.title.romaji)) || "";
    if (!title) return null;
    return {
        malId: a.idMal || `anilist-${a.id}`, url: a.idMal ? `https://myanimelist.net/anime/${a.idMal}` : (a.siteUrl || null),
        title, titleJa: (a.title && (a.title.romaji || a.title.native)) || "",
        image: (a.coverImage && (a.coverImage.extraLarge || a.coverImage.large)) || null,
        synopsis: plain(a.description).slice(0, 2000),
        score: typeof a.averageScore === "number" ? Math.round(a.averageScore) / 10 : null,
        members: a.popularity || 0,
        episodes: a.episodes || null, airing: a.status === "RELEASING", type,
        broadcast: broadcastOf(a.nextAiringEpisode),
        genres: (a.genres || []).filter(Boolean),
        studios: ((a.studios && a.studios.nodes) || []).map((s) => s.name).filter(Boolean),
        trailer: a.trailer && a.trailer.site === "youtube" && /^[\w-]{6,20}$/.test(a.trailer.id || "") ? a.trailer.id : null,
        source: "AniList"
    };
}

async function seasonNow(now = new Date(), pages = 2) {
    const { season, year } = seasonOf(now);
    const out = [];
    for (let page = 1; page <= pages; page++) {
        const r = await httpsPostJsonRaw("https://graphql.anilist.co", { query: QUERY, variables: { season, year, page } }, 15000);
        if (r.statusCode < 200 || r.statusCode >= 300) throw new Error(`HTTP ${r.statusCode}`);
        const j = JSON.parse(r.body || "{}");
        if (j.errors && j.errors.length) throw new Error(String(j.errors[0].message || "AniList error"));
        const p = j.data && j.data.Page;
        for (const a of (p && p.media) || []) { const m = mapShow(a); if (m) out.push(m); }
        if (!(p && p.pageInfo && p.pageInfo.hasNextPage)) break;
    }
    if (!out.length) throw new Error("AniList answered with no shows");
    return out;
}

module.exports = { seasonNow, seasonOf, mapShow, broadcastOf };
