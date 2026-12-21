package io.github.pazz.councilreport;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.MacAddress;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.Handler;
import android.os.Looper;
import android.os.PatternMatcher;
import androidx.annotation.NonNull;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The app's one link to a helmet camera's Wi-Fi, shared by the web app (Dc1CameraPlugin) and
 * the live view (LiveActivity). Android serves one network request of this kind at a time, and
 * two requests from the same app got in each other's way.
 *
 * The camera's Wi-Fi has no internet, so the link is a second, local-only network: mobile data
 * stays the default for everything else, and camera traffic is opened on this network.
 *
 * The link is up while anyone holds it. The first time, Android lists the cameras matching the
 * SSID prefix for the user to pick ("Connect to device"). Once the camera's MAC is known, the
 * request names its exact SSID and BSSID, which Android joins without asking. The camera gives
 * 30-second DHCP leases and Android lets this link's address expire instead of renewing it, so
 * the link drops every 30 to 60 seconds: it is rejoined at once. A known camera is also looked
 * for again and again while its Wi-Fi is off. The state belongs to the process, not to an
 * activity: Android can recreate an activity at any time, and releasing the request then would
 * cancel the user's dialog.
 *
 * Two cameras are known: the Techalogic DC-1 (Wi-Fi DC-1_…) and the bayehngs H68A (CAMH68-…),
 * both with the password 12345678. Which one to join is the user's choice in Settings, or by
 * default ("auto") by priority: the one joined last, then the DC-1, then any other, with
 * cameras the phone can see first (see pick).
 */
final class CameraLink {

    static final String HOST = "192.168.1.254"; // the DC-1
    private static final String PASSWORD = "12345678";

    /** The cameras the app knows, by the start of their Wi-Fi names. */
    enum Kind {
        DC1("DC-"),
        H68("CAMH68");

        final String prefix;

        Kind(String prefix) {
            this.prefix = prefix;
        }

        String id() {
            return name().toLowerCase(Locale.ROOT);
        }

        static Kind of(String id) {
            for (Kind k : values()) if (k.id().equals(id)) return k;
            return null;
        }
    }

    /** Told on the main thread when the link comes up (the network) or goes down (null). */
    interface Listener {
        void onLink(Network network);
    }

    private static final Object lock = new Object();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final Set<Object> holders = new HashSet<>();
    private static final List<Listener> listeners = new CopyOnWriteArrayList<>();
    private static ConnectivityManager cm;
    private static SharedPreferences known; // the camera's SSID and BSSID, once seen
    private static WifiManager wifi;
    private static volatile Kind kind = Kind.DC1; // of the open request
    private static volatile boolean asking; // the open request is a first-time one: Android's dialog
    private static ConnectivityManager.NetworkCallback callback; // the open request, if any
    private static volatile Network network;
    private static volatile boolean notFound; // a first-time request ended without a camera
    private static volatile boolean guessed; // pick() saw no camera and took turns
    private static volatile int turn; // whose turn it is when guessing; back to 0 once one is joined
    private static final Runnable reopen = CameraLink::open;

    private CameraLink() {}

    static void init(Context context) {
        synchronized (lock) {
            if (cm != null) return;
            Context app = context.getApplicationContext();
            cm = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
            known = app.getSharedPreferences("dc1", Context.MODE_PRIVATE);
            wifi = (WifiManager) app.getSystemService(Context.WIFI_SERVICE);
        }
    }

    /** Keeps the link up for {@code who} until {@link #release}; asks again after a "not found". */
    static void hold(Object who) {
        synchronized (lock) {
            holders.add(who);
            notFound = false;
            if (callback != null) return;
        }
        open();
    }

    static void release(Object who) {
        ConnectivityManager.NetworkCallback cb;
        synchronized (lock) {
            holders.remove(who);
            if (!holders.isEmpty()) return;
            cb = callback;
            callback = null;
            network = null;
        }
        main.removeCallbacks(reopen);
        if (cb != null) {
            unregister(cb);
            tell(null);
        }
    }

    static Network network() {
        return network;
    }

    /** True while Android's "Connect to device" dialog may be up (a camera not joined before). */
    static boolean asking() {
        return asking;
    }

