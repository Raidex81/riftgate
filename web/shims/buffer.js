// A small Buffer for the browser: the subset of Node's Buffer the engine uses
// (from / alloc / concat / byteLength / isBuffer / toString in utf8, base64,
// hex and latin1). Built on Uint8Array, like Node's.
"use strict";
const enc = new TextEncoder(), dec = new TextDecoder();

function b64encode(u8) {
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
}
function b64decode(str) {
    const s = atob(String(str).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, ""));
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
}

class Buffer extends Uint8Array {
    static from(v, encoding) {
        if (v instanceof ArrayBuffer) return new Buffer(v);
        if (ArrayBuffer.isView(v)) { const b = new Buffer(v.byteLength); b.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); return b; }
        if (Array.isArray(v)) { const b = new Buffer(v.length); b.set(v); return b; }
        if (v && v.type === "Buffer" && Array.isArray(v.data)) return Buffer.from(v.data);
        const s = String(v);
        let u8;
        switch ((encoding || "utf8").toLowerCase()) {
            case "base64": case "base64url": u8 = b64decode(s); break;
            case "hex": u8 = new Uint8Array((s.match(/../g) || []).map((x) => parseInt(x, 16))); break;
            case "latin1": case "binary": case "ascii": u8 = new Uint8Array([...s].map((c) => c.charCodeAt(0) & 255)); break;
            default: u8 = enc.encode(s);
        }
        const b = new Buffer(u8.length); b.set(u8); return b;
    }
    static alloc(n, fill) { const b = new Buffer(n); if (fill) b.fill(typeof fill === "number" ? fill : String(fill).charCodeAt(0)); return b; }
    static allocUnsafe(n) { return new Buffer(n); }
    static isBuffer(v) { return v instanceof Buffer; }
    static byteLength(v, encoding) { return typeof v === "string" ? Buffer.from(v, encoding).length : (v.byteLength || 0); }
    static concat(list, total) {
        total = total == null ? list.reduce((n, b) => n + b.length, 0) : total;
        const out = new Buffer(total); let o = 0;
        for (const b of list) { out.set(b.length + o > total ? b.subarray(0, total - o) : b, o); o += b.length; if (o >= total) break; }
        return out;
    }
    toString(encoding, start, end) {
        const u8 = (start != null || end != null) ? this.subarray(start || 0, end == null ? this.length : end) : this;
        switch ((encoding || "utf8").toLowerCase()) {
            case "base64": return b64encode(u8);
            case "base64url": return b64encode(u8).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
            case "hex": return Array.from(u8, (x) => x.toString(16).padStart(2, "0")).join("");
            case "latin1": case "binary": case "ascii": { let s = ""; for (const x of u8) s += String.fromCharCode(x); return s; }
            default: return dec.decode(u8);
        }
    }
    toJSON() { return { type: "Buffer", data: Array.from(this) }; }
    equals(o) { if (!o || o.length !== this.length) return false; for (let i = 0; i < this.length; i++) if (this[i] !== o[i]) return false; return true; }
    slice(a, b) { return this.subarray(a, b); }
    subarray(a, b) { const s = super.subarray(a, b); return new Buffer(s.buffer, s.byteOffset, s.length); }
    write(str, offset = 0) { const u = enc.encode(str); this.set(u.subarray(0, this.length - offset), offset); return Math.min(u.length, this.length - offset); }
    readUInt32LE(o = 0) { return new DataView(this.buffer, this.byteOffset).getUint32(o, true); }
    readUInt16LE(o = 0) { return new DataView(this.buffer, this.byteOffset).getUint16(o, true); }
    readUInt32BE(o = 0) { return new DataView(this.buffer, this.byteOffset).getUint32(o, false); }
}
module.exports = { Buffer };
