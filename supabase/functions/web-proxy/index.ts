// Riftgate — web-proxy Edge Function
//
// The web version of Riftgate (https://raidex81.github.io/riftgate/web/) runs
// the same engine as the desktop app, but inside a browser tab, where a page
// can't read other websites (CORS). This function makes those same requests
// for it, server-side, and hands the answer back.
//
// It is NOT an open proxy:
//   * only the sources Riftgate already uses are reachable (the same host list
//     as engine/providers.js), plus Riftgate's own Edge Functions;
//   * any other host can only be read for a picture (an image/* answer under
//     8 MB: covers come from many CDNs), nothing else;
//   * only https, only GET/HEAD/POST, small request bodies, a 20 s limit;
//   * cookies are never forwarded, and Authorization/apikey only go to
//     Riftgate's own Supabase.
//
// Request:  <method> /functions/v1/web-proxy?u=<encoded https URL>
//           header x-rg-headers: JSON of the request headers for the source
// Response: 200 with the source's body; its status in x-rg-status and its
//           useful headers (content-type, etag, location…) in x-rg-headers.
//           A refused URL answers 200 with x-rg-refused: 1.
//
// Batches:  POST /functions/v1/web-proxy?batch=1 with {"reqs":[{u, m, h, b}]}
//           (b = request body in base64) — up to 40 requests in one, fetched in
//           parallel; the answer streams one JSON line per request as each one
//           finishes: {i, s, h, b (base64), r (refused reason)}. A browser behind
//           a proxy that allows few connections then waits for one request, not 40.

