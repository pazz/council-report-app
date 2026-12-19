package io.github.pazz.cyclelane;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.MacAddress;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.PatternMatcher;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Joins the helmet camera's Wi-Fi and talks HTTP to the camera over it.
 *
 * The camera's Wi-Fi has no internet, so Android keeps mobile data as the default network and a
 * plain request to 192.168.1.254 goes nowhere. This plugin asks for the camera's network with a
 * WifiNetworkSpecifier (Android shows its own "connect to device" dialog the first time) and opens
 * every connection on that network, so the rest of the app keeps using mobile data. The protocol
 * itself is in src/lib/dc1.ts.
 *
 * The request belongs to the app process, not to one plugin instance: Android can recreate the
 * activity (and with it the WebView and this plugin) at any time, and releasing the request then
 * would cancel the user's "connect to device" dialog. Android drops it when the process ends.
 */
@CapacitorPlugin(
    name = "Dc1Camera",
    // Android 17 drops an app's packets to local-network addresses without this one.
    permissions = { @Permission(alias = "localNetwork", strings = { "android.permission.ACCESS_LOCAL_NETWORK" }) }
)
public class Dc1CameraPlugin extends Plugin {

    private static final String HOST = "192.168.1.254";
    private static final ExecutorService io = Executors.newCachedThreadPool();
    private static final Object lock = new Object();
    private static ConnectivityManager.NetworkCallback callback; // the open request, if any
    private static final List<PluginCall> waiting = new ArrayList<>(); // connect calls awaiting it
    private static volatile Network network;
    private static volatile Dc1CameraPlugin current; // the live instance, for events
    private ConnectivityManager cm;

    @Override
    public void load() {
        cm = (ConnectivityManager) getContext().getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        current = this;
    }

    private static void emit(boolean connected) {
        Dc1CameraPlugin p = current;
        if (p != null) p.notifyListeners("state", state(connected));
    }

    private static void answer(boolean found) {
        List<PluginCall> calls;
        synchronized (lock) {
            calls = new ArrayList<>(waiting);
            waiting.clear();
        }
        for (PluginCall c : calls) {
            if (found) c.resolve(state(true));
            else c.reject("Camera not found. Is its Wi-Fi on?", "NOT_FOUND");
        }
    }

    /**
     * Options: ssid and bssid of a camera seen before (connects without asking), or else ssidPrefix
     * (Android lists matching networks for the user to pick); password; timeoutMs.
     */
    @PluginMethod
    public void connect(PluginCall call) {
        if (android.os.Build.VERSION.SDK_INT >= 37 && getPermissionState("localNetwork") != PermissionState.GRANTED) {
            requestPermissionForAlias("localNetwork", call, "afterLocalNetwork");
            return;
        }
        connectNow(call);
    }

    @PermissionCallback
    private void afterLocalNetwork(PluginCall call) {
        if (getPermissionState("localNetwork") == PermissionState.GRANTED) connectNow(call);
        else call.reject("The app needs the “nearby devices” permission to reach the camera.", "DENIED");
    }

