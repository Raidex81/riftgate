// AsyncLocalStorage: the engine uses it only to note, per call, which outside
// source failed (for the "showing a saved copy" hint). In the browser the store
// is kept for the synchronous part of a call, which is good enough for a hint.
"use strict";
class AsyncLocalStorage {
    constructor() { this._s = undefined; }
    getStore() { return this._s; }
    run(store, fn, ...a) { const prev = this._s; this._s = store; try { const r = fn(...a); if (r && typeof r.then === "function") { return r.finally(() => { if (this._s === store) this._s = prev; }); } this._s = prev; return r; } catch (e) { this._s = prev; throw e; } }
    enterWith(s) { this._s = s; }
    exit(fn, ...a) { const prev = this._s; this._s = undefined; try { return fn(...a); } finally { this._s = prev; } }
    disable() { this._s = undefined; }
}
module.exports = { AsyncLocalStorage, AsyncResource: class { runInAsyncScope(fn, t, ...a) { return fn.apply(t, a); } } };
