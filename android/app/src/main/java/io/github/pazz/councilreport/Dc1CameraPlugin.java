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
 * Lets the web app talk to the helmet camera (src/lib/helmet.ts) over the app's camera link
 * (CameraLink). The web app holds the link from connect until disconnect. The DC-1 is spoken to
 * over HTTP from the web app (src/lib/dc1.ts, through get); the H68 over UDP, here (H68.java).
 */
@CapacitorPlugin(
    name = "Dc1Camera",
    // Android 17 drops an app's packets to local-network addresses without this one.
    permissions = { @Permission(alias = "localNetwork", strings = { "android.permission.ACCESS_LOCAL_NETWORK" }) }
)
public class Dc1CameraPlugin extends Plugin {

    private static final Object WEB_APP = new Object(); // the web app's hold on the link
    private static final ExecutorService io = Executors.newCachedThreadPool();
    private final CameraLink.Listener onLink = n -> notifyListeners("state", state(n != null));

    @Override
    public void load() {
        CameraLink.init(getContext());
        CameraLink.addListener(onLink);
    }

    @Override
    protected void handleOnDestroy() {
        CameraLink.removeListener(onLink);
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
        CameraLink.hold(WEB_APP);
        // A camera not joined before: leave the user time for Android's dialog.
        int timeout = Math.max(call.getInt("timeoutMs", 30000), CameraLink.asking() ? 120_000 : 0);
        io.execute(() -> {
            try {
                if (CameraLink.await(timeout) != null) {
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
        CameraLink.remember(call.getString("mac", ""));
        call.resolve();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        CameraLink.release(WEB_APP);
        call.resolve();
    }

    /** Which camera the user chose in Settings ("auto", "dc1" or "h68"). */
    @PluginMethod
    public void getChoice(PluginCall call) {
        JSObject o = new JSObject();
        o.put("choice", CameraLink.choice());
        call.resolve(o);
    }

    @PluginMethod
    public void setChoice(PluginCall call) {
        CameraLink.choose(call.getString("choice", "auto"));
        call.resolve();
    }

    /** The H68's photo count (and, with setClock, its clock set from the phone's); also keeps the link busy. */
    @PluginMethod
    public void h68Status(PluginCall call) {
        boolean setClock = Boolean.TRUE.equals(call.getBoolean("setClock", false));
        io.execute(() -> {
            try {
                H68 h = h68();
                if (setClock) h.setClock(new java.util.Date());
                H68.Status st = h.status();
                JSObject o = new JSObject();
                o.put("photos", st.photos);
                o.put("videos", st.videos);
                call.resolve(o);
            } catch (IOException | RuntimeException e) {
                call.reject(String.valueOf(e.getMessage()), "IO", e);
            }
        });
    }

    /** The H68's photos: name, folder, size, takenAt (ms) and ref (the app's name for it). */
    @PluginMethod
    public void h68Photos(PluginCall call) {
        io.execute(() -> {
            try {
                com.getcapacitor.JSArray list = new com.getcapacitor.JSArray();
                for (H68.Entry e : h68().photos(1)) {
                    JSObject o = new JSObject();
                    o.put("name", e.name);
                    o.put("folder", e.folder);
                    o.put("size", e.size);
                    o.put("takenAt", e.time.getTime());
                    o.put("ref", e.ref());
                    list.put(o);
                }
                JSObject out = new JSObject();
                out.put("photos", list);
                call.resolve(out);
            } catch (IOException | RuntimeException e) {
                call.reject(String.valueOf(e.getMessage()), "IO", e);
            }
        });
    }

    /** One photo from the H68's card, as base64. Options: folder, name, size (from h68Photos). */
    @PluginMethod
    public void h68Download(PluginCall call) {
        io.execute(() -> {
            java.io.File tmp = null;
            try {
                H68.Entry e = new H68.Entry();
                e.folder = call.getString("folder", "");
                e.name = call.getString("name", "");
                e.size = call.getData().optLong("size", 0);
                if (e.size <= 0 || e.size > 64_000_000) throw new IOException("Bad size for " + e.name);
                tmp = java.io.File.createTempFile("h68", ".jpg", getContext().getCacheDir());
                h68().download(e, tmp);
                byte[] body = readAll(new java.io.FileInputStream(tmp));
                JSObject out = new JSObject();
                out.put("contentType", "image/jpeg");
                out.put("base64", Base64.encodeToString(body, Base64.NO_WRAP));
                call.resolve(out);
            } catch (IOException | RuntimeException e) {
                call.reject(String.valueOf(e.getMessage()), "IO", e);
            } finally {
                //noinspection ResultOfMethodCallIgnored
                if (tmp != null) tmp.delete();
            }
        });
    }

    private static H68 h68() throws IOException {
        try {
            Network n = CameraLink.await(20000);
            if (n == null || CameraLink.kind() != CameraLink.Kind.H68) throw new IOException("Not connected to the H68 camera.");
            return H68.on(n);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted.");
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
                HttpURLConnection c = null;
                try {
                    Network n = CameraLink.await(20000);
                    if (n == null) {
                        call.reject("Not connected to the camera.", "NOT_CONNECTED");
                        return;
                    }
                    c = (HttpURLConnection) n.openConnection(new URL("http://" + CameraLink.HOST + path));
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
        o.put("kind", CameraLink.kind().id());
        return o;
    }
}
