package app.riftgate.android;

import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Requests from Riftgate's engine straight to its sources (Steam, TMDB, TVmaze…), without the
 * web proxy: on a phone there is no browser rule (CORS) in the way, so this is faster.
 * The same limits as the web proxy (supabase/functions/web-proxy): https only, public sites only,
 * the sources Riftgate already uses (plus any site for a picture), no cookies, size limits.
 */
final class Net {
    private Net() { }

    private static final Pattern[] HOSTS = {
        p("(^|\\.)themoviedb\\.org$"), p("(^|\\.)rawg\\.io$"), p("(^|\\.)steamgriddb\\.com$"), p("^www\\.googleapis\\.com$"),
        p("^store\\.steampowered\\.com$"), p("^api\\.steampowered\\.com$"), p("^steamcommunity\\.com$"), p("(^|\\.)steamspy\\.com$"), p("(^|\\.)cheapshark\\.com$"),
        p("^store-site-backend-static(-ipv4)?\\.ak\\.epicgames\\.com$"), p("^graphql\\.epicgames\\.com$"), p("^store\\.epicgames\\.com$"),
        p("^(www|catalog|embed|api)\\.gog\\.com$"), p("^itch\\.io$"), p("(^|\\.)gamerpower\\.com$"), p("^api\\.tvmaze\\.com$"), p("^openlibrary\\.org$"), p("^covers\\.openlibrary\\.org$"),
        p("^gutendex\\.com$"), p("^www\\.gutenberg\\.org$"), p("(^|\\.)librivox\\.org$"), p("^api\\.jikan\\.moe$"), p("^graphql\\.anilist\\.co$"), p("^itunes\\.apple\\.com$"), p("^(overpass-api\\.de|overpass\\.private\\.coffee|overpass\\.kumi\\.systems)$"), p("^nominatim\\.openstreetmap\\.org$"),
        p("^api\\.github\\.com$"), p("\\.wikipedia\\.org$"), p("^ipapi\\.co$"), p("^open\\.er-api\\.com$"), p("^catalog\\.gamepass\\.com$"), p("^displaycatalog\\.mp\\.microsoft\\.com$"),
        p("^(api\\.)?awakening\\.wiki$"), p("^www\\.youtube\\.com$"), p("^query\\.wikidata\\.org$"), p("^data\\.nexusmods\\.com$"), p("^raw\\.githubusercontent\\.com$")
    };
    private static final String OWN = "hblndwtdksnxlzlhiqir.supabase.co";
    private static final Pattern OWN_PATHS = p("^/functions/v1/(media-proxy|account-email|verify-email|vault|send-password-reset-email|send-verification-email)(/|$)");
    private static final java.util.Set<String> PASS = new java.util.HashSet<>(java.util.Arrays.asList(
        "accept", "accept-language", "content-type", "if-none-match", "if-modified-since", "user-agent", "x-requested-with", "range"));
    private static final java.util.Set<String> PASS_OWN = new java.util.HashSet<>(java.util.Arrays.asList("authorization", "apikey", "x-client-info", "prefer"));
    private static final String[] PASS_RES = { "content-type", "etag", "last-modified", "location", "cache-control", "link", "retry-after", "date", "content-range", "x-total-count", "x-ratelimit-remaining" };
    private static final int MAX_IMAGE = 8 << 20, MAX_ANSWER = 20 << 20, MAX_BODY = 1 << 20;

    private static Pattern p(String re) { return Pattern.compile(re); }
    private static boolean listed(String host) { for (Pattern x : HOSTS) if (x.matcher(host).find()) return true; return false; }
    private static boolean privateName(String n) {
        return n.matches("^[\\d.]+$") || n.contains(":") || n.contains("[") || !n.contains(".") || n.matches(".*\\.(local|internal|localhost|lan|home|corp)$");
    }

