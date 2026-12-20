package de.kursnavi.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Zeigt web/navi.html im Vollbild. Die Seite wird unter https://kurs.local/ aus der App
 * ausgeliefert; /gps liefert die Position des Geräts im selben Format wie server.py,
 * und KursNative.speak() spricht die Ansagen über die Android-Sprachausgabe.
 */
public class MainActivity extends Activity implements LocationListener {
    private static final String HOST = "kurs.local";
    private static final String START = "https://" + HOST + "/";

    private WebView web;
    private TextToSpeech tts;
    private volatile boolean ttsReady;
    private LocationManager locations;
    private volatile Location fix;
    private volatile long fixAt;   // SystemClock.elapsedRealtime() des letzten Fixes
    private long gpsAt;            // letzter Fix vom GPS-Empfänger selbst

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        web.setBackgroundColor(0xFF0E1420);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Bridge(), "KursNative");
        web.setWebViewClient(new Client());

        tts = new TextToSpeech(this, status -> {
            if (status != TextToSpeech.SUCCESS) return;
            tts.setLanguage(Locale.GERMANY);
            tts.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
            ttsReady = true;
        });

        locations = (LocationManager) getSystemService(LOCATION_SERVICE);
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION}, 1);
        }
        web.loadUrl(START);
    }

    @Override
    protected void onResume() {
        super.onResume();
        startLocation();
    }

    @Override
    protected void onPause() {
        super.onPause();
        locations.removeUpdates(this);
    }

    @Override
    protected void onDestroy() {
        tts.shutdown();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        startLocation();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) return;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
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
        }
    }

    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { }
    @Override public void onProviderDisabled(String provider) { }

    private WebResourceResponse gpsResponse() {
        Map<String, String> headers = new HashMap<>();
        headers.put("X-Kurs-GPS", "1");
        headers.put("Cache-Control", "no-store");
        Location l = fix;
        byte[] body = new byte[0];
        boolean fresh = l != null && SystemClock.elapsedRealtime() - fixAt < 5000;
        if (fresh) {
            try {
                JSONObject j = new JSONObject();
                j.put("lat", l.getLatitude());
                j.put("lon", l.getLongitude());
                j.put("speed", l.hasSpeed() ? (Object) (double) l.getSpeed() : JSONObject.NULL);
                j.put("heading", l.hasBearing() ? (Object) (double) l.getBearing() : JSONObject.NULL);
                j.put("acc", l.hasAccuracy() ? l.getAccuracy() : 10);
                body = j.toString().getBytes(StandardCharsets.UTF_8);
            } catch (Exception e) {
                fresh = false;
            }
        }
        return new WebResourceResponse("application/json", "utf-8", fresh ? 200 : 204,
                fresh ? "OK" : "No Content", headers, new ByteArrayInputStream(body));
    }

    /* ---------- Seite aus der App ausliefern ---------- */

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (!HOST.equals(request.getUrl().getHost())) return null;
            String path = request.getUrl().getPath();
            if ("/gps".equals(path)) return gpsResponse();
            if (path == null || "/".equals(path) || "/navi.html".equals(path)) {
                try {
                    InputStream in = getAssets().open("navi.html");
                    return new WebResourceResponse("text/html", "utf-8", in);
                } catch (Exception ignored) {
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                    new HashMap<>(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (HOST.equals(request.getUrl().getHost())) return false;
            // Fremde Links (z. B. Kartenquellen) im Browser öffnen, nicht in der App
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
            } catch (Exception ignored) {
            }
            return true;
        }
    }

    /* ---------- Sprachansagen ---------- */

    private class Bridge {
        @JavascriptInterface
        public void speak(String text) {
            if (ttsReady && text != null) tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "kurs");
        }

        @JavascriptInterface
        public void stop() {
            if (ttsReady) tts.stop();
        }
    }
}
