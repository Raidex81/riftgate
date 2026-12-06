// Riftgate — a YouTube video as a card (the Watch page and Nexus's strip), the
// videos you've seen and the ones you saved for later, and a player that says
// when its video ends (YouTube's embed talks to the page by postMessage, so no
// script of YouTube's ever runs in Riftgate's window).

import { h, icon, clear } from "../app/dom.js";
import { call } from "../app/api.js";
import * as interests from "../app/interests.js";
import * as journal from "../app/store.js";
import { locale } from "../app/i18n.js";
import { ago } from "../app/format.js";

export const thumb = (id, q = "mqdefault") => `https://i.ytimg.com/vi/${id}/${q}.jpg`;
export const views = (n) => { try { return new Intl.NumberFormat(locale(), { notation: "compact", maximumFractionDigits: 1 }).format(n || 0); } catch (e) { return String(n || 0); } };

// ---- Seen, and saved for later (in your Journal's settings) ---------------------------------------------------
const SEEN = "watch:seen", LATER = "watch:later";
export const isSeen = (id) => (journal.pref(SEEN, null) || []).includes(id);
export function markSeen(id) {
    const list = (journal.pref(SEEN, null) || []).filter((x) => x !== id);
    journal.setPref(SEEN, [id, ...list].slice(0, 500));
}
export const later = () => (journal.pref(LATER, null) || []).filter((v) => v && v.id);
export const isLater = (id) => later().some((v) => v.id === id);
export function toggleLater(v) {
    const list = later();
    const on = !list.some((x) => x.id === v.id);
    const keep = ({ id, title, channel, views: n, published, description, section }) => ({ id, title, channel, views: n, published, description: (description || "").slice(0, 300), section });
    journal.setPref(LATER, on ? [keep(v), ...list].slice(0, 60) : list.filter((x) => x.id !== v.id));
    return on;
}

// Nexus's strip asks Watch to play a video when the page opens
export function playOnOpen(v) { try { sessionStorage.setItem("watch:open", JSON.stringify(v)); } catch (e) { /* */ } location.hash = "watch"; }

// a card: the picture, its rank and views, the title and channel; a tick once you've seen it
export function videoCard(v, { rank = null, rising = false, onClick } = {}) {
    const seen = isSeen(v.id);
    return h(`button.wt-card${seen ? ".seen" : ""}`, { type: "button", dataset: { id: v.id }, title: v.title, onclick: () => onClick && onClick(v) },
        h("span.wt-thumb", null, h("img", { src: thumb(v.id), alt: "", loading: "lazy", onerror: (e) => { e.target.style.visibility = "hidden"; } }),
            rank ? h("span.wt-rank", null, `#${rank}`) : null,
            h("span.wt-views", null, icon("eye"), views(v.views)),
            rising && v.perHour ? h("span.wt-rise", { title: "Views an hour since it came out" }, icon("trending"), perHour(v.perHour)) : null,
            seen ? h("span.wt-seen", null, icon("check"), h("span", null, "Seen")) : null,
            h("span.wt-hover", null, icon("play"))),
        h("span.wt-title", { translate: "no" }, v.title),
        h("span.wt-sub", null, h("span", { translate: "no" }, v.channel), " · ", h("span", null, ago(v.published))));
}

// A player that tells the page what happens: onEnd when the video finishes, onError when YouTube
// won't play it here (its owner doesn't allow it outside YouTube). Returns the iframe and a stop().
export function player(id, { title = "", onEnd, onError } = {}) {
    const origin = location.origin && location.origin !== "null" ? location.origin : "";
    const frame = h("iframe", { src: `https://www.youtube.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&enablejsapi=1${origin ? `&origin=${encodeURIComponent(origin)}` : ""}`,
        title, allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowfullscreen: true });
    let done = false;
    const listen = () => { try { frame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: "rg", channel: "widget" }), "https://www.youtube.com"); } catch (e) { /* */ } };
    frame.addEventListener("load", () => { listen(); setTimeout(listen, 800); });
    const onMsg = (e) => {
        if (e.origin !== "https://www.youtube.com" || e.source !== frame.contentWindow || done) return;
        let m = e.data;
        if (typeof m === "string") { try { m = JSON.parse(m); } catch (err) { return; } }
        if (!m || typeof m !== "object") return;
        const state = m.event === "onStateChange" ? m.info : m.event === "infoDelivery" && m.info && typeof m.info.playerState === "number" ? m.info.playerState : null;
        if (state === 0) { done = true; if (onEnd) onEnd(); }
        if (m.event === "onError") { done = true; if (onError) onError(m.info); }
    };
    window.addEventListener("message", onMsg);
    return { el: frame, stop: () => window.removeEventListener("message", onMsg) };
}

// Trending: the topics you're into (an interest you turned off isn't shown), and their videos
// together, the fastest-rising first
export function trendingTopics(r) {
    return ((r && r.trending) || []).filter((t) => t.videos && t.videos.length && interests.level(...(t.interests || [])) > 0);
}
export function trendingAll(topics, max = 30) {
    const seen = new Set();
    return topics.flatMap((t) => t.videos.map((v) => ({ ...v, section: t.label })))
        .sort((a, b) => (b.perHour || 0) - (a.perHour || 0)).filter((v) => !seen.has(v.id) && seen.add(v.id)).slice(0, max);
}
export const perHour = (n) => `${views(n)}/h`;

// Nexus: what's trending on YouTube now about games, films, series, anime and books (any of
// them, in Riftgate or not), a tab per topic; a click plays it in Watch
export function trendingStrip() {
    const track = h("div.wt-track");
    const tabs = h("div.chips", { role: "group", "aria-label": "Topic" });
    const step = (dir) => track.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: "smooth" });
    const el = h("section.wt-row.nx-watch", { hidden: true, dataset: { row: "trending" } },
        h("div.wt-rowhead", null, h("div", null, h("h2", null, icon("flame"), h("span", null, "Trending on YouTube")),
            h("p.muted", null, "The videos taking off right now about games, films, series, anime and books, from news, review and fan channels as well as the studios'.")),
            h("div.actions", null, h("button.icon-btn", { type: "button", "aria-label": "Back", onclick: () => step(-1) }, icon("left")), h("button.icon-btn", { type: "button", "aria-label": "More", onclick: () => step(1) }, icon("right")),
                h("button.btn.ghost", { type: "button", onclick: () => { location.hash = "watch"; } }, "Open Watch", icon("right")))),
        tabs, track);
    call("r2-videos", { days: 14 }).then((r) => {
        const topics = trendingTopics(r);
        if (!topics.length) return;
        const lists = { all: trendingAll(topics, 30), ...Object.fromEntries(topics.map((t) => [t.id, t.videos.map((v) => ({ ...v, section: t.label }))])) };
        let on = journal.pref("nexus:trending", "all");
        if (!lists[on]) on = "all";
        const paint = () => {
            clear(tabs).append(...[["all", "Everything"], ...topics.map((t) => [t.id, t.label])].map(([id, label]) =>
                h("button.chip", { type: "button", "aria-pressed": String(id === on), onclick: () => { on = id; journal.setPref("nexus:trending", id); paint(); } }, label)));
            clear(track).append(...lists[on].map((v, i) => videoCard(v, { rank: i + 1, rising: true, onClick: playOnOpen })));
            track.scrollLeft = 0;
        };
        paint();
        el.hidden = lists.all.length < 4;
    }).catch(() => { /* no strip */ });
    return el;
}
