// Riftgate — the rift. A procedural portal drawn on canvas: a faceted gem,
// a turning ring of rune ticks, forked lightning that strikes, flickers and
// fades out in an afterglow,
// and drifting shards. Colours come from the theme tokens, so it follows the
// accent the user picks. Pauses off-screen / when the window is hidden; with
// reduced motion it paints one still frame.

const TAU = Math.PI * 2;
// On a phone (the Android app, or Riftgate on the web in a phone's browser) the effects run
// lighter: fewer frames and pixels, so taps and scrolling never wait behind them.
const LITE = typeof window !== "undefined" && !!(window.riftgate && window.riftgate.web) && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

// Theme colours as #rrggbb, whatever form the theme wrote them in
// (hex, rgb(), or a color-mix() like custom themes use)
let probe = null;
function toHex(v) {
    if (/^#[\da-f]{6}$/i.test(v)) return v;
    if (/^#[\da-f]{3}$/i.test(v)) return "#" + v.slice(1).split("").map((c) => c + c).join("");
    if (!probe) { probe = document.createElement("i"); probe.style.display = "none"; document.documentElement.appendChild(probe); }
    probe.style.color = ""; probe.style.color = v;
    const c = getComputedStyle(probe).color;
    let m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(c);
    let rgb = m ? [m[1], m[2], m[3]].map(Number) : null;
    if (!rgb) { m = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(c); if (m) rgb = [m[1], m[2], m[3]].map((x) => Number(x) * 255); }
    if (!rgb) return null;
    return "#" + rgb.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");
}
function cssColor(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return (v && toHex(v)) || fallback;
}
// Riftgate's logo, shared by every rift on screen
const logo = new Image();
logo.src = new URL("../../assets/riftgate-gem-mark.png", import.meta.url).href;
let filterCache = { at: 0, v: "none" };
function logoFilter() {
    const now = performance.now();
    if (now - filterCache.at > 600) filterCache = { at: now, v: getComputedStyle(document.documentElement).getPropertyValue("--logo-filter").trim() || "none" };
    return filterCache.v;
}

// Alien glyphs for the rune ring: each is a few strokes joining points on a
// small 3×4 grid, sometimes with a ring, an arc or a dot. Made once.
const GLYPHS = (() => {
    let seed = 9071;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const P = (c, r) => [(c - 1) * .55, (r - 1.5) * .5];
    const out = [];
    for (let i = 0; i < 28; i++) {
        const g = [];
        if (rnd() < .55) g.push([P(1, 0), P(1, 3)]); // a spine
        const strokes = 2 + Math.floor(rnd() * 3);
        for (let k = 0; k < strokes; k++) {
            const pts = [];
            const n = 2 + Math.floor(rnd() * 2);
            for (let j = 0; j < n; j++) pts.push(P(Math.floor(rnd() * 3), Math.floor(rnd() * 4)));
            g.push(pts);
        }
        const extra = rnd();
        if (extra < .25) g.push({ arc: [0, -.55 + rnd() * .3, .32, 0, Math.PI * 2] });
        else if (extra < .5) g.push({ arc: [0, rnd() * .4, .38, Math.PI * (rnd() < .5 ? 0 : 1), Math.PI * (rnd() < .5 ? 1 : 2)] });
        if (rnd() < .45) g.push({ dot: P(Math.floor(rnd() * 3), rnd() < .5 ? 0 : 3) });
        out.push(g);
    }
    return out;
})();

// A second, bigger script for the outer ring: circular runes, each a ring
// holding dots, a chord or a smaller ring, with a stem reaching out.
const RUNES = (() => {
    let seed = 52211;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const out = [];
    for (let i = 0; i < 20; i++) {
        const g = [{ arc: [0, 0, .62, 0, Math.PI * 2] }];
        const f = rnd();
        if (f < .3) g.push({ arc: [0, .12, .26, 0, Math.PI * 2] });
        else if (f < .6) { const a0 = rnd() * Math.PI; g.push([[Math.cos(a0) * .62, Math.sin(a0) * .62], [Math.cos(a0 + Math.PI * .8) * .62, Math.sin(a0 + Math.PI * .8) * .62]]); }
        else g.push({ arc: [0, .62, .4, Math.PI, Math.PI * 2] });
        const dots = Math.floor(rnd() * 4);
        for (let k = 0; k < dots; k++) { const a1 = -Math.PI / 2 + (k - (dots - 1) / 2) * .55; g.push({ dot: [Math.cos(a1) * .38, Math.sin(a1) * .38] }); }
        if (rnd() < .6) g.push([[0, -.62], [0, -.86]]);
        if (rnd() < .4) g.push([[-.25, .8], [.25, .8]]);
        out.push(g);
    }
    return out;
})();

function rgba(hex, a) {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
    if (!m) return `rgba(139,61,255,${a})`;
    return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}

// A golden strike's colours
const GOLD = { a: "#ffae00", b: "#ff6a00", soft: "#ffe39a", core: "#fffbe8" };

export class Rift {
    // opts: { portal: the ring is left open (hero.js shows the next world through it) and the gem
    //         is set small into the ring, at its foot; onLayout(): called when it moves or resizes,
    //         cx: 0..1 horizontal centre, cy, scale, intensity, still: never draws by itself (the opening's helper) }
    constructor(canvas, opts = {}) {
        this.c = canvas;
        this.ctx = canvas.getContext("2d");
        this.o = { cx: .74, cy: .5, scale: 1, intensity: 1, ...opts };
        this.bolts = [];
        this.shards = Array.from({ length: LITE ? 12 : 26 }, () => this.newShard(true));
        this.t = 0;
        this.running = false;
        this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
        this.resize = this.resize.bind(this);
        this.frame = this.frame.bind(this);
        this.ro = new ResizeObserver(this.resize);
        this.ro.observe(canvas);
        this.io = new IntersectionObserver(([e]) => { e.isIntersecting ? this.start() : this.stop(); });
        this.io.observe(canvas);
        this.onVis = () => (document.hidden ? this.stop() : this.start());
        document.addEventListener("visibilitychange", this.onVis);
        this.readColours();
        this.resize();
    }

    readColours() {
        // core: the lightning's white-hot centre (a season may tint it, see season.js)
        this.col = { a: cssColor("--amethyst", "#8b3dff"), b: cssColor("--rift-pink", "#e03cff"), soft: cssColor("--amethyst-soft", "#b98cff"), core: cssColor("--bolt-core", "#ffffff") };
    }

    resize() {
        const dpr = LITE ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
        const r = this.c.getBoundingClientRect();
        this.w = Math.max(1, r.width); this.hgt = Math.max(1, r.height);
        this.c.width = Math.round(this.w * dpr); this.c.height = Math.round(this.hgt * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        // on a wide screen the banner bleeds past the page: the portal keeps its
        // place beside the words, inside the page's own width (--bleed each side)
        const bleed = parseFloat(getComputedStyle(this.c).getPropertyValue("--bleed")) || 0;
        const inner = Math.max(1, this.w - 2 * bleed);
        this.cxPx = bleed + inner * this.o.cx;
        this.R = Math.min(this.hgt * .32, inner * (this.o.fit || .19)) * this.o.scale;
        // where the gem sits: the middle, or (portal) the foot of the ring
        this.gemY = this.o.portal ? this.R * 1.32 : 0;
        this.gemK = this.o.portal ? .4 : 1;
        if (this.o.onLayout) this.o.onLayout(this);
        // (not while it waits under the opening: it moves as soon as the rift opens)
        if ((this.reduced || !this.running) && !this.o.still && !this.underIntro()) this.draw(0);
    }

    // the opening is still covering the app (see intro.js)
    underIntro() { return !window.__riftOpen && !!document.getElementById("intro"); }

    start() {
        if (this.running || this.reduced || document.hidden) return;
        // under the opening, stay still until it opens onto the app (see intro.js)
        if (this.underIntro()) {
            if (!this.waitingForIntro) {
                this.waitingForIntro = true;
                window.addEventListener("r2-intro-opening", () => { this.waitingForIntro = false; this.start(); }, { once: true });
            }
            return;
        }
        this.running = true; this.last = performance.now();
        requestAnimationFrame(this.frame);
    }
    stop() { this.running = false; }
    // A strike on demand (clicking the gem): a main bolt and a fork beside it,
    // and the portal flares. Returns false when the gem wasn't hit.
    hitGem(x, y) { const cx = this.cxPx ?? this.w * this.o.cx, cy = this.hgt * this.o.cy + (this.gemY || 0); return Math.hypot(x - cx, y - cy) <= this.R * .95 * (this.gemK || 1); }
    // Inside the ring (the open portal), but not on the gem
    hitPortal(x, y) { return Math.hypot(x - this.cxPx, y - this.hgt * this.o.cy) <= this.R * 1.12 && !this.hitGem(x, y); }
    // golden: a rare golden strike (a secret, see secrets.js)
    strikeNow({ golden = false } = {}) {
        const first = this.bolt(), second = this.bolt(first.ang + Math.PI * (.6 + Math.random() * .8));
        if (golden) first.golden = second.golden = true;
        this.bolts.push(first, second);
        if (!this.running) this.draw(0.016);
    }
    destroy() { this.stop(); this.ro.disconnect(); this.io.disconnect(); document.removeEventListener("visibilitychange", this.onVis); }

    frame(now) {
        if (!this.running) return;
        // a phone: 20 frames a second is plenty for a glow and drifting shards
        if (LITE && now - this.last < 48) { requestAnimationFrame(this.frame); return; }
        if (now - (this._colAt || 0) > 1000) { this._colAt = now; this.readColours(); }
        const dt = Math.min(50, now - this.last); this.last = now;
        this.t += dt / 1000;
        this.draw(dt);
        requestAnimationFrame(this.frame);
    }

    // The ring and its glyphs, drawn once per size and colour (shadows are slow)
    // The rune rings: three solid lines in the theme colour framing two bands of
    // glyphs (the inner script, and a bigger outer one that turns a bit faster).
    // Everything is drawn once per size and colour; shadows are slow.
    ringSprites(R, a, soft) {
        const key = `${Math.round(R)}|${a}|${soft}`;
        if (this._ring && this._ring.key === key) return this._ring;
        const dpr = LITE ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
        const rim = Math.max(Math.min(3, R * .07), R * .034);
        const L = { inner: R * 1.12, mid: R * 1.3, outer: R * 1.53 };
        const canvasOf = (half) => {
            const c = document.createElement("canvas"); c.width = c.height = Math.ceil(half * 2 * dpr);
            const x = c.getContext("2d"); x.setTransform(dpr, 0, 0, dpr, half * dpr, half * dpr);
            return [c, x];
        };
        const stroke = (ctx, g, gs, colour, alpha, blur, width) => {
            ctx.strokeStyle = rgba(colour, alpha); ctx.fillStyle = ctx.strokeStyle;
            ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round";
            ctx.shadowColor = rgba(a, .9); ctx.shadowBlur = blur;
            ctx.beginPath();
            g.forEach((st) => {
                if (st.dot) { ctx.moveTo(st.dot[0] * gs + gs * .09, st.dot[1] * gs); ctx.arc(st.dot[0] * gs, st.dot[1] * gs, gs * .09, 0, TAU); }
                else if (st.arc) { const [cx, cy, r0, a0, a1] = st.arc; ctx.moveTo(cx * gs + Math.cos(a0) * r0 * gs, cy * gs + Math.sin(a0) * r0 * gs); ctx.arc(cx * gs, cy * gs, r0 * gs, a0, a1); }
                else { ctx.moveTo(st[0][0] * gs, st[0][1] * gs); st.slice(1).forEach(([px, py]) => ctx.lineTo(px * gs, py * gs)); }
            });
            ctx.stroke();
        };
        // the three lines (and a faint fill in each band), not rotating
        const lh = Math.ceil(L.outer + rim * 2 + 14);
        const [lines, x] = canvasOf(lh);
        x.strokeStyle = rgba(a, .09); x.lineWidth = L.mid - L.inner;
        x.beginPath(); x.arc(0, 0, (L.inner + L.mid) / 2, 0, TAU); x.stroke();
        x.strokeStyle = rgba(a, .06); x.lineWidth = L.outer - L.mid;
        x.beginPath(); x.arc(0, 0, (L.mid + L.outer) / 2, 0, TAU); x.stroke();
        x.shadowColor = rgba(a, .85); x.shadowBlur = 10;
        x.strokeStyle = rgba(a, .8); x.lineWidth = rim;
        [L.inner, L.mid, L.outer].forEach((r) => { x.beginPath(); x.arc(0, 0, r, 0, TAU); x.stroke(); });
        // a band of glyphs (dim, all at once) plus one lit sprite per glyph
        const band = (list, radius, gs, width) => {
            const half = Math.ceil(radius + gs * 2 + 14);
            const [base, y] = canvasOf(half);
            list.forEach((g, i) => { y.save(); y.rotate(i / list.length * TAU); y.translate(0, -radius); stroke(y, g, gs, a, .6, 3.6, width); y.restore(); });
            const gh = Math.ceil(gs * 2.6 + 16);
            const lit = list.map((g) => {
                const [c, z] = canvasOf(gh);
                z.globalCompositeOperation = "lighter";
                stroke(z, g, gs, soft, .9, 8, width);
                return { c, half: gh };
            });
            return { base, half, lit, radius, count: list.length };
        };
        const thin = Math.max(1, R * .011);
        this._ring = { key, lines, lh,
            inner: band(GLYPHS, (L.inner + L.mid) / 2, R * .095, thin),
            outer: band(RUNES, (L.mid + L.outer) / 2, R * .132, thin * 1.2) };
        return this._ring;
    }

    // The logo tinted to the theme, cached (a canvas filter every frame is slow)
    logoSprite(gr) {
        if (!(logo.complete && logo.naturalWidth)) return null;
        const f = logoFilter();
        const h = gr * 2.05, w = h * logo.naturalWidth / logo.naturalHeight;
        const key = `${Math.round(h)}|${f}`;
        if (this._logo && this._logo.key === key) return this._logo;
        const dpr = LITE ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
        const c = document.createElement("canvas"); c.width = Math.ceil(w * dpr); c.height = Math.ceil(h * dpr);
        const x = c.getContext("2d"); x.filter = f; x.drawImage(logo, 0, 0, c.width, c.height);
        this._logo = { key, c, w, h };
        return this._logo;
    }

    newShard(anywhere) {
        const ang = Math.random() * TAU;
        const d = anywhere ? .6 + Math.random() * 2.4 : 2.6 + Math.random() * .6;
        return { ang, d, size: 2 + Math.random() * 6, spin: (Math.random() - .5) * 2, rot: Math.random() * TAU, speed: .05 + Math.random() * .12 };
    }

    // ---- Lightning ---------------------------------------------------------------
    // A real-looking strike: a fractal channel (midpoint displacement) with
    // forks and sub-forks. Each strike lives through a leader that races out,
    // a blinding return stroke, sometimes a re-strike or two (the flicker of
    // real lightning), then an afterglow that cools from white-hot to the
    // theme colour and fades out smoothly.
    static channel(x1, y1, x2, y2, rough, depth) {
        let pts = [[x1, y1], [x2, y2]];
        let off = Math.hypot(x2 - x1, y2 - y1) * rough;
        for (let d = 0; d < depth; d++) {
            const next = [pts[0]];
            for (let i = 0; i < pts.length - 1; i++) {
                const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
                const mx = (ax + bx) / 2, my = (ay + by) / 2;
                const nx = -(by - ay), ny = bx - ax, nl = Math.hypot(nx, ny) || 1;
                const o = (Math.random() * 2 - 1) * off;
                next.push([mx + nx / nl * o, my + ny / nl * o], pts[i + 1]);
            }
            pts = next;
            off *= .52;
        }
        return pts;
    }

    // edge: where the bolt leaves the gem, as a fraction of R (default just inside its edge)
    bolt(origin, edge = .58) {
        const R = this.R;
        const ang = origin != null ? origin + (Math.random() - .5) * .5 : Math.random() * TAU;
        const len = R * (2.1 + Math.random() * 2.3);
        const bend = (Math.random() - .5) * .9;
        // starts just inside the gem's edge, so the strike comes out of the logo
        const x1 = Math.cos(ang) * R * edge, y1 = Math.sin(ang) * R * edge;
        const x2 = Math.cos(ang + bend) * (R + len), y2 = Math.sin(ang + bend) * (R + len);
        const main = Rift.channel(x1, y1, x2, y2, .18, 7);
        // Dendritic branches, like real lightning: each channel sprouts
        // thinner, dimmer branches, which sprout their own, three levels deep.
        const branches = [];
        const sprout = (pts, level, startFrac, baseDir, baseLen) => {
            if (level > 3) return;
            const count = level === 1 ? 6 + Math.floor(Math.random() * 5) : level === 2 ? 1 + Math.floor(Math.random() * 3) : (Math.random() < .6 ? 1 + Math.floor(Math.random() * 2) : 0);
            for (let k = 0; k < count; k++) {
                const f = .08 + Math.random() * .75;
                const at = Math.floor(pts.length * f);
                const [bx, by] = pts[at];
                const dir = baseDir + (Math.random() < .5 ? -1 : 1) * (.3 + Math.random() * .8);
                const bl = baseLen * (.3 + Math.random() * .4) * (1 - f * .5);
                if (bl < R * .12) continue;
                const bp = Rift.channel(bx, by, bx + Math.cos(dir) * bl, by + Math.sin(dir) * bl, .24, level === 1 ? 6 : 5);
                const start = startFrac + (1 - startFrac) * f;
                branches.push({ pts: bp, start, w: [1, .5, .3, .18][level], dim: [1, .8, .62, .48][level] });
                sprout(bp, level + 1, start, dir, bl);
            }
        };
        sprout(main, 1, 0, Math.atan2(y2 - y1, x2 - x1), len);
        // Return strokes: the first, then sometimes one or two re-strikes
        const strikes = [.08];
        if (Math.random() < .55) strikes.push(.08 + .09 + Math.random() * .08);
        if (Math.random() < .25) strikes.push(strikes[strikes.length - 1] + .1 + Math.random() * .12);
        const last = strikes[strikes.length - 1];
        return { main, branches, strikes, age: 0, max: last + .8 + Math.random() * .5, ang };
    }

    // The small canvas a bolt's main channel is painted in (see drawBolt): it
    // covers the channel plus room for its widest stroke and blur, in screen
    // pixels, with the screen's own transform. Rebuilt if the screen transform changes.
    static boltLayer(bo, screen, R) {
        if (typeof screen.getTransform !== "function") return null;
        const m = screen.getTransform();
        const key = [m.a, m.b, m.c, m.d, m.e, m.f, R].join(",");
        if (bo._layer && bo._layer.key === key) return bo._layer;
        const scale = Math.max(.6, R / 150);
        const pad = (44 * scale / 2) * Math.hypot(m.a, m.b) + 40; // half the widest stroke, plus the blur
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const [px, py] of bo.main) {
            const X = m.a * px + m.c * py + m.e, Y = m.b * px + m.d * py + m.f;
            if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
        }
        const bx = Math.floor(x0 - pad), by = Math.floor(y0 - pad);
        const w = Math.ceil(x1 + pad) - bx, h = Math.ceil(y1 + pad) - by;
        if (!(w > 0 && h > 0) || w * h > 16e6) return null;
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        const x = c.getContext("2d");
        bo._layer = { key, c, x, bx, by, m: new DOMMatrix([m.a, m.b, m.c, m.d, m.e - bx, m.f - by]) };
        return bo._layer;
    }

    // Relics (hero.js): one small crystal per thing you've completed, in its
    // kind's colour, orbiting just outside the rune rings. The ring of them
    // is drawn once into a picture and turned; the newest (three days) glow.
    setRelics(list) {
        this.relics = Array.isArray(list) ? list.slice(-240) : [];
        this._relicSprite = null;
        if (!this.running) this.draw(0);
    }
    relicSprite(R) {
        const n = this.relics.length;
        const key = `${n}|${Math.round(R)}|${this.relics.map((r) => r.type[0]).join("")}`;
        if (this._relicSprite && this._relicSprite.key === key) return this._relicSprite;
        const dpr = LITE ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
        const rad = R * 1.7, half = Math.ceil(rad + R * .2);
        const c = document.createElement("canvas"); c.width = c.height = Math.ceil(half * 2 * dpr);
        const x = c.getContext("2d"); x.setTransform(dpr, 0, 0, dpr, half * dpr, half * dpr);
        const colours = {};
        this.relics.forEach((r, i) => {
            const col = colours[r.type] || (colours[r.type] = cssColor(`--type-${r.type}`, this.col.soft));
            const ang = -Math.PI / 2 + (i / Math.max(n, 24)) * TAU;      // a ring that fills as you finish more
            const s = R * .034;
            x.save(); x.rotate(ang); x.translate(0, -rad);
            x.shadowColor = col; x.shadowBlur = 8;
            x.fillStyle = col; x.globalAlpha = .92;
            x.beginPath(); x.moveTo(0, -s * 1.5); x.lineTo(s, 0); x.lineTo(0, s * 1.5); x.lineTo(-s, 0); x.closePath(); x.fill();
            x.shadowBlur = 0; x.fillStyle = "rgba(255,255,255,.55)";
            x.beginPath(); x.moveTo(0, -s * 1.5); x.lineTo(s * .45, -s * .2); x.lineTo(0, 0); x.closePath(); x.fill();
            x.restore();
        });
        this._relicSprite = { key, c, half, rad, n, colours };
        return this._relicSprite;
    }
    drawRelics(R, t) {
        if (!this.relics || !this.relics.length) return;
        const ctx = this.ctx, sp = this.relicSprite(R);
        const turn = t * .025;
        ctx.save();
        ctx.rotate(turn);
        ctx.drawImage(sp.c, -sp.half, -sp.half, sp.half * 2, sp.half * 2);
        // the newest relics breathe light
        ctx.globalCompositeOperation = "lighter";
        const now = Date.now(), n = this.relics.length;
        this.relics.forEach((r, i) => {
            if (now - r.at > 3 * 86400e3) return;
            const ang = -Math.PI / 2 + (i / Math.max(n, 24)) * TAU;
            const x = Math.sin(ang) * sp.rad, y = -Math.cos(ang) * sp.rad;
            const k = .55 + .45 * Math.sin(t * 2.4 + i);
            const g = ctx.createRadialGradient(x, y, 0, x, y, R * .16);
            g.addColorStop(0, rgba(sp.colours[r.type] || this.col.soft, .55 * k)); g.addColorStop(1, rgba(sp.colours[r.type] || this.col.soft, 0));
            ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R * .16, 0, TAU); ctx.fill();
        });
        ctx.restore();
    }

    // Will-o'-wisps: small ghost lights in spectral green and ember orange,
    // drifting round the portal, bobbing, flickering, now and then fading out
    // and back somewhere else.
    drawWisps(dt, R, t) {
        const ctx = this.ctx;
        if (!this.wisps) this.wisps = Array.from({ length: 11 }, (_, i) => ({ ang: Math.random() * TAU, r: 1.7 + Math.random() * .85, sp: (.05 + Math.random() * .1) * (Math.random() < .5 ? -1 : 1), ph: Math.random() * TAU, sz: .05 + Math.random() * .05, green: i % 3 !== 0 }));
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (const w of this.wisps) {
            w.ang += w.sp * (dt || 0);
            const x = Math.cos(w.ang) * R * w.r, y = Math.sin(w.ang) * R * w.r * .62 + Math.sin(t * 1.3 + w.ph) * R * .08;
            const life = Math.pow(Math.max(0, Math.sin(t * .35 + w.ph)), 1.5);       // fades out and back
            const flick = .65 + .35 * Math.sin(t * 9 + w.ph * 3) * Math.sin(t * 4.3 + w.ph);
            const al = life * flick;
            if (al < .03) continue;
            const rr = R * w.sz * (1 + .25 * Math.sin(t * 2 + w.ph));
            const col = w.green ? "#9dff7a" : "#ff9a3c";
            const g = ctx.createRadialGradient(x, y, 0, x, y, rr * 3.2);
            g.addColorStop(0, rgba("#ffffff", .9 * al)); g.addColorStop(.18, rgba(col, .75 * al)); g.addColorStop(1, rgba(col, 0));
            ctx.fillStyle = g;
            ctx.beginPath(); ctx.arc(x, y, rr * 3.2, 0, TAU); ctx.fill();
        }
        ctx.restore();
    }

    drawFestive(dt, R, t) {
        const ctx = this.ctx;
        if (!this.flakes) this.flakes = Array.from({ length: 46 }, () => ({ x: (Math.random() * 2 - 1) * 2.6, y: (Math.random() * 2 - 1) * 1.6, r: .6 + Math.random() ** 2 * 2, vy: .08 + Math.random() * .14, ph: Math.random() * TAU }));
        ctx.save();
        // the lights: red, gold, green and blue, chasing one another round the ring
        const COLS = ["#ff4a5a", "#ffd25a", "#7dff9a", "#5ad1ff"];
        const n = 28, rr = R * 1.62;
        ctx.globalCompositeOperation = "lighter";
        for (let i = 0; i < n; i++) {
            const a = (i / n) * TAU + t * .05;
            const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
            const on = .35 + .65 * Math.max(0, Math.sin(t * 2.2 - i * .9));
            const col = COLS[i % COLS.length], s = R * .035;
            const g = ctx.createRadialGradient(x, y, 0, x, y, s * 4.5);
            g.addColorStop(0, rgba("#ffffff", .95 * on)); g.addColorStop(.25, rgba(col, .85 * on)); g.addColorStop(1, rgba(col, 0));
            ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, s * 4.5, 0, TAU); ctx.fill();
        }
        // snow drifting down through it
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = "#ffffff";
        for (const f of this.flakes) {
            f.y += f.vy * (dt || 0) / 1000; // (dt is in milliseconds here)
            if (f.y > 1.7) { f.y = -1.7; f.x = (Math.random() * 2 - 1) * 2.6; }
            ctx.globalAlpha = (.3 + f.r / 3.2) * Math.min(1, (1.7 - Math.abs(f.y)) * 2);
            ctx.beginPath(); ctx.arc((f.x + Math.sin(t * .8 + f.ph) * .05) * R, f.y * R, f.r, 0, TAU); ctx.fill();
        }
        ctx.restore();
    }

    // How bright a strike is at its age (0..1+): leader, flashes, afterglow
    static brightness(bo) {
        const t = bo.age;
        if (t < bo.strikes[0]) return .12 + .18 * (t / bo.strikes[0]);
        let b = 0;
        for (const s of bo.strikes) if (t >= s) b = Math.max(b, Math.exp(-(t - s) / .06) * (s === bo.strikes[0] ? 1.6 : 1.15));
        const glow = .5 * Math.exp(-(t - bo.strikes[0]) / .38);
        const tail = Math.max(0, 1 - Math.max(0, t - (bo.max - .35)) / .35); // smooth fade at the very end
        return (b + glow) * tail;
    }

    drawBolt(bo, dt) {
        const R = this.R, screen = this.ctx;
        // The main channel glows with a real canvas blur (shadowBlur). Blended
        // additively ("lighter"), every blurred stroke makes the browser blend
        // through a temporary layer the size of the whole canvas: six per bolt,
        // every frame, which is what made the lightning stutter. So the main
        // channel is painted into a small canvas just around the bolt, then
        // added to the screen in one go. Additive blending sums the same either
        // way, so the picture is the same.
        const lay = Rift.boltLayer(bo, screen, R);
        let ctx = screen;
        const col = bo.golden ? GOLD : this.col;
        const { a, b, soft } = col;
        bo.age += (dt || 0) / 1000;
        const lit = Rift.brightness(bo);
        // the leader reveals the channel progressively; once struck it's whole
        const reveal = bo.age < bo.strikes[0] ? Math.max(.05, bo.age / bo.strikes[0]) : 1;
        const cool = Math.min(1, Math.max(0, (bo.age - bo.strikes[0]) / (bo.max - bo.strikes[0]))); // 0 white-hot -> 1 theme colour
        const scale = Math.max(.6, R / 150);
        // Three passes per channel (bloom, coloured glow, white-hot core),
        // drawn in sections that thin and dim toward the tip. Channels of the
        // same rank share every width and colour, so they're drawn together:
        // one path per section for all of them, not one per branch (a bolt
        // has dozens of branches, and five strokes each, per section, per
        // frame, was the heaviest thing in the whole opening).
        const layers = (chans, wf, dim, main = false) => {
            const parts = 3;
            for (let p = 0; p < parts; p++) {
                const taper = 1 - p * .28;            // width
                const fade = dim * (1 - p * .22);     // brightness
                const w = wf * taper;
                ctx.beginPath();
                let any = false;
                for (const [pts, upto] of chans) {
                    const n = Math.max(2, Math.floor(pts.length * upto));
                    const from = Math.floor(n * p / parts), to = Math.min(n, Math.floor(n * (p + 1) / parts) + 1);
                    if (to - from < 2) continue;
                    any = true;
                    ctx.moveTo(pts[from][0], pts[from][1]);
                    for (let i = from + 1; i < to; i++) ctx.lineTo(pts[i][0], pts[i][1]);
                }
                if (!any) continue;
                // wide soft bloom (cheap, no blur): the air glowing around the channel
                ctx.shadowBlur = 0;
                ctx.strokeStyle = rgba(b, Math.min(.5, .16 * lit) * fade);
                ctx.lineWidth = (26 + cool * 18) * scale * w;
                ctx.stroke();
                ctx.strokeStyle = rgba(a, Math.min(.6, .22 * lit) * fade);
                ctx.lineWidth = (11 + cool * 8) * scale * w;
                ctx.stroke();
                // the flash blooming wide: a brighter mid stroke that swells with it
                ctx.strokeStyle = rgba(soft, Math.min(.5, .26 * lit) * fade);
                ctx.lineWidth = (5 + 9 * Math.min(1.4, lit)) * scale * w;
                ctx.stroke();
                // coloured glow; a real (small) blur only on the main channel, as blur is costly
                ctx.shadowColor = rgba(a, Math.min(1, lit) * fade);
                ctx.shadowBlur = main ? Math.min(14, (6 + 8 * Math.min(1.4, lit)) * scale) : 0;
                ctx.strokeStyle = rgba(cool > .5 ? a : soft, Math.min(1, .7 * lit) * fade);
                ctx.lineWidth = (3.4 + cool * 2.2) * scale * w;
                ctx.stroke();
                // white-hot core, cooling to the theme colour
                ctx.shadowBlur = main ? Math.min(6, 4 * scale * Math.min(1, lit)) : 0;
                ctx.shadowColor = col.core || "#ffffff";
                ctx.strokeStyle = cool < .35 ? rgba(col.core || "#ffffff", Math.min(1, lit * 1.25) * fade) : rgba(soft, Math.min(1, lit * .95) * fade);
                ctx.lineWidth = Math.max(.5, (1.4 + Math.min(1, lit) * 1.1 - cool * .8) * scale * w);
                ctx.stroke();
            }
        };
        if (lay) { ctx = lay.x; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, lay.c.width, lay.c.height); ctx.setTransform(lay.m); ctx.globalCompositeOperation = "lighter"; ctx.lineCap = screen.lineCap; ctx.lineJoin = screen.lineJoin; }
        layers([[bo.main, reveal]], 1, 1, true);
        if (lay) {
            ctx.shadowBlur = 0;
            ctx = screen;
            ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(lay.c, lay.bx, lay.by);
            ctx.restore();
        }
        // branches, rank by rank (each rank has its own width and brightness)
        const ranks = new Map();
        bo.branches.forEach((br) => {
            if (reveal <= br.start) return;
            const key = br.w + "|" + br.dim;
            if (!ranks.has(key)) ranks.set(key, { w: br.w, dim: br.dim, chans: [] });
            ranks.get(key).chans.push([br.pts, Math.min(1, (reveal - br.start) / Math.max(.05, 1 - br.start) * 1.6)]);
        });
        ranks.forEach((r) => layers(r.chans, r.w, r.dim));
        ctx.shadowBlur = 0;
        // the flash lights up the air along the strike
        if (lit > .45) {
            [.15, .45, .75].forEach((f) => {
                const [ox, oy] = bo.main[Math.floor(bo.main.length * f)];
                const rr = R * (1.3 + f);
                const g = ctx.createRadialGradient(ox, oy, 0, ox, oy, rr);
                g.addColorStop(0, rgba(soft, Math.min(.45, .3 * (lit - .45))));
                g.addColorStop(.4, rgba(a, Math.min(.25, .14 * (lit - .45))));
                g.addColorStop(1, rgba(a, 0));
                ctx.fillStyle = g;
                ctx.beginPath(); ctx.arc(ox, oy, rr, 0, TAU); ctx.fill();
            });
        }
        return lit;
    }

    draw(dt) {
        const { ctx, w, hgt: H, R } = this;
        const cx = this.cxPx ?? w * this.o.cx, cy = H * this.o.cy;
        const { a, b, soft } = this.col;
        const t = this.t;
        ctx.clearRect(0, 0, w, H);
        ctx.save();
        ctx.translate(cx, cy);

        // Halo
        const pulse = .85 + Math.sin(t * 1.3) * .08;
        const portal = !!this.o.portal, gemY = this.gemY || 0;
        let g;
        if (portal) {
            // light spills from the rim, inwards and out; the window itself stays clear
            g = ctx.createRadialGradient(0, 0, R * .78, 0, 0, R * 2.1);
            g.addColorStop(0, rgba(a, 0));
            g.addColorStop(.24, rgba(a, .34 * this.o.intensity * pulse));
            g.addColorStop(.42, rgba(b, .2 * this.o.intensity * pulse));
            g.addColorStop(1, rgba(a, 0));
        } else {
            g = ctx.createRadialGradient(0, 0, R * .2, 0, 0, R * 2.6);
            g.addColorStop(0, rgba(a, .55 * this.o.intensity * pulse));
            g.addColorStop(.35, rgba(b, .16 * this.o.intensity));
            g.addColorStop(1, rgba(a, 0));
        }
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, R * 2.6, 0, TAU); ctx.fill();

        // Lightning: occasional strikes, sometimes two at once from nearby
        if (dt && this.bolts.length < 4 && Math.random() < .022 * this.o.intensity) {
            const first = this.bolt();
            this.bolts.push(first);
            if (Math.random() < .3) this.bolts.push(this.bolt(first.ang));
        }
        if (!dt && !this.bolts.length) for (let i = 0; i < 3; i++) { const bb = this.bolt(); bb.age = bb.strikes[0] + .12; this.bolts.push(bb); }
        ctx.globalCompositeOperation = "lighter";
        // (in a portal the strikes come out of the gem, at the foot of the ring)
        ctx.save(); ctx.translate(0, gemY);
        let flash = 0;
        this.bolts = this.bolts.filter((bo) => {
            if (bo.age >= bo.max) return false;
            flash = Math.max(flash, this.drawBolt(bo, dt));
            return true;
        });
        ctx.restore(); ctx.globalCompositeOperation = "lighter";
        // a strike makes the whole portal glow brighter for a moment
        if (flash > .6) {
            const fg = ctx.createRadialGradient(0, 0, R * .3, 0, 0, R * 2.4);
            fg.addColorStop(0, rgba(a, Math.min(.35, .3 * (flash - .6))));
            fg.addColorStop(1, rgba(b, 0));
            ctx.fillStyle = fg;
            ctx.beginPath(); ctx.arc(0, 0, R * 2.4, 0, TAU); ctx.fill();
        }

        // Rune rings (pre-rendered with their glow; only the lit glyphs are drawn each frame)
        ctx.globalCompositeOperation = "source-over";
        const ring = this.ringSprites(R, a, soft);
        ctx.drawImage(ring.lines, -ring.lh, -ring.lh, ring.lh * 2, ring.lh * 2);
        const spin = (band, angle, phase) => {
            ctx.save();
            ctx.rotate(angle);
            ctx.globalCompositeOperation = "source-over";
            ctx.drawImage(band.base, -band.half, -band.half, band.half * 2, band.half * 2);
            ctx.globalCompositeOperation = "lighter";
            band.lit.forEach((sp, i) => {
                const lit = Math.max(0, Math.sin(t * phase - i * .55));
                if (lit < .04) return;
                ctx.save();
                ctx.rotate(i / band.count * TAU);
                ctx.translate(0, -band.radius);
                ctx.globalAlpha = lit;
                ctx.drawImage(sp.c, -sp.half, -sp.half, sp.half * 2, sp.half * 2);
                ctx.restore();
            });
            ctx.globalAlpha = 1;
            ctx.restore();
        };
        spin(ring.inner, t * .08, 1.1);
        spin(ring.outer, -t * .12 + .4, .8); // the outer ring turns the other way, a bit faster
        ctx.globalCompositeOperation = "source-over";

        // Your relics, then (in the Hallowed Rift) the will-o'-wisps
        if (!this.o.still) this.drawRelics(R, t);
        // The Hallowed Rift (season.js): will-o'-wisps drift around the rings
        if (document.documentElement.dataset.season === "halloween") this.drawWisps(dt, R, t);
        // The Christmas Rift: fairy lights strung around the outer ring, and snow falling through the portal
        else if (document.documentElement.dataset.season === "christmas") this.drawFestive(dt, R, t);

        // The gem: Riftgate's own logo (assets/riftgate-gem-mark.png), tinted to
        // the theme's accent; a drawn crystal stands in until it has loaded.
        const gr = R * .78 * (this.gemK || 1);
        ctx.save(); ctx.translate(0, gemY);
        if (portal) { // a dark setting behind the stone, so the runes don't show through it
            const set = ctx.createRadialGradient(0, 0, gr * .5, 0, 0, gr * 1.5);
            set.addColorStop(0, "rgba(6,3,14,.92)"); set.addColorStop(.6, "rgba(6,3,14,.6)"); set.addColorStop(1, "rgba(6,3,14,0)");
            ctx.fillStyle = set; ctx.beginPath(); ctx.arc(0, 0, gr * 1.5, 0, TAU); ctx.fill();
        }
        const core = [0, gr * .08];
        const tinted = this.logoSprite(gr);
        if (tinted) {
            ctx.globalAlpha = .96;
            ctx.drawImage(tinted.c, -tinted.w / 2, -tinted.h / 2 + core[1] * .4, tinted.w, tinted.h);
            ctx.globalAlpha = 1;
        } else {
            const hex = Array.from({ length: 6 }, (_, i) => { const an = -Math.PI / 2 + i * TAU / 6; return [Math.cos(an) * gr, Math.sin(an) * gr]; });
            const facet = (p1, p2, light) => {
                const fg = ctx.createLinearGradient(p1[0], p1[1], p2[0], p2[1]);
                fg.addColorStop(0, rgba(light > .5 ? soft : a, .55 + light * .4));
                fg.addColorStop(1, rgba(light > .5 ? a : "#2a0f5c", .65 + light * .3));
                ctx.fillStyle = fg;
                ctx.beginPath(); ctx.moveTo(core[0], core[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.closePath(); ctx.fill();
                ctx.strokeStyle = rgba("#ffffff", .18 + light * .25); ctx.lineWidth = 1; ctx.stroke();
            };
            const lights = [.95, .6, .25, .1, .3, .75];
            const glint = (Math.sin(t * .9) + 1) / 2;
            for (let i = 0; i < 6; i++) facet(hex[i], hex[(i + 1) % 6], Math.min(1, lights[i] + (i === Math.floor(t * .5) % 6 ? glint * .3 : 0)));
            ctx.strokeStyle = rgba(soft, .9); ctx.lineWidth = 1.5;
            ctx.beginPath(); hex.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
        }
        // inner glow
        g = ctx.createRadialGradient(core[0], core[1], 0, core[0], core[1], gr * .7);
        g.addColorStop(0, rgba("#ffffff", .35 * pulse)); g.addColorStop(1, rgba(a, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(core[0], core[1], gr * .7, 0, TAU); ctx.fill();
        ctx.restore();

        // Shards drifting inward
        ctx.globalCompositeOperation = "lighter";
        this.shards.forEach((s, i) => {
            if (dt) { s.d -= s.speed * dt / 1000; s.rot += s.spin * dt / 1000; s.ang += .05 * dt / 1000; }
            if (s.d < (portal ? 1.62 : 1.15)) this.shards[i] = s = this.newShard(false);
            const x = Math.cos(s.ang) * R * s.d, y = Math.sin(s.ang) * R * s.d * .8;
            const alpha = Math.min(1, (3.2 - s.d) / 1.2) * .7;
            ctx.save(); ctx.translate(x, y); ctx.rotate(s.rot);
            ctx.fillStyle = rgba(soft, alpha * .8);
            ctx.beginPath(); ctx.moveTo(0, -s.size); ctx.lineTo(s.size * .55, 0); ctx.lineTo(0, s.size * 1.3); ctx.lineTo(-s.size * .55, 0); ctx.closePath(); ctx.fill();
            ctx.restore();
        });
        ctx.globalCompositeOperation = "source-over";
        ctx.restore();
    }
}
