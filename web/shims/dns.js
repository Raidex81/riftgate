// The browser resolves names itself; the engine's "is this a private address"
// check (for links the user adds) gets a public answer so it can go on.
"use strict";
function lookup(host, opts, cb) { if (typeof opts === "function") { cb = opts; opts = {}; } setTimeout(() => (opts && opts.all ? cb(null, [{ address: "93.184.216.34", family: 4 }]) : cb(null, "93.184.216.34", 4))); }
module.exports = { lookup, promises: { lookup: (h, o) => new Promise((r) => lookup(h, o || {}, (e, a, f) => r(o && o.all ? a : { address: a, family: f }))) } };
