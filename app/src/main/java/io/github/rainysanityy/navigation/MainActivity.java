package io.github.rainysanityy.navigation;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Zeigt die Web-Oberfläche aus web/ im Vollbild. Sie wird unter https://navigation.local/
 * direkt aus der App ausgeliefert; /gps liefert die Position des Geräts im selben Format wie
 * server.py, NavNative.speak() spricht die Ansagen über die Sprachausgabe des Geräts.
 * Die App nutzt keine Google-Dienste: Standort kommt vom LocationManager des Systems.
 */
public class MainActivity extends Activity implements LocationListener {
    private static final String HOST = "navigation.local";
    private static final String START = "https://" + HOST + "/";
    private static final Pattern AUTOBAHN = Pattern.compile("^/autobahn/(A\\d{1,3})/services/(warning|closure|roadworks)$");

    /** Server, die die Oberfläche ohne Rückfrage erreichen darf. Weitere nur nach Bestätigung in einem Systemdialog. */
    private static final String[] DEFAULT_HOSTS = {"tiles.openfreemap.org", "photon.komoot.io", "nominatim.openstreetmap.org", "valhalla1.openstreetmap.de",
            "overpass-api.de", "s3.amazonaws.com"};
    /** Einzige Adressen, die ein Link in der Oberfläche im Browser öffnen darf (Quellenangaben). */
    private static final Set<String> LINK_HOSTS = new HashSet<>(Arrays.asList("www.openstreetmap.org", "openfreemap.org", "openmaptiles.org"));
    private static final Pattern HOSTNAME = Pattern.compile("^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$");
    private final Set<String> allowedHosts = ConcurrentHashMap.newKeySet();
    private final Set<String> blockedHosts = ConcurrentHashMap.newKeySet();

    private WebView web;
    private TextToSpeech tts;
    private volatile String ttsState = "starting";   // starting | ok | nolang | missing
    private AudioManager audio;
    private AudioFocusRequest focus;
    private LocationManager locations;
    private volatile Location fix;
    private volatile long fixAt;     // SystemClock.elapsedRealtime() des letzten Fixes
    private long gpsAt;
    private volatile int fixCount;
    private volatile String fixProvider = "";              // letzter Fix vom GPS-Empfänger selbst
    private volatile String pendingUri;
    private boolean pageReady;
    private boolean resumed;
    private volatile String safeInsets = "{\"t\":0,\"l\":0,\"r\":0,\"b\":0}";   // Ränder um die Kameraaussparung in CSS-Pixeln
    private boolean barsDark;
    private View rootView;
    private Button lockView;          // liegt über der Oberfläche, solange die App gesperrt ist
    private boolean locked;
    private long leftAt;
    private volatile boolean navActive;   // Zielführung läuft: Standort auch im Hintergrund

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        allowedHosts.addAll(Arrays.asList(DEFAULT_HOSTS));
        for (String h : getPreferences(MODE_PRIVATE).getStringSet("hosts", new HashSet<>())) {
            if (h != null && HOSTNAME.matcher(h).matches()) allowedHosts.add(h);
        }

