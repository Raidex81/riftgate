// Books from Apple Books' public search (itunes.apple.com): free, no key,
// quick, with covers, authors, dates, genres, ratings and a store link.
// Riftgate's backup for books and covers when Open Library can't be reached
// (it's down, or blocked on the person's network, as it is by Portuguese
// internet providers) — answers in the same book shape Open Library's
// results are mapped to (services/books.js).
"use strict";
const { httpsGetJsonPlain } = require("./http");
const { textContainsMatureKeyword } = require("./content-filters");

let storeCountry = "us";
function setCountry(cc) { if (/^[a-z]{2}$/i.test(String(cc || ""))) storeCountry = String(cc).toLowerCase(); }

// Open Library-style queries ("subject:manga", "author:x", "fiction -manga")
// as plain search words
function termOf(query) {
    return String(query || "")
        .replace(/\b(subject|author|title|place|person|language):/gi, " ")
        .replace(/(^|\s)-\S+/g, " ")
        .replace(/["()]/g, " ")
        .replace(/\s+/g, " ").trim().slice(0, 120);
}

const plain = (s) => String(s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").trim();

// the 100 px artwork, at a size that looks sharp on a card
const bigCover = (url) => url ? String(url).replace(/\/\d+x\d+bb\.(jpg|png)$/i, "/600x600bb.$1").replace(/^http:/, "https:") : null;

function mapBook(r) {
    const genres = (r.genres || []).filter((g) => g && g !== "Books").map(String);
    const year = /^\d{4}/.test(r.releaseDate || "") ? r.releaseDate.slice(0, 4) : null;
    const link = /^https:\/\/books\.apple\.com\//.test(r.trackViewUrl || "") ? r.trackViewUrl.replace(/[?&]uo=\d+$/, "") : null;
    const description = plain(r.description).slice(0, 3000) || null;
    return {
        id: `applebooks-${r.trackId}`,
        title: r.trackName || "Untitled",
        author: r.artistName || "Unknown",
        cover: bigCover(r.artworkUrl100 || r.artworkUrl60),
        description,
        workKey: null,
        publishedDate: year,
        isFree: false,
        price: null,
        accessLevel: "catalog",
        buyLink: link,
        infoLink: link,
        source: "Apple Books",
        subjects: genres.slice(0, 15).map((x) => x.slice(0, 60)),
        stars: typeof r.averageUserRating === "number" ? r.averageUserRating : null,
        ratings: typeof r.userRatingCount === "number" ? r.userRatingCount : null,
        isMature: textContainsMatureKeyword(r.trackName) || genres.some((g) => textContainsMatureKeyword(g)) || textContainsMatureKeyword(description),
        _year: year ? Number(year) : null,
        _released: r.releaseDate || ""
    };
}

// search: up to 200 books (Apple's limit for one answer)
async function search(query, limit = 50) {
    const term = termOf(query);
    if (!term) return [];
    const p = new URLSearchParams({ term, media: "ebook", entity: "ebook", limit: String(Math.min(200, Math.max(1, limit))), country: storeCountry });
    const data = await httpsGetJsonPlain(`https://itunes.apple.com/search?${p.toString()}`, 10000);
    return ((data && data.results) || []).filter((r) => r && r.trackId && r.trackName).map(mapBook);
}

// Open Library's sorts, as near as Apple's answers allow
function sortLike(books, sort) {
    const list = books.slice();
    if (sort === "new") list.sort((a, b) => String(b._released).localeCompare(String(a._released)));
    else if (sort === "rating") list.sort((a, b) => (b.ratings || 0) - (a.ratings || 0) || (b.stars || 0) - (a.stars || 0));
    return list;
}

// the cover of one book (title, author), for eBooks you added yourself
async function coverFor(title, author) {
    const books = await search(`${title} ${author || ""}`.trim(), 5);
    const hit = books.find((b) => b.cover);
    return hit ? hit.cover : null;
}

const clean = (b) => { const { _year, _released, ...rest } = b; return rest; };

module.exports = { search, sortLike, coverFor, setCountry, termOf, mapBook, clean };
