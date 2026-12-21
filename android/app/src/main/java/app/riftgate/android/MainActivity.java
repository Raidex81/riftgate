package app.riftgate.android;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.OutputStream;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Riftgate for Android: a full-screen view of Riftgate on the web
 * (https://raidex81.github.io/riftgate/web/), laid out for a phone. Riftgate's pages update by
 * themselves, so this small shell rarely changes. What it adds to the web version:
 *  - requests go straight to Steam, TMDB, TVmaze… from the phone (Net.java), no proxy: faster;
 *  - files (backups) are saved where the person chooses, and backups can be picked to restore;
 *  - notifications, full-screen trailers, the back button, links opening in their own apps.
 *
 * Security: only Riftgate's address is ever shown inside the app (anything else opens in the
 * browser or its own app); the native helpers answer only messages from that origin; no file
 * access, no mixed content, Safe Browsing on, no remote debugging, the app's data is excluded from
 * Android backups (see the manifest).
 */
public class MainActivity extends ComponentActivity {
    static final String ORIGIN = "https://raidex81.github.io";
    static final String HOME = ORIGIN + "/riftgate/web/";
    static final String VOID = "#0B0D14";
    static final String CHANNEL = "riftgate";
    static final int PICK = 41, SAVE = 42;

    private final ExecutorService net = Executors.newFixedThreadPool(16);
    private WebView web;
    private FrameLayout frame;
    private View fullView;
    private WebChromeClient.CustomViewCallback fullDone;
    private ValueCallback<Uri[]> pickCallback;
    private byte[] pendingSave;
    private JavaScriptReplyProxy saveReply;
    private String saveId;
    private boolean showingError;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        WebView.setWebContentsDebuggingEnabled(false);
        getWindow().setStatusBarColor(Color.parseColor(VOID));
        getWindow().setNavigationBarColor(Color.parseColor(VOID));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor(VOID));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        // The page sits inside a frame that keeps it between the status bar, the navigation bar
        // and the keyboard (a WebView ignores its own padding, so the frame does it).
        frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.parseColor(VOID));
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
        ViewCompat.setOnApplyWindowInsetsListener(frame, (v, insets) -> {
            if (fullView != null) { v.setPadding(0, 0, 0, 0); return WindowInsetsCompat.CONSUMED; }
            Insets b = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(b.left, b.top, b.right, b.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setUserAgentString(s.getUserAgentString() + " RiftgateAndroid/1");
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SAFE_BROWSING_ENABLE)) androidx.webkit.WebSettingsCompat.setSafeBrowsingEnabled(s, true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (isHome(u)) return false;                              // Riftgate itself
                openOutside(u);                                           // everything else: its own app or the browser
                return true;
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                // no connection on the very first start (later starts come from the page's own saved copy)
                if (req.isForMainFrame() && !showingError) { showingError = true; offline(); }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (pickCallback != null) pickCallback.onReceiveValue(null);
                pickCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(Intent.createChooser(i, null), PICK); } catch (Exception e) { pickCallback = null; return false; }
                return true;
            }
            // trailers in full screen, sideways
            @Override
            public void onShowCustomView(View view, CustomViewCallback done) {
                if (fullView != null) { done.onCustomViewHidden(); return; }
                fullView = view; fullDone = done;
                frame.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), frame);
                c.hide(WindowInsetsCompat.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                ViewCompat.requestApplyInsets(frame);
            }
            @Override
            public void onHideCustomView() { leaveFullScreen(); }
            @Override
            public void onPermissionRequest(PermissionRequest request) { request.deny(); }   // no camera or microphone
        });

        // Native helpers for the page, only for Riftgate's origin and only from the main frame.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "RiftgateAndroid", Collections.singleton(ORIGIN),
                (view, message, sourceOrigin, isMainFrame, reply) -> {
                    if (!isMainFrame || !ORIGIN.equals(sourceOrigin.toString().replaceAll("/$", ""))) return;
                    handle(message, reply);
                });
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (fullView != null) { leaveFullScreen(); return; }
                // the page first (an open menu or dialog closes), then its history, then out
                web.evaluateJavascript("(function(){try{if(window.__rgBack&&window.__rgBack())return 'y';var d=document.querySelector('dialog[open]');if(d){d.close();return 'y';}}catch(e){}return 'n';})()", r -> {
                    if (r != null && r.contains("y")) return;
                    if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
                });
            }
        });

        if (saved != null) web.restoreState(saved);
        else web.loadUrl(HOME);
    }

    private void leaveFullScreen() {
        if (fullView == null) return;
        frame.removeView(fullView);
        fullView = null;
        web.setVisibility(View.VISIBLE);
        WindowCompat.getInsetsController(getWindow(), frame).show(WindowInsetsCompat.Type.systemBars());
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ViewCompat.requestApplyInsets(frame);
        if (fullDone != null) { fullDone.onCustomViewHidden(); fullDone = null; }
    }

    private void offline() {
        String html = "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
            + "<body style='margin:0;height:100vh;display:grid;place-items:center;background:" + VOID + ";color:#e8e6f5;font-family:sans-serif;text-align:center'>"
            + "<div><div style='font-size:22px;font-weight:800;letter-spacing:.25em;background:linear-gradient(90deg,#b05cff,#ff4fa3);-webkit-background-clip:text;color:transparent'>RIFTGATE</div>"
            + "<p style='color:#9b97b5;margin:18px 24px'>Sem ligação à internet.<br>Liga-te e tenta outra vez.</p>"
            + "<a href='" + HOME + "' style='display:inline-block;padding:12px 22px;color:#fff;background:linear-gradient(90deg,#b05cff,#ff4fa3);text-decoration:none;font-weight:700'>Tentar outra vez</a></div>";
        web.loadDataWithBaseURL(HOME, html, "text/html", "utf-8", HOME);
        web.postDelayed(() -> showingError = false, 1500);
    }

    /** Riftgate's own pages only: https, exactly its host (no port, no user part), under /riftgate/web/, no "..". */
    static boolean isHome(Uri u) {
        String path = u.getPath();
        return "https".equals(u.getScheme()) && "raidex81.github.io".equals(u.getHost()) && u.getPort() == -1 && u.getUserInfo() == null
            && path != null && path.startsWith("/riftgate/web/") && !path.contains("..") && !path.contains("\\");
    }

    private void openOutside(Uri u) {
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
        if (!scheme.equals("https") && !scheme.equals("http") && !scheme.equals("mailto") && !scheme.equals("steam")) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (Exception ignored) { }
    }

    private void handle(WebMessageCompat message, JavaScriptReplyProxy reply) {
        final JSONObject m;
        try { m = new JSONObject(message.getData()); } catch (Exception e) { return; }
        final String t = m.optString("t"), id = m.optString("id");
        switch (t) {
            case "http":   // a request from the engine, straight to the source
                net.execute(() -> {
                    JSONObject a = Net.request(m);
                    try { a.put("id", id); } catch (Exception ignored) { }
                    runOnUiThread(() -> { try { reply.postMessage(a.toString()); } catch (Exception ignored) { } });
                });
                break;
            case "save": {  // a file the page wants to keep (a backup): the person chooses where
                try { pendingSave = Base64.decode(m.getString("b64"), Base64.DEFAULT); } catch (Exception e) { return; }
                saveReply = reply; saveId = id;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(m.optString("mime", "application/octet-stream"))
                    .putExtra(Intent.EXTRA_TITLE, m.optString("name", "riftgate").replaceAll("[\\\\/:*?\"<>|]+", "-"));
                try { startActivityForResult(i, SAVE); } catch (Exception e) { answer(reply, id, false); }
                break;
            }
            case "notify":
                notifyNow(m.optString("title", "Riftgate"), m.optString("body", ""));
                break;
            case "open":
                try { openOutside(Uri.parse(m.optString("url"))); } catch (Exception ignored) { }
                break;
            default: break;
        }
    }

    private void notifyNow(String title, String body) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7);
            return;
        }
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null)
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Riftgate", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher_foreground).setColor(Color.parseColor("#B05CFF"))
            .setContentTitle(title).setContentText(body).setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true).setContentIntent(open);
        try { NotificationManagerCompat.from(this).notify((int) (System.currentTimeMillis() & 0xfffffff), b.build()); } catch (SecurityException ignored) { }
    }

    private void answer(JavaScriptReplyProxy reply, String id, boolean ok) {
        if (reply == null) return;
        try { reply.postMessage(new JSONObject().put("id", id).put("ok", ok).toString()); } catch (Exception ignored) { }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == PICK && pickCallback != null) {
            Uri[] picked = null;
            if (result == Activity.RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    picked = new Uri[data.getClipData().getItemCount()];
                    for (int i = 0; i < picked.length; i++) picked[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) picked = new Uri[]{data.getData()};
            }
            pickCallback.onReceiveValue(picked);
            pickCallback = null;
        } else if (code == SAVE) {
            boolean ok = false;
            Uri target = result == Activity.RESULT_OK && data != null ? data.getData() : null;
            // only a document the system's "Save as" picker just created (never this app's own files)
            if (target != null && pendingSave != null && "content".equals(target.getScheme())
                    && DocumentsContract.isDocumentUri(this, target) && !isOwnAuthority(target.getAuthority())) {
                try (OutputStream o = getContentResolver().openOutputStream(target, "wt")) { if (o != null) { o.write(pendingSave); ok = true; } } catch (Exception ignored) { }
            }
            pendingSave = null;
            answer(saveReply, saveId, ok); saveReply = null;
        }
    }

    // any provider of this app (androidx adds some: <package>.androidx-startup, …) is never a place to save to
    private boolean isOwnAuthority(String authority) {
        if (authority == null) return true;
        String pkg = getPackageName();
        for (String a : authority.split(";")) if (a.equals(pkg) || a.startsWith(pkg + ".")) return true;
        return false;
    }

    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
    @Override protected void onPause() { super.onPause(); android.webkit.CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() { net.shutdownNow(); super.onDestroy(); }
}
