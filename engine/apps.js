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

    // An app's cover: an admin (username/password from admin.run), or the app's owner (their login session)
    ipcMain.handle("r2-app-cover", async (event, { appId, cover, username, password } = {}) => {
        if (appId == null || !/^[\w-]{1,64}$/.test(String(appId))) return { success: false, error: "Unknown app." };
        const c = cleanCover(cover);
        if (c === null) return { success: false, error: "That picture can't be used. Try a PNG or JPEG." };
        let r;
        if (password) r = await callAdminRpc("r2_app_cover", { p_admin_username: username, p_admin_password: password, p_app_id: appId, p_cover: c || null });
        else {
            const s = currentSession();
            if (!s) return { success: false, signIn: true, error: "Sign in to change your app's cover." };
            r = await callAdminRpc("r2_app_cover_mine", { input_username: s.username, input_token: s.token, p_app_id: appId, p_cover: c || null });
        }
        if (coverMissing(r)) return { success: false, error: "Covers need an update to Riftgate's server first." };
        if (!r.success) return { success: false, error: "Riftgate's server didn't answer. Try again in a moment." };
        return r.result === true ? { success: true } : { success: false, error: password ? "Not authorized." : "Only the app's owner or an admin can change its cover." };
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
