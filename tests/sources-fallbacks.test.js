// node tests/sources-fallbacks.test.js — the sources that replaced failing ones:
// Gutenberg's own catalogue (Gutendex as backup), AniList for this season's
// anime, Apple Books when Open Library can't be reached, and a blocked site
// reported as blocked.
"use strict";
const assert = require("assert");
const Module = require("module");
const orig = Module._load;
Module._load = function (req, ...rest) { if (req === "electron") return { app: {}, shell: {} }; return orig.call(this, req, ...rest); };

// the network, faked before the services read it
const http = require("../services/http");
let calls = [];
const FEED = `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>All Books</title>
<entry><id>https://www.gutenberg.org/ebooks/search.opds/?query=dickens&amp;n=a</id><title>Authors</title></entry>
<entry><updated>x</updated><id>https://www.gutenberg.org/ebooks/1342.opds</id><title>Pride and Prejudice</title><content type="text">Jane Austen</content></entry>
<entry><id>https://www.gutenberg.org/ebooks/55752.opds</id><title>Dom Casmurro (Portuguese)</title><content type="text">Machado de Assis</content></entry>
<entry><id>https://www.gutenberg.org/ebooks/1.opds</id><title>Tom &amp; Jerry&#39;s &#x2014; Tales (Complete)</title><content type="text"></content></entry>
<link rel="next" href="/ebooks/search.opds/?start_index=26"/></feed>`;
let gutenbergUp = true, openLibraryUp = false;
http.httpsGetTextPlain = async (url) => { calls.push(url); if (!gutenbergUp) throw new Error("Request timed out"); return { statusCode: 200, body: FEED }; };
http.fetchWithRetry = async (url) => {
    calls.push(url);
    if (/gutendex\.com/.test(url)) return { count: 1, next: null, results: [{ id: 7, title: "From Gutendex", authors: [{ name: "X" }], formats: {} }] };
    if (/openlibrary\.org/.test(url) && !openLibraryUp) { const e = new Error("self signed certificate in certificate chain"); e.code = "SELF_SIGNED_CERT_IN_CHAIN"; throw e; }
    return { docs: [], numFound: 0 };
};
const APPLE = [
    { trackId: 1, trackName: "Old Manga", artistName: "A", artworkUrl100: "https://is1-ssl.mzstatic.com/a/100x100bb.jpg", trackViewUrl: "https://books.apple.com/us/book/x/id1?uo=4", releaseDate: "2001-01-01T00:00:00Z", genres: ["Manga", "Books"], userRatingCount: 5 },
    { trackId: 2, trackName: "New Manga", artistName: "B", artworkUrl100: "https://is1-ssl.mzstatic.com/b/100x100bb.jpg", trackViewUrl: "https://books.apple.com/us/book/y/id2", releaseDate: "2026-11-01T00:00:00Z", genres: ["Manga"], userRatingCount: 50 },
    { trackId: 3, trackName: "A Comic", artistName: "C", artworkUrl100: "https://is1-ssl.mzstatic.com/c/100x100bb.jpg", trackViewUrl: "https://books.apple.com/us/book/z/id3", releaseDate: "2020-01-01T00:00:00Z", genres: ["Comics & Graphic Novels"] },
    { trackId: 4, trackName: "No cover", artistName: "D", trackViewUrl: "https://evil.example/x", genres: ["Manga"] },
];
http.httpsGetJsonPlain = async (url) => { calls.push(url); if (/itunes\.apple\.com\/search/.test(url)) return { resultCount: APPLE.length, results: APPLE }; throw new Error("unexpected " + url); };

const gutenberg = require("../services/gutenberg");
const anilist = require("../services/anilist");
const apple = require("../services/applebooks");
const books = require("../services/books");
const providers = require("../engine/providers");

