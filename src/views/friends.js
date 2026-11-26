// Riftgate — Friends: add friends by their Riftgate name, and see what they're
// playing, watching and reading, their favourites, what they finished lately
// and what's next for them (only friends who share; you share only when you
// turn it on). Click anything a friend has to find it in Riftgate.

import { h, icon, clear } from "../app/dom.js";
import * as account from "../app/account.js";
import * as friends from "../app/friends.js";
import { TYPE_LABEL } from "../app/items.js";
import { openAccount } from "../components/account.js";
import { openPalette } from "../components/palette.js";
import { toast } from "../components/toast.js";
import { ago } from "../app/format.js";

const NOW_LABEL = { game: "Playing", film: "Watching", series: "Watching", anime: "Watching", book: "Reading", app: "Using" };
const SECTIONS = [["now", "Right now"], ["favourites", "Favourites"], ["finished", "Finished lately"], ["planned", "Next up"]];

function tile(x, { now = false } = {}) {
    return h("button.fr-tile", { type: "button", title: x.title, onclick: () => openPalette(x.title) },
        h("span.fr-pic", null, x.image ? h("img", { src: x.image, alt: "", loading: "lazy", onerror: (e) => { e.target.remove(); } }) : null, h("span.fr-type", null, now ? (NOW_LABEL[x.type] || "In progress") : (TYPE_LABEL[x.type] || ""))),
        h("span.fr-title", { translate: "no" }, x.title),
        x.rating ? h("span.fr-gems", { "aria-label": `${x.rating} of 5` }, "◆".repeat(x.rating)) : (now && x.progress ? h("span.fr-bar", null, h("i", { style: { width: `${x.progress}%` } })) : null));
}

