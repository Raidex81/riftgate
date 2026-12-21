// Project Gutenberg's free classics, from Gutenberg's own catalogue (its
// OPDS feed, the one e-reader apps use) instead of only Gutendex, a free
// unofficial service that is often slow or down. Answers in Gutendex's
// shape ({ count, next, results: [{ id, title, authors, formats, … }] }),
// so everything that used Gutendex keeps working unchanged. When
// Gutenberg's own feed can't be read, Gutendex is asked instead.
//
//   books({ sort: "popular", page })     most downloaded, a page at a time
//   books({ search, languages, topic })  search, by language and topic
"use strict";
const { httpsGetTextPlain, fetchWithRetry } = require("./http");

const SITE = "https://www.gutenberg.org";
const PER_PAGE = 25; // Gutenberg's feed pages
const LANGUAGE_NAMES = {
    English: "en", Portuguese: "pt", French: "fr", German: "de", Spanish: "es", Italian: "it", Dutch: "nl",
    Finnish: "fi", Swedish: "sv", Danish: "da", Norwegian: "no", Polish: "pl", Russian: "ru", Chinese: "zh",
    Japanese: "ja", Latin: "la", Greek: "el", Hungarian: "hu", Czech: "cs", Catalan: "ca", Esperanto: "eo", Tagalog: "tl"
};

const decode = (s) => String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();

// the same files Gutendex lists for every book
function formatsFor(id) {
    return {
        "application/epub+zip": `${SITE}/ebooks/${id}.epub3.images`,
        "image/jpeg": `${SITE}/cache/epub/${id}/pg${id}.cover.medium.jpg`,
        "text/html": `${SITE}/ebooks/${id}.html.images`
    };
}

// one page of Gutenberg's feed → books (the feed's own "Authors"/"Subjects"
// navigation entries, which aren't books, are skipped)
function parseFeed(xml) {
    const results = [];
    for (const e of String(xml).split("<entry>").slice(1)) {
        const id = (/<id>https?:\/\/www\.gutenberg\.org\/ebooks\/(\d{1,7})\.opds<\/id>/.exec(e) || [])[1];
        if (!id) continue;
        let title = decode((/<title>([\s\S]*?)<\/title>/.exec(e) || [])[1]);
        const author = decode((/<content type="text">([\s\S]*?)<\/content>/.exec(e) || [])[1]);
        // non-English books come as "Dom Casmurro (Portuguese)": the language goes where it belongs
        let lang = null;
        const m = /\s*\(([A-Z][a-z]+)\)$/.exec(title);
        if (m && LANGUAGE_NAMES[m[1]]) { lang = LANGUAGE_NAMES[m[1]]; title = title.slice(0, m.index); }
        if (!title) continue;
        results.push({
            id: Number(id), title,
            authors: author ? [{ name: author }] : [],
            formats: formatsFor(id),
            languages: lang ? [lang] : [],
            subjects: [], bookshelves: [],
            download_count: null // the feed is in download order but doesn't give the numbers
        });
    }
    return { count: null, next: /<link[^>]*rel="next"/.test(xml), previous: null, results };
}

function feedUrl({ sort, page, search, languages, topic } = {}) {
    const words = [];
    if (search) words.push(String(search).slice(0, 120));
    const lang = String(languages || "").split(",")[0].trim().toLowerCase();
    if (/^[a-z]{2,3}$/.test(lang)) words.push(`l.${lang}`);
    if (topic) words.push(`s.${String(topic).trim().slice(0, 60)}`);
    const p = new URLSearchParams();
    if (words.length) p.set("query", words.join(" "));
    p.set("sort_order", "downloads"); // most read first, as Gutendex's "popular"
    const n = Math.max(1, Number(page) || 1);
    if (n > 1) p.set("start_index", String((n - 1) * PER_PAGE + 1));
    return `${SITE}/ebooks/search.opds/?${p.toString()}`;
}

async function fromGutenberg(params) {
    const r = await httpsGetTextPlain(feedUrl(params), 12000);
    if (r.statusCode < 200 || r.statusCode >= 300 || !/<feed[\s>]/.test(r.body || "")) throw new Error(`HTTP ${r.statusCode}`);
    return parseFeed(r.body);
}

function fromGutendex({ sort, page, search, languages, topic } = {}) {
    const p = new URLSearchParams();
    if (search) p.set("search", search);
    if (languages) p.set("languages", languages);
    if (topic) p.set("topic", topic);
    p.set("sort", sort || "popular");
    if (page && page > 1) p.set("page", String(page));
    return fetchWithRetry(`https://gutendex.com/books/?${p.toString()}`, 12000, 2);
}

// Gutenberg's own feed first; Gutendex only when that fails
async function books(params = {}) {
    try {
        return await fromGutenberg(params);
    } catch (err) {
        console.warn("[gutenberg] the catalogue didn't answer, trying Gutendex:", err.message || err);
        return fromGutendex(params);
    }
}

module.exports = { books, parseFeed, feedUrl, formatsFor, PER_PAGE };
