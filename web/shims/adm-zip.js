// Enough of adm-zip for Riftgate's backups in the browser: reads .zip files
// (stored or deflated entries — what the PC app writes) and writes them
// (stored entries). That is what lets a backup made on the PC be restored on
// the web, and the other way round.
"use strict";
const fs = require("./fs");
const { Buffer } = require("./buffer");

// ---- inflate (RFC 1951), synchronous ----
function inflateRaw(src) {
    let pos = 0, bit = 0, out = new Uint8Array(Math.max(1024, src.length * 4)), op = 0;
    const need = (n) => { if (op + n > out.length) { let len = out.length * 2; while (len < op + n) len *= 2; const o = new Uint8Array(len); o.set(out.subarray(0, op)); out = o; } };
    const bits = (n) => { let v = 0; for (let i = 0; i < n; i++) { if (pos >= src.length) throw new Error("zip: data ends early"); v |= ((src[pos] >> bit) & 1) << i; if (++bit === 8) { bit = 0; pos++; } } return v; };
    function build(lengths) {
        const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(lengths.length);
        for (const l of lengths) count[l]++;
        count[0] = 0;
        for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
        lengths.forEach((l, s) => { if (l) sym[offs[l]++] = s; });
        return { count, sym };
    }
    function decode(t) {
        let code = 0, first = 0, index = 0;
        for (let len = 1; len < 16; len++) { code |= bits(1); const c = t.count[len]; if (code - c < first) return t.sym[index + (code - first)]; index += c; first += c; first <<= 1; code <<= 1; }
        throw new Error("zip: bad code");
    }
    const LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258], LEXT = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
    const DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577], DEXT = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
    let fixedL = null, fixedD = null;
    let last;
    do {
        last = bits(1);
        const type = bits(2);
        if (type === 0) {
            if (bit) { bit = 0; pos++; }
            const len = src[pos] | (src[pos + 1] << 8); pos += 4;
            need(len); out.set(src.subarray(pos, pos + len), op); op += len; pos += len;
            continue;
        }
        let lt, dt;
        if (type === 1) {
            if (!fixedL) { const l = new Array(288); for (let i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8; fixedL = build(l); fixedD = build(new Array(30).fill(5)); }
            lt = fixedL; dt = fixedD;
        } else if (type === 2) {
            const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
            const ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15], cl = new Array(19).fill(0);
            for (let i = 0; i < hclen; i++) cl[ORDER[i]] = bits(3);
            const ct = build(cl), lens = [];
            while (lens.length < hlit + hdist) {
                const s = decode(ct);
                if (s < 16) lens.push(s);
                else if (s === 16) { const p = lens[lens.length - 1]; for (let r = bits(2) + 3; r > 0; r--) lens.push(p); }
                else if (s === 17) { for (let r = bits(3) + 3; r > 0; r--) lens.push(0); }
                else { for (let r = bits(7) + 11; r > 0; r--) lens.push(0); }
            }
            lt = build(lens.slice(0, hlit)); dt = build(lens.slice(hlit));
        } else throw new Error("zip: bad block");
        for (;;) {
            const s = decode(lt);
            if (s < 256) { need(1); out[op++] = s; }
            else if (s === 256) break;
            else {
                const i = s - 257, len = LBASE[i] + bits(LEXT[i]);
                const d = decode(dt), dist = DBASE[d] + bits(DEXT[d]);
                need(len);
                for (let k = 0; k < len; k++, op++) out[op] = out[op - dist];
            }
        }
    } while (!last);
    return Buffer.from(out.subarray(0, op));
}

// ---- crc32 ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

class Entry {
    constructor(name, data, method, comp) { this.entryName = name; this.name = name.split("/").pop(); this.isDirectory = name.endsWith("/"); this._data = data; this._comp = comp; this.header = { method: method || 0, size: data ? data.length : 0 }; }
    getData() {
        if (this._data) return this._data;
        if (this.header.method === 0) this._data = Buffer.from(this._comp);
        else if (this.header.method === 8) this._data = inflateRaw(this._comp);
        else throw new Error("zip: unsupported compression");
        return this._data;
    }
    getDataAsync(cb) { try { cb(this.getData()); } catch (e) { cb(null, e); } }
}

class AdmZip {
    constructor(src) {
        this._entries = [];
        if (src == null) return;
        const buf = typeof src === "string" ? fs.readFileSync(src) : Buffer.from(src);
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        let eocd = -1;
        for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        if (eocd < 0) throw new Error("Invalid or unsupported zip format. No END header found");
        const n = dv.getUint16(eocd + 10, true);
        let p = dv.getUint32(eocd + 16, true);
        const dec = new TextDecoder();
        for (let i = 0; i < n; i++) {
            if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip: bad central directory");
            const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
            const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loc = dv.getUint32(p + 42, true);
            const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
            const lnlen = dv.getUint16(loc + 26, true), lxlen = dv.getUint16(loc + 28, true);
            const start = loc + 30 + lnlen + lxlen;
            this._entries.push(new Entry(name, null, method, buf.subarray(start, start + csize)));
            p += 46 + nlen + xlen + clen;
        }
    }
    getEntries() { return this._entries.slice(); }
    getEntry(name) { return this._entries.find((e) => e.entryName === name) || null; }
    readFile(e) { const en = typeof e === "string" ? this.getEntry(e) : e; return en ? en.getData() : null; }
    readAsText(e, enc) { const d = this.readFile(e); return d ? d.toString(enc || "utf8") : ""; }
    addFile(name, data) { this._entries = this._entries.filter((e) => e.entryName !== name); this._entries.push(new Entry(name, Buffer.from(data || []), 0)); }
    deleteFile(name) { this._entries = this._entries.filter((e) => e.entryName !== name); }
    toBuffer() {
        const enc = new TextEncoder(), parts = [], central = [];
        let off = 0;
        const d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
        for (const e of this._entries) {
            const name = enc.encode(e.entryName), data = e.getData(), crc = crc32(data);
            const lh = new DataView(new ArrayBuffer(30));
            lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
            lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
            parts.push(new Uint8Array(lh.buffer), name, data);
            const ch = new DataView(new ArrayBuffer(46));
            ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
            ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
            central.push(new Uint8Array(ch.buffer), name);
            off += 30 + name.length + data.length;
        }
        const csize = central.reduce((n, c) => n + c.length, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, this._entries.length, true); end.setUint16(10, this._entries.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
        return Buffer.concat([...parts, ...central, new Uint8Array(end.buffer)].map((x) => Buffer.from(x)));
    }
    writeZip(target, cb) { fs.writeFileSync(target, this.toBuffer()); if (cb) cb(null); }
    writeZipPromise(target) { return new Promise((r, j) => { try { this.writeZip(target); r(true); } catch (e) { j(e); } }); }
    extractAllTo() { throw new Error("Not available on the web"); }
}
AdmZip.__inflateRaw = inflateRaw;
AdmZip.__crc32 = crc32;
module.exports = AdmZip;