(async () => {
    // ---- Gutenberg's own catalogue
    let r = await gutenberg.books({ sort: "popular", page: 2 });
    assert.ok(/^https:\/\/www\.gutenberg\.org\/ebooks\/search\.opds\/\?/.test(calls[0]) && /sort_order=downloads/.test(calls[0]) && /start_index=26/.test(calls[0]), calls[0]);
    assert.strictEqual(r.results.length, 3, "the Authors navigation entry isn't a book");
    assert.strictEqual(r.next, true);
    assert.deepStrictEqual(r.results[0].authors, [{ name: "Jane Austen" }]);
    assert.strictEqual(r.results[0].formats["application/epub+zip"], "https://www.gutenberg.org/ebooks/1342.epub3.images");
    assert.strictEqual(r.results[0].formats["image/jpeg"], "https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg");
    assert.strictEqual(r.results[1].title, "Dom Casmurro"); assert.deepStrictEqual(r.results[1].languages, ["pt"]);
    assert.strictEqual(r.results[2].title, "Tom & Jerry's — Tales (Complete)", "entities decoded, a non-language bracket kept");
    const url = gutenberg.feedUrl({ search: "dickens", languages: "pt", topic: "adventure" });
    assert.strictEqual(new URL(url).searchParams.get("query"), "dickens l.pt s.adventure");
    assert.ok(!/l\./.test(new URL(gutenberg.feedUrl({ languages: "p t;drop" })).searchParams.get("query") || ""), "odd language codes are left out");
    const mapped = books.mapGutenbergBook(r.results[0]);
    assert.strictEqual(mapped.downloadCount, null); assert.strictEqual(mapped.author, "Jane Austen");
    // Gutenberg down: Gutendex
    gutenbergUp = false; calls = [];
    r = await gutenberg.books({ search: "x" });
    assert.ok(calls.some((u) => /gutendex\.com\/books\/\?search=x/.test(u)));
    assert.strictEqual(r.results[0].title, "From Gutendex");
    gutenbergUp = true;

    // ---- AniList
    assert.deepStrictEqual(anilist.seasonOf(new Date("2026-12-21T12:00:00Z")), { season: "FALL", year: 2026 });
    assert.deepStrictEqual(anilist.broadcastOf({ airingAt: Date.UTC(2026, 11, 20, 14, 30) / 1000 }), { day: 0, time: "23:30" });
    const show = anilist.mapShow({ id: 9, idMal: 5, title: { english: "Show" }, format: "TV", status: "RELEASING", averageScore: 77, popularity: 10, description: "Hi<br>there", trailer: { id: "bad id!", site: "youtube" } });
    assert.strictEqual(show.url, "https://myanimelist.net/anime/5"); assert.strictEqual(show.score, 7.7); assert.strictEqual(show.trailer, null); assert.strictEqual(show.source, "AniList");
    assert.strictEqual(anilist.mapShow({ id: 1, format: "MUSIC", title: { romaji: "x" } }), null);

    // ---- Open Library blocked: Apple Books
    calls = [];
    const list = await books.fetchOpenLibraryBooks("subject:manga", "new");
    assert.ok(calls.some((u) => /openlibrary\.org/.test(u)) && calls.some((u) => /itunes\.apple\.com\/search/.test(u) && /term=manga/.test(u)));
    assert.deepStrictEqual(list.map((b) => b.title), ["New Manga", "A Comic", "Old Manga"], "newest first, books without a cover left out");
    assert.strictEqual(list[0].source, "Apple Books");
    assert.strictEqual(list[2].buyLink, "https://books.apple.com/us/book/x/id1", "the ?uo= tracking bit is dropped");
    assert.strictEqual(list[0].cover, "https://is1-ssl.mzstatic.com/b/100x100bb.jpg".replace("100x100bb", "600x600bb"));
    assert.ok(!("_year" in list[0]));
    const manga = await books.fetchOpenLibraryBooksWithCovers("subject:manga", "rating", 10, null, () => true, 1950);
    assert.deepStrictEqual(manga.map((b) => b.title), ["New Manga", "Old Manga"], "manga only, most rated first");
    const comics = await books.fetchOpenLibraryBooksWithCovers("subject:comics", null, 10, "manga", ["comic", "graphic novel"], 1930);
    assert.deepStrictEqual(comics.map((b) => b.title), ["A Comic"]);
    const page = await books.fetchOpenLibraryBooksPage("fiction", null, 1, 2);
    assert.strictEqual(page.items.length, 2); assert.strictEqual(page.totalPages, 2);
    assert.strictEqual(apple.mapBook({ trackId: 9, trackName: "x", trackViewUrl: "https://evil.example/" }).buyLink, null, "only Apple Books links");

    // ---- a blocked site says so
    assert.strictEqual(providers.reasonOf({ code: "SELF_SIGNED_CERT_IN_CHAIN" }), "blocked");
    assert.strictEqual(providers.reasonOf({ code: "ENOTFOUND" }), "offline");
    assert.strictEqual(providers.providerForHost("graphql.anilist.co").id, "anilist");
    assert.strictEqual(providers.providerForHost("www.gutenberg.org").id, "gutenberg");
    assert.strictEqual(providers.providerForHost("itunes.apple.com").id, "applebooks");
    assert.strictEqual(providers.providerForHost("www.googleapis.com"), null, "Google Books isn't asked any more");

    console.log("sources-fallbacks: ok");
})().catch((e) => { console.error(e); process.exit(1); });
