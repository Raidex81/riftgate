// Friends and votes, on the Riftgate server (supabase migration 0011).
//
// Friends: you add someone by their Riftgate name; once they accept, each of
// you sees what the other is playing, watching and reading, their favourites
// and what they finished lately, but only if they turned sharing on (it's off
// until they do). What's shared (the "shelf") is made by the app from your
// Journal (src/app/friends.js). While you're signed in, Riftgate looks for new
// friend requests every 30 minutes and tells you with a notification.
//
// Votes: one vote per account on each suggestion; Suggestions sorts by them.
//
// Every change is checked on the server against your login session.
"use strict";
const { Notification, app } = require("electron");
const { callAdminRpc } = require("../services/supabase");
const { currentSession } = require("./core/session");
const data = require("./core/data");
const settings = require("./core/settings");
const windowRef = require("./core/window");

const SEEN_FILE = () => data.file("r2-friends-seen.json");
const NAME_RE = /^[\w.\- ]{1,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// the server doesn't have migration 0011 yet
const missing = (r) => !r.success && /function|schema|PGRST202|Could not find/i.test(String(r.error || ""));

async function rpc(fn, params) {
    const s = currentSession();
    if (!s) return { signIn: true };
    const r = await callAdminRpc(fn, { input_username: s.username, input_token: s.token, ...params });
    if (missing(r)) return { notReady: true };
    if (!r.success) return { error: "Riftgate's server didn't answer. Try again in a moment." };
    return { result: r.result, me: s.username };
}

// Keep only what a shelf may hold: a few lists of { title, type, image, status, rating, sub }
function cleanShelf(shelf) {
    const out = {};
    const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
    for (const k of ["now", "favourites", "finished", "planned"]) {
        const list = Array.isArray(shelf && shelf[k]) ? shelf[k] : [];
        out[k] = list.slice(0, 12).map((x) => ({
            title: str(x && x.title, 120), type: str(x && x.type, 10), image: /^https:\/\//.test(String(x && x.image)) ? str(x.image, 400) : null,
            sub: str(x && x.sub, 80), rating: Number.isInteger(x && x.rating) && x.rating >= 1 && x.rating <= 5 ? x.rating : null,
            progress: Number.isFinite(x && x.progress) ? Math.max(0, Math.min(100, Math.round(x.progress))) : null
        })).filter((x) => x.title);
    }
    return out;
}

function register(ipcMain) {
    ipcMain.handle("r2-friends-get", async () => {
        const r = await rpc("r2_friends", {});
        if (!r.result) return r;
        if (!r.result.success) return { error: r.result.error || "Sign in again to see your friends." };
        return { ok: true, me: r.me, ...r.result };
    });
    ipcMain.handle("r2-friends-share", async (event, { sharing, shelf } = {}) => {
        const clean = cleanShelf(shelf || {});
        if (JSON.stringify(clean).length > 30000) return { error: "That's too much to share at once." };
        const r = await rpc("r2_social_save", { p_sharing: !!sharing, p_shelf: clean });
        if (!r.result) return r;
        return r.result.success ? { ok: true } : { error: r.result.error };
    });
    ipcMain.handle("r2-friend-add", async (event, name) => {
        const n = typeof name === "string" ? name.trim() : "";
        if (!NAME_RE.test(n)) return { error: "Type your friend's Riftgate name." };
        const r = await rpc("r2_friend_request", { p_other: n });
        if (!r.result) return r;
        return r.result.success ? { ok: true, state: r.result.state, friend: r.result.friend } : { error: r.result.error };
    });
    ipcMain.handle("r2-friend-answer", async (event, { name, accept } = {}) => {
        if (typeof name !== "string" || !NAME_RE.test(name)) return { error: "Unknown request." };
        const r = await rpc("r2_friend_answer", { p_other: name, p_accept: !!accept });
        return r.result === true ? { ok: true } : r.result === false ? { error: "That request isn't there any more." } : r;
    });
    ipcMain.handle("r2-friend-remove", async (event, name) => {
        if (typeof name !== "string" || !NAME_RE.test(name)) return { error: "Unknown friend." };
        const r = await rpc("r2_friend_remove", { p_other: name });
        return r.result === true || r.result === false ? { ok: true } : r;
    });

    // ---- Votes ----
    ipcMain.handle("r2-votes-get", async () => {
        const s = currentSession();
        const r = await callAdminRpc("r2_vote_counts", { input_username: s ? s.username : null, input_token: s ? s.token : null });
        if (missing(r)) return { notReady: true };
        if (!r.success || !r.result) return { error: "Votes couldn't be loaded." };
        return { ok: true, counts: r.result.counts || {}, mine: r.result.mine || [] };
    });
    ipcMain.handle("r2-vote", async (event, { id, on } = {}) => {
        if (typeof id !== "string" || !UUID_RE.test(id)) return { error: "Unknown suggestion." };
        const r = await rpc("r2_vote", { p_suggestion: id, p_on: on !== false });
        if (!("result" in r)) return r;
        return typeof r.result === "number" ? { ok: true, votes: r.result } : { error: "That suggestion isn't there any more." };
    });

    // ---- New friend requests: a notification, while you're signed in ----
    async function lookForRequests() {
        if (!currentSession()) return;
        const r = await rpc("r2_friends", {}).catch(() => ({}));
        const list = r.result && r.result.success && Array.isArray(r.result.incoming) ? r.result.incoming : null;
        if (!list) return;
        const seen = data.readJson(SEEN_FILE(), null);
        const first = !seen || !Array.isArray(seen.incoming); // the first look only learns what's waiting
        const fresh = first ? [] : list.filter((n) => !seen.incoming.includes(n));
        data.writeJson(SEEN_FILE(), { incoming: list.slice(0, 200), at: Date.now() });
        windowRef.send("r2-friends-changed", { incoming: list.length });
        if (first || !fresh.length || settings.read().friendAlerts === false) return;
        try {
            if (!Notification.isSupported()) return;
            const lang = settings.read().language;
            const pt = lang && lang !== "auto" ? lang === "pt" : /^pt/i.test(app.getLocale());
            const title = fresh.length === 1 ? (pt ? `${fresh[0]} quer ser teu amigo no Riftgate` : `${fresh[0]} wants to be your friend on Riftgate`)
                : (pt ? `${fresh.length} pedidos de amizade no Riftgate` : `${fresh.length} friend requests on Riftgate`);
            const n = new Notification({ title, body: pt ? "Abre Amigos para aceitar." : "Open Friends to accept." });
            n.on("click", () => { windowRef.show(); windowRef.send("r2-alert-open", { view: "friends" }); });
            n.show();
        } catch (e) { console.error("[friends] notification failed:", e.message || e); }
    }
    setTimeout(() => lookForRequests().catch(() => {}), 2 * 60 * 1000);
    setInterval(() => lookForRequests().catch(() => {}), 30 * 60 * 1000);
}

module.exports = { register, cleanShelf };
