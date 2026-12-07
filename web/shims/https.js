// Node's https.request / https.get for the browser engine, on top of fetch().
// Websites don't let a page read other sites (CORS), so outside requests go
// through Riftgate's own proxy (the web-proxy Edge Function, which only talks
// to the sources the app already uses); Riftgate's own Supabase is called
// directly. The response arrives as one chunk, like a small Node response.
"use strict";
const EventEmitter = require("./events");
const { Buffer } = require("./buffer");

const cfg = () => (globalThis.__RG_WEB || {});
const SUPA = /^https:\/\/[a-z0-9]+\.supabase\.co\/(rest|auth|storage)\/v1\//;
// headers the browser won't let a page set (or that make no sense here)
const FORBIDDEN = /^(host|connection|content-length|accept-encoding|user-agent|cookie|origin|referer|keep-alive|transfer-encoding)$/i;

function toUrl(a, b) {
    if (typeof a === "string" || a instanceof URL) return { url: String(a), opts: (typeof b === "object" && b) || {} };
    const o = a || {};
    const proto = o.protocol || "https:";
    const host = o.hostname || o.host || "localhost";
    const port = o.port ? ":" + o.port : "";
    return { url: `${proto}//${host}${port}${o.path || "/"}`, opts: o };
}

class IncomingMessage extends EventEmitter {
    constructor(status, headers, body, url) {
        super();
        this.statusCode = status; this.statusMessage = ""; this.headers = headers; this.url = url;
        this._body = body; this._enc = null; this.complete = false; this.readable = true;
    }
    setEncoding(e) { this._enc = e; return this; }
    resume() { return this; }
    pause() { return this; }
    destroy() { this.readable = false; return this; }
    pipe(dest) { this.on("data", (c) => dest.write(c)); this.on("end", () => dest.end && dest.end()); return dest; }
    _start() {
        setTimeout(() => {
            if (this._body.length) this.emit("data", this._enc ? this._body.toString(this._enc) : this._body);
            this.complete = true; this.readable = false;
            this.emit("end"); this.emit("close");
        });
    }
}

// Requests to outside sources are gathered for a few milliseconds and sent to
// the proxy together (up to 40 per call); its answer streams back one line per
// request as each one finishes. Behind a network proxy that allows the browser
// only a few connections at a time, 50 requests then cost one wait, not fifty.
const batch = (() => {
    let queue = [], timer = null;
    const MAX = 40, WAIT = 12;
    function add(item, signal) {
        return new Promise((resolve, reject) => {
            const entry = { item, resolve, reject };
            if (signal) signal.addEventListener("abort", () => { entry.done = true; reject(Object.assign(new Error("aborted"), { name: "AbortError" })); }, { once: true });
            queue.push(entry);
            if (queue.length >= MAX) flush();
            else if (!timer) timer = setTimeout(flush, WAIT);
        });
    }
    function flush() {
        clearTimeout(timer); timer = null;
        const list = queue.splice(0, MAX).filter((e) => !e.done);
        if (queue.length) timer = setTimeout(flush, 0);
        if (list.length) send(list);
    }
    async function send(list) {
        const left = new Set(list.map((_, i) => i));
        try {
            const r = await fetch(cfg().proxy + "?batch=1", {
                method: "POST",
                headers: { "content-type": "application/json", apikey: cfg().anon, Authorization: "Bearer " + cfg().anon },
                body: JSON.stringify({ reqs: list.map((e) => e.item) })
            });
            if (!r.ok || !r.body) throw new Error("proxy " + r.status);
            const reader = r.body.getReader(), dec = new TextDecoder();
            let rest = "";
            for (;;) {
                const { value, done } = await reader.read();
                if (value) rest += dec.decode(value, { stream: true });
                let nl;
                while ((nl = rest.indexOf("\n")) >= 0) {
                    const line = rest.slice(0, nl); rest = rest.slice(nl + 1);
                    if (!line.trim()) continue;
                    try { const a = JSON.parse(line); const e = list[a.i]; if (e && left.delete(a.i)) e.resolve(a); } catch (x) { /* a broken line: that request fails below */ }
                }
                if (done) break;
            }
        } catch (e) { /* whatever didn't come back fails below */ }
        for (const i of left) list[i].resolve({ s: 504, h: {}, b: "" });
    }
    return { add };
})();

