package io.github.pazz.councilreport;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.MacAddress;
import android.net.NetworkRequest;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PatternMatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageCapture;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.core.content.ContextCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.rtsp.RtspMediaSource;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * Full-screen live view from the helmet camera, for use while cycling (the camera sends both lenses
 * in one picture), and big buttons for a helmet or phone photo.
 * Photos go to files/inbox with a JSON note (time, phone position); the web app imports them.
 */
public class LiveActivity extends AppCompatActivity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService beat = Executors.newSingleThreadScheduledExecutor();
    private final List<ExoPlayer> players = new ArrayList<>();
    private ConnectivityManager cm;
    private volatile ConnectivityManager.NetworkCallback wifi;
    private SharedPreferences known; // the camera joined last time: its SSID and BSSID
    private boolean beating;
    private volatile Dc1 cam;
    private Network network;
    private PlayerView big;
    private TextView status;
    private Button helmet;
    private ImageCapture phone;
    private LocationManager lm;
    private Location fix;
    private final LocationListener onFix = l -> fix = l;

    private final ActivityResultLauncher<String[]> ask = registerForActivityResult(
        new ActivityResultContracts.RequestMultiplePermissions(),
        granted -> start()
    );

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(layout());
        ask.launch(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.CAMERA, Manifest.permission.NEARBY_WIFI_DEVICES,
            // Android 17: without it, traffic to the camera's address silently times out.
            "android.permission.ACCESS_LOCAL_NETWORK" });
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private View layout() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.setFitsSystemWindows(true);

        big = video();
        root.addView(big, new FrameLayout.LayoutParams(-1, -1));

        status = new TextView(this);
        status.setTextColor(Color.WHITE);
        status.setTextSize(18);
        status.setBackgroundColor(0x99000000);
        status.setPadding(dp(12), dp(8), dp(12), dp(8));
        status.setText("Connecting to the helmet camera… (press its button twice)");
        root.addView(status, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));

        LinearLayout bar = new LinearLayout(this);
        bar.setPadding(dp(8), dp(8), dp(8), dp(8));
        helmet = button("Helmet photo", 0xFFB3261E, v -> helmetPhoto());
        helmet.setEnabled(false);
        Button phoneBtn = button("Phone photo", 0xFF2C5F4F, v -> phonePhoto());
        Button done = button("Done", 0xFF444444, v -> finish());
        bar.addView(helmet, new LinearLayout.LayoutParams(0, dp(110), 2));
        bar.addView(phoneBtn, new LinearLayout.LayoutParams(0, dp(110), 2));
        bar.addView(done, new LinearLayout.LayoutParams(0, dp(110), 1));
        root.addView(bar, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        return root;
    }

    private PlayerView video() {
        PlayerView v = new PlayerView(this);
        v.setUseController(false);
        v.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        return v;
    }

    private Button button(String text, int colour, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextSize(22);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(colour);
        b.setOnClickListener(click);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
        lp.setMargins(dp(4), 0, dp(4), 0);
        b.setLayoutParams(lp);
        return b;
    }

    private void say(String text) {
        main.post(() -> status.setText(text));
    }

    private void start() {
        startLocation();
        startPhoneCamera();
        connect();
    }

    @SuppressLint("MissingPermission")
    private void startLocation() {
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        try {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, onFix);
        } catch (SecurityException | IllegalArgumentException e) {
            lm = null; // no permission or no GPS: photos are saved without a position
        }
    }

    private void startPhoneCamera() {
        var future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                phone = new ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY).build();
                // An unseen preview keeps the camera running, so exposure and focus are ready when
                // the button is pressed; without one the photo came out black.
                androidx.camera.core.Preview unseen = new androidx.camera.core.Preview.Builder().build();
                unseen.setSurfaceProvider(ContextCompat.getMainExecutor(this), request -> {
                    android.graphics.SurfaceTexture texture = new android.graphics.SurfaceTexture(0);
                    texture.setDefaultBufferSize(request.getResolution().getWidth(), request.getResolution().getHeight());
                    android.view.Surface surface = new android.view.Surface(texture);
                    request.provideSurface(surface, ContextCompat.getMainExecutor(this), r -> {
                        surface.release();
                        texture.release();
                    });
                });
                future.get().bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, unseen, phone);
            } catch (Exception e) {
                phone = null;
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void connect() {
        if (isFinishing() || isDestroyed()) return;
        cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        known = getSharedPreferences("dc1", MODE_PRIVATE);
        String ssid = known.getString("ssid", null), bssid = known.getString("bssid", null);
        // An exact SSID and BSSID that the user approved once is joined without Android's dialog;
        // the first time, Android lists the cameras matching the prefix for the user to pick.
        WifiNetworkSpecifier.Builder spec = new WifiNetworkSpecifier.Builder().setWpa2Passphrase("12345678");
        if (ssid != null && bssid != null) spec.setSsid(ssid).setBssid(MacAddress.fromString(bssid));
        else spec.setSsidPattern(new PatternMatcher("DC-", PatternMatcher.PATTERN_PREFIX));
        NetworkRequest req = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(spec.build())
            .build();
        wifi = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network n) {
                if (wifi != this) return;
                network = n;
                cam = new Dc1(n);
                io.execute(LiveActivity.this::setUp);
            }

            // The camera gives 30-second DHCP leases, and Android lets the address of this
            // secondary, local-only link expire, so the link drops every half minute or so.
            @Override
            public void onLost(@NonNull Network n) {
                if (wifi != this) return;
                down("Camera Wi-Fi lost, rejoining…");
            }

            @Override
            public void onUnavailable() {
                if (wifi != this) return;
                down("Camera not found. Press its button twice; still looking…");
            }
        };
        cm.requestNetwork(req, wifi, ssid != null ? 20_000 : 120_000);
    }

    // Drops the link and asks again: silently for a known camera, which also covers the camera
    // turning its Wi-Fi off for a while.
    private void down(String text) {
        ConnectivityManager.NetworkCallback old = wifi;
        wifi = null;
        cam = null;
        network = null;
        try {
            cm.unregisterNetworkCallback(old);
        } catch (IllegalArgumentException ignored) {
            // released already
        }
        say(text);
        main.post(() -> {
            helmet.setEnabled(false);
            stopVideo();
        });
        main.postDelayed(this::connect, 1000);
    }

    // The same start-up as Viidure, minus what it only displays: clock, movie mode, live view on.
    private void setUp() {
        Dc1 c = cam;
        if (c == null) return;
        try {
            // Right after joining, the first request sometimes times out; give it a few goes.
            String mac = null;
            for (int i = 0; mac == null; i++) {
                try {
                    mac = c.string(9091).toLowerCase(Locale.ROOT);
                } catch (IOException e) {
                    if (i >= 4 || cam != c) throw e;
                    Thread.sleep(1000);
                }
            }
            if (mac.matches("[0-9a-f]{12}")) known.edit()
                .putString("ssid", "DC-1_" + mac)
                .putString("bssid", mac.replaceAll("(..)(?!$)", "$1:"))
                .apply();
            Date now = new Date();
            c.cmd(3005, "&str=" + new SimpleDateFormat("yyyy-MM-dd", Locale.UK).format(now));
            c.cmd(3006, "&str=" + new SimpleDateFormat("HH:mm:ss", Locale.UK).format(now));
            // Movie mode and live view on, as Viidure does; while recording the camera refuses
            // 2015 with -13 (already on), so a refusal of either is not an error.
            for (String[] m : new String[][] { { "3001", "&par=1" }, { "2015", "&par=1" } }) {
                try {
                    c.cmd(Integer.parseInt(m[0]), m[1]);
                } catch (IOException e) {
                    if (!e.getMessage().startsWith("Camera refused")) throw e;
                }
            }
            List<String> links = c.liveLinks();
            if (!beating) {
                beating = true;
                beat.scheduleWithFixedDelay(() -> {
                    try {
                        Dc1 b = cam;
                        if (b != null) b.cmd(3016);
                    } catch (IOException ignored) {
                        // a missed heartbeat is harmless; onLost reports a real drop
                    }
                }, 4, 4, TimeUnit.SECONDS);
            }
            main.post(() -> {
                if (cam != c) return;
                helmet.setEnabled(true);
            });
            play(links);
            say(links.isEmpty() ? "Connected, but the camera gave no live view." : "Live");
        } catch (IOException e) {
            if (cam == c) say("Camera did not answer: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    // Every (re)start needs a fresh stream address from the camera (see Dc1.playable), so look it
    // up on the io thread, then start the players on the main thread.
    private void play(List<String> links) {
        main.post(this::stopVideo);
        io.execute(() -> {
            Dc1 c = cam;
            if (c == null) return;
            List<String> addresses = new ArrayList<>();
            try {
                for (String link : links) addresses.add(c.playable(link));
            } catch (IOException e) {
                main.postDelayed(() -> play(links), 1000);
                return;
            }
            main.post(() -> {
                if (cam == c) start(links, addresses);
            });
        });
    }

    private void start(List<String> links, List<String> addresses) {
        stopVideo();
        playing = links;
        lastPosition = -1;
        stalledSince = System.currentTimeMillis();
        main.removeCallbacks(watchdog);
        main.postDelayed(watchdog, 1000);
        for (String link : addresses) {
            // The Pixel's hardware H.265 decoder fails on this stream (CodecException 0x80000000):
            // try software decoders first; 848x480 is light work for them.
            androidx.media3.exoplayer.mediacodec.MediaCodecSelector software = (mime, secure, tunneling) -> {
                List<androidx.media3.exoplayer.mediacodec.MediaCodecInfo> all = new ArrayList<>(
                    androidx.media3.exoplayer.mediacodec.MediaCodecSelector.DEFAULT.getDecoderInfos(mime, secure, tunneling));
                all.sort((a, b) -> Boolean.compare(a.hardwareAccelerated, b.hardwareAccelerated));
                return all;
            };
            ExoPlayer p = new ExoPlayer.Builder(this, new androidx.media3.exoplayer.DefaultRenderersFactory(this)
                    .setMediaCodecSelector(software)
                    .setEnableDecoderFallback(true))
                .setLoadControl(new DefaultLoadControl.Builder().setBufferDurationsMs(500, 2000, 250, 250).build())
                .build();
            p.setMediaSource(new RtspMediaSource.Factory()
                .setSocketFactory(network.getSocketFactory())
                // RTP over UDP, as Viidure does: the camera answers PLAY with 404 when RTP is
                // asked for over the RTSP connection (TCP).
                .createMediaSource(MediaItem.fromUri(link)));
            p.setVolume(0);
            p.addListener(new androidx.media3.common.Player.Listener() {
                @Override
                public void onPlayerError(@NonNull androidx.media3.common.PlaybackException e) {
                    android.util.Log.w("Dc1Live", "playback error, restarting: " + e.getMessage() + " / " + e.getCause());
                    // A fresh player: preparing this one again reuses its RTSP session, which the camera refuses.
                    main.postDelayed(() -> {
                        if (players.contains(p)) play(links);
                    }, 1000);
                }
            });
            p.prepare();
            p.play();
            players.add(p);
        }
        // The camera sends one picture with both lenses in it (the second as an inset), so one
        // player is enough.
        if (!players.isEmpty()) big.setPlayer(players.get(0));
    }

    // The stream sometimes stops without an error (seen after a helmet photo): restart it when the
    // picture has not moved for 4 seconds.
    private long lastPosition = -1, stalledSince;
    private List<String> playing;
    private final Runnable watchdog = new Runnable() {
        @Override
        public void run() {
            main.postDelayed(this, 1000);
            if (players.isEmpty() || playing == null) return;
            long pos = players.get(0).getCurrentPosition();
            long now = System.currentTimeMillis();
            if (pos != lastPosition) {
                lastPosition = pos;
                stalledSince = now;
            } else if (now - stalledSince > 4000) {
                android.util.Log.w("Dc1Live", "stream stalled, restarting");
                play(playing);
            }
        }
    };

    private void stopVideo() {
        big.setPlayer(null);
        for (ExoPlayer p : players) p.release();
        players.clear();
    }

    private Location freshFix() {
        Location l = fix;
        return l != null && System.currentTimeMillis() - l.getTime() < 15_000 ? l : null;
    }

    private File inbox() {
        File dir = new File(getFilesDir(), "inbox");
        dir.mkdirs();
        return dir;
    }

    // The JSON note is written last: the web app only imports photos that have one.
    private void note(File photo, Date at, Location where, String source) throws IOException {
        try {
            JSONObject j = new JSONObject();
            SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.UK);
            iso.setTimeZone(TimeZone.getTimeZone("UTC"));
            j.put("file", photo.getName());
            j.put("takenAt", iso.format(at));
            j.put("source", source);
            if (where != null) {
                j.put("lat", where.getLatitude());
                j.put("lon", where.getLongitude());
            }
            try (FileWriter w = new FileWriter(new File(photo.getPath() + ".json"))) {
                w.write(j.toString());
            }
        } catch (org.json.JSONException e) {
            throw new IOException(e);
        }
    }

    private void helmetPhoto() {
        Dc1 c = cam;
        if (c == null) return;
        Date at = new Date();
        Location where = freshFix();
        say("Helmet photo…");
        io.execute(() -> {
            try {
                Set<String> before = new HashSet<>(c.photos());
                c.cmd(2017);
                List<String> fresh = new ArrayList<>();
                for (int i = 0; i < 10 && fresh.isEmpty(); i++) {
                    Thread.sleep(500);
                    for (String n : c.photos()) if (!before.contains(n) && n.endsWith("A.JPG")) fresh.add(n);
                }
                if (fresh.isEmpty()) throw new IOException("no new photo on the card");
                for (String n : fresh) {
                    File f = new File(inbox(), n);
                    c.download(n, f);
                    note(f, at, where, "helmet");
                }
                say("Helmet photo saved" + (where == null ? " (no GPS position)" : ""));
            } catch (IOException | InterruptedException e) {
                say("Helmet photo failed: " + e.getMessage());
            }
        });
    }

    private void phonePhoto() {
        if (phone == null) {
            say("Phone camera not available");
            return;
        }
        Date at = new Date();
        Location where = freshFix();
        File f = new File(inbox(), "phone-" + at.getTime() + ".jpg");
        say("Phone photo…");
        phone.takePicture(new ImageCapture.OutputFileOptions.Builder(f).build(), io, new ImageCapture.OnImageSavedCallback() {
            @Override
            public void onImageSaved(@NonNull ImageCapture.OutputFileResults r) {
                try {
                    note(f, at, where, "phone");
                    say("Phone photo saved" + (where == null ? " (no GPS position)" : ""));
                } catch (IOException e) {
                    say("Phone photo failed: " + e.getMessage());
                }
            }

            @Override
            public void onError(@NonNull ImageCaptureException e) {
                say("Phone photo failed: " + e.getMessage());
            }
        });
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        beat.shutdownNow();
        io.shutdown();
        stopVideo();
        if (lm != null) lm.removeUpdates(onFix);
        main.removeCallbacksAndMessages(null);
        ConnectivityManager.NetworkCallback w = wifi;
        wifi = null;
        if (w != null) cm.unregisterNetworkCallback(w);
    }
}