    private void connectNow(PluginCall call) {
        synchronized (lock) {
            if (network != null) {
                call.resolve(state(true));
                return;
            }
            if (callback != null) {
                waiting.add(call); // a request is open already (its dialog may be showing): wait for it
                return;
            }
        }
        // Already on the camera's Wi-Fi (joined in Settings, say): use that network.
        io.execute(() -> {
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && reachable(n)) {
                    synchronized (lock) {
                        if (network == null) network = n;
                    }
                    call.resolve(state(true));
                    return;
                }
            }
            request(call);
        });
    }

    // The camera: from connect's options, or from remember() once the app has read its MAC.
    private static String ssid, bssid, password = "12345678";
    private static volatile boolean wanted; // keep the link up: from connect until disconnect
    private static int retries;

    /** The camera's exact SSID and BSSID, so that a dropped link can be rejoined without the dialog. */
    @PluginMethod
    public void remember(PluginCall call) {
        ssid = call.getString("ssid");
        bssid = call.getString("bssid");
        call.resolve();
    }

    private void request(PluginCall call) {
        if (call.getString("ssid") != null && call.getString("bssid") != null) {
            ssid = call.getString("ssid");
            bssid = call.getString("bssid");
        }
        password = call.getString("password", password);
        synchronized (lock) {
            if (network != null) {
                call.resolve(state(true)); // another call got there first while this one was probing
                return;
            }
            waiting.add(call);
            if (callback != null) return;
            wanted = true;
            retries = 0;
        }
        open(ssid != null && bssid != null ? null : call.getString("ssidPrefix", "DC-1"), call.getInt("timeoutMs", 30000));
    }

    // Asks Android for the camera's network: by exact SSID and BSSID (no dialog once the user has
    // approved it) or, the first time, by SSID prefix (Android lists matches for the user to pick).
    private void open(String prefix, int timeoutMs) {
        WifiNetworkSpecifier.Builder spec = new WifiNetworkSpecifier.Builder();
        if (prefix == null) spec.setSsid(ssid).setBssid(MacAddress.fromString(bssid));
        else spec.setSsidPattern(new PatternMatcher(prefix, PatternMatcher.PATTERN_PREFIX));
        spec.setWpa2Passphrase(password);
        NetworkRequest req = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(spec.build())
            .build();

        ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network n) {
                synchronized (lock) {
                    if (callback != this) return;
                    network = n;
                    retries = 0;
                }
                answer(true);
                emit(true);
            }

            // The camera gives 30-second DHCP leases, and Android lets the address of this
            // secondary, local-only link expire instead of renewing it, so the link drops every
            // half minute. Rejoin at once; get() waits for it.
            @Override
            public void onLost(Network n) {
                synchronized (lock) {
                    if (callback != this) return;
                    network = null;
                }
                linkDown(this);
            }

            @Override
            public void onUnavailable() {
                synchronized (lock) {
                    if (callback != this) return;
                }
                linkDown(this);
            }
        };
        synchronized (lock) {
            callback = cb;
        }
        cm.requestNetwork(req, cb, timeoutMs);
    }

    private void linkDown(ConnectivityManager.NetworkCallback cb) {
        boolean again;
        synchronized (lock) {
            if (callback != cb) return;
            callback = null;
            network = null;
            again = wanted && waiting.isEmpty() && ssid != null && bssid != null && retries++ < 3;
            if (!again) wanted = false;
        }
        try {
            cm.unregisterNetworkCallback(cb);
        } catch (IllegalArgumentException ignored) {
            // Android has released it already
        }
        if (again) {
            open(null, 20000);
        } else {
            answer(false);
            emit(false);
        }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        release();
        call.resolve();
    }

    private void release() {
        ConnectivityManager.NetworkCallback cb;
        synchronized (lock) {
            wanted = false;
            cb = callback;
            callback = null;
            network = null;
        }
        if (cb != null) {
            try {
                cm.unregisterNetworkCallback(cb);
            } catch (IllegalArgumentException ignored) {
                // already released
            }
        }
        answer(false);
    }

    // The camera's network, waiting while a dropped link is rejoined.
    private static Network awaitNetwork(long ms) {
        long until = System.currentTimeMillis() + ms;
        while (true) {
            Network n = network;
            if (n != null || !wanted || System.currentTimeMillis() > until) return n;
            try {
                Thread.sleep(150);
            } catch (InterruptedException e) {
                return null;
            }
        }
    }

    /**
     * GET on the camera. Options: path, binary (answer as base64), timeoutMs. If the link is
     * down, waits for it to come back; a connection that fails before the request is sent is
     * tried again, so a command is never sent twice.
     */
    @PluginMethod
    public void get(PluginCall call) {
        String path = call.getString("path", "/");
        boolean binary = Boolean.TRUE.equals(call.getBoolean("binary", false));
        int timeout = call.getInt("timeoutMs", 15000);
        io.execute(() -> {
            for (int attempt = 0; ; attempt++) {
                Network n = awaitNetwork(20000);
                if (n == null) {
                    call.reject("Not connected to the camera.", "NOT_CONNECTED");
                    return;
                }
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) n.openConnection(new URL("http://" + HOST + path));
                    c.setConnectTimeout(3000);
                    c.setReadTimeout(timeout);
                    try {
                        c.connect();
                    } catch (IOException e) {
                        if (attempt < 3) {
                            Thread.sleep(500);
                            continue; // nothing reached the camera: safe to try again
                        }
                        throw e;
                    }
                    int status = c.getResponseCode();
                    if (status != 200) throw new IOException("The camera answered HTTP " + status + " for " + path);
                    byte[] body = readAll(c.getInputStream());
                    JSObject out = new JSObject();
                    out.put("contentType", c.getContentType());
                    if (binary) out.put("base64", Base64.encodeToString(body, Base64.NO_WRAP));
                    else out.put("text", new String(body, "UTF-8"));
                    call.resolve(out);
                    return;
                } catch (IOException e) {
                    call.reject(e.getMessage() != null ? e.getMessage() : "No answer from the camera.", "IO", e);
                    return;
                } catch (InterruptedException e) {
                    call.reject("Interrupted.", "IO");
                    return;
                } finally {
                    if (c != null) c.disconnect();
                }
            }
        });
    }

    private boolean reachable(Network n) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) n.openConnection(new URL("http://" + HOST + "/?custom=1&cmd=3016"));
            c.setConnectTimeout(1500);
            c.setReadTimeout(1500);
            return c.getResponseCode() == 200 && new String(readAll(c.getInputStream()), "UTF-8").contains("<Cmd>3016</Cmd>");
        } catch (IOException e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            for (int r; (r = s.read(buf)) > 0; ) out.write(buf, 0, r);
            return out.toByteArray();
        }
    }

    private static JSObject state(boolean connected) {
        JSObject o = new JSObject();
        o.put("connected", connected);
        return o;
    }

    @Override
    protected void handleOnDestroy() {
        if (current == this) current = null; // the request stays: see the class comment
    }
}