class ClientRequest extends EventEmitter {
    constructor(url, opts, cb) {
        super();
        this.url = url; this.method = (opts.method || "GET").toUpperCase(); this.headers = Object.assign({}, opts.headers);
        this._chunks = []; this._done = false; this._ctl = new AbortController(); this._timer = null;
        if (cb) this.once("response", cb);
    }
    setHeader(k, v) { this.headers[k] = v; }
    getHeader(k) { return this.headers[k]; }
    removeHeader(k) { delete this.headers[k]; }
    write(c) { this._chunks.push(typeof c === "string" ? Buffer.from(c) : Buffer.from(c)); return true; }
    setTimeout(ms, cb) { clearTimeout(this._timer); if (cb) this.once("timeout", cb); this._timer = setTimeout(() => this.emit("timeout"), ms); return this; }
    setNoDelay() {} setSocketKeepAlive() {}
    abort() { this.destroy(); }
    destroy(e) {
        if (this._done) return this;
        this._done = true; clearTimeout(this._timer); this._ctl.abort();
        this.destroyed = true;
        if (e) setTimeout(() => this.emit("error", e));
        setTimeout(() => this.emit("close"));
        return this;
    }
    end(c, enc, cb) {
        if (typeof c === "function") { cb = c; c = null; }
        if (c) this.write(c);
        if (cb) setTimeout(cb);
        this._send();
        return this;
    }
    async _send() {
        const headers = {};
        for (const [k, v] of Object.entries(this.headers)) if (v != null && !FORBIDDEN.test(k)) headers[k] = Array.isArray(v) ? v.join(", ") : String(v);
        const body = this._chunks.length && !/^(GET|HEAD)$/.test(this.method) ? Buffer.concat(this._chunks) : undefined;
        try {
            let status, h, buf;
            if (SUPA.test(this.url)) {
                // Riftgate's own Supabase answers the browser directly
                const r = await fetch(this.url, { method: this.method, headers, body, signal: this._ctl.signal, redirect: "follow" });
                if (this._done) return;
                h = {}; r.headers.forEach((v, k) => { h[k] = v; });
                status = r.status; buf = Buffer.from(await r.arrayBuffer());
            } else {
                // everything else travels through the proxy, many requests together (see batch below)
                const ua = this.headers["User-Agent"] || this.headers["user-agent"];
                const nat = globalThis.__RG_NATIVE;
                const a = nat ? await nat.call({ t: "http", u: this.url, m: this.method, h: Object.assign({}, headers, ua ? { "user-agent": String(ua) } : {}), b: body ? body.toString("base64") : undefined })
                    : await batch.add({ u: this.url, m: this.method, h: Object.assign({}, headers, ua ? { "user-agent": String(ua) } : {}), b: body ? body.toString("base64") : undefined }, this._ctl.signal);
                if (this._done) return;
                if (a.r) { this.destroy(Object.assign(new Error("The web version can't reach " + new URL(this.url).host), { code: "ENOTFOUND" })); return; }
                status = a.s; h = a.h || {}; buf = Buffer.from(a.b || "", "base64");
            }
            if (this._done) return;
            this._done = true; clearTimeout(this._timer);
            const res = new IncomingMessage(status, h, buf, this.url);
            this.emit("response", res);
            res._start();
        } catch (e) {
            if (this._done) return;
            this.destroy(Object.assign(new Error(e && e.name === "AbortError" ? "Request aborted" : "getaddrinfo ENOTFOUND " + (() => { try { return new URL(this.url).host; } catch (x) { return ""; } })()), { code: e && e.name === "AbortError" ? "ECONNRESET" : "ENOTFOUND" }));
        }
    }
}

function request(a, b, c) {
    const cb = typeof b === "function" ? b : c;
    const { url, opts } = toUrl(a, typeof b === "function" ? null : b);
    const merged = Object.assign({}, typeof a === "object" && !(a instanceof URL) ? a : {}, opts);
    return new ClientRequest(url, merged, cb);
}
function get(a, b, c) { const r = request(a, b, c); r.end(); return r; }
class Agent { constructor() {} destroy() {} }
module.exports = { request, get, Agent, globalAgent: new Agent(), IncomingMessage, ClientRequest, STATUS_CODES: {} };