        WebView.setWebContentsDebuggingEnabled(false);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.bg));
        if (Build.VERSION.SDK_INT >= 31) getWindow().setHideOverlayWindows(true);   // keine fremden Overlays über der App
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);   // keine Vorschau in der App-Übersicht
        web.setFilterTouchesWhenObscured(true);                              // keine Eingaben unter fremden Overlays
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        // Bis in den Bereich der Kameraaussparung zeichnen statt einen schwarzen Streifen zu lassen
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        // Der Inhalt soll das ganze Fenster füllen. Ohne das hält Android ihn weiter unter der Aussparung.
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
        getWindow().setStatusBarColor(0);
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        FrameLayout root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            // Die Bildschirmtastatur verkleinert das Fenster nicht mehr von selbst: Platz dafür unten freihalten
            // Die Navigationsleiste von Android bleibt sichtbar: die App endet darüber bzw. daneben
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets n = insets.getInsets(WindowInsets.Type.navigationBars() | WindowInsets.Type.ime());
                v.setPadding(n.left, 0, n.right, n.bottom);
            }
            {
                // Oben zählt das Größere aus Statusleiste (Uhr, Akku) und Kameraaussparung
                float d = getResources().getDisplayMetrics().density;
                int bar = Build.VERSION.SDK_INT >= 30 ? insets.getInsets(WindowInsets.Type.statusBars()).top : insets.getSystemWindowInsetTop();
                int ct = 0, cl = 0, cr = 0, cb = 0;
                if (Build.VERSION.SDK_INT >= 28) {
                    android.view.DisplayCutout c = insets.getDisplayCutout();
                    if (c != null) { ct = c.getSafeInsetTop(); cl = c.getSafeInsetLeft(); cr = c.getSafeInsetRight(); cb = c.getSafeInsetBottom(); }
                }
                safeInsets = "{\"t\":" + Math.round(Math.max(bar, ct) / d) + ",\"l\":" + Math.round(cl / d)
                        + ",\"r\":" + Math.round(cr / d) + ",\"b\":" + Math.round(cb / d) + "}";
                if (pageReady) web.evaluateJavascript("window.navInsets&&navInsets(" + JSONObject.quote(safeInsets) + ")", null);
            }
            return insets;
        });
        root.setBackgroundColor(getColor(R.color.bg));
        rootView = root;
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        lockView = new Button(this);
        lockView.setText("Navigation entsperren");
        lockView.setAllCaps(false);
        lockView.setVisibility(View.GONE);
        lockView.setOnClickListener(v -> authenticate(this::unlock));
        root.addView(lockView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        setContentView(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        // Gerätemodell und Android-Version aus der Kennung nehmen, die an Karten-, Such- und Routing-Server geht
        // Ohne Gerätemodell, dafür mit dem Namen der App: einige Dienste (Overpass) lehnen Abfragen ohne erkennbare Herkunft ab
        s.setUserAgentString(WebSettings.getDefaultUserAgent(this).replaceAll("\\(Linux;[^)]*\\)", "(Linux; Android 10; K)")
                + " Navigation (+https://github.com/rainysanityy/navigation)");
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);          // Standort kommt nur über /gps aus dieser App
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setDatabaseEnabled(false);
        // Die Seite bekommt von der Webansicht keinerlei Geräterechte: kein Mikrofon, keine Kamera, kein Standort, keine Dateien
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) { cb.invoke(origin, false, false); }
            @Override public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture, android.os.Message msg) { return false; }
            @Override public boolean onShowFileChooser(WebView view, android.webkit.ValueCallback<Uri[]> cb, FileChooserParams params) {
                cb.onReceiveValue(null);
                return true;
            }
        });
        s.setSafeBrowsingEnabled(false);         // keine URL-Prüfung über fremde Dienste
        web.addJavascriptInterface(new Bridge(), "NavNative");
        web.setWebViewClient(new Client());

        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
        // Musik wird während einer Ansage nur leiser gestellt
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                .setAudioAttributes(attrs).build();
        tts = new TextToSpeech(this, status -> {
            if (status != TextToSpeech.SUCCESS) {
                ttsState = "missing";
                return;
            }
            int lang = tts.setLanguage(Locale.GERMANY);
            tts.setAudioAttributes(attrs);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { }
                @Override public void onDone(String id) { audio.abandonAudioFocusRequest(focus); }
                @Override public void onError(String id) { audio.abandonAudioFocusRequest(focus); }
            });
            ttsState = (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) ? "nolang" : "ok";
        });

        locations = (LocationManager) getSystemService(LOCATION_SERVICE);
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION}, 1);
        }
        pendingUri = sharedUri(getIntent());
        web.loadUrl(START);
        if (lockEnabled()) lock();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null && NavService.ACTION_STOP.equals(intent.getAction())) {
            if (!NavService.TOKEN.equals(intent.getStringExtra("token"))) return;   // nicht von der eigenen Benachrichtigung
            if (pageReady) web.evaluateJavascript("window.navEnd&&navEnd()", null);
            return;
        }
        String uri = sharedUri(intent);
        if (uri == null) return;
        if (pageReady) {
            web.evaluateJavascript("window.navOpenUri&&navOpenUri(" + JSONObject.quote(uri) + ")", null);
        } else {
            pendingUri = uri;
        }
    }

    /** Ziel aus einer anderen App (geo:-Link), sonst null. */
    private static String sharedUri(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return null;
        Uri data = intent.getData();
        if (data == null) return null;
        String scheme = data.getScheme();
        if (!"geo".equals(scheme) && !"google.navigation".equals(scheme)) return null;
        String text = data.toString();
        return text.length() > 2000 ? null : text;
    }

    /* ---------- App-Sperre (optional): Fingerabdruck, PIN oder Muster des Geräts ---------- */

    private boolean lockAvailable() {
        if (Build.VERSION.SDK_INT < 30) return false;
        KeyguardManager km = getSystemService(KeyguardManager.class);
        return km != null && km.isDeviceSecure();
    }

    private boolean lockEnabled() {
        return lockAvailable() && getPreferences(MODE_PRIVATE).getBoolean("lock", false);
    }

    private void lock() {
        locked = true;
        web.setVisibility(View.INVISIBLE);
        lockView.setVisibility(View.VISIBLE);
        authenticate(this::unlock);
    }

    private void unlock() {
        locked = false;
        lockView.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
    }

    private void authenticate(Runnable onSuccess) {
        if (Build.VERSION.SDK_INT < 30) return;
        try {
            new BiometricPrompt.Builder(this)
                    .setTitle("Navigation")
                    .setSubtitle("Entsperren, um fortzufahren")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                    .build()
                    .authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            onSuccess.run();
                        }
                    });
        } catch (RuntimeException ignored) {
            // bleibt gesperrt; die Schaltfläche in der Mitte startet einen neuen Versuch
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        leftAt = SystemClock.elapsedRealtime();
    }

    @Override
    protected void onStart() {
        super.onStart();
        // Nach mehr als einer Minute im Hintergrund wieder sperren, aber nie während einer laufenden Zielführung
        if (!locked && !navActive && leftAt > 0 && lockEnabled() && SystemClock.elapsedRealtime() - leftAt > 60000) lock();
    }

    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        // System hat zwischen Hell und Dunkel gewechselt: Oberfläche zieht nach
        if (pageReady) web.evaluateJavascript("window.navSystemTheme&&navSystemTheme()", null);
    }

    private boolean systemDark() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private String tone(int id) {
        return String.format("#%06x", getColor(id) & 0xFFFFFF);
    }

    /** Tonpalette des Systems (Material You, ab Android 12); davor leer. */
    private String systemPalette() {
        if (Build.VERSION.SDK_INT < 31) return "";
        try {
            JSONObject p = new JSONObject();
            p.put("a1_0", tone(android.R.color.system_accent1_0));
            p.put("a1_100", tone(android.R.color.system_accent1_100));
            p.put("a1_200", tone(android.R.color.system_accent1_200));
            p.put("a1_600", tone(android.R.color.system_accent1_600));
            p.put("a1_700", tone(android.R.color.system_accent1_700));
            p.put("a1_800", tone(android.R.color.system_accent1_800));
            p.put("a3_100", tone(android.R.color.system_accent3_100));
            p.put("a3_700", tone(android.R.color.system_accent3_700));
            p.put("a3_800", tone(android.R.color.system_accent3_800));
            p.put("n1_10", tone(android.R.color.system_neutral1_10));
            p.put("n1_50", tone(android.R.color.system_neutral1_50));
            p.put("n1_100", tone(android.R.color.system_neutral1_100));
            p.put("n1_800", tone(android.R.color.system_neutral1_800));
            p.put("n1_900", tone(android.R.color.system_neutral1_900));
            p.put("n2_200", tone(android.R.color.system_neutral2_200));
            p.put("n2_400", tone(android.R.color.system_neutral2_400));
            p.put("n2_700", tone(android.R.color.system_neutral2_700));
            return p.toString();
        } catch (Exception e) {
            return "";
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        startLocation();
    }

    @Override
    protected void onPause() {
        super.onPause();
        resumed = false;
        if (!navActive) locations.removeUpdates(this);
    }

    @Override
    protected void onDestroy() {
        navActive = false;
        stopService(new Intent(this, NavService.class));
        locations.removeUpdates(this);
        tts.shutdown();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        startLocation();
    }

    @Override
    public void onBackPressed() {
        // Erst offene Flächen in der Oberfläche schließen; sonst App in den Hintergrund legen
        web.evaluateJavascript("window.navBack?navBack():false", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) return;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                // Statusleiste (Uhr, Akku, Empfang) und Navigationsleiste von Android bleiben sichtbar
                c.show(WindowInsets.Type.systemBars());
            }
        }
        applyBars();
    }

    /** Helle oder dunkle Symbole in der Statusleiste, passend zum Farbschema der Karte. */
    private void applyBars() {
        int bg = barsDark ? 0xFF0E1420 : 0xFFE8ECF2;
        getWindow().setNavigationBarColor(bg);
        if (rootView != null) rootView.setBackgroundColor(bg);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (c != null) c.setSystemBarsAppearance(barsDark ? 0 : light, light);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | (barsDark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR));
        }
    }

    /* ---------- Standort ---------- */

    private void startLocation() {
        boolean fine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        try {
            if (fine && locations.getAllProviders().contains(LocationManager.GPS_PROVIDER)) {
                locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this);
            }
            if ((fine || coarse) && locations.getAllProviders().contains(LocationManager.NETWORK_PROVIDER)) {
                locations.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 2000, 0, this);
            }
        } catch (SecurityException | IllegalArgumentException ignored) {
        }
    }

    @Override
    public void onLocationChanged(Location l) {
        long now = SystemClock.elapsedRealtime();
        boolean gps = LocationManager.GPS_PROVIDER.equals(l.getProvider());
        if (gps) gpsAt = now;
        // Netzwerk-Standort nur verwenden, solange das GPS nichts liefert
        if (gps || now - gpsAt > 10000) {
            fix = l;
            fixAt = now;
            fixCount++;
            fixProvider = gps ? "GPS" : "Netz";
        }
    }

    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { }
    @Override public void onProviderDisabled(String provider) { }

    private static Map<String, String> headers() {
        Map<String, String> h = new HashMap<>();
        h.put("X-Content-Type-Options", "nosniff");
        h.put("Referrer-Policy", "no-referrer");
        h.put("Cache-Control", "no-store");
        return h;
    }

    private WebResourceResponse gpsResponse() {
        Map<String, String> h = headers();
        h.put("X-Nav-GPS", "1");
        Location l = fix;
        byte[] body = new byte[0];
        long age = SystemClock.elapsedRealtime() - fixAt;
        boolean fresh = l != null && age < 30000;   // die Oberfläche entscheidet anhand des Alters
        if (fresh) {
            try {
                JSONObject j = new JSONObject();
                j.put("lat", l.getLatitude());
                j.put("lon", l.getLongitude());
                j.put("speed", l.hasSpeed() ? (Object) (double) l.getSpeed() : JSONObject.NULL);
                j.put("heading", l.hasBearing() ? (Object) (double) l.getBearing() : JSONObject.NULL);
                j.put("acc", l.hasAccuracy() ? l.getAccuracy() : 10);
                j.put("age", age);
                j.put("t", fixAt);
                body = j.toString().getBytes(StandardCharsets.UTF_8);
            } catch (Exception e) {
                fresh = false;
            }
        }
        return new WebResourceResponse("application/json", "utf-8", fresh ? 200 : 204,
                fresh ? "OK" : "No Content", h, new ByteArrayInputStream(body));
    }

    /**
     * Autobahn-Meldungen: feste Zieladresse, nur die drei Listen, neutrale Kennung statt Gerätemodell.
     * Die Oberfläche ruft das nur ab, wenn die Option eingeschaltet ist.
     */
    private WebResourceResponse autobahnResponse(Matcher m) {
        final String address = "https://verkehr.autobahn.de/o/autobahn/" + m.group(1) + "/services/" + m.group(2);
        InputStream lazy = new InputStream() {
            private InputStream data;

            private InputStream data() {
                if (data == null) data = new ByteArrayInputStream(fetchAutobahn(address));
                return data;
            }

            @Override public int read() { try { return data().read(); } catch (java.io.IOException e) { return -1; } }
            @Override public int read(byte[] b, int off, int len) { try { return data().read(b, off, len); } catch (java.io.IOException e) { return -1; } }
        };
        return new WebResourceResponse("application/json", "utf-8", 200, "OK", headers(), lazy);
    }

    private static byte[] fetchAutobahn(String address) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(address).openConnection();
            c.setConnectTimeout(5000);
            c.setReadTimeout(5000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "Navigation");
            c.setRequestProperty("Accept", "application/json");
            if (c.getResponseCode() != 200) throw new java.io.IOException("status");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0 && out.size() < 4_000_000) out.write(buf, 0, n);
            }
            return out.toByteArray();
        } catch (Exception e) {
            return "{\"error\":true}".getBytes(StandardCharsets.UTF_8);
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /* ---------- Oberfläche aus der App ausliefern ---------- */

    /**
     * Zweite Verbindungsregel neben der in navi.html: nennt die freigegebenen Server einzeln. Der Browser erzwingt sie für
     * jede Art von Verbindung (auch WebSocket und Bilder), die an der Prüfung in shouldInterceptRequest vorbeiginge.
     */
    private String connectionPolicy() {
        StringBuilder src = new StringBuilder();
        for (String h : allowedHosts) src.append(" https://").append(h);
        return "connect-src 'self'" + src + "; img-src 'self' data: blob:" + src + "; webrtc 'block'";
    }

    private static String mime(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".woff2")) return "font/woff2";
        return "text/plain";
    }

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!HOST.equals(uri.getHost())) {
                // Nach außen nur verschlüsselt und nur zu freigegebenen Servern; alles andere wird schon hier verworfen
                String h = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
                if ("https".equals(uri.getScheme()) && allowedHosts.contains(h)) return null;
                if (HOSTNAME.matcher(h).matches() && blockedHosts.size() < 40) blockedHosts.add(h);
                return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden",
                        headers(), new ByteArrayInputStream(new byte[0]));
            }
            String path = uri.getPath();
            if ("/gps".equals(path)) return gpsResponse();
            if (path != null) {
                Matcher m = AUTOBAHN.matcher(path);
                if (m.matches()) return autobahnResponse(m);
            }
            if (path == null || "/".equals(path)) path = "/navi.html";
            if (!path.contains("..") && !path.contains("//")) {
                String name = path.substring(1);
                try {
                    Map<String, String> h = headers();
                    if (name.endsWith(".html")) h.put("Content-Security-Policy", connectionPolicy());
                    return new WebResourceResponse(mime(name), "utf-8", 200, "OK", h, getAssets().open(name));
                } catch (Exception ignored) {
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                    headers(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (HOST.equals(request.getUrl().getHost())) return false;
            // Fremde Links (z. B. Kartenquellen) im Browser öffnen, nie in der App
            // Nur die festen Quellenangaben; sonst könnte eingeschleuster Code Daten über eine Browser-Adresse hinaustragen
            Uri link = request.getUrl();
            if ("https".equals(link.getScheme()) && LINK_HOSTS.contains(link.getHost()) && link.getQuery() == null && request.hasGesture()) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                } catch (Exception ignored) {
                }
            }
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
            recreate();   // Webansicht abgestürzt oder vom System beendet: sauber neu aufbauen
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            pageReady = true;
        }
    }

    /* ---------- Brücke zur Oberfläche ---------- */

    private static String clip(String s) {
        if (s == null) return "";
        return s.length() > 160 ? s.substring(0, 160) : s;
    }


    private class Bridge {
        @JavascriptInterface
        public void speak(String text) {
            if (!"ok".equals(ttsState) || text == null || text.length() > 500) return;
            audio.requestAudioFocus(focus);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "nav");
        }

        @JavascriptInterface
        public void stop() {
            if ("ok".equals(ttsState)) tts.stop();
            audio.abandonAudioFocusRequest(focus);
        }

        @JavascriptInterface
        public String ttsStatus() {
            return ttsState;
        }

        @JavascriptInterface
        public void openTtsSettings() {
            try {
                startActivity(new Intent("com.android.settings.TTS_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception ignored) {
            }
        }

        /** Sperrt Screenshots und die Vorschau in der App-Übersicht. */
        @JavascriptInterface
        public void setSecure(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            });
        }

        /** Steuert die gerade laufende Musik-App wie eine Taste am Kopfhörer. Liest nichts aus, braucht keine Berechtigung. */
        @JavascriptInterface
        public void barStyle(boolean dark) {
            runOnUiThread(() -> { barsDark = dark; applyBars(); });
        }

        @JavascriptInterface
        public String insets() {
            return safeInsets;
        }

        /** Technischer Zustand für die Diagnose in den Einstellungen. Enthält keine Koordinaten. */
        @JavascriptInterface
        public String diag() {
            try {
                JSONObject d = new JSONObject();
                d.put("version", getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
                d.put("sdk", Build.VERSION.SDK_INT);
                android.content.pm.PackageInfo wv = WebView.getCurrentWebViewPackage();
                d.put("webview", wv == null ? "?" : wv.versionName);
                d.put("fine", checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED);
                d.put("coarse", checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED);
                d.put("service", Build.VERSION.SDK_INT >= 28 ? locations.isLocationEnabled() : true);
                d.put("gps", locations.isProviderEnabled(LocationManager.GPS_PROVIDER));
                d.put("net", locations.isProviderEnabled(LocationManager.NETWORK_PROVIDER));
                d.put("fixes", fixCount);
                d.put("age", fix == null ? -1 : SystemClock.elapsedRealtime() - fixAt);
                d.put("provider", fixProvider);
                d.put("nav", navActive);
                d.put("resumed", resumed);
                d.put("lock", MainActivity.this.lockEnabled());
                return d.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void mediaKey(String which) {
            int code = "prev".equals(which) ? KeyEvent.KEYCODE_MEDIA_PREVIOUS
                    : "next".equals(which) ? KeyEvent.KEYCODE_MEDIA_NEXT
                    : "toggle".equals(which) ? KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE : 0;
            if (code == 0) return;
            // Mit echten Zeitstempeln: ohne sie verwerfen manche Musik-Apps den Tastendruck
            long now = SystemClock.uptimeMillis();
            audio.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0));
            audio.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0));
        }

        @JavascriptInterface
        public boolean musicActive() {
            return audio.isMusicActive();
        }

        @JavascriptInterface
        public boolean lockAvailable() {
            return MainActivity.this.lockAvailable();
        }

        @JavascriptInterface
        public boolean lockEnabled() {
            return MainActivity.this.lockEnabled();
        }

        /** Ein- und Ausschalten der App-Sperre verlangt jeweils eine erfolgreiche Entsperrung. */
        @JavascriptInterface
        public void setLock(boolean on) {
            runOnUiThread(() -> {
                if (!MainActivity.this.lockAvailable() || locked) return;
                authenticate(() -> {
                    getPreferences(MODE_PRIVATE).edit().putBoolean("lock", on).apply();
                    if (pageReady) web.evaluateJavascript("window.navLockChanged&&navLockChanged()", null);
                });
            });
        }

        /** Löscht nach Rückfrage im Systemdialog sämtliche Daten der App und beendet sie. */
        @JavascriptInterface
        public void wipeAll() {
            runOnUiThread(() -> {
                if (isFinishing() || locked) return;
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("Alle Daten der App löschen?")
                        .setMessage("Gespeicherte Orte, Verlauf, Einstellungen, Server-Freigaben und die App-Sperre werden entfernt. Die App schließt sich danach.")
                        .setNegativeButton("Abbrechen", null)
                        .setPositiveButton("Alles löschen", (d, w) -> {
                            stopService(new Intent(MainActivity.this, NavService.class));
                            ((ActivityManager) getSystemService(ACTIVITY_SERVICE)).clearApplicationUserData();
                        })
                        .show();
            });
        }

        @JavascriptInterface
        public String allowedHosts() {
            return new JSONArray(allowedHosts).toString();
        }

        @JavascriptInterface
        public String blockedHosts() {
            return new JSONArray(blockedHosts).toString();
        }

        /** Weitere Server freigeben. Entscheidet der Nutzer in einem Dialog des Systems, nicht die Oberfläche. */
        @JavascriptInterface
        public void requestHosts(String json) {
            final Set<String> ask = new HashSet<>();
            try {
                JSONArray a = new JSONArray(json == null || json.length() > 4000 ? "[]" : json);
                for (int i = 0; i < a.length() && i < 10; i++) {
                    String h = String.valueOf(a.opt(i)).toLowerCase(Locale.ROOT);
                    if (HOSTNAME.matcher(h).matches() && !allowedHosts.contains(h)) ask.add(h);
                }
            } catch (Exception ignored) {
            }
            if (ask.isEmpty()) return;
            runOnUiThread(() -> {
                if (isFinishing()) return;
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("Weitere Server erlauben?")
                        .setMessage("Die App möchte künftig auch diese Server kontaktieren:\n\n" + String.join("\n", ask)
                                + "\n\nSie sehen dann deine IP-Adresse und die Anfragen der App.")
                        .setNegativeButton("Nicht erlauben", null)
                        .setPositiveButton("Erlauben", (d, w) -> {
                            allowedHosts.addAll(ask);
                            blockedHosts.removeAll(ask);
                            Set<String> extra = new HashSet<>(allowedHosts);
                            extra.removeAll(Arrays.asList(DEFAULT_HOSTS));
                            getPreferences(MODE_PRIVATE).edit().putStringSet("hosts", extra).apply();
                            web.reload();   // die Verbindungsregel der Seite wird beim Laden festgelegt
                        })
                        .show();
            });
        }

        /** Zurück auf die Standard-Server. Einschränken braucht keine Rückfrage. */
        @JavascriptInterface
        public void resetHosts() {
            allowedHosts.clear();
            allowedHosts.addAll(Arrays.asList(DEFAULT_HOSTS));
            getPreferences(MODE_PRIVATE).edit().remove("hosts").apply();
        }

        @JavascriptInterface
        public void navStart(String title, String text) {
            final String t = clip(title), x = clip(text);
            runOnUiThread(() -> {
                boolean located = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                        || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                if (!located) return;
                if (Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
                }
                try {
                    startForegroundService(new Intent(MainActivity.this, NavService.class).putExtra("title", t).putExtra("text", x));
                    navActive = true;
                } catch (RuntimeException ignored) {
                }
            });
        }

        @JavascriptInterface
        public void navUpdate(String title, String text) {
            if (!navActive) return;
            try {
                getSystemService(NotificationManager.class).notify(NavService.ID, NavService.build(MainActivity.this, clip(title), clip(text)));
            } catch (RuntimeException ignored) {
            }
        }

        @JavascriptInterface
        public void navStop() {
            runOnUiThread(() -> {
                navActive = false;
                stopService(new Intent(MainActivity.this, NavService.class));
                if (!resumed) locations.removeUpdates(MainActivity.this);
            });
        }

        @JavascriptInterface
        public boolean isDark() {
            return systemDark();
        }

        @JavascriptInterface
        public String colors() {
            return systemPalette();
        }

        @JavascriptInterface
        public String takeIntent() {
            String uri = pendingUri;
            pendingUri = null;
            return uri == null ? "" : uri;
        }
    }
}