    /** Which camera the link is for (or is looking for). */
    static Kind kind() {
        return kind;
    }

    /** The user's choice: "auto", "dc1" or "h68". */
    static String choice() {
        return known.getString("choice", "auto");
    }

    /** Sets the user's choice and, if the link is looking for or joined another camera, starts over. */
    static void choose(String choice) {
        if (!"dc1".equals(choice) && !"h68".equals(choice)) choice = "auto";
        known.edit().putString("choice", choice).apply();
        ConnectivityManager.NetworkCallback cb;
        synchronized (lock) {
            if (holders.isEmpty() || callback == null || pick() == kind) return;
            cb = callback;
            callback = null;
            network = null;
            notFound = false;
        }
        unregister(cb);
        tell(null);
        main.post(reopen);
    }

    // The user's choice; on "auto", by priority: the camera joined last, then the DC-1, then any
    // other. A camera the phone can see (its last Wi-Fi scan, or the phone's own Wi-Fi) comes
    // before one it cannot. When it sees none, the joined-before cameras are tried in that order,
    // one after another (guessed: a short try), so a camera switched on later is still found.
    private static Kind pick() {
        guessed = false;
        Kind chosen = Kind.of(choice());
        if (chosen != null) return chosen;
        List<Kind> order = new ArrayList<>();
        Kind last = Kind.of(known.getString("last", null));
        if (last != null) order.add(last);
        for (Kind k : Kind.values()) if (!order.contains(k)) order.add(k); // DC1 is first in Kind
        Set<Kind> seen = new HashSet<>();
        try {
            long now = android.os.SystemClock.elapsedRealtime() * 1000;
            for (ScanResult r : wifi.getScanResults()) {
                if (now - r.timestamp > 120_000_000L) continue; // older than 2 minutes
                String ssid = r.getWifiSsid() != null ? r.getWifiSsid().toString().replace("\"", "") : "";
                for (Kind k : Kind.values()) if (ssid.startsWith(k.prefix)) seen.add(k);
            }
            //noinspection deprecation
            wifi.startScan(); // for the next look (Android allows a few a minute)
        } catch (SecurityException ignored) {
            // no location permission: the scan is not readable
        }
        // The phone's own Wi-Fi may be the camera's (joined in Settings, or for the camera's app).
        try {
            //noinspection deprecation
            WifiInfo w = wifi.getConnectionInfo();
            String ssid = w != null && w.getSSID() != null ? w.getSSID().replace("\"", "") : "";
            for (Kind k : Kind.values()) if (ssid.startsWith(k.prefix)) seen.add(k);
        } catch (SecurityException ignored) {
            // not readable
        }
        for (Kind k : order) if (seen.contains(k)) return k;
        // None in sight: take turns among the cameras joined before (never the first-time dialog
        // by guesswork); with none joined yet, look for the DC-1 as before.
        List<Kind> joined = new ArrayList<>();
        for (Kind k : order) if (known.getString(ssidKey(k), null) != null && known.getString(bssidKey(k), null) != null) joined.add(k);
        if (joined.isEmpty()) return Kind.DC1;
        guessed = true;
        return joined.get(turn % joined.size());
    }

    private static String ssidKey(Kind k) {
        return k == Kind.DC1 ? "ssid" : k.id() + "ssid";
    }

    private static String bssidKey(Kind k) {
        return k == Kind.DC1 ? "bssid" : k.id() + "bssid";
    }

    /** True when a first-time request found no camera (or the user cancelled): hold again to retry. */
    static boolean notFound() {
        return notFound;
    }

    static void addListener(Listener l) {
        listeners.add(l);
    }

    static void removeListener(Listener l) {
        listeners.remove(l);
    }

    /** Records the camera's MAC (cmd 9091), from which its SSID and BSSID follow. */
    static void remember(String mac) {
        mac = mac.trim().toLowerCase(Locale.ROOT);
        if (!mac.matches("[0-9a-f]{12}")) return;
        known.edit().putString("ssid", "DC-1_" + mac).putString("bssid", mac.replaceAll("(..)(?!$)", "$1:")).apply();
    }

