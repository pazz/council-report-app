package io.github.pazz.councilreport;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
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
 * Full-screen live view from the helmet camera, for use while cycling: the rear lens big, the front
 * lens in a small tile that swaps the two when tapped, and big buttons for a helmet or phone photo.
 * Photos go to files/inbox with a JSON note (time, phone position); the web app imports them.
 */
public class LiveActivity extends AppCompatActivity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService beat = Executors.newSingleThreadScheduledExecutor();
    private final List<ExoPlayer> players = new ArrayList<>();
    private ConnectivityManager cm;
    private ConnectivityManager.NetworkCallback wifi;
    private Dc1 cam;
    private Network network;
    private PlayerView big, small;
    private FrameLayout tile;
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
        ask.launch(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.CAMERA, Manifest.permission.NEARBY_WIFI_DEVICES });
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

        // The front lens: about an eighth of the screen's area (each side / 2.8), top right.
        int w = Math.round(getResources().getDisplayMetrics().widthPixels / 2.8f);
        tile = new FrameLayout(this);
        GradientDrawable border = new GradientDrawable();
        border.setStroke(dp(3), Color.WHITE);
        tile.setForeground(border);
        tile.setPadding(dp(3), dp(3), dp(3), dp(3));
        small = video();
        tile.addView(small, new FrameLayout.LayoutParams(-1, -1));
        View tap = new View(this); // PlayerView swallows taps; this sits on top to catch them.
        tap.setContentDescription("Swap front and rear view");
        tap.setOnClickListener(v -> swap());
        tile.addView(tap, new FrameLayout.LayoutParams(-1, -1));
        FrameLayout.LayoutParams tp = new FrameLayout.LayoutParams(w, w * 9 / 16 + dp(6), Gravity.TOP | Gravity.END);
        tp.setMargins(dp(12), dp(56), dp(12), 0);
        tile.setVisibility(View.GONE);
        root.addView(tile, tp);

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
                future.get().bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, phone);
            } catch (Exception e) {
                phone = null;
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void connect() {
        cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        WifiNetworkSpecifier spec = new WifiNetworkSpecifier.Builder()
            .setSsidPattern(new PatternMatcher("DC-", PatternMatcher.PATTERN_PREFIX))
            .setWpa2Passphrase("12345678")
            .build();
        NetworkRequest req = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(spec)
            .build();
        wifi = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network n) {
                network = n;
                cam = new Dc1(n);
                io.execute(LiveActivity.this::setUp);
            }

            @Override
            public void onLost(@NonNull Network n) {
                cam = null;
                main.post(() -> {
                    helmet.setEnabled(false);
                    stopVideo();
                });
                say("Camera Wi-Fi lost. Press its button twice, then Done and open the live view again.");
            }

            @Override
            public void onUnavailable() {
                say("Camera not found. Press its button twice and open the live view again.");
            }
        };
        cm.requestNetwork(req, wifi);
    }

    // The same start-up as Viidure, minus what it only displays: clock, movie mode, live view on.
    private void setUp() {
        try {
            Date now = new Date();
            cam.cmd(3005, "&str=" + new SimpleDateFormat("yyyy-MM-dd", Locale.UK).format(now));
            cam.cmd(3006, "&str=" + new SimpleDateFormat("HH:mm:ss", Locale.UK).format(now));
            cam.cmd(3001, "&par=1");
            cam.cmd(2015, "&par=1");
            List<String> links = cam.liveLinks();
            beat.scheduleWithFixedDelay(() -> {
                try {
                    if (cam != null) cam.cmd(3016);
                } catch (IOException ignored) {
                    // a missed heartbeat is harmless; onLost reports a real drop
                }
            }, 4, 4, TimeUnit.SECONDS);
            main.post(() -> {
                helmet.setEnabled(true);
                play(links);
            });
            say(links.isEmpty() ? "Connected, but the camera gave no live view." : "Live");
        } catch (IOException e) {
            say("Camera did not answer: " + e.getMessage());
        }
    }

    private void play(List<String> links) {
        stopVideo();
        for (String link : links) {
            ExoPlayer p = new ExoPlayer.Builder(this)
                .setLoadControl(new DefaultLoadControl.Builder().setBufferDurationsMs(500, 2000, 250, 250).build())
                .build();
            p.setMediaSource(new RtspMediaSource.Factory()
                .setSocketFactory(network.getSocketFactory())
                .setForceUseRtpTcp(true)
                .createMediaSource(MediaItem.fromUri(link)));
            p.setVolume(0);
            p.prepare();
            p.play();
            players.add(p);
        }
        // shortcut: assumes the camera lists the front lens first and the rear second; check on the phone.
        if (players.size() >= 2) {
            big.setPlayer(players.get(1));
            small.setPlayer(players.get(0));
            tile.setVisibility(View.VISIBLE);
        } else if (players.size() == 1) {
            big.setPlayer(players.get(0));
        }
    }

    private void swap() {
        var a = big.getPlayer();
        var b = small.getPlayer();
        big.setPlayer(null);
        small.setPlayer(null);
        big.setPlayer(b);
        small.setPlayer(a);
    }

    private void stopVideo() {
        big.setPlayer(null);
        small.setPlayer(null);
        tile.setVisibility(View.GONE);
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
        if (wifi != null) cm.unregisterNetworkCallback(wifi);
    }
}
