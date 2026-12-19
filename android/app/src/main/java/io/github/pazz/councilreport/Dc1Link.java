package io.github.pazz.councilreport;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.MacAddress;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.Handler;
import android.os.Looper;
import android.os.PatternMatcher;
import androidx.annotation.NonNull;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The app's one link to the helmet camera's Wi-Fi, shared by the web app (Dc1CameraPlugin) and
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
 */
final class Dc1Link {

    static final String HOST = "192.168.1.254";
    private static final String PASSWORD = "12345678", PREFIX = "DC-";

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
    private static ConnectivityManager.NetworkCallback callback; // the open request, if any
    private static volatile Network network;
    private static volatile boolean notFound; // a first-time request ended without a camera
    private static final Runnable reopen = Dc1Link::open;

    private Dc1Link() {}

    static void init(Context context) {
        synchronized (lock) {
            if (cm != null) return;
            Context app = context.getApplicationContext();
            cm = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
            known = app.getSharedPreferences("dc1", Context.MODE_PRIVATE);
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
        String ssid = known.getString("ssid", null), bssid = known.getString("bssid", null);
        boolean exact = ssid != null && bssid != null;
        WifiNetworkSpecifier.Builder spec = new WifiNetworkSpecifier.Builder().setWpa2Passphrase(PASSWORD);
        if (exact) spec.setSsid(ssid).setBssid(MacAddress.fromString(bssid));
        else spec.setSsidPattern(new PatternMatcher(PREFIX, PatternMatcher.PATTERN_PREFIX));
        NetworkRequest req = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(spec.build())
            .build();
        ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network n) {
                synchronized (lock) {
                    if (callback != this) return;
                    network = n;
                }
                tell(n);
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
        }
        // A known camera: give up after 20 s and ask again (its Wi-Fi may be off). The first
        // time, leave the user two minutes to switch the camera on and pick it.
        cm.requestNetwork(req, cb, exact ? 20_000 : 120_000);
    }

    private static void down(ConnectivityManager.NetworkCallback cb) {
        boolean again;
        synchronized (lock) {
            if (callback != cb) return;
            callback = null;
            network = null;
            // Rejoin a known camera silently; never put the "Connect to device" dialog up again
            // by itself after the user cancelled it or no camera was found.
            again = !holders.isEmpty() && known.getString("ssid", null) != null;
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