export default {
    async render(root) {
        root.classList.add("fr");
        const body = h("div.fr-body");
        root.append(h("div.view-head", null, h("div", null, h("h1", null, "Friends"),
            h("p.muted", null, "See what your friends are playing, watching and reading, and let them see yours."))), body);
        friends.start();
        await account.ready();

        async function paint() {
            const me = account.current();
            if (!me.signedIn) {
                clear(body).append(h("div.empty", null, icon("users"), h("h3", null, "Sign in to add friends"), h("p", null, "Friends need a Riftgate account, so they can find you by your name."),
                    h("button.btn.primary", { type: "button", onclick: () => openAccount("in", { reason: "Sign in to add friends." }) }, "Sign in")));
                return;
            }
            clear(body).append(h("div.wt-loading", null, h("span.skeleton-line"), h("span.skeleton-line")));
            const r = await friends.get();
            if (r.notReady) { clear(body).append(h("div.empty", null, icon("users"), h("h3", null, "Friends is almost here"), h("p", null, "Riftgate's server needs one last update before friends can be added. Check again soon."))); return; }
            if (r.signIn) { clear(body).append(h("div.empty", null, icon("users"), h("h3", null, "Sign in again"), h("button.btn.primary", { type: "button", onclick: () => openAccount("in") }, "Sign in"))); return; }
            if (!r.ok) { clear(body).append(h("div.empty", null, icon("alert"), h("h3", null, "Friends couldn't be loaded"), h("p", null, r.error || ""), h("button.btn", { type: "button", onclick: paint }, icon("refresh"), "Try again"))); return; }
            clear(body);

            // ---- You: sharing, your name, add a friend ----
            const sharingOn = !!(r.me && r.me.sharing);
            const mine = friends.shelf();
            const count = mine.now.length + mine.favourites.length + mine.finished.length + mine.planned.length;
            const sw = h("input", { type: "checkbox", checked: sharingOn || null });
            sw.addEventListener("change", async () => {
                sw.disabled = true;
                const res = await friends.setSharing(sw.checked);
                sw.disabled = false;
                if (res && res.ok) toast(sw.checked ? "Your friends can see what you play, watch and read" : "You're not sharing any more");
                else { sw.checked = !sw.checked; toast((res && res.error) || "Couldn't change that. Try again.", "err"); }
            });
            const name = h("input.input", { type: "text", placeholder: "Your friend's Riftgate name", maxlength: 40, "aria-label": "Friend's name", autocomplete: "off", spellcheck: "false" });
            const addBtn = h("button.btn.primary", { type: "submit" }, icon("plus"), "Add friend");
            const form = h("form.fr-add", { onsubmit: async (e) => {
                e.preventDefault();
                if (!name.value.trim()) return;
                addBtn.disabled = true;
                const res = await friends.add(name.value);
                addBtn.disabled = false;
                if (res.ok) { toast(res.state === "friends" ? `You and ${res.friend} are friends now` : `Request sent to ${res.friend}`); name.value = ""; paint(); }
                else toast(res.error || (res.notReady ? "Friends is almost here" : "Couldn't add that friend."), "err");
            } }, name, addBtn);
            body.append(h("section.fr-me", null,
                h("div.fr-me-top", null,
                    h("div", null, h("small.muted", null, "Your Riftgate name"), h("b.fr-myname", { translate: "no" }, me.username),
                        h("p.muted", null, "Tell your friends this name, or add theirs.")),
                    form),
                h("label.fr-share", null, sw, h("span", null, h("b", null, "Share what I play, watch and read with my friends"),
                    h("small.muted", null, `From your Journal: what you have in progress, your favourites, what you finished and what's next (${count} now). Only your friends see it, and mature titles are never shared.`)))));

            // ---- Requests ----
            if ((r.incoming || []).length || (r.outgoing || []).length) {
                const req = h("section.fr-requests", null, h("h2", null, "Requests"));
                (r.incoming || []).forEach((n) => req.append(h("div.fr-req", null, h("span.fr-avatar", null, n[0].toUpperCase()), h("span.grow", null, h("b", { translate: "no" }, n), h("small.muted", null, "wants to be your friend")),
                    h("button.btn.primary", { type: "button", onclick: async () => { const x = await friends.answer(n, true); if (x.ok) toast(`You and ${n} are friends now`); paint(); } }, icon("check"), "Accept"),
                    h("button.btn.ghost", { type: "button", onclick: async () => { await friends.answer(n, false); paint(); } }, "Decline"))));
                (r.outgoing || []).forEach((n) => req.append(h("div.fr-req.out", null, h("span.fr-avatar", null, n[0].toUpperCase()), h("span.grow", null, h("b", { translate: "no" }, n), h("small.muted", null, "hasn't answered yet")),
                    h("button.btn.ghost", { type: "button", onclick: async () => { await friends.remove(n); paint(); } }, "Cancel"))));
                body.append(req);
            }

            // ---- Friends ----
            const list = r.friends || [];
            if (!list.length) { body.append(h("div.empty.fr-none", null, icon("users"), h("h3", null, "No friends yet"), h("p", null, "Add a friend by their Riftgate name. Once they accept, you'll see what they're into here, and on Nexus."))); return; }
            body.append(h("h2.fr-h", null, `Your friends (${list.length})`));
            for (const f of list) {
                const s = f.shelf || {};
                const any = f.sharing && SECTIONS.some(([k]) => (s[k] || []).length);
                body.append(h("section.fr-friend", null,
                    h("div.fr-friend-head", null, h("span.fr-avatar", null, f.username[0].toUpperCase()),
                        h("div.grow", null, h("b", { translate: "no" }, f.username), h("small.muted", null, f.sharing && f.updated_at ? `Updated ${ago(f.updated_at)}` : "Isn't sharing yet")),
                        h("button.icon-btn", { type: "button", "aria-label": `Remove ${f.username}`, title: "Remove friend", onclick: async () => { if (!confirmRemove(f.username)) return; await friends.remove(f.username); toast(`${f.username} isn't your friend any more`); paint(); } }, icon("x"))),
                    any ? h("div.fr-shelves", null, ...SECTIONS.filter(([k]) => (s[k] || []).length).map(([k, label]) =>
                        h("div.fr-shelf", null, h("small.fr-shelf-label", null, label), h("div.fr-tiles", null, ...s[k].map((x) => tile(x, { now: k === "now" })))))) :
                        h("p.muted.fr-quiet", null, f.sharing ? "Nothing in their Journal yet." : "When they turn on sharing, you'll see what they play, watch and read here.")));
            }
        }
        // a click to remove asks first (a small inline check, no browser dialog)
        const pending = new Set();
        function confirmRemove(n) { if (pending.has(n)) { pending.delete(n); return true; } pending.add(n); toast(`Click again to remove ${n}`); setTimeout(() => pending.delete(n), 4000); return false; }
        const off = account.onChange(() => paint());
        paint();
        return () => off();
    }
};
