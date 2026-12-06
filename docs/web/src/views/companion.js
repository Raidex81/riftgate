// Riftgate — a game's companion that's an app of its own: with Dune: Awakening in
// your Library, this page opens the Dune Companion, or offers to download it.

import { h, icon, clear } from "../app/dom.js";
import { call, openExternal } from "../app/api.js";

export default {
    async render(root) {
        root.classList.add("cp");
        const box = h("section.cp-card");
        root.append(h("div.view-head", null, h("div", null, h("h1", null, "Dune: Awakening"),
            h("p.muted", null, "Builds, weapons and armour with every Mk level and the best augments, where each piece drops, dungeons and their bosses, and the best skills."))), box);
        async function paint() {
            const s = await call("r2-companion-status", "dune").catch(() => ({ installed: false }));
            const download = (s && s.download) || "https://github.com/Raidex81/dune-companion/releases/latest";
            clear(box).append(
                h("img.cp-icon", { src: "assets/dune-companion.png", alt: "" }),
                h("div.cp-text", null,
                    h("h2", null, "The Dune Companion is its own app now"),
                    h("p", null, s && s.installed
                        ? "It's on this PC. Open it from here whenever you like: it keeps your builds, and it updates itself."
                        : "Download it once (Windows or Mac): it brings over the builds you made here, and it updates itself."),
                    h("div.cp-btns", null,
                        s && s.installed
                            ? h("button.btn.primary.lg", { type: "button", onclick: () => call("r2-companion-open", "dune") }, icon("play"), "Open the Companion")
                            : h("button.btn.primary.lg", { type: "button", onclick: () => openExternal(download) }, icon("download"), "Download the Companion"),
                        h("button.btn.ghost", { type: "button", onclick: paint }, icon("refresh"), "Check again"))));
        }
        paint();
        // back from installing it: the button turns into Open
        const onFocus = () => { if (root.isConnected) paint(); };
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }
};
