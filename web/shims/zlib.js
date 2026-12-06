// Only what the web engine meets: gzip data it keeps for itself is kept as is,
// and the proxy already hands responses back unpacked.
"use strict";
const { Buffer } = require("./buffer");
const EventEmitter = require("./events");
const isGz = (b) => b && b[0] === 0x1f && b[1] === 0x8b;
function passthrough() { const s = new EventEmitter(); s.write = (c) => { s.emit("data", c); return true; }; s.end = (c) => { if (c) s.write(c); s.emit("end"); s.emit("finish"); }; s.pipe = (d) => { s.on("data", (c) => d.write(c)); s.on("end", () => d.end && d.end()); return d; }; s.on("pipe", () => {}); return s; }
module.exports = {
    gzipSync: (b) => Buffer.from(b), deflateSync: (b) => Buffer.from(b),
    gunzipSync: (b) => { if (isGz(b)) throw new Error("This compressed file can't be opened in the web version."); return Buffer.from(b); },
    inflateSync: (b) => Buffer.from(b), inflateRawSync: (b) => Buffer.from(b), unzipSync: (b) => Buffer.from(b),
    createGunzip: passthrough, createGzip: passthrough, createInflate: passthrough, createDeflate: passthrough, createUnzip: passthrough,
    constants: {}
};
