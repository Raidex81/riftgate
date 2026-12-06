// http: requests behave like https (web/shims/https.js); the local page server
// main.js starts is not needed on the web (GitHub Pages serves the page), so
// createServer only pretends to listen, on a fixed port the web bridge knows.
"use strict";
const https = require("./https");
const EventEmitter = require("./events");
const PORT = 41414;
function createServer() {
    const s = new EventEmitter();
    s.listen = (...a) => { const cb = a.find((x) => typeof x === "function"); setTimeout(() => { s.listening = true; s.emit("listening"); if (cb) cb(); }); return s; };
    s.address = () => ({ port: PORT, address: "127.0.0.1", family: "IPv4" });
    s.close = (cb) => { if (cb) setTimeout(cb); return s; };
    s.unref = s.ref = () => s;
    s.setTimeout = () => s;
    return s;
}
module.exports = Object.assign({}, https, { createServer, PORT });
