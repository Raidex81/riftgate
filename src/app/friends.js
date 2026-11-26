// Riftgate — Friends, from the app's side: what you share (your "shelf", made
// from your Journal: what you're playing, watching and reading now, your
// favourites, what you finished lately and what's next), kept up to date on
// Riftgate's server while sharing is on; and your friends' shelves.
// Nothing is shared until you turn sharing on (Friends page). Mature titles
// are never shared.

import { call } from "./api.js";
import * as journal from "./store.js";
import * as account from "./account.js";

const SHARING = "friends:sharing";
export const sharing = () => journal.pref(SHARING, false) === true;

// your shelf, from the Journal
export function shelf() {
    const all = journal.entries().filter((e) => e.item && e.item.title && !e.item.mature);
    const pick = (list, by, n = 12) => list.sort((a, b) => (by(b) || 0) - (by(a) || 0)).slice(0, n)
        .map((e) => ({ title: e.item.title, type: e.item.type || null, image: e.item.image || null, sub: e.item.sub || null, rating: e.rating || null, progress: e.progress || null }));
    return {
        now: pick(all.filter((e) => e.status === "progress"), (e) => e.updatedAt),
        favourites: pick(all.filter((e) => e.favourite), (e) => e.updatedAt),
        finished: pick(all.filter((e) => e.status === "completed"), (e) => e.completedAt || e.updatedAt),
        planned: pick(all.filter((e) => e.status === "planned"), (e) => e.updatedAt, 8)
    };
}

export async function setSharing(on) {
    await journal.setPref(SHARING, !!on);
    return call("r2-friends-share", { sharing: !!on, shelf: on ? shelf() : {} });
}

// While sharing is on, a change in your Journal reaches your friends (a few seconds later, once)
let timer = null, started = false;
export function start() {
    if (started) return;
    started = true;
    journal.subscribe(() => {
        if (!sharing() || !account.current().signedIn) return;
        clearTimeout(timer);
        timer = setTimeout(() => call("r2-friends-share", { sharing: true, shelf: shelf() }).catch(() => {}), 8000);
    });
}

export const get = () => call("r2-friends-get").catch((e) => ({ error: e.message }));
export const add = (name) => call("r2-friend-add", name).catch((e) => ({ error: e.message }));
export const answer = (name, accept) => call("r2-friend-answer", { name, accept }).catch((e) => ({ error: e.message }));
export const remove = (name) => call("r2-friend-remove", name).catch((e) => ({ error: e.message }));
