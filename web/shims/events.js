"use strict";
class EventEmitter {
    constructor() { this._ev = Object.create(null); }
    on(n, f) { (this._ev[n] || (this._ev[n] = [])).push(f); return this; }
    addListener(n, f) { return this.on(n, f); }
    prependListener(n, f) { (this._ev[n] || (this._ev[n] = [])).unshift(f); return this; }
    once(n, f) { const w = (...a) => { this.off(n, w); f.apply(this, a); }; w._orig = f; return this.on(n, w); }
    off(n, f) { const l = this._ev[n]; if (l) this._ev[n] = l.filter((x) => x !== f && x._orig !== f); return this; }
    removeListener(n, f) { return this.off(n, f); }
    removeAllListeners(n) { if (n) delete this._ev[n]; else this._ev = Object.create(null); return this; }
    emit(n, ...a) {
        const l = this._ev[n];
        if (!l || !l.length) { if (n === "error") { const e = a[0]; console.warn("[web] unhandled error event", e); } return false; }
        for (const f of l.slice()) { try { f.apply(this, a); } catch (e) { console.error(e); } }
        return true;
    }
    listenerCount(n) { return (this._ev[n] || []).length; }
    listeners(n) { return (this._ev[n] || []).slice(); }
    setMaxListeners() { return this; }
}
EventEmitter.EventEmitter = EventEmitter;
EventEmitter.once = (em, n) => new Promise((r) => em.once(n, (...a) => r(a)));
module.exports = EventEmitter;
