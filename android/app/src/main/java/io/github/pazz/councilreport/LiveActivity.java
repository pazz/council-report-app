package io.github.pazz.councilreport;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Color;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Network;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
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
import androidx.media3.common.Player;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.rtsp.RtspMediaSource;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.io.InputStream;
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
    private boolean beating;
    private volatile Dc1 cam;
    private Network network;
    private PlayerView big;
    private TextView status;
    private Button helmet;
    private ImageCapture phone;
    private LocationManager lm;
    private Location fix;
    // The last 10 minutes of positions, to place photos taken with the camera's remote by their time.
    private final java.util.ArrayDeque<Location> track = new java.util.ArrayDeque<>();

    private final LocationListener onFix = l -> {
        fix = l;
        synchronized (track) {
            track.addLast(l);
            while (!track.isEmpty() && l.getTime() - track.peekFirst().getTime() > 600_000) track.removeFirst();
        }
        synchronized (this) {
            notifyAll(); // wakes a photo waiting for a position
        }
    };

    private final ActivityResultLauncher<String[]> ask = registerForActivityResult(
        new ActivityResultContracts.RequestMultiplePermissions(),
        granted -> start()
    );

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        fullScreen();
        setContentView(layout());
        ask.launch(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.CAMERA, Manifest.permission.NEARBY_WIFI_DEVICES,
            // Android 17: without it, traffic to the camera's address silently times out.
            "android.permission.ACCESS_LOCAL_NETWORK" });
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    // Upright, the picture (16:9) sits at the top at full width and the buttons fill the rest;
    // turned sideways, the picture fills the screen and the buttons stand in a column beside it.
    // The live view is the app's main screen, used on the handlebars, sideways, at a glance:
    // - the picture as large as possible, with two round buttons on it: reports (top left, back to the
    //   rest of the app) and lens (top right; a sideways swipe on the picture does the same);
    // - the status line only when something needs attention (or briefly after a photo);
    // - big buttons, at least 64 dp: helmet photo (biggest, red), phone photo, music.
    // Music sits below the photo buttons, or on a second page of the buttons (swipe them sideways),
    // as chosen in Settings ("musicPages"; Dc1Plugin.setLiveOptions).
    private boolean musicPages;
    private int page; // 0 photo buttons, 1 music (pages layout only)
    private View flash;
    private android.widget.ImageView thumb;

    private View layout() {
        boolean wide = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        musicPages = getSharedPreferences("live", MODE_PRIVATE).getBoolean("musicPages", false);
        CharSequence said = status != null ? status.getText() : "Connecting to the helmet camera… (press its button twice)";
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(wide ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.BLACK);
        // Sideways, the picture may run past the phone's front camera hole; upright, the status line
        // stays clear of it.
        root.setFitsSystemWindows(!wide);

        // The picture, and what floats on it.
        Swipe picture = new Swipe(this, dir -> nextLens());
        Player playing = big != null ? big.getPlayer() : null;
        if (big != null) big.setPlayer(null);
        big = video();
        big.setPlayer(playing);
        picture.addView(big, new FrameLayout.LayoutParams(-1, -1));
        flash = new View(this);
        flash.setBackgroundColor(Color.WHITE);
        flash.setAlpha(0);
        picture.addView(flash, new FrameLayout.LayoutParams(-1, -1));
        thumb = new android.widget.ImageView(this);
        thumb.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
        thumb.setVisibility(View.GONE);
        thumb.setBackgroundColor(Color.WHITE);
        thumb.setPadding(dp(2), dp(2), dp(2), dp(2));
        picture.addView(thumb, framed(dp(128), dp(72), Gravity.BOTTOM | Gravity.START, dp(12)));

        status = new TextView(this);
        status.setTextColor(Color.WHITE);
        status.setTextSize(18);
        status.setPadding(dp(16), dp(8), dp(16), dp(8));
        status.setGravity(Gravity.CENTER);
        // After "not found", a tap asks Android again (and shows its dialog).
        status.setOnClickListener(v -> {
            if (Dc1Link.notFound()) {
                say("Looking for the helmet camera…");
                Dc1Link.hold(this);
            }
        });
        FrameLayout.LayoutParams sp = framed(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL, dp(12));
        sp.leftMargin = sp.rightMargin = dp(88); // between the round buttons
        picture.addView(status, sp);
        show(said.toString());

        Button reports = round("☰", "Reports: sightings, spots and settings", v -> finish());
        picture.addView(reports, framed(dp(64), dp(64), Gravity.TOP | Gravity.START, dp(12)));
        lensBtn = round("🔄", "Switch lens", v -> nextLens());
        lensBtn.setEnabled(cam != null && lens >= 0);
        lensBtn.setText(lensText());
        picture.addView(lensBtn, framed(dp(64), dp(64), Gravity.TOP | Gravity.END, dp(12)));

        // The buttons.
        helmet = button("📷  Helmet", 0xFFB3261E, v -> helmetPhoto());
        helmet.setTextSize(26);
        helmet.setEnabled(cam != null);
        Button phoneBtn = button("📱  Phone", 0xFF2C5F4F, v -> phonePhoto());
        LinearLayout music = musicRow();
        TextView songView = trackLine();
        View panel;
        if (!musicPages) {
            LinearLayout col = column();
            col.addView(helmet, weighted(3));
            col.addView(phoneBtn, weighted(2));
            col.addView(songView, new LinearLayout.LayoutParams(-1, -2));
            col.addView(music, weighted(2));
            panel = col;
        } else {
            LinearLayout col = column();
            if (page == 0) {
                col.addView(helmet, weighted(3));
                col.addView(phoneBtn, weighted(2));
            } else {
                songView.setTextSize(20);
                songView.setMaxLines(3);
                col.addView(songView, new LinearLayout.LayoutParams(-1, -2));
                for (int i = 0; i < music.getChildCount(); i++) ((Button) music.getChildAt(i)).setTextSize(44);
                col.addView(music, weighted(3));
                helmet.setText("📷  Helmet");
                helmet.setTextSize(20);
                col.addView(helmet, weighted(1.3f));
            }
            TextView dots = new TextView(this);
            dots.setText(page == 0 ? "●  ○   swipe for music" : "○  ●   swipe for photos");
            dots.setTextColor(0x99FFFFFF);
            dots.setTextSize(13);
            dots.setGravity(Gravity.CENTER);
            col.addView(dots, new LinearLayout.LayoutParams(-1, dp(24)));
            Swipe pages = new Swipe(this, dir -> {
                page = page == 0 ? 1 : 0;
                setContentView(layout());
            });
            pages.addView(col, new FrameLayout.LayoutParams(-1, -1));
            panel = pages;
        }

        int w = getResources().getDisplayMetrics().widthPixels;
        if (wide) {
            root.addView(picture, new LinearLayout.LayoutParams(0, -1, 1));
            // The music page takes more room; the picture shrinks a little.
            root.addView(panel, new LinearLayout.LayoutParams(musicPages && page == 1 ? w * 45 / 100 : dp(260), -1));
        } else {
            root.addView(picture, new LinearLayout.LayoutParams(-1, (musicPages && page == 1 ? w * 2 / 3 : w) * 9 / 16));
            root.addView(panel, new LinearLayout.LayoutParams(-1, 0, 1));
        }
        return root;
    }

    private LinearLayout column() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(4), dp(4), dp(4), dp(4));
        return col;
    }

    private LinearLayout.LayoutParams weighted(float weight) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, 0, weight);
        lp.setMargins(0, dp(4), 0, dp(4));
        lp.height = 0;
        return lp;
    }

    private static FrameLayout.LayoutParams framed(int w, int h, int gravity, int margin) {
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(w, h, gravity);
        lp.setMargins(margin, margin, margin, margin);
        return lp;
    }

    // A round, see-through button on the picture.
    private Button round(String text, String spoken, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(text);
        b.setContentDescription(spoken);
        b.setTextSize(24);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setPadding(0, 0, 0, 0);
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        bg.setColor(0x99000000);
        bg.setStroke(dp(1), 0x66FFFFFF);
        b.setBackground(bg);
        b.setOnClickListener(click);
        return b;
    }

    // Passes taps to its children, but takes a sideways swipe for itself.
    private static final class Swipe extends FrameLayout {
        interface OnSwipe {
            void swiped(int direction);
        }

        private final OnSwipe onSwipe;
        private final int slop;
        private float x0, y0;
        private boolean taken;

        Swipe(Context ctx, OnSwipe onSwipe) {
            super(ctx);
            this.onSwipe = onSwipe;
            slop = android.view.ViewConfiguration.get(ctx).getScaledTouchSlop() * 4;
        }

        @Override
        public boolean onInterceptTouchEvent(android.view.MotionEvent e) {
            return watch(e);
        }

        @Override
        public boolean onTouchEvent(android.view.MotionEvent e) {
            watch(e);
            return true;
        }

        private boolean watch(android.view.MotionEvent e) {
            switch (e.getActionMasked()) {
                case android.view.MotionEvent.ACTION_DOWN:
                    x0 = e.getX();
                    y0 = e.getY();
                    taken = false;
                    return false;
                case android.view.MotionEvent.ACTION_MOVE:
                    float dx = e.getX() - x0, dy = e.getY() - y0;
                    if (!taken && Math.abs(dx) > slop && Math.abs(dx) > 2 * Math.abs(dy)) {
                        taken = true;
                        onSwipe.swiped(dx > 0 ? 1 : -1);
                    }
                    return taken;
                default:
                    return taken;
            }
        }
    }

    // Previous, play/pause, next for whatever is playing (Spotify or any other player), with its
    // song above. With notification access (MediaListener) the app sees the player's session: the
    // song, whether it plays, and direct control. Without, the buttons send Android's media keys,
    // which go to the app that last played sound, and the song line offers to ask for access.
    private TextView song;
    private Button playBtn;
    private android.media.session.MediaController player;
    private android.media.session.MediaSessionManager sessions;

    private LinearLayout musicRow() {
        LinearLayout row = new LinearLayout(this);
        int[] keys = { KeyEvent.KEYCODE_MEDIA_PREVIOUS, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_NEXT };
        String[] labels = { "⏮", "⏯", "⏭" };
        String[] spoken = { "Previous song", "Play or pause", "Next song" };
        for (int i = 0; i < 3; i++) {
            int key = keys[i];
            Button b = button(labels[i], 0xFF1F3A5F, v -> music(key));
            b.setTextSize(30);
            b.setContentDescription(spoken[i]);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -1, i == 1 ? 1.4f : 1);
            lp.setMargins(dp(2), dp(2), dp(2), dp(2));
            row.addView(b, lp);
            if (i == 1) playBtn = b;
        }
        return row;
    }

    private TextView trackLine() {
        song = new TextView(this);
        song.setTextColor(Color.WHITE);
        song.setTextSize(16);
        song.setMaxLines(2);
        song.setEllipsize(android.text.TextUtils.TruncateAt.END);
        song.setGravity(Gravity.CENTER_VERTICAL);
        song.setPadding(dp(8), dp(2), dp(8), dp(2));
        song.setOnClickListener(v -> {
            if (!musicAccess()) startActivity(new android.content.Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
        });
        showTrack();
        return song;
    }

    private boolean musicAccess() {
        return androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(this).contains(getPackageName());
    }

    private final android.media.session.MediaController.Callback onPlayer = new android.media.session.MediaController.Callback() {
        @Override
        public void onPlaybackStateChanged(android.media.session.PlaybackState state) {
            showTrack();
        }

        @Override
        public void onMetadataChanged(android.media.MediaMetadata metadata) {
            showTrack();
        }

        @Override
        public void onSessionDestroyed() {
            pickPlayer(null);
        }
    };

    private final android.media.session.MediaSessionManager.OnActiveSessionsChangedListener onSessions = this::pickPlayer;

    // Called on resume: notification access may have been given meanwhile.
    private void watchMusic() {
        if (sessions == null) sessions = getSystemService(android.media.session.MediaSessionManager.class);
        try {
            android.content.ComponentName me = new android.content.ComponentName(this, MediaListener.class);
            sessions.removeOnActiveSessionsChangedListener(onSessions);
            sessions.addOnActiveSessionsChangedListener(onSessions, me, main);
            pickPlayer(sessions.getActiveSessions(me));
        } catch (SecurityException e) {
            pickPlayer(null); // no notification access
        }
    }

    // The player to show: one that is playing, or else the most recent (the list comes newest first).
    private void pickPlayer(List<android.media.session.MediaController> all) {
        android.media.session.MediaController next = null;
        if (all != null)
            for (android.media.session.MediaController c : all) {
                if (next == null) next = c;
                android.media.session.PlaybackState st = c.getPlaybackState();
                if (st != null && st.getState() == android.media.session.PlaybackState.STATE_PLAYING) {
                    next = c;
                    break;
                }
            }
        if (player != null && (next == null || !next.getSessionToken().equals(player.getSessionToken())))
            player.unregisterCallback(onPlayer);
        if (next != null && (player == null || !next.getSessionToken().equals(player.getSessionToken())))
            next.registerCallback(onPlayer, main);
        player = next;
        showTrack();
    }

    private boolean playing() {
        android.media.session.PlaybackState st = player != null ? player.getPlaybackState() : null;
        return st != null && (st.getState() == android.media.session.PlaybackState.STATE_PLAYING
                || st.getState() == android.media.session.PlaybackState.STATE_BUFFERING);
    }

    private void showTrack() {
        if (song == null) return;
        if (playBtn != null) {
            playBtn.setText(player == null ? "⏯" : playing() ? "⏸" : "▶");
            playBtn.setContentDescription(player == null ? "Play or pause" : playing() ? "Pause" : "Play");
        }
        if (!musicAccess()) {
            song.setText("Tap to show the song here (allow notification access)");
            return;
        }
        android.media.MediaMetadata m = player != null ? player.getMetadata() : null;
        String title = m != null ? m.getString(android.media.MediaMetadata.METADATA_KEY_TITLE) : null;
        String artist = m != null ? m.getString(android.media.MediaMetadata.METADATA_KEY_ARTIST) : null;
        if (title == null) song.setText(player == null ? "No music playing" : "");
        else song.setText(artist == null || artist.isEmpty() ? title : title + " · " + artist);
    }

    private void music(int key) {
        if (player != null) {
            android.media.session.MediaController.TransportControls t = player.getTransportControls();
            if (key == KeyEvent.KEYCODE_MEDIA_PREVIOUS) t.skipToPrevious();
            else if (key == KeyEvent.KEYCODE_MEDIA_NEXT) t.skipToNext();
            else if (playing()) t.pause();
            else t.play();
            return;
        }
        mediaKey(key);
    }

    // Felt, not read (as in the web app): a tick when the helmet photo is taken, then one pulse when a
    // photo is saved, two when it has a position.
    private void buzz(long... pattern) {
        android.os.Vibrator v = getSystemService(android.os.VibratorManager.class).getDefaultVibrator();
        if (pattern.length == 1) v.vibrate(android.os.VibrationEffect.createOneShot(pattern[0], android.os.VibrationEffect.DEFAULT_AMPLITUDE));
        else v.vibrate(android.os.VibrationEffect.createWaveform(pattern, -1));
    }

    private void savedBuzz(boolean placed) {
        if (placed) buzz(0, 120, 120, 120);
        else buzz(250);
    }

    private void mediaKey(int code) {
        android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
        am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, code));
        am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, code));
    }

    // Full screen: no status or navigation bar; a swipe from the edge shows them for a moment.
    private void fullScreen() {
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        androidx.core.view.WindowInsetsControllerCompat c = androidx.core.view.WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars());
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) fullScreen();
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration config) {
        super.onConfigurationChanged(config);
        setContentView(layout()); // the activity stays (and keeps the camera link); only the views change
    }

    // Which lens the camera shows: 3028 (DUAL_CAM, read back with 3014). 0 front only, 1 rear only,
    // 2 front big with rear as an inset, 3 rear big with front as an inset (3 is missing from the
    // camera's own list, 3031, but its button cycles through it). -1 until read from the camera.
    private volatile int lens = -1;
    private Button lensBtn;

    private String lensLabel() {
        return "Lens: " + (lens == 0 ? "front" : lens == 1 ? "rear" : lens == 2 ? "front + rear" : lens == 3 ? "rear + front" : "…");
    }

    // On the round lens button: the symbol, and the lens in small letters.
    private CharSequence lensText() {
        String which = lens == 0 ? "front" : lens == 1 ? "rear" : lens == 2 ? "F+R" : lens == 3 ? "R+F" : "";
        String icon = "🔄";
        android.text.SpannableString t = new android.text.SpannableString(icon + (which.isEmpty() ? "" : "\n" + which));
        t.setSpan(new android.text.style.RelativeSizeSpan(0.5f), icon.length(), t.length(), 0);
        return t;
    }

    private void nextLens() {
        Dc1 c = cam;
        if (c == null || lens < 0) return;
        int next = lens == 2 ? 3 : lens == 3 ? 0 : lens == 0 ? 1 : 2; // front+rear, rear+front, front, rear
        if (!lensBtn.isEnabled()) return; // a switch is under way
        lensBtn.setEnabled(false);
        int was = lens;
        lens = next;
        say(lensLabel() + "…");
        lens = was;
        io.execute(() -> {
            try {
                // The camera applies the lens setting when it starts a new recording, so stop
                // recording, switch, and record again (a gap of a second or two); then a new stream.
                c.cmd(2001, "&par=0");
                try {
                    c.cmd(3028, "&par=" + next);
                } finally {
                    c.cmd(2001, "&par=1"); // recording back on, whatever happened
                }
                lens = next;
                List<String> p = playing;
                if (p != null) play(p);
            } catch (IOException e) {
                say("Could not switch the lens: " + e.getMessage());
            }
            main.post(() -> {
                lensBtn.setText(lensText());
                lensBtn.setEnabled(cam != null);
                say(lensLabel());
            });
        });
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

    // The status line: hidden while all is well ("Live"); photo and lens news for 3 s; anything else
    // (connecting, camera lost) stays, in amber, until it changes.
    private final Runnable hideStatus = () -> status.setVisibility(View.GONE);

    private void say(String text) {
        main.post(() -> show(text));
    }

    private void show(String text) {
        status.setText(text);
        main.removeCallbacks(hideStatus);
        if (text.equals("Live")) {
            status.setVisibility(View.GONE);
            return;
        }
        status.setVisibility(View.VISIBLE);
        boolean news = text.contains("photo") || text.startsWith("Lens") || text.startsWith("Remote");
        status.setBackground(pill(news ? 0xCC000000 : 0xE6B45309));
        if (news && !text.contains("failed") && !text.contains("not")) main.postDelayed(hideStatus, 3000);
    }

    private android.graphics.drawable.GradientDrawable pill(int colour) {
        android.graphics.drawable.GradientDrawable d = new android.graphics.drawable.GradientDrawable();
        d.setColor(colour);
        d.setCornerRadius(dp(20));
        return d;
    }

    // A photo is taken: the picture flashes white.
    private void flashNow() {
        main.post(() -> {
            if (flash == null) return;
            flash.setAlpha(0.8f);
            flash.animate().alpha(0).setDuration(350).start();
        });
    }

    // A photo is saved: a small copy in the corner of the picture for 4 s.
    private final Runnable hideThumb = () -> {
        if (thumb != null) thumb.setVisibility(View.GONE);
    };

    private void showThumb(File photo) {
        android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
        o.inSampleSize = 8;
        android.graphics.Bitmap b = android.graphics.BitmapFactory.decodeFile(photo.getPath(), o);
        if (b == null) return;
        main.post(() -> {
            if (thumb == null) return;
            thumb.setImageBitmap(b);
            thumb.setVisibility(View.VISIBLE);
            main.removeCallbacks(hideThumb);
            main.postDelayed(hideThumb, 4000);
        });
    }

    private void start() {
        startLocation();
        startPhoneCamera();
        connect();
    }

    @SuppressLint("MissingPermission")
    private void startLocation() {
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        // Fused: satellites outdoors, Wi-Fi and phone masts where they can't be seen (as the web app's
        // geolocation does). Older phones: both providers.
        try {
            String[] providers = Build.VERSION.SDK_INT >= 31
                    ? new String[] {LocationManager.FUSED_PROVIDER}
                    : new String[] {LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER};
            for (String p : providers) {
                if (!lm.hasProvider(p)) continue;
                lm.requestLocationUpdates(p, 1000, 0, onFix);
                Location last = lm.getLastKnownLocation(p);
                if (last != null && (fix == null || last.getTime() > fix.getTime())) fix = last;
            }
        } catch (SecurityException | IllegalArgumentException e) {
            lm = null; // no permission: photos are saved without a position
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

    // The camera link is the app's (Dc1Link): the web app may hold it already.
    private final Dc1Link.Listener onLink = n -> {
        if (n != null) {
            if (n.equals(network)) return;
            network = n;
            cam = new Dc1(n);
            io.execute(this::setUp);
        } else {
            cam = null;
            network = null;
            helmet.setEnabled(false);
            lensBtn.setEnabled(false);
            stopVideo();
            say(Dc1Link.notFound() ? "Camera not found. Press its button twice, then tap here." : "Camera Wi-Fi lost, rejoining…");
        }
    };

    private void connect() {
        Dc1Link.init(this);
        Dc1Link.addListener(onLink);
        Dc1Link.hold(this);
        Network n = Dc1Link.network();
        if (n != null) onLink.onLink(n); // up already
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
            Dc1Link.remember(mac);
            Date now = new Date();
            c.cmd(3005, "&str=" + new SimpleDateFormat("yyyy-MM-dd", Locale.UK).format(now));
            c.cmd(3006, "&str=" + new SimpleDateFormat("HH:mm:ss", Locale.UK).format(now));
            // The current settings, as <Cmd>n</Cmd><Status>value</Status> pairs: which lens is on.
            java.util.regex.Matcher m3028 = java.util.regex.Pattern.compile("<Cmd>3028</Cmd>\\s*<Status>(\\d+)</Status>").matcher(c.cmd(3014));
            if (m3028.find()) lens = Integer.parseInt(m3028.group(1));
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
                beat.scheduleWithFixedDelay(this::checkCard, 1, 5, TimeUnit.SECONDS);
            }
            main.post(() -> {
                if (cam != c) return;
                helmet.setEnabled(true);
                lensBtn.setText(lensText());
                lensBtn.setEnabled(lens >= 0);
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
            long asked = System.currentTimeMillis();
            p.addListener(new androidx.media3.common.Player.Listener() {
                @Override
                public void onRenderedFirstFrame() {
                    unfreeze();
                    android.util.Log.i("Dc1Live", "picture after " + (System.currentTimeMillis() - asked) + " ms"
                            + (stoppedAt > 0 ? ", " + (System.currentTimeMillis() - stoppedAt) + " ms since it froze" : ""));
                    stoppedAt = 0;
                }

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
    // picture has not moved for 2.5 seconds. Meanwhile the last picture stays on screen (freeze).
    private long lastPosition = -1, stalledSince, stoppedAt;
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
            } else if (now - stalledSince > 2500) {
                android.util.Log.w("Dc1Live", "stream stalled, restarting");
                freeze();
                stoppedAt = stalledSince;
                checkCard(); // the stream stalls when a photo is taken, also with the remote
                play(playing);
            }
        }
    };

    // The last picture, shown over the video while a new stream starts (instead of black).
    private android.widget.ImageView still;

    private void freeze() {
        View v = big.getVideoSurfaceView();
        if (!(v instanceof android.view.SurfaceView) || v.getWidth() == 0 || v.getHeight() == 0) return;
        android.graphics.Bitmap b = android.graphics.Bitmap.createBitmap(v.getWidth(), v.getHeight(), android.graphics.Bitmap.Config.ARGB_8888);
        android.view.PixelCopy.request((android.view.SurfaceView) v, b, result -> {
            if (result != android.view.PixelCopy.SUCCESS) return;
            if (still == null) {
                still = new android.widget.ImageView(this);
                still.setScaleType(android.widget.ImageView.ScaleType.FIT_XY);
            }
            if (still.getParent() != big.getOverlayFrameLayout()) {
                if (still.getParent() != null) ((android.view.ViewGroup) still.getParent()).removeView(still);
                // Over the video surface exactly: same size and place.
                android.widget.FrameLayout.LayoutParams lp = new android.widget.FrameLayout.LayoutParams(v.getWidth(), v.getHeight());
                lp.gravity = android.view.Gravity.CENTER;
                big.getOverlayFrameLayout().addView(still, lp);
            } else {
                still.getLayoutParams().width = v.getWidth();
                still.getLayoutParams().height = v.getHeight();
                still.requestLayout();
            }
            still.setImageBitmap(b);
            still.setVisibility(View.VISIBLE);
        }, main);
    }

    private void unfreeze() {
        if (still != null) still.setVisibility(View.GONE);
    }

    private void stopVideo() {
        big.setPlayer(null);
        for (ExoPlayer p : players) p.release();
        players.clear();
    }

    private Location freshFix() {
        Location l = fix;
        return l != null && System.currentTimeMillis() - l.getTime() < 30_000 ? l : null;
    }

    // On the io thread: the position when the photo was taken, or failing that the first one to come
    // within 10 s, or failing that one up to 5 minutes old (better than none; the sheet shows the map).
    private Location positionFor(Location atShutter) {
        if (atShutter != null) return atShutter;
        long until = System.currentTimeMillis() + 10_000;
        synchronized (this) {
            Location l;
            while ((l = freshFix()) == null && System.currentTimeMillis() < until) {
                try {
                    wait(until - System.currentTimeMillis());
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            if (l != null) return l;
        }
        Location old = fix;
        return old != null && System.currentTimeMillis() - old.getTime() < 300_000 ? old : null;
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

    // Photos on the card that are already in the app or were there before the live view opened.
    // The camera announces nothing when a photo is taken (port 3333 sends only status), so the app looks
    // at the photo folder: every 5 s, at once when the live stream stalls (it does on every photo, from
    // the remote too), and after its own shutter. Each photo is a pair: ...A.JPG and ...B.JPG, one per
    // lens; the app takes the A one, as "Fetch new photos" does.
    private final Set<String> onCard = new HashSet<>();
    private boolean cardRead;
    private volatile Date shutterAt; // the app's own shutter waiting for its photo: its time and position
    private volatile Location shutterWhere;
    private boolean checkQueued;

    private void checkCard() {
        synchronized (onCard) {
            if (checkQueued) return;
            checkQueued = true;
        }
        io.execute(() -> {
            synchronized (onCard) {
                checkQueued = false;
            }
            Dc1 c = cam;
            if (c == null) return;
            try {
                List<String> now = c.photoFolder();
                if (!cardRead) {
                    onCard.addAll(now);
                    cardRead = true;
                    return;
                }
                for (String n : now) {
                    if (onCard.contains(n) || !n.endsWith("A.JPG")) continue;
                    Date at = shutterAt != null ? shutterAt : timeOf(n);
                    Location where = shutterAt != null ? positionFor(shutterWhere) : positionAt(at);
                    boolean mine = shutterAt != null;
                    shutterAt = null;
                    File f = new File(inbox(), n);
                    c.download(n, f);
                    note(f, at, where, "helmet");
                    onCard.add(n);
                    say((mine ? "Helmet photo saved" : "Remote photo saved") + (where == null ? " (no position)" : ""));
                    savedBuzz(where != null);
                    showThumb(f);
                }
            } catch (IOException e) {
                android.util.Log.w("Dc1Live", "photo folder: " + e.getMessage());
            }
        });
    }

    // The camera names photos by its clock, which the app set to the phone's: 20261219151153_005733A.JPG.
    private static Date timeOf(String name) {
        try {
            return new SimpleDateFormat("yyyyMMddHHmmss", Locale.UK).parse(name.substring(0, 14));
        } catch (java.text.ParseException | IndexOutOfBoundsException e) {
            return new Date();
        }
    }

    // The phone's position nearest the given time, if within a minute of it.
    private Location positionAt(Date at) {
        Location best = null;
        synchronized (track) {
            for (Location l : track)
                if (best == null || Math.abs(l.getTime() - at.getTime()) < Math.abs(best.getTime() - at.getTime())) best = l;
        }
        if (best != null && Math.abs(best.getTime() - at.getTime()) < 60_000) return best;
        return System.currentTimeMillis() - at.getTime() < 60_000 ? positionFor(null) : null;
    }

    private void helmetPhoto() {
        Dc1 c = cam;
        if (c == null) return;
        Date at = new Date();
        Location where = freshFix();
        say("Helmet photo…");
        io.execute(() -> {
            try {
                if (!cardRead) {
                    onCard.addAll(c.photoFolder());
                    cardRead = true;
                }
                shutterAt = at;
                shutterWhere = where;
                c.cmd(2017);
                say("Helmet photo taken, fetching…"); // on the card now; the copy for the app follows
                buzz(40); // the camera itself doesn't buzz for a photo taken over Wi-Fi
                flashNow();
            } catch (IOException e) {
                shutterAt = null;
                say("Helmet photo failed: " + e.getMessage());
                return;
            }
            for (int i = 1; i <= 8; i++)
                beat.schedule(() -> {
                    if (shutterAt != null) checkCard();
                }, 600L * i, TimeUnit.MILLISECONDS);
            beat.schedule(() -> {
                if (shutterAt == at) {
                    shutterAt = null;
                    say("Helmet photo is on the card, but did not come through");
                }
            }, 8000, TimeUnit.MILLISECONDS);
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
        flashNow();
        phone.takePicture(new ImageCapture.OutputFileOptions.Builder(f).build(), io, new ImageCapture.OnImageSavedCallback() {
            @Override
            public void onImageSaved(@NonNull ImageCapture.OutputFileResults r) {
                try {
                    Location pos = positionFor(where);
                    note(f, at, pos, "phone");
                    say("Phone photo saved" + (pos == null ? " (no position)" : ""));
                    savedBuzz(pos != null);
                    showThumb(f);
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
    protected void onResume() {
        super.onResume();
        watchMusic();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (sessions != null) sessions.removeOnActiveSessionsChangedListener(onSessions);
        if (player != null) player.unregisterCallback(onPlayer);
        beat.shutdownNow();
        io.shutdown();
        stopVideo();
        if (lm != null) lm.removeUpdates(onFix);
        main.removeCallbacksAndMessages(null);
        Dc1Link.removeListener(onLink);
        Dc1Link.release(this);
    }
}