    /** The camera's network, waiting up to {@code ms} while the link is being (re)joined. */
    static Network await(long ms) throws InterruptedException {
        long until = System.currentTimeMillis() + ms;
        while (true) {
            Network n = network;
            if (n != null) return n;
            synchronized (lock) {
                if (holders.isEmpty() || notFound) return null;
            }
            if (System.currentTimeMillis() > until) return null;
            Thread.sleep(150);
        }
    }

    private static void open() {
        Kind k = pick();
        boolean guess = guessed;
        if (guess) turn++;
        String ssid = known.getString(ssidKey(k), null), bssid = known.getString(bssidKey(k), null);
        boolean exact = ssid != null && bssid != null;
        WifiNetworkSpecifier.Builder spec = new WifiNetworkSpecifier.Builder().setWpa2Passphrase(PASSWORD);
        if (exact) spec.setSsid(ssid).setBssid(MacAddress.fromString(bssid));
        else spec.setSsidPattern(new PatternMatcher(k.prefix, PatternMatcher.PATTERN_PREFIX));
        NetworkRequest req = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(spec.build())
            .build();
        // FLAG_INCLUDE_LOCATION_INFO: the joined network's SSID and BSSID, to rejoin it without the dialog.
        ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback(ConnectivityManager.NetworkCallback.FLAG_INCLUDE_LOCATION_INFO) {
            @Override
            public void onAvailable(@NonNull Network n) {
                synchronized (lock) {
                    if (callback != this) return;
                    network = n;
                }
                turn = 0;
                known.edit().putString("last", k.id()).apply();
                tell(n);
            }

            @Override
            public void onCapabilitiesChanged(@NonNull Network n, @NonNull NetworkCapabilities caps) {
                // The DC-1's SSID and BSSID come from its MAC (remember); the H68's from the network.
                if (k == Kind.DC1 || !(caps.getTransportInfo() instanceof WifiInfo)) return;
                WifiInfo w = (WifiInfo) caps.getTransportInfo();
                String s = w.getSSID() != null ? w.getSSID().replace("\"", "") : "", b = w.getBSSID();
                if (s.startsWith(k.prefix) && b != null && !b.equals("02:00:00:00:00:00") && !b.equals(known.getString(bssidKey(k), null)))
                    known.edit().putString(ssidKey(k), s).putString(bssidKey(k), b.toLowerCase(Locale.ROOT)).apply();
            }

            @Override
            public void onLost(@NonNull Network n) {
                down(this);
            }

            @Override
            public void onUnavailable() {
                down(this);
            }
        };
        synchronized (lock) {
            if (holders.isEmpty() || callback != null) return;
            callback = cb;
            kind = k;
            asking = !exact;
        }
        // A known camera: give up after 8 s and ask again (its Wi-Fi may be off; each new request
        // makes Android scan again, and a known camera joins in 2 to 4 s); after 6 s if
        // it was only a guess, as the scan started by pick() may show the other camera by then
        // (a known camera joins in 2 to 4 s). The first time, leave the user two minutes to
        // switch the camera on and pick it.
        cm.requestNetwork(req, cb, !exact ? 120_000 : guess ? 6_000 : 8_000);
    }

    private static void down(ConnectivityManager.NetworkCallback cb) {
        boolean again;
        synchronized (lock) {
            if (callback != cb) return;
            callback = null;
            network = null;
            // Rejoin a known camera silently; never put the "Connect to device" dialog up again
            // by itself after the user cancelled it or no camera was found.
            // Also look again on "auto": the other camera may be on now.
            again = !holders.isEmpty() && (known.getString(ssidKey(kind), null) != null || (choice().equals("auto") && pick() != kind));
            if (!again && !holders.isEmpty()) notFound = true;
        }
        unregister(cb);
        tell(null);
        if (again) main.postDelayed(reopen, 1000);
    }

    private static void unregister(ConnectivityManager.NetworkCallback cb) {
        try {
            cm.unregisterNetworkCallback(cb);
        } catch (IllegalArgumentException ignored) {
            // Android has released it already
        }
    }

    private static void tell(Network n) {
        main.post(() -> {
            for (Listener l : listeners) l.onLink(n);
        });
    }
}
