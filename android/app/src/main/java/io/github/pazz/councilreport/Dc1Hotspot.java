package io.github.pazz.councilreport;

import android.content.Context;
import android.net.wifi.SoftApConfiguration;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiSsid;
import android.util.Log;
import java.net.Inet4Address;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

/**
 * The app's own Wi-Fi hotspot ("local-only": no internet shared, so the phone's mobile data and Wi-Fi
 * are left alone), with a fixed name and password so that the helmet camera, once set to station
 * mode, joins it by itself. Android 17 lets an app choose these (startLocalOnlyHotspotWithConfiguration).
 * Experimental: see docs/dc1-protocol.md, "Station mode".
 */
final class Dc1Hotspot {
    private static final String TAG = "Dc1Hotspot";
    private static WifiManager.LocalOnlyHotspotReservation reservation;

    interface Result {
        void done(String error);
    }

    private Dc1Hotspot() {}

    static synchronized boolean isOn() {
        return reservation != null;
    }

    static void start(Context ctx, String ssid, String pass, Result result) {
        synchronized (Dc1Hotspot.class) {
            if (reservation != null) {
                result.done(null);
                return;
            }
        }
        WifiManager wifi = ctx.getApplicationContext().getSystemService(WifiManager.class);
        SoftApConfiguration config = new SoftApConfiguration.Builder()
                .setWifiSsid(WifiSsid.fromBytes(ssid.getBytes(StandardCharsets.UTF_8)))
                .setPassphrase(pass, SoftApConfiguration.SECURITY_TYPE_WPA2_PSK)
                // 2.4 GHz: the camera's Wi-Fi is 2.4 GHz only.
                .setChannels(single(SoftApConfiguration.BAND_2GHZ, 0))
                .build();
        try {
            wifi.startLocalOnlyHotspotWithConfiguration(config, ctx.getMainExecutor(), new WifiManager.LocalOnlyHotspotCallback() {
                @Override
                public void onStarted(WifiManager.LocalOnlyHotspotReservation r) {
                    synchronized (Dc1Hotspot.class) {
                        reservation = r;
                    }
                    Log.i(TAG, "started: " + r.getSoftApConfiguration());
                    result.done(null);
                }

                @Override
                public void onStopped() {
                    synchronized (Dc1Hotspot.class) {
                        reservation = null;
                    }
                    Log.i(TAG, "stopped");
                }

                @Override
                public void onFailed(int reason) {
                    synchronized (Dc1Hotspot.class) {
                        reservation = null; // also when it fails after starting
                    }
                    Log.w(TAG, "failed: " + reason);
                    result.done("hotspot failed, reason " + reason);
                }
            });
        } catch (SecurityException | IllegalStateException | IllegalArgumentException e) {
            result.done(e.toString());
        }
    }

    static synchronized void stop() {
        if (reservation != null) reservation.close();
        reservation = null;
    }

    private static android.util.SparseIntArray single(int band, int channel) {
        android.util.SparseIntArray a = new android.util.SparseIntArray();
        a.put(band, channel);
        return a;
    }

    /**
     * The hotspot's own address and prefix length, such as 10.111.8.229/24; null if not up. It is the
     * Wi-Fi interface with an IPv4 address that no network Android knows of uses (the phone's own
     * Wi-Fi and the camera link are networks; a local-only hotspot is not).
     */
    static InterfaceAddress address(Context ctx) {
        try {
            java.util.Set<String> used = new java.util.HashSet<>();
            android.net.ConnectivityManager cm = ctx.getSystemService(android.net.ConnectivityManager.class);
            for (android.net.Network n : cm.getAllNetworks()) {
                android.net.LinkProperties lp = cm.getLinkProperties(n);
                if (lp != null && lp.getInterfaceName() != null) used.add(lp.getInterfaceName());
            }
            Log.i(TAG, "interfaces used by networks: " + used);
            for (NetworkInterface i : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                String n = i.getName();
                Log.i(TAG, "interface seen: " + n + " up=" + i.isUp() + " " + i.getInterfaceAddresses());
                if (!i.isUp() || used.contains(n) || !(n.startsWith("wlan") || n.startsWith("ap") || n.startsWith("swlan"))) continue;
                for (InterfaceAddress a : i.getInterfaceAddresses())
                    if (a.getAddress() instanceof Inet4Address) {
                        Log.i(TAG, "interface " + n + " " + a.getAddress().getHostAddress() + "/" + a.getNetworkPrefixLength());
                        return a;
                    }
            }
        } catch (java.net.SocketException e) {
            Log.w(TAG, "interfaces: " + e);
        }
        return null;
    }
}
