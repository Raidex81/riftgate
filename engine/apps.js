// Applications: community-recommended apps.
// A public, browsable list of third-party apps recommended by admins —
// this is open content for everyone (like Free Games or Theatre), not
// gated like The Vault. Only adding an app, editing its description, or
// removing it requires admin credentials, checked server-side via the
// exact same verify_admin_login every other admin-gated action in this
// app already uses (so this works for regular admins and super admins
// alike, matching the "admins or super admins" requirement with zero
// extra logic).
//
// Promoting your own app:
// Anyone can put an app they made forward for Applications. Publishing
// stays with admins (add-community-app needs their credentials), so a
// submission goes into the existing suggestions queue, clearly marked, for
// an admin to review and publish with the tools they already have.
// r2-app-preview fills the form from a GitHub link (owner, description, stars).
"use strict";
const github = require("../services/github");
const { fetchWithRetry } = require("../services/http");
const { callAdminRpc, supabaseRequest } = require("../services/supabase");
const { currentSession } = require("./core/session");

// A cover: a picture the app shrank (data:image/…, under 450 KB) or an https:// link; "" takes it away
const COVER_MAX = 460000;
function cleanCover(cover) {
    if (cover === null || cover === "") return "";
    const c = String(cover || "").trim();
    if (c.length > COVER_MAX) return null;
    return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(c) || /^https:\/\/[^\s"'<>]+$/.test(c) ? c : null;
}
const coverMissing = (r) => !r.success && /function|schema|column|PGRST202|Could not find/i.test(String(r.error || ""));
async function appIdByUrl(url) {
    const r = await supabaseRequest(`community_apps?select=id&url=eq.${encodeURIComponent(url)}&order=created_at.desc&limit=1`, "GET").catch(() => null);
    return r && r.statusCode === 200 && Array.isArray(r.body) && r.body[0] ? r.body[0].id : null;
}

function register(ipcMain) {
    ipcMain.handle("get-community-apps", async () => {
        try {
            const result = await supabaseRequest("community_apps?select=*&order=created_at.desc", "GET");
            if (result.statusCode !== 200 || !Array.isArray(result.body)) {
                return { success: false, apps: [] };
            }
            return { success: true, apps: result.body };
        } catch (err) {
            console.error("[apps] fetch failed:", err.message || err);
            return { success: false, apps: [] };
        }
    });

    // (Riftgate 1.x sent adminUsername/adminPassword; 2.x's admin.run sends username/password)
    ipcMain.handle("add-community-app", async (event, { adminUsername, adminPassword, username, password, name, url, author, description, cover, owner } = {}) => {
        adminUsername = adminUsername || username; adminPassword = adminPassword || password;
        const trimmedName = (name || "").trim();
        const trimmedUrl = (url || "").trim();

        if (!trimmedName || !trimmedUrl) {
            return { success: false, error: "Both a name and a link are required." };
        }

        try {
            new URL(trimmedUrl);
        } catch (err) {
            return { success: false, error: "That doesn't look like a valid link — make sure it includes https://." };
        }

        // The repo owner IS the author for a GitHub link — no extra request
        // needed, it's already right there in the URL.
        const repoPath = github.extractRepoPath(trimmedUrl);
        let finalAuthor = (author || "").trim() || null;
        if (!finalAuthor && repoPath) {
            finalAuthor = repoPath.split("/")[0];
        }

        let finalDescription = (description || "").trim() || null;
        if (!finalDescription) {
            finalDescription = await github.fetchRepoDescription(trimmedUrl);
        }

        const result = await callAdminRpc("add_community_app", {
            p_admin_username: adminUsername,
            p_admin_password: adminPassword,
            p_name: trimmedName,
            p_url: trimmedUrl,
            p_author: finalAuthor,
            p_description: finalDescription
        });

        if (!result.success) return result;
        if (result.result === null) return { success: false, error: "Not authorized." };
        // its cover and its owner (Riftgate 2.0.8, supabase migration 0012)
        let note = null;
        const c = cover ? cleanCover(cover) : "";
        const o = typeof owner === "string" ? owner.trim().slice(0, 40) : "";
        if (c || o) {
            const id = await appIdByUrl(trimmedUrl);
            if (id == null) note = "Published. Its cover can be added from its page in a moment.";
            else {
                if (c) { const r = await callAdminRpc("r2_app_cover", { p_admin_username: adminUsername, p_admin_password: adminPassword, p_app_id: id, p_cover: c }); if (coverMissing(r)) note = "Published, without its cover: Riftgate's server needs its update for covers (0012)."; else if (!r.result) note = "Published, but the cover wasn't saved. Try it from the app's page."; }
                if (o) { const r = await callAdminRpc("r2_app_set_owner", { p_admin_username: adminUsername, p_admin_password: adminPassword, p_app_id: id, p_owner: o }); if (!coverMissing(r) && !r.result) note = `Published, but there's no Riftgate account called ${o} to make it theirs.`; }
            }
        }
        return { success: true, autoAuthor: finalAuthor, autoDescription: finalDescription, note };
    });

    ipcMain.handle("update-community-app-details", async (event, { adminUsername, adminPassword, appId, author, description }) => {
        const result = await callAdminRpc("update_community_app_details", {
            p_admin_username: adminUsername,
            p_admin_password: adminPassword,
            p_app_id: appId,
            p_author: (author || "").trim() || null,
            p_description: (description || "").trim() || null
        });
        return { success: result.success && !!result.result, error: result.error };
    });

    // (Riftgate 1.x sent adminUsername/adminPassword; 2.x's admin.run sends username/password)
    ipcMain.handle("delete-community-app", async (event, { adminUsername, adminPassword, username, password, appId } = {}) => {
        adminUsername = adminUsername || username; adminPassword = adminPassword || password;
        const result = await callAdminRpc("delete_community_app", {
            p_admin_username: adminUsername,
            p_admin_password: adminPassword,
            p_app_id: appId
        });
        return { success: result.success && !!result.result, error: result.error };
    });

    // Admin actions in Applications use the login session (supabase 0013): an admin signed in
    // isn't asked for their password. Until the server has 0013, { needsPassword: true } sends the
    // window back to the password route (add-community-app / delete-community-app / password below).
    const sessionRpc = async (fn, params) => {
        const s = currentSession();
        if (!s) return { signIn: true, error: "Sign in again to do that." };
        const r = await callAdminRpc(fn, { input_username: s.username, input_token: s.token, ...params });
        if (coverMissing(r)) return { needsPassword: true };
        if (!r.success) return { error: "Riftgate's server didn't answer. Try again in a moment." };
        return { result: r.result };
    };
    // what the server now shows for an app's cover (so "changed" is only said when it really is)
    async function coverOnServer(appId) {
        const r = await supabaseRequest(`community_apps?select=cover&id=eq.${encodeURIComponent(appId)}`, "GET").catch(() => null);
        if (!r || r.statusCode !== 200 || !Array.isArray(r.body) || !r.body[0]) return { unknown: true };
        return { cover: "cover" in r.body[0] ? r.body[0].cover : undefined };
    }

    ipcMain.handle("r2-app-publish", async (event, { name, url, author, description, cover, owner, platform } = {}) => {
        const n = String(name || "").trim().slice(0, 80), u = String(url || "").trim().slice(0, 300);
        if (!n || !/^https:\/\/\S+$/.test(u)) return { success: false, error: "An app needs a name and an https:// link." };
        const c = cover ? cleanCover(cover) : "";
        if (c === null) return { success: false, error: "That picture can't be used. Try a PNG or JPEG." };
        let a = String(author || "").trim().slice(0, 80) || null, d = String(description || "").trim().slice(0, 600) || null;
        const repoPath = github.extractRepoPath(u);
        if (!a && repoPath) a = repoPath.split("/")[0];
        if (!d) d = await github.fetchRepoDescription(u).catch(() => null);
        const r = await sessionRpc("r2_app_publish", { p_name: n, p_url: u, p_author: a, p_description: d, p_cover: c || null, p_owner: String(owner || "").trim().slice(0, 40) || null });
        if (!("result" in r)) return { success: false, ...r };
        if (!(r.result && r.result.success)) return { success: false, error: (r.result && r.result.error) || "It wasn't published." };
        // a web or Android app goes to its own section of Applications
        if (r.result.id != null && (platform === "web" || platform === "android")) await sessionRpc("r2_app_platform_set", { p_app_id: r.result.id, p_platform: platform }).catch(() => null);
        return { success: true, id: r.result.id };
    });
    // what kind of app it is (for your computer, Android, the web): an admin or the app's owner
    ipcMain.handle("r2-app-platform", async (event, { appId, platform } = {}) => {
        if (appId == null || !/^[\w-]{1,64}$/.test(String(appId)) || !["desktop", "web", "android"].includes(platform)) return { success: false, error: "Unknown app." };
        const r = await sessionRpc("r2_app_platform_set", { p_app_id: appId, p_platform: platform });
        if (!("result" in r)) return { success: false, ...r };
        return r.result === true ? { success: true } : { success: false, error: "Only admins (or the app's owner) can change this." };
    });
    ipcMain.handle("r2-app-remove", async (event, { appId } = {}) => {
        if (appId == null || !/^[\w-]{1,64}$/.test(String(appId))) return { success: false, error: "Unknown app." };
        const r = await sessionRpc("r2_app_remove", { p_app_id: appId });
        if (!("result" in r)) return { success: false, ...r };
        return r.result === true ? { success: true } : { success: false, error: "Only admins can remove an app. Sign in again if you are one." };
    });
    // An app's cover: by the login session (an admin, or the app's owner); with username/password
    // (admin.run), the older admin route. Afterwards the server is read again to make sure.
    ipcMain.handle("r2-app-cover", async (event, { appId, cover, username, password } = {}) => {
        if (appId == null || !/^[\w-]{1,64}$/.test(String(appId))) return { success: false, error: "Unknown app." };
        const c = cleanCover(cover);
        if (c === null) return { success: false, error: "That picture can't be used. Try a PNG or JPEG." };
        let ok;
        if (password) {
            const r = await callAdminRpc("r2_app_cover", { p_admin_username: username, p_admin_password: password, p_app_id: appId, p_cover: c || null });
            if (coverMissing(r)) return { success: false, error: "Covers need an update to Riftgate's server first (0012)." };
            if (!r.success) return { success: false, error: "Riftgate's server didn't answer. Try again in a moment." };
            ok = r.result === true;
            if (!ok) return { success: false, error: "Not authorized." };
        } else {
            const r = await sessionRpc("r2_app_cover_set", { p_app_id: appId, p_cover: c || null });
            if (r.needsPassword) {
                // no 0013 yet: the owner's own route from 0012, else the admin password
                const s = currentSession();
                const m = s ? await callAdminRpc("r2_app_cover_mine", { input_username: s.username, input_token: s.token, p_app_id: appId, p_cover: c || null }) : { success: false };
                if (m.success && m.result === true) ok = true;
                else return { success: false, needsPassword: true };
            } else if (!("result" in r)) return { success: false, ...r };
            else if (r.result !== true) return { success: false, error: "Only the app's owner or an admin can change its cover." };
            else ok = true;
        }
        const back = await coverOnServer(appId);
        if (back.unknown) return { success: true };
        if (back.cover === undefined) return { success: false, error: "The cover was saved, but Riftgate's server doesn't let the app read it yet: run the server update 0013 in Supabase." };
        if ((back.cover || "") !== (c || "")) return { success: false, error: "The server didn't keep the new cover. Try again." };
        return { success: true };
    });

    // Public counter, not admin-gated — anyone browsing Applications can bump
    // this just by clicking Visit, same as request-share-access above is a
    // public RPC call with no admin credentials. The RPC itself (see
    // community-apps-visits.sql) only ever adds exactly 1 to exactly one row,
    // so there's no arbitrary-write risk in leaving this open to every client.
    ipcMain.handle("increment-community-app-visit", async (event, appId) => {
        try {
            const result = await supabaseRequest("rpc/increment_community_app_visit", "POST", { p_app_id: appId });
            if (result.statusCode !== 200) return { success: false };
            return { success: true, visitCount: typeof result.body === "number" ? result.body : null };
        } catch (err) {
            console.error("[apps] visit increment failed:", err.message || err);
            return { success: false };
        }
    });

    let r2LastAppSubmitAt = 0;
    ipcMain.handle("r2-app-preview", async (event, rawUrl) => {
        const repoPath = typeof rawUrl === "string" ? github.extractRepoPath(rawUrl.trim()) : null;
        if (!repoPath) return { github: false };
        try {
            const data = await fetchWithRetry(`https://api.github.com/repos/${repoPath}`, 8000, 1);
            // an Electron app's own name (package.json's productName: "Yliop", not the repository's "daybook")
            let product = null;
            try { const pkg = await fetchWithRetry(`https://raw.githubusercontent.com/${repoPath}/HEAD/package.json`, 8000, 1); product = pkg && typeof pkg.productName === "string" ? pkg.productName.trim().slice(0, 80) : null; } catch (e) { /* not a Node app */ }
            return {
                github: true,
                name: product || (data && data.name ? String(data.name) : repoPath.split("/")[1]),
                author: repoPath.split("/")[0],
                description: (data && typeof data.description === "string" && data.description.trim()) || null,
                stars: data && typeof data.stargazers_count === "number" ? data.stargazers_count : null,
                language: (data && data.language) || null,
                homepage: (data && data.homepage) || null
            };
        } catch (err) {
            return { github: true, author: repoPath.split("/")[0], name: repoPath.split("/")[1] };
        }
    });
    ipcMain.handle("r2-submit-app", async (event, { name, url, author, description, contact } = {}) => {
        const clip = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
        const n = clip(name, 80), u = clip(url, 300), a = clip(author, 80), d = clip(description, 600), c = clip(contact, 120);
        if (!n || !u) return { success: false, error: "Your app needs a name and a link." };
        let parsed;
        try { parsed = new URL(u); } catch { return { success: false, error: "That link doesn't look right. Include https://" }; }
        if (parsed.protocol !== "https:") return { success: false, error: "Use an https:// link." };
        if (Date.now() - r2LastAppSubmitAt < 60 * 1000) return { success: false, error: "One moment: wait a minute between submissions." };
        const lines = [
            "[App submission]",
            `Name: ${n}`,
            `Link: ${u}`,
            `Author: ${a || github.extractRepoPath(u)?.split("/")[0] || "not given"}`,
            `Description: ${d || "not given"}`,
            c ? `Contact: ${c}` : null,
            currentSession() ? `Riftgate account: ${currentSession().username} (make it the app's owner, so they can change its cover)` : null,
            "Sent from Riftgate (Applications > Promote your app). Add it under Applications when approved."
        ].filter(Boolean);
        try {
            const result = await supabaseRequest("suggestions", "POST", { username: a || null, suggestion_text: lines.join("\n") });
            if (result.statusCode === 201) { r2LastAppSubmitAt = Date.now(); return { success: true }; }
            return { success: false, error: "The submission didn't go through. Try again in a moment." };
        } catch (err) {
            console.error("[apps] submission failed:", err.message || err);
            return { success: false, error: "Couldn't reach the server. Check your connection and try again." };
        }
    });
}

module.exports = { register };
