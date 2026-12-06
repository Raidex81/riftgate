// No programs can be started from a web page.
"use strict";
const EventEmitter = require("./events");
const NOPE = () => Object.assign(new Error("Starting programs only works in the Riftgate app on your computer."), { code: "ENOSYS" });
function fakeChild() { const c = new EventEmitter(); c.pid = 0; c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.stdin = { write() {}, end() {} }; c.kill = () => false; c.unref = () => c; c.ref = () => c; setTimeout(() => { c.emit("error", NOPE()); c.emit("exit", 1); c.emit("close", 1); }); return c; }
module.exports = {
    execFile: (...a) => { const cb = a.find((x) => typeof x === "function"); if (cb) setTimeout(() => cb(NOPE(), "", "")); return fakeChild(); },
    exec: (...a) => { const cb = a.find((x) => typeof x === "function"); if (cb) setTimeout(() => cb(NOPE(), "", "")); return fakeChild(); },
    spawn: () => fakeChild(), fork: () => fakeChild(),
    execSync: () => { throw NOPE(); }, execFileSync: () => { throw NOPE(); }, spawnSync: () => ({ status: 1, stdout: "", stderr: "", error: NOPE() })
};
