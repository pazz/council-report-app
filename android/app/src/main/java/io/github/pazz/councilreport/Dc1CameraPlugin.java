package io.github.pazz.councilreport;

import android.net.Network;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lets the web app talk to the helmet camera (src/lib/helmet.ts, protocol in src/lib/dc1.ts) over
 * the app's camera link (Dc1Link). The web app holds the link from connect until disconnect.
 */
@CapacitorPlugin(
    name = "Dc1Camera",
    // Android 17 drops an app's packets to local-network addresses without this one.
    permissions = { @Permission(alias = "localNetwork", strings = { "android.permission.ACCESS_LOCAL_NETWORK" }) }
)
public class Dc1CameraPlugin extends Plugin {

    private static final Object WEB_APP = new Object(); // the web app's hold on the link
    private static final ExecutorService io = Executors.newCachedThreadPool();
    private final Dc1Link.Listener onLink = n -> notifyListeners("state", state(n != null));

    @Override
    public void load() {
        Dc1Link.init(getContext());
        Dc1Link.addListener(onLink);
    }

    @Override
    protected void handleOnDestroy() {
        Dc1Link.removeListener(onLink);
    }

    /** Joins the camera's Wi-Fi. Options: timeoutMs. */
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
        Dc1Link.hold(WEB_APP);
        int timeout = call.getInt("timeoutMs", 30000);
        io.execute(() -> {
            try {
                if (Dc1Link.await(timeout) != null) {
                    call.resolve(state(true));
                    return;
                }
            } catch (InterruptedException ignored) {
                // fall through
            }
            call.reject("Camera not found. Is its Wi-Fi on?", "NOT_FOUND");
        });
    }

    /** The camera's MAC (cmd 9091), so the link can be joined again without Android's dialog. */
    @PluginMethod
    public void remember(PluginCall call) {
        Dc1Link.remember(call.getString("mac", ""));
        call.resolve();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        Dc1Link.release(WEB_APP);
        call.resolve();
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
                HttpURLConnection c = null;
                try {
                    Network n = Dc1Link.await(20000);
                    if (n == null) {
                        call.reject("Not connected to the camera.", "NOT_CONNECTED");
                        return;
                    }
                    c = (HttpURLConnection) n.openConnection(new URL("http://" + Dc1Link.HOST + path));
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
}
