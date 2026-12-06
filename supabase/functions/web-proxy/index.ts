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

const ALLOWED_ORIGINS = [/^https:\/\/raidex81\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const HOSTS: RegExp[] = [
  /(^|\.)themoviedb\.org$/, /(^|\.)rawg\.io$/, /(^|\.)steamgriddb\.com$/, /^www\.googleapis\.com$/,
  /^store\.steampowered\.com$/, /^api\.steampowered\.com$/, /^steamcommunity\.com$/, /(^|\.)steamspy\.com$/, /(^|\.)cheapshark\.com$/,
  /^store-site-backend-static(-ipv4)?\.ak\.epicgames\.com$/, /^graphql\.epicgames\.com$/, /^store\.epicgames\.com$/,
  /^(www|catalog|embed|api)\.gog\.com$/, /^itch\.io$/, /(^|\.)gamerpower\.com$/, /^api\.tvmaze\.com$/, /^openlibrary\.org$/, /^covers\.openlibrary\.org$/,
  /^gutendex\.com$/, /(^|\.)librivox\.org$/, /^api\.jikan\.moe$/, /^overpass(-api)?\.[a-z0-9.-]+$/, /^nominatim\.openstreetmap\.org$/,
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
const refused = (h: Record<string, string>, why: string) => new Response(why, { status: 200, headers: { ...h, "x-rg-refused": "1", "x-rg-status": "403", "content-type": "text/plain" } });

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const h = cors(origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (origin && !ALLOWED_ORIGINS.some((re) => re.test(origin))) return refused(h, "origin");
  if (!["GET", "HEAD", "POST"].includes(req.method)) return refused(h, "method");

  let target: URL;
  try { target = new URL(new URL(req.url).searchParams.get("u") || ""); } catch { return refused(h, "url"); }
  if (target.protocol !== "https:" || target.username || target.password || (target.port && target.port !== "443")) return refused(h, "url");
  const host = target.hostname.toLowerCase();
  // never an address or a private name (only public websites)
  const privateName = (n: string) => /^[\d.]+$/.test(n) || n.includes(":") || n.includes("[") || !n.includes(".") || /\.(local|internal|localhost|lan|home|corp)$/.test(n);
  if (privateName(host)) return refused(h, "host");
  const own = host === OWN;
  if (own && !OWN_PATHS.test(target.pathname)) return refused(h, "path");
  const listed = own || HOSTS.some((re) => re.test(host));
  if (!listed && req.method !== "GET") return refused(h, "host");

  // the source's headers, as the engine set them
  const out = new Headers();
  try {
    const given = JSON.parse(req.headers.get("x-rg-headers") || "{}");
    for (const [k, v] of Object.entries(given)) {
      const key = k.toLowerCase();
      if (typeof v !== "string" || v.length > 2000) continue;
      if (PASS_REQ.has(key) || (own && PASS_REQ_OWN.has(key))) out.set(key, v);
    }
  } catch { /* no headers */ }
  if (!out.has("user-agent")) out.set("user-agent", "RiftgateApp/1.0 (web)");

  let body: ArrayBuffer | undefined;
  if (req.method === "POST") {
    body = await req.arrayBuffer();
    if (body.byteLength > MAX_BODY) return refused(h, "body");
  }

  // redirects are followed here, one hop at a time, each checked like the first
  let r: Response, at = target;
  try {
    const signal = AbortSignal.timeout(20000);
    for (let hop = 0; ; hop++) {
      r = await fetch(at, { method: hop ? (req.method === "HEAD" ? "HEAD" : "GET") : req.method, headers: out, body: hop ? undefined : body, redirect: "manual", signal });
      const loc = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      if (!loc) break;
      r.body?.cancel();
      if (hop >= 5) return refused(h, "redirects");
      at = new URL(loc, at);
      const n = at.hostname.toLowerCase();
      if (at.protocol !== "https:" || privateName(n)) return refused(h, "host");
      if (n === OWN && !OWN_PATHS.test(at.pathname)) return refused(h, "path");
      if (n !== host) { out.delete("authorization"); out.delete("apikey"); }
    }
  } catch (e) {
    return new Response(String((e as Error).message || e), { status: 200, headers: { ...h, "x-rg-status": "504", "content-type": "text/plain" } });
  }
  // where it ended must be allowed too (any picture, or a listed source)
  const finalHost = at.hostname.toLowerCase();
  const finalListed = finalHost === OWN || HOSTS.some((re) => re.test(finalHost));
  const type = r.headers.get("content-type") || "";
  const isImage = /^image\//i.test(type);
  if ((!listed || !finalListed) && !isImage) { r.body?.cancel(); return refused(h, "not a picture"); }
  const len = +(r.headers.get("content-length") || 0);
  const cap = isImage && !listed ? MAX_IMAGE : MAX_ANSWER;
  if (len > cap) { r.body?.cancel(); return refused(h, "too large"); }
  const data = req.method === "HEAD" ? new ArrayBuffer(0) : await r.arrayBuffer();
  if (data.byteLength > cap) return refused(h, "too large");

  const pass: Record<string, string> = {};
  for (const k of PASS_RES) { const v = r.headers.get(k); if (v) pass[k] = v; }
  return new Response(data, {
    status: 200,
    headers: { ...h, "content-type": type || "application/octet-stream", "x-rg-status": String(r.status), "x-rg-headers": JSON.stringify(pass), "cache-control": "no-store" },
  });
});