    /** {u, m, h, b(base64)} → {s, h, b(base64)} or {r: reason} — the same shape as the web proxy's batch lines. */
    static JSONObject request(JSONObject q) {
        JSONObject out = new JSONObject();
        try {
            String method = q.optString("m", "GET").toUpperCase(Locale.ROOT);
            if (!method.equals("GET") && !method.equals("HEAD") && !method.equals("POST")) return out.put("r", "method");
            URL at = new URL(q.getString("u"));
            if (!"https".equals(at.getProtocol()) || at.getUserInfo() != null || (at.getPort() != -1 && at.getPort() != 443)) return out.put("r", "url");
            String host = at.getHost().toLowerCase(Locale.ROOT);
            if (privateName(host)) return out.put("r", "host");
            boolean own = host.equals(OWN);
            if (own && !OWN_PATHS.matcher(at.getPath()).find()) return out.put("r", "path");
            boolean isListed = own || listed(host);
            if (!isListed && !method.equals("GET")) return out.put("r", "host");
            byte[] body = q.has("b") && !q.isNull("b") ? Base64.decode(q.getString("b"), Base64.DEFAULT) : null;
            if (body != null && body.length > MAX_BODY) return out.put("r", "body");

            JSONObject given = q.optJSONObject("h");
            HttpURLConnection c = null;
            for (int hop = 0; ; hop++) {
                c = (HttpURLConnection) at.openConnection();
                c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);
                c.setConnectTimeout(12000);
                c.setReadTimeout(15000);
                c.setRequestMethod(hop == 0 ? method : (method.equals("HEAD") ? "HEAD" : "GET"));
                c.setRequestProperty("User-Agent", "RiftgateApp/1.0 (Android)");
                boolean sameHost = at.getHost().equalsIgnoreCase(host);
                if (given != null) {
                    for (Iterator<String> it = given.keys(); it.hasNext(); ) {
                        String k = it.next(), key = k.toLowerCase(Locale.ROOT);
                        String v = given.optString(k, null);
                        if (v == null || v.length() > 2000) continue;
                        if (PASS.contains(key) || (own && sameHost && PASS_OWN.contains(key))) c.setRequestProperty(k, v);
                    }
                }
                if (hop == 0 && body != null && method.equals("POST")) {
                    c.setDoOutput(true);
                    try (OutputStream o = c.getOutputStream()) { o.write(body); }
                }
                int code = c.getResponseCode();
                String loc = code >= 300 && code < 400 ? c.getHeaderField("Location") : null;
                if (loc == null) break;
                c.disconnect();
                if (hop >= 5) return out.put("r", "redirects");
                at = new URL(at, loc);
                String n = at.getHost().toLowerCase(Locale.ROOT);
                if (!"https".equals(at.getProtocol()) || privateName(n)) return out.put("r", "host");
                if (n.equals(OWN) && !OWN_PATHS.matcher(at.getPath()).find()) return out.put("r", "path");
            }
            int status = c.getResponseCode();
            String finalHost = at.getHost().toLowerCase(Locale.ROOT);
            boolean finalListed = finalHost.equals(OWN) || listed(finalHost);
            String type = c.getContentType() == null ? "" : c.getContentType();
            boolean image = type.toLowerCase(Locale.ROOT).startsWith("image/");
            if ((!isListed || !finalListed) && !image) { c.disconnect(); return out.put("r", "not a picture"); }
            int cap = image && !isListed ? MAX_IMAGE : MAX_ANSWER;
            if (c.getContentLengthLong() > cap) { c.disconnect(); return out.put("r", "too large"); }

            byte[] data = new byte[0];
            if (!method.equals("HEAD")) {
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                if (in != null) {
                    try (InputStream s = in; ByteArrayOutputStream buf = new ByteArrayOutputStream()) {
                        byte[] chunk = new byte[16384]; int n; long total = 0;
                        while ((n = s.read(chunk)) > 0) { total += n; if (total > cap) return out.put("r", "too large"); buf.write(chunk, 0, n); }
                        data = buf.toByteArray();
                    }
                }
            }
            JSONObject h = new JSONObject();
            Map<String, List<String>> fields = c.getHeaderFields();
            for (String k : PASS_RES) {
                for (Map.Entry<String, List<String>> e : fields.entrySet()) {
                    if (e.getKey() != null && e.getKey().equalsIgnoreCase(k) && !e.getValue().isEmpty()) { h.put(k, String.join(", ", e.getValue())); break; }
                }
            }
            c.disconnect();
            return out.put("s", status).put("h", h).put("b", Base64.encodeToString(data, Base64.NO_WRAP));
        } catch (Exception e) {
            try { return out.put("s", 504).put("h", new JSONObject()).put("b", ""); } catch (Exception x) { return out; }
        }
    }
}