const ALLOWED_ORIGINS = [/^https:\/\/raidex81\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const HOSTS: RegExp[] = [
  /(^|\.)themoviedb\.org$/, /(^|\.)rawg\.io$/, /(^|\.)steamgriddb\.com$/, /^www\.googleapis\.com$/,
  /^store\.steampowered\.com$/, /^api\.steampowered\.com$/, /^steamcommunity\.com$/, /(^|\.)steamspy\.com$/, /(^|\.)cheapshark\.com$/,
  /^store-site-backend-static(-ipv4)?\.ak\.epicgames\.com$/, /^graphql\.epicgames\.com$/, /^store\.epicgames\.com$/,
  /^(www|catalog|embed|api)\.gog\.com$/, /^itch\.io$/, /(^|\.)gamerpower\.com$/, /^api\.tvmaze\.com$/, /^openlibrary\.org$/, /^covers\.openlibrary\.org$/,
  /^gutendex\.com$/, /^www\.gutenberg\.org$/, /(^|\.)librivox\.org$/, /^api\.jikan\.moe$/, /^graphql\.anilist\.co$/, /^itunes\.apple\.com$/, /^(overpass-api\.de|overpass\.private\.coffee|overpass\.kumi\.systems)$/, /^nominatim\.openstreetmap\.org$/,
  /^api\.github\.com$/, /\.wikipedia\.org$/, /^ipapi\.co$/, /^open\.er-api\.com$/, /^catalog\.gamepass\.com$/, /^displaycatalog\.mp\.microsoft\.com$/,
  /^(api\.)?awakening\.wiki$/, /^www\.youtube\.com$/, /^query\.wikidata\.org$/, /^data\.nexusmods\.com$/, /^raw\.githubusercontent\.com$/,
];
const OWN = "hblndwtdksnxlzlhiqir.supabase.co";
const OWN_PATHS = /^\/functions\/v1\/(media-proxy|account-email|verify-email|vault|send-password-reset-email|send-verification-email)(\/|$)/;
const PASS_REQ = new Set(["accept", "accept-language", "content-type", "if-none-match", "if-modified-since", "user-agent", "x-requested-with", "range"]);
const PASS_REQ_OWN = new Set(["authorization", "apikey", "x-client-info", "prefer"]);
const PASS_RES = ["content-type", "etag", "last-modified", "location", "cache-control", "link", "retry-after", "date", "content-range", "x-total-count", "x-ratelimit-remaining"];
const MAX_IMAGE = 8 * 1024 * 1024, MAX_BODY = 1024 * 1024, MAX_ANSWER = 20 * 1024 * 1024;

function cors(origin: string | null): Record<string, string> {
  const ok = origin && ALLOWED_ORIGINS.some((re) => re.test(origin));
  return {
    "Access-Control-Allow-Origin": ok ? origin! : "https://raidex81.github.io",
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers": "x-rg-headers, apikey, authorization, content-type, x-client-info",
    "Access-Control-Expose-Headers": "x-rg-status, x-rg-headers, x-rg-refused",
    "Access-Control-Max-Age": "86400",
  };
}
// An answer is data for Riftgate's page (read with fetch), never a page of its own: if someone opens a
// proxy link directly, a source's HTML or SVG must not run as a page on this function's address.
const SAFE: Record<string, string> = {
  "content-security-policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "content-disposition": "attachment",
  "referrer-policy": "no-referrer",
};
const refused = (h: Record<string, string>, why: string) => new Response(why, { status: 200, headers: { ...h, ...SAFE, "x-rg-refused": "1", "x-rg-status": "403", "content-type": "text/plain" } });

const privateName = (n: string) => /^[\d.]+$/.test(n) || n.includes(":") || n.includes("[") || !n.includes(".") || /\.(local|internal|localhost|lan|home|corp)$/.test(n);
type Answer = { status: number; headers: Record<string, string>; body: Uint8Array; refused?: string; type?: string };
const no = (why: string): Answer => ({ status: 403, headers: {}, body: new Uint8Array(0), refused: why });

// One request to a source, with every check (shared by single and batched calls).
async function one(u: string, method: string, given: Record<string, unknown>, body: Uint8Array | undefined, ms: number): Promise<Answer> {
  if (!["GET", "HEAD", "POST"].includes(method)) return no("method");
  let target: URL;
  try { target = new URL(u); } catch { return no("url"); }
  if (target.protocol !== "https:" || target.username || target.password || (target.port && target.port !== "443")) return no("url");
  const host = target.hostname.toLowerCase();
  if (privateName(host)) return no("host");
  const own = host === OWN;
  if (own && !OWN_PATHS.test(target.pathname)) return no("path");
  const listed = own || HOSTS.some((re) => re.test(host));
  if (!listed && method !== "GET") return no("host");
  if (body && body.byteLength > MAX_BODY) return no("body");

  // the source's headers, as the engine set them
  const out = new Headers();
  for (const [k, v] of Object.entries(given || {})) {
    const key = k.toLowerCase();
    if (typeof v !== "string" || v.length > 2000) continue;
    if (PASS_REQ.has(key) || (own && PASS_REQ_OWN.has(key))) out.set(key, v);
  }
  if (!out.has("user-agent")) out.set("user-agent", "RiftgateApp/1.0 (web)");

  // redirects are followed here, one hop at a time, each checked like the first
  let r: Response, at = target;
  try {
    const signal = AbortSignal.timeout(ms);
    for (let hop = 0; ; hop++) {
      r = await fetch(at, { method: hop ? (method === "HEAD" ? "HEAD" : "GET") : method, headers: out, body: hop ? undefined : (body as BodyInit | undefined), redirect: "manual", signal });
      const loc = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      if (!loc) break;
      r.body?.cancel();
      if (hop >= 5) return no("redirects");
      at = new URL(loc, at);
      const n = at.hostname.toLowerCase();
      if (at.protocol !== "https:" || privateName(n)) return no("host");
      if (n === OWN && !OWN_PATHS.test(at.pathname)) return no("path");
      if (n !== host) { out.delete("authorization"); out.delete("apikey"); }
    }
  } catch (e) {
    return { status: 504, headers: {}, body: new TextEncoder().encode(String((e as Error).message || e)) };
  }
  // where it ended must be allowed too (any picture, or a listed source)
  const finalHost = at.hostname.toLowerCase();
  const finalListed = finalHost === OWN || HOSTS.some((re) => re.test(finalHost));
  const type = r.headers.get("content-type") || "";
  const isImage = /^image\//i.test(type);
  if ((!listed || !finalListed) && !isImage) { r.body?.cancel(); return no("not a picture"); }
  const len = +(r.headers.get("content-length") || 0);
  const cap = isImage && !listed ? MAX_IMAGE : MAX_ANSWER;
  if (len > cap) { r.body?.cancel(); return no("too large"); }
  const data = method === "HEAD" ? new Uint8Array(0) : new Uint8Array(await r.arrayBuffer());
  if (data.byteLength > cap) return no("too large");
  const pass: Record<string, string> = {};
  for (const k of PASS_RES) { const v = r.headers.get(k); if (v) pass[k] = v; }
  return { status: r.status, headers: pass, body: data, type };
}

function b64(u8: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s); const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const h = cors(origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (origin && !ALLOWED_ORIGINS.some((re) => re.test(origin))) return refused(h, "origin");
  const params = new URL(req.url).searchParams;

  // ---- a batch: many requests in, one streamed answer out ----
  if (params.get("batch") === "1" && req.method === "POST") {
    let reqs: { u: string; m?: string; h?: Record<string, unknown>; b?: string }[] = [];
    try { const j = await req.json(); reqs = Array.isArray(j?.reqs) ? j.reqs.slice(0, 40) : []; } catch { return refused(h, "batch"); }
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(ctl) {
        await Promise.all(reqs.map(async (q, i) => {
          let a: Answer;
          try { a = await one(String(q.u || ""), String(q.m || "GET").toUpperCase(), q.h || {}, q.b ? unb64(q.b) : undefined, 12000); }
          catch (e) { a = { status: 504, headers: {}, body: enc.encode(String(e)) }; }
          if (a.type) a.headers["content-type"] = a.type;
          ctl.enqueue(enc.encode(JSON.stringify({ i, s: a.status, h: a.headers, b: b64(a.body), r: a.refused || undefined }) + "\n"));
        }));
        ctl.close();
      },
    });
    return new Response(stream, { status: 200, headers: { ...h, ...SAFE, "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" } });
  }

  // ---- one request ----
  let given: Record<string, unknown> = {};
  try { given = JSON.parse(req.headers.get("x-rg-headers") || "{}"); } catch { /* no headers */ }
  const body = req.method === "POST" ? new Uint8Array(await req.arrayBuffer()) : undefined;
  const a = await one(params.get("u") || "", req.method, given, body, 20000);
  if (a.refused) return refused(h, a.refused);
  return new Response(a.body as BodyInit, {
    status: 200,
    headers: { ...h, ...SAFE, "content-type": a.type || "application/octet-stream", "x-rg-status": String(a.status), "x-rg-headers": JSON.stringify(a.headers), "cache-control": "no-store" },
  });
});
