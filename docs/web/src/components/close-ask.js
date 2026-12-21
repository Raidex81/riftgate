// Riftgate — closing the window while "Run in the background" is on. The
// engine asks here (main.js askHowToClose) instead of with a Windows dialog:
// no system sound, Riftgate's own look. Keep in the background (Enter) or
// close completely; Esc, Cancel or a click outside keeps Riftgate open.
// The answer goes back as "r2-close-choice"; "shown" first, so the engine
// knows the question is on screen (if it isn't, it asks the Windows way).

import { h, icon } from "../app/dom.js";
import { on, send } from "../app/api.js";

let open = null;

export function listenForCloseAsk() {
    on("r2-close-ask", () => {
        send("r2-close-choice", "shown");
        if (open) { open.focus(); return; }
        ask();
    });
}

function ask() {
    const choice = (id, ico, title, hint, cls = "") => h(`button.close-ask-choice${cls}`, { type: "button", dataset: { c: id }, onclick: () => answer(id) },
        h("span.close-ask-ico", null, icon(ico)),
        h("span.close-ask-txt", null, h("b", null, title), h("small", null, hint)));
    const stay = choice("background", "tray", "Keep in the background", "Riftgate waits in the tray. Free games, alerts and updates keep coming.", ".main");
    const quit = choice("quit", "power", "Close completely", "Riftgate stops until you open it again.");
    const cancel = h("button.close-ask-cancel", { type: "button", onclick: () => answer("cancel") }, "Cancel", h("kbd", null, "Esc"));
    const box = h("div.close-ask-box", null,
        h("div.close-ask-glyph", { "aria-hidden": "true" }, h("i"), icon("rift")),
        h("h2", { id: "closeAskTitle" }, "Close Riftgate?"),
        h("p.close-ask-sub", null, "Keep it running quietly, or close it for now."),
        h("div.close-ask-choices", null, stay, quit),
        cancel);
    const wrap = h("div.close-ask", { role: "dialog", "aria-modal": "true", "aria-labelledby": "closeAskTitle",
        onclick: (e) => { if (e.target === wrap) answer("cancel"); } }, box);
    const buttons = [stay, quit, cancel];

    const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); answer("cancel"); return; }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault(); e.stopPropagation();
            (document.activeElement === quit ? stay : quit).focus();
            return;
        }
        if (e.key === "Tab") { // keep the focus inside the question
            e.preventDefault(); e.stopPropagation();
            const i = buttons.indexOf(document.activeElement);
            buttons[(i + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus();
        }
    };
    let done = false;
    function answer(id) {
        if (done) return;
        done = true;
        document.removeEventListener("keydown", onKey, true);
        open = null;
        if (id === "cancel") { // a short fade back into the app
            wrap.classList.add("leaving");
            setTimeout(() => wrap.remove(), 160);
        } else {
            wrap.remove(); // gone before the window hides or the farewell starts
        }
        send("r2-close-choice", id);
    }

    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(wrap);
    open = { focus: () => stay.focus() };
    stay.focus();
}
