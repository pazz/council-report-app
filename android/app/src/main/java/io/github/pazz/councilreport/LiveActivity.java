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
import android.view.ViewGroup;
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
    private View helmet;
    private ImageCapture phone;
    private androidx.camera.core.Camera phoneCam;
    private View phonePad;
    private LinearLayout chooser; // the zoom choices beside the Phone pad, while open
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
    // The live view is the app's main screen, used on the handlebars, sideways, at a glance. Its look
    // (with the unslop and mobile-app-ui-design skills): quiet graphite, white line icons (lucide), red
    // only on the helmet shutter, and a thin white stroke, like lane paint, on the pad that just fired.
    // Three layouts, chosen in Settings ("layout"; Dc1Plugin.setLiveOptions):
    // - edges (default): the picture fills the screen; see-through pads stand in the strips beside it,
    //   music on the left, photos on the right; a tap anywhere fires the nearest pad. Gestures (Edges):
    //   sideways in the top half switches the lens, sideways in the bottom half seeks in the song, up
    //   and down changes the music volume; Back (to the reports) is a pad under Phone. Upright the
    //   picture is centre-cropped and the pads stand at the sides as sideways, or in rows at the top
    //   and bottom (pref "upright": sides or rows). A tap in the middle hides or shows the pads;
    // - beside: the picture, and a column of pads beside it (below it when upright);
    // - pages: the same, with music on a second page of pads (swipe the pads sideways).
    // The other two: round buttons on the picture for the reports (back to the rest of the app) and the
    // lens; a sideways swipe on the picture also switches the lens.
    private static final int SURFACE = 0xCC19191B, RAISED = 0xFF232325, SHUTTER = 0xFFB3261E;
    private static final int TEXT = 0xFFEDEDED, TEXT_2 = 0xFFA1A1A6, HAIRLINE = 0x14EDEDED;
    private String mode;
    private int page; // 0 photo pads, 1 music (pages layout only)
    private View flash;
    private android.widget.ImageView thumb, playIcon;
    private final List<View> pads = new ArrayList<>(); // what a tap anywhere can fire (edges layout)
    // Edges layout: the song panel (name, and a bar and times while seeking), shown for a while after
    // the song changes or starts; and hide mode, where a tap in the middle hides or shows the pads.
    private boolean edgesMode, hidden, rowsMode;
    private int songSeconds;
    private LinearLayout songPanel;
    private android.widget.ProgressBar seekBar;
    private TextView seekTime;
    private final List<View> shown = new ArrayList<>(); // what hide mode hides
    private String lastTitle;
    private boolean wasPlaying;

    private View layout() {
        boolean wide = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        mode = getSharedPreferences("live", MODE_PRIVATE).getString("layout", "edges");
        boolean edges = mode.equals("edges"); // upright too: the same, turned a quarter
        boolean upEdges = edges && !wide;
        // Upright, the pads stand at the sides at full height as sideways ("sides", default), or in a
        // row at the top and one at the bottom ("rows"); Settings.
        boolean upRows = upEdges && getSharedPreferences("live", MODE_PRIVATE).getString("upright", "sides").equals("rows");
        rowsMode = upRows;
        edgesMode = edges;
        android.content.SharedPreferences prefs = getSharedPreferences("live", MODE_PRIVATE);
        songSeconds = prefs.getInt("songSeconds", 10);
        hidden = prefs.getBoolean("hidden", false);
        shown.clear();
        songPanel = null;
        boolean paged = mode.equals("pages");
        pads.clear();
        chooser = null; // it belonged to the old screen
        CharSequence said = status != null ? status.getText() : "Connecting to the helmet camera… (press its button twice)";

        // The picture, and what floats on it. In the edges layout this is the whole screen.
        FrameLayout picture = edges ? new Edges(this) : new Swipe(this, dir -> nextLens());
        picture.setBackgroundColor(0xFF0F0F10);
        Player playing = big != null ? big.getPlayer() : null;
        if (big != null) big.setPlayer(null);
        big = video();
        // Upright, the 16:9 picture is cropped to fill the screen (only for the view: photos and
        // recordings are whole). The view reaches 8% below the screen, so the camera's name and the
        // time stamp at the foot of the picture stay out of sight.
        if (upEdges) big.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM);
        big.setPlayer(playing);
        int tall = upEdges ? Math.round(getResources().getDisplayMetrics().heightPixels * 1.08f) : -1;
        picture.addView(big, new FrameLayout.LayoutParams(-1, tall, Gravity.TOP));
        flash = new View(this);
        flash.setBackgroundColor(Color.WHITE);
        flash.setAlpha(0);
        picture.addView(flash, new FrameLayout.LayoutParams(-1, -1));

        int shutter = edges ? 0x8CB3261E : SHUTTER, surface = edges ? 0x59141415 : SURFACE;
        View helmetPad = pad(R.drawable.ic_camera, "Helmet", shutter, this::helmetPhoto);
        helmet = helmetPad;
        helmet.setEnabled(cam != null);
        phonePad = pad(R.drawable.ic_smartphone, phoneLabel(), surface, this::phonePhoto);
        phonePad.setOnLongClickListener(v -> {
            openChooser(false);
            return true;
        });
        View prev = pad(R.drawable.ic_skip_back, null, surface, () -> music(KeyEvent.KEYCODE_MEDIA_PREVIOUS));
        View play = pad(R.drawable.ic_play, null, surface, () -> music(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE));
        playIcon = (android.widget.ImageView) ((LinearLayout) play).getChildAt(0);
        View next = pad(R.drawable.ic_skip_forward, null, surface, () -> music(KeyEvent.KEYCODE_MEDIA_NEXT));
        prev.setContentDescription("Previous song");
        next.setContentDescription("Next song");
        TextView songView = trackLine();

        int w = getResources().getDisplayMetrics().widthPixels, h = getResources().getDisplayMetrics().heightPixels;
        View root;
        int strip = Math.max(dp(88), (w - h * 16 / 9) / 2); // sideways: the strips beside the picture
        int band = dp(112), top = topInset(); // upright: the rows above and below it
        if (upRows) {
            // Upright in rows: music in a row at the top, the photo pads and Back in a row
            // at the bottom (Helmet at the right, under the thumb), in equal thirds.
            LinearLayout upper = new LinearLayout(this);
            upper.setPadding(dp(4), top + dp(8), dp(4), dp(8));
            for (View v : new View[] { prev, play, next }) upper.addView(v, across());
            picture.addView(upper, new FrameLayout.LayoutParams(-1, band + top, Gravity.TOP));
            LinearLayout lower = new LinearLayout(this);
            lower.setPadding(dp(4), dp(8), dp(4), dp(8));
            View back = pad(R.drawable.ic_back, null, surface, this::finish);
            back.setContentDescription("Back to the reports");
            for (View v : new View[] { back, phonePad, helmetPad }) lower.addView(v, across());
            picture.addView(lower, new FrameLayout.LayoutParams(-1, band, Gravity.BOTTOM));
            shown.add(back);
        }
        if (edges) {
            if (!upRows) {
            LinearLayout left = column();
            left.addView(prev, weighted(1));
            left.addView(play, weighted(1)); // three equal thirds on each side, in line across
            left.addView(next, weighted(1));
            picture.addView(left, new FrameLayout.LayoutParams(strip, -1, Gravity.START));
            LinearLayout right = column();
            right.addView(helmetPad, weighted(1));
            right.addView(phonePad, weighted(1));
            // Back to the reports (the rest of the app), under the Phone pad: an exact tap only.
            View back = pad(R.drawable.ic_back, null, surface, this::finish);
            back.setContentDescription("Back to the reports");
            right.addView(back, weighted(1));
            picture.addView(right, new FrameLayout.LayoutParams(strip, -1, Gravity.END));
            shown.add(back);
            }
            for (View v : new View[] { prev, play, next, helmetPad, phonePad }) {
                v.setClickable(false); // the picture fires the nearest pad, and sees the hold on Phone
                v.setLongClickable(false);
                pads.add(v);
            }
            shown.addAll(pads);
            for (View v : shown) v.setAlpha(hidden ? 0 : 1);

            // The song panel: the name; while seeking also a bar and the times.
            songPanel = new LinearLayout(this);
            songPanel.setOrientation(LinearLayout.VERTICAL);
            songPanel.setGravity(Gravity.CENTER_HORIZONTAL);
            songPanel.setBackground(rounded(0x99141415, dp(16), 0));
            songPanel.setPadding(dp(24), dp(12), dp(24), dp(12));
            songView.setTextSize(21); // half as large again as elsewhere: read at a glance on the road
            songView.setMaxLines(Integer.MAX_VALUE); // the whole name, on as many lines as it takes
            songView.setEllipsize(null);
            songView.setGravity(Gravity.CENTER);
            songView.setTextColor(TEXT);
            songView.setPadding(0, 0, 0, 0);
            songPanel.addView(songView, new LinearLayout.LayoutParams(-1, -2));
            seekBar = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
            seekBar.setMax(1000);
            seekBar.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.WHITE));
            seekBar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(0xFF85858B));
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(-1, dp(18));
            bp.topMargin = dp(12);
            songPanel.addView(seekBar, bp);
            seekTime = new TextView(this);
            seekTime.setTextColor(TEXT_2);
            seekTime.setTextSize(21);
            seekTime.setFontFeatureSettings("tnum");
            songPanel.addView(seekTime, new LinearLayout.LayoutParams(-2, -2));
            seekBar.setVisibility(View.GONE);
            seekTime.setVisibility(View.GONE);
            songPanel.setVisibility(View.GONE);
            // Upright across the whole width, over the pads (the picture takes the touches, so they
            // still work); sideways there is room enough between the strips.
            FrameLayout.LayoutParams sl = framed(-1, -2, Gravity.BOTTOM, dp(8));
            if (wide) sl.leftMargin = sl.rightMargin = strip + dp(8);
            if (upRows) sl.bottomMargin = band + dp(12);
            picture.addView(songPanel, sl);
            root = picture;
        } else {
            LinearLayout col = column();
            if (!paged || page == 0) {
                col.addView(helmetPad, weighted(3));
                col.addView(phonePad, weighted(2));
            }
            if (!paged || page == 1) {
                col.addView(songView, new LinearLayout.LayoutParams(-1, -2));
                LinearLayout row = new LinearLayout(this);
                row.addView(prev, new LinearLayout.LayoutParams(0, -1, 1));
                row.addView(play, new LinearLayout.LayoutParams(0, -1, 1.4f));
                row.addView(next, new LinearLayout.LayoutParams(0, -1, 1));
                for (View v : new View[] { prev, play, next }) ((LinearLayout.LayoutParams) v.getLayoutParams()).setMargins(dp(4), 0, dp(4), 0);
                col.addView(row, weighted(paged ? 3 : 2));
            }
            if (paged && page == 1) col.addView(helmetPad, weighted(1.3f));
            View panel = col;
            if (paged) {
                TextView dots = new TextView(this);
                dots.setText(page == 0 ? "Photos  ·  swipe for music" : "Music  ·  swipe for photos");
                dots.setTextColor(TEXT_2);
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
            LinearLayout box = new LinearLayout(this);
            box.setOrientation(wide ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
            box.setBackgroundColor(0xFF0F0F10);
            box.setFitsSystemWindows(!wide); // upright, clear of the status bar area and camera hole
            if (wide) {
                box.addView(picture, new LinearLayout.LayoutParams(0, -1, 1));
                box.addView(panel, new LinearLayout.LayoutParams(paged && page == 1 ? w * 45 / 100 : dp(260), -1));
            } else {
                box.addView(picture, new LinearLayout.LayoutParams(-1, (paged && page == 1 ? w * 2 / 3 : w) * 9 / 16));
                box.addView(panel, new LinearLayout.LayoutParams(-1, 0, 1));
            }
            root = box;
        }

        // On the picture: thumbnail of the last photo, status, reports and lens.
        thumb = new android.widget.ImageView(this);
        thumb.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
        thumb.setVisibility(View.GONE);
        thumb.setClipToOutline(true);
        thumb.setBackground(rounded(0xFF19191B, dp(8), HAIRLINE));
        FrameLayout.LayoutParams tl = framed(dp(128), dp(72), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL, dp(56));
        if (upRows) tl.bottomMargin = band + dp(100); // above the song panel
        picture.addView(thumb, tl);

        status = new TextView(this);
        status.setTextColor(TEXT);
        status.setTextSize(16);
        status.setPadding(dp(16), dp(8), dp(16), dp(8));
        status.setGravity(Gravity.CENTER);
        // After "not found", a tap asks Android again (and shows its dialog).
        status.setOnClickListener(v -> {
            if (Dc1Link.notFound()) {
                say("Looking for the helmet camera…");
                Dc1Link.hold(this);
            }
        });
        FrameLayout.LayoutParams sp = framed(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL, dp(16));
        sp.leftMargin = sp.rightMargin = upRows ? dp(12) : strip + dp(12);
        if (upRows) sp.topMargin = top + band + dp(12);
        if (!edges) {
            sp.topMargin = dp(12);
            sp.leftMargin = sp.rightMargin = dp(80); // between the round buttons
        }
        picture.addView(status, sp);
        show(said.toString());

        lensBtn = round(R.drawable.ic_switch_camera, "Switch lens", v -> nextLens());
        lensBtn.setEnabled(cam != null && lens >= 0);
        if (edges) {
            // Reports is a pad under Phone (above); the lens is a swipe (lensBtn stays, hidden, as the
            // "switch under way" flag).
            lensBtn.setVisibility(View.GONE);
            picture.addView(lensBtn, framed(0, 0, Gravity.TOP, 0));
        } else {
            View reports = round(R.drawable.ic_menu, "Reports: sightings, spots and settings", v -> finish());
            picture.addView(reports, framed(dp(56), dp(56), Gravity.TOP | Gravity.START, dp(12)));
            picture.addView(lensBtn, framed(dp(56), dp(56), Gravity.TOP | Gravity.END, dp(12)));
        }
        showTrack();
        return root;
    }

    // A pad: a line icon, and a short label under it when given, on a rounded surface.
    private View pad(int icon, String label, int fill, Runnable action) {
        LinearLayout p = new LinearLayout(this);
        p.setOrientation(LinearLayout.VERTICAL);
        p.setGravity(Gravity.CENTER);
        p.setBackground(rounded(fill, dp(12), (fill & 0xFFFFFF) == (SHUTTER & 0xFFFFFF) ? 0 : HAIRLINE));
        android.widget.ImageView i = new android.widget.ImageView(this);
        i.setImageResource(icon);
        p.addView(i, new LinearLayout.LayoutParams(dp(36), dp(36)));
        if (label != null) {
            TextView t = new TextView(this);
            t.setText(label);
            t.setTextColor(TEXT);
            t.setTextSize(16);
            t.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL));
            t.setPadding(0, dp(4), 0, 0);
            t.setGravity(Gravity.CENTER);
            p.addView(t, new LinearLayout.LayoutParams(-2, -2));
            p.setContentDescription(label + " photo");
        }
        p.setTag(action);
        p.setOnClickListener(v -> fire(v));
        return p;
    }

    // Runs a pad's action, and marks the pad with the white stroke for a moment.
    private void fire(View pad) {
        if (!pad.isEnabled()) return;
        pad.setForeground(rounded(0, dp(12), 0xFFFFFFFF, dp(3)));
        main.postDelayed(() -> pad.setForeground(null), 600);
        if (hidden && edgesMode) { // hide mode: the pad shows for a moment, then fades again
            pad.animate().cancel();
            pad.setAlpha(1);
            pad.animate().alpha(0).setStartDelay(600).setDuration(300).start();
        }
        ((Runnable) pad.getTag()).run();
    }

    // Edges layout: a tap anywhere on the picture fires the nearest pad.
    private void tapNearest(float x, float y) {
        View best = nearest(x, y);
        if (best != null) fire(best);
    }

    private View nearest(float x, float y) {
        if (pads.isEmpty()) return null;
        View best = null;
        double bestD = Double.MAX_VALUE;
        int[] at = new int[2], origin = new int[2];
        ((View) pads.get(0).getParent().getParent()).getLocationOnScreen(origin);
        for (View v : pads) {
            v.getLocationOnScreen(at);
            float l = at[0] - origin[0], t = at[1] - origin[1];
            double dx = Math.max(0, Math.max(l - x, x - (l + v.getWidth())));
            double dy = Math.max(0, Math.max(t - y, y - (t + v.getHeight())));
            double d = Math.hypot(dx, dy);
            if (d < bestD) {
                bestD = d;
                best = v;
            }
        }
        return best;
    }

    // --- Which phone camera: zoom presets on the back camera; the phone picks the lens for each
    // (on a Pixel 9 Pro 0.5x is the ultra-wide, 5x the telephoto). Held on the Phone pad. ---

    private float phoneZoom() {
        return getSharedPreferences("live", MODE_PRIVATE).getFloat("phoneZoom", 1f);
    }

    private String phoneLabel() {
        float z = phoneZoom();
        return z == 1f ? "Phone" : "Phone " + zoomText(z);
    }

    private static String zoomText(float z) {
        return (z == (int) z ? String.valueOf((int) z) : String.valueOf(z)) + "×";
    }

    private List<Float> zoomChoices() {
        List<Float> out = new ArrayList<>();
        androidx.camera.core.ZoomState zs = phoneCam != null ? phoneCam.getCameraInfo().getZoomState().getValue() : null;
        float min = zs != null ? zs.getMinZoomRatio() : 1, max = zs != null ? zs.getMaxZoomRatio() : 1;
        for (float z : new float[] { 0.5f, 1, 2, 5 }) if (z >= min - 0.01f && z <= max + 0.01f) out.add(z);
        return out;
    }

    private void openChooser(boolean byHolding) {
        closeChooser();
        List<Float> zs = zoomChoices();
        if (phoneCam == null || zs.size() < 2) {
            brief("Phone camera has one lens only");
            return;
        }
        buzz(20);
        chooser = new LinearLayout(this);
        chooser.setOrientation(LinearLayout.VERTICAL);
        for (int i = zs.size() - 1; i >= 0; i--) { // largest at the top
            float z = zs.get(i);
            TextView t = new TextView(this);
            t.setText(zoomText(z));
            t.setTag(z);
            t.setTextColor(TEXT);
            t.setTextSize(16);
            t.setGravity(Gravity.CENTER);
            t.setBackground(chip(z == phoneZoom(), false));
            t.setOnClickListener(v -> pickZoom((Float) v.getTag()));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(56), dp(56));
            lp.setMargins(0, dp(4), 0, dp(4));
            chooser.addView(t, lp);
        }
        int[] at = new int[2], origin = new int[2];
        View root = (View) status.getParent();
        root.getLocationOnScreen(origin);
        phonePad.getLocationOnScreen(at);
        FrameLayout.LayoutParams lp;
        if (rowsMode) { // pads in rows: the choices in a row above the Phone pad, smallest at the left
            chooser.setOrientation(LinearLayout.HORIZONTAL);
            List<View> chips = new ArrayList<>();
            for (int i = chooser.getChildCount() - 1; i >= 0; i--) chips.add(chooser.getChildAt(i));
            chooser.removeAllViews();
            for (View c : chips) {
                LinearLayout.LayoutParams cl = new LinearLayout.LayoutParams(dp(56), dp(56));
                cl.setMargins(dp(4), 0, dp(4), 0);
                chooser.addView(c, cl);
            }
            lp = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
            lp.bottomMargin = root.getHeight() - (at[1] - origin[1]) + dp(12);
        } else {
            lp = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.END);
            lp.rightMargin = root.getWidth() - (at[0] - origin[0]) + dp(12);
            lp.bottomMargin = Math.max(dp(8), root.getHeight() - (at[1] - origin[1]) - phonePad.getHeight());
        }
        ((FrameLayout) root).addView(chooser, lp);
        main.removeCallbacks(closeLater);
        main.postDelayed(closeLater, byHolding ? 8000 : 4000);
    }

    private android.graphics.drawable.GradientDrawable chip(boolean chosen, boolean pointed) {
        android.graphics.drawable.GradientDrawable d = rounded(pointed ? 0xE6232325 : 0x99141415, dp(28), chosen ? 0xFFFFFFFF : HAIRLINE, chosen ? dp(2) : dp(1));
        d.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        return d;
    }

    private TextView pointed;
    private final Runnable closeLater = this::closeChooser;

    // While the finger is still down after the hold: the choice under it lights up.
    private void pointChooser(float rawX, float rawY) {
        if (chooser == null) return;
        TextView hit = null;
        int[] at = new int[2];
        for (int i = 0; i < chooser.getChildCount(); i++) {
            TextView t = (TextView) chooser.getChildAt(i);
            t.getLocationOnScreen(at);
            boolean row = chooser.getOrientation() == LinearLayout.HORIZONTAL; // forgiving across the line of choices
            int sx = row ? 0 : dp(24), sy = row ? dp(24) : 0;
            if (rawX >= at[0] - sx && rawX <= at[0] + t.getWidth() + sx && rawY >= at[1] - sy && rawY <= at[1] + t.getHeight() + sy) hit = t;
        }
        if (hit == pointed) return;
        if (pointed != null) pointed.setBackground(chip((Float) pointed.getTag() == phoneZoom(), false));
        pointed = hit;
        if (hit != null) {
            hit.setBackground(chip((Float) hit.getTag() == phoneZoom(), true));
            buzz(10);
        }
    }

    // The finger is lifted after the hold: take the choice under it, or leave the choices open to tap.
    private void pickPointed() {
        if (pointed != null) pickZoom((Float) pointed.getTag());
    }

    private void pickZoom(float z) {
        getSharedPreferences("live", MODE_PRIVATE).edit().putFloat("phoneZoom", z).apply();
        if (phoneCam != null) phoneCam.getCameraControl().setZoomRatio(z);
        ((TextView) ((LinearLayout) phonePad).getChildAt(1)).setText(phoneLabel());
        brief("Phone camera " + zoomText(z));
        closeChooser();
    }

    private void closeChooser() {
        pointed = null;
        if (chooser == null) return;
        ((ViewGroup) chooser.getParent()).removeView(chooser);
        chooser = null;
    }

    private android.graphics.drawable.GradientDrawable rounded(int fill, int radius, int stroke) {
        return rounded(fill, radius, stroke, dp(1));
    }

    private android.graphics.drawable.GradientDrawable rounded(int fill, int radius, int stroke, int strokeWidth) {
        android.graphics.drawable.GradientDrawable d = new android.graphics.drawable.GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(radius);
        if (stroke != 0) d.setStroke(strokeWidth, stroke);
        return d;
    }

    // A pad in a row of equal thirds.
    private LinearLayout.LayoutParams across() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -1, 1);
        lp.setMargins(dp(4), 0, dp(4), 0);
        return lp;
    }

    // Upright, the camera hole and status bar area at the top (the picture runs under it).
    private int topInset() {
        // From the display itself: the window's insets aren't known yet when the screen is first built.
        android.view.DisplayCutout cut = Build.VERSION.SDK_INT >= 29 && getDisplay() != null ? getDisplay().getCutout() : null;
        return cut != null ? cut.getSafeInsetTop() : dp(32);
    }

    private LinearLayout column() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(8), dp(8), dp(8), dp(8));
        return col;
    }

    private LinearLayout.LayoutParams weighted(float weight) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, 0, weight);
        lp.setMargins(0, dp(4), 0, dp(4));
        return lp;
    }

    private static FrameLayout.LayoutParams framed(int w, int h, int gravity, int margin) {
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(w, h, gravity);
        lp.setMargins(margin, margin, margin, margin);
        return lp;
    }

    // A round, see-through button on the picture, with a line icon.
    private View round(int icon, String spoken, View.OnClickListener click) {
        android.widget.ImageButton b = new android.widget.ImageButton(this);
        b.setImageResource(icon);
        b.setScaleType(android.widget.ImageView.ScaleType.CENTER);
        b.setContentDescription(spoken);
        android.graphics.drawable.GradientDrawable bg = rounded(0x99141415, dp(28), HAIRLINE);
        bg.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        b.setBackground(bg);
        b.setOnClickListener(click);
        return b;
    }

    // The edges layout's picture. Taps that no button takes fire the nearest pad. A drag decides its kind
    // when it passes the slop: sideways in the top half switches the lens (once per drag), sideways in
    // the bottom half seeks in the song (the whole width is two minutes; the target shows while
    // dragging, the jump happens on release), up or down changes the music volume one step per 32 dp.
    private final class Edges extends FrameLayout {
        private static final int NONE = 0, LENS = 1, SEEK = 2, VOLUME = 3, IGNORED = 4;
        private static final int CHOOSE = 5;
        private final int slop;
        private float x0, y0;
        private int kind, steps;
        private final Runnable held = () -> {
            if (kind != NONE) return;
            kind = CHOOSE;
            openChooser(true);
        };

        Edges(Context ctx) {
            super(ctx);
            slop = android.view.ViewConfiguration.get(ctx).getScaledTouchSlop() * 3;
        }

        @Override
        public boolean onInterceptTouchEvent(android.view.MotionEvent e) {
            return watch(e);
        }

        @Override
        public boolean onTouchEvent(android.view.MotionEvent e) {
            watch(e);
            if (e.getActionMasked() == android.view.MotionEvent.ACTION_UP && kind == NONE) {
                closeChooser();
                float fx = e.getX() / getWidth(), fy = e.getY() / getHeight();
                if (fx > 0.3f && fx < 0.7f && fy > 0.25f && fy < 0.75f) toggleHidden();
                else tapNearest(e.getX(), e.getY());
            }
            return true;
        }

        private boolean watch(android.view.MotionEvent e) {
            float dx = e.getX() - x0, dy = e.getY() - y0;
            switch (e.getActionMasked()) {
                case android.view.MotionEvent.ACTION_DOWN:
                    x0 = e.getX();
                    y0 = e.getY();
                    kind = NONE;
                    steps = 0;
                    removeCallbacks(held);
                    if (nearest(x0, y0) == phonePad) postDelayed(held, 450);
                    return false;
                case android.view.MotionEvent.ACTION_MOVE:
                    if (kind == CHOOSE) {
                        pointChooser(e.getRawX(), e.getRawY());
                        return true;
                    }
                    if (kind == NONE) {
                        if (Math.abs(dx) > slop && Math.abs(dx) > 1.5f * Math.abs(dy)) {
                            if (y0 < getHeight() / 2f) {
                                kind = LENS;
                                nextLens();
                            } else kind = seekStart() ? SEEK : IGNORED;
                        } else if (Math.abs(dy) > slop && Math.abs(dy) > 1.5f * Math.abs(dx)) kind = VOLUME;
                    }
                    if (kind == SEEK) seekMove(dx / getWidth());
                    if (kind == VOLUME) {
                        int want = (int) (-dy / dp(32));
                        while (steps < want) volume(android.media.AudioManager.ADJUST_RAISE, ++steps);
                        while (steps > want) volume(android.media.AudioManager.ADJUST_LOWER, --steps);
                    }
                    if (kind != NONE) removeCallbacks(held);
                    return kind != NONE;
                case android.view.MotionEvent.ACTION_UP:
                    removeCallbacks(held);
                    if (kind == SEEK) seekEnd();
                    if (kind == CHOOSE) pickPointed();
                    return kind != NONE;
                default:
                    removeCallbacks(held);
                    return kind != NONE;
            }
        }
    }

    private long seekFrom, seekTo, seekLength;

    // Starts a seek, if a song is there to seek in.
    private boolean seekStart() {
        android.media.session.PlaybackState st = player != null ? player.getPlaybackState() : null;
        if (st == null || (st.getActions() & android.media.session.PlaybackState.ACTION_SEEK_TO) == 0) {
            brief(player == null ? "No music to seek in" : "This player can't seek");
            return false;
        }
        long at = st.getPosition();
        if (st.getState() == android.media.session.PlaybackState.STATE_PLAYING)
            at += (long) ((android.os.SystemClock.elapsedRealtime() - st.getLastPositionUpdateTime()) * st.getPlaybackSpeed());
        android.media.MediaMetadata m = player.getMetadata();
        seekLength = m != null ? m.getLong(android.media.MediaMetadata.METADATA_KEY_DURATION) : 0;
        seekFrom = seekTo = Math.max(0, at);
        if (songPanel != null) {
            main.removeCallbacks(hideSongPanel);
            seekBar.setVisibility(seekLength > 0 ? View.VISIBLE : View.GONE);
            seekTime.setVisibility(View.VISIBLE);
            songPanel.setVisibility(View.VISIBLE);
        }
        return true;
    }

    private void seekMove(float fraction) {
        long to = seekFrom + (long) (fraction * 120_000);
        seekTo = Math.max(0, seekLength > 0 ? Math.min(seekLength - 1000, to) : to);
        long by = (seekTo - seekFrom) / 1000;
        String text = clock(seekTo) + (seekLength > 0 ? " / " + clock(seekLength) : "") + "   (" + (by >= 0 ? "+" : "−") + clock(Math.abs(by) * 1000) + ")";
        if (songPanel == null) {
            brief(text);
            return;
        }
        seekTime.setText(text);
        if (seekLength > 0) seekBar.setProgress((int) (1000 * seekTo / seekLength));
    }

    private void seekEnd() {
        if (player != null) player.getTransportControls().seekTo(seekTo);
        if (songPanel != null) announce(Math.max(2000, songSeconds * 1000L));
    }

    // Shows the song panel for a while (the bar and times only until then).
    private void announce(long ms) {
        if (songPanel == null) return;
        main.removeCallbacks(hideSongPanel);
        if (ms <= 0) {
            songPanel.setVisibility(View.GONE);
            return;
        }
        songPanel.setVisibility(View.VISIBLE);
        main.postDelayed(hideSongPanel, ms);
    }

    private final Runnable hideSongPanel = () -> {
        if (songPanel == null) return;
        songPanel.setVisibility(View.GONE);
        seekBar.setVisibility(View.GONE);
        seekTime.setVisibility(View.GONE);
    };

    // Hide mode: only the picture (and the song panel when it has news); the pads still work.
    private void toggleHidden() {
        hidden = !hidden;
        getSharedPreferences("live", MODE_PRIVATE).edit().putBoolean("hidden", hidden).apply();
        for (View v : shown) {
            v.animate().cancel();
            v.animate().alpha(hidden ? 0 : 1).setStartDelay(0).setDuration(200).start();
        }
    }

    private static String clock(long ms) {
        long s = ms / 1000;
        return s / 60 + ":" + String.format(java.util.Locale.ROOT, "%02d", s % 60);
    }

    private void volume(int direction, int step) {
        android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
        am.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC, direction, 0);
        int v = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC), max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
        brief("Volume " + (100 * v / max) + " %");
    }

    // A short note in the status pill, gone 1.5 s after the last one.
    private void brief(String text) {
        status.setText(text);
        status.setVisibility(View.VISIBLE);
        status.setBackground(pill(0xCC000000));
        main.removeCallbacks(hideStatus);
        main.removeCallbacks(afterBrief);
        main.postDelayed(afterBrief, 1500);
    }

    private String lasting; // the warning on show before a brief note, put back after it
    private final Runnable afterBrief = () -> show(lasting != null ? lasting : "Live");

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
    private android.media.session.MediaController player;
    private android.media.session.MediaSessionManager sessions;

    private TextView trackLine() {
        song = new TextView(this);
        song.setTextColor(TEXT_2);
        song.setTextSize(14);
        song.setMaxLines(2);
        song.setEllipsize(android.text.TextUtils.TruncateAt.END);
        song.setGravity(Gravity.CENTER_VERTICAL);
        song.setPadding(dp(12), dp(4), dp(12), dp(4));
        song.setOnClickListener(v -> {
            if (!musicAccess()) startActivity(new android.content.Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
        });
        return song;
    }

    private boolean musicAccess() {
        return androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(this).contains(getPackageName());
    }

    private final android.media.session.MediaController.Callback onPlayer = new android.media.session.MediaController.Callback() {
        @Override
        public void onPlaybackStateChanged(android.media.session.PlaybackState state) {
            if (player != null && state != null && state.getState() == android.media.session.PlaybackState.STATE_PLAYING)
                getSharedPreferences("live", MODE_PRIVATE).edit().putString("musicApp", player.getPackageName()).apply();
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

    // The player to show: one that is playing, or else the music app that played last, or else the
    // most recent music player (the list comes newest first). Sessions that can't play (Teams keeps
    // one for calls, without a state) don't count: with none left the pads send media keys, which
    // Android gives to the app that last played and so wakes Spotify; its session then turns up here.
    private void pickPlayer(List<android.media.session.MediaController> all) {
        android.media.session.MediaController next = null, usual = null;
        String last = getSharedPreferences("live", MODE_PRIVATE).getString("musicApp", null);
        if (all != null)
            for (android.media.session.MediaController c : all) {
                android.media.session.PlaybackState st = c.getPlaybackState();
                if (!canPlay(st)) continue;
                if (st.getState() == android.media.session.PlaybackState.STATE_PLAYING) {
                    next = c;
                    getSharedPreferences("live", MODE_PRIVATE).edit().putString("musicApp", c.getPackageName()).apply();
                    break;
                }
                if (usual == null && c.getPackageName().equals(last)) usual = c;
                if (next == null) next = c;
            }
        if (usual != null && (next == null || next.getPlaybackState().getState() != android.media.session.PlaybackState.STATE_PLAYING))
            next = usual;
        if (player != null && (next == null || !next.getSessionToken().equals(player.getSessionToken())))
            player.unregisterCallback(onPlayer);
        if (next != null && (player == null || !next.getSessionToken().equals(player.getSessionToken())))
            next.registerCallback(onPlayer, main);
        player = next;
        showTrack();
    }

    private static boolean canPlay(android.media.session.PlaybackState st) {
        long can = android.media.session.PlaybackState.ACTION_PLAY | android.media.session.PlaybackState.ACTION_PLAY_PAUSE
                | android.media.session.PlaybackState.ACTION_SKIP_TO_NEXT;
        return st != null && st.getState() != android.media.session.PlaybackState.STATE_NONE && (st.getActions() & can) != 0;
    }

    private boolean playing() {
        android.media.session.PlaybackState st = player != null ? player.getPlaybackState() : null;
        return st != null && (st.getState() == android.media.session.PlaybackState.STATE_PLAYING
                || st.getState() == android.media.session.PlaybackState.STATE_BUFFERING);
    }

    private void showTrack() {
        if (song == null) return;
        if (playIcon != null) {
            playIcon.setImageResource(playing() ? R.drawable.ic_pause : R.drawable.ic_play);
            ((View) playIcon.getParent()).setContentDescription(playing() ? "Pause" : "Play");
        }
        if (!musicAccess()) {
            song.setText("Tap to show the song (allow notification access)");
            song.setVisibility(View.VISIBLE);
            if (songPanel != null) songPanel.setVisibility(View.VISIBLE);
            return;
        }
        if (edgesMode) {
            // Announce a new song, or music starting.
            android.media.MediaMetadata md = player != null ? player.getMetadata() : null;
            String t = md != null ? md.getString(android.media.MediaMetadata.METADATA_KEY_TITLE) : null;
            boolean now = playing();
            boolean news = (t != null && !t.equals(lastTitle) && lastTitle != null) || (now && !wasPlaying);
            lastTitle = t;
            wasPlaying = now;
            song.setVisibility(View.VISIBLE);
            if (news && now) announce(songSeconds * 1000L);
        } else song.setVisibility(playing() ? View.VISIBLE : View.GONE); // the song shows only while it plays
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
        // A woken player makes its session before it has a state, so look again for a few seconds.
        if (sessions != null)
            for (long ms : new long[] {700, 1500, 3000, 5000})
                main.postDelayed(lookAgain, ms);
    }

    private final Runnable lookAgain = () -> {
        if (player == null && !isFinishing()) watchMusic();
    };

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
    private View lensBtn;

    private String lensLabel() {
        return "Lens: " + (lens == 0 ? "front" : lens == 1 ? "rear" : lens == 2 ? "front + rear" : lens == 3 ? "rear + front" : "…");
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
                lensBtn.setContentDescription("Switch lens (now " + lensLabel().substring(6) + ")");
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
        main.removeCallbacks(afterBrief);
        if (text.equals("Live")) {
            lasting = null;
            status.setVisibility(View.GONE);
            return;
        }
        status.setVisibility(View.VISIBLE);
        boolean news = text.contains("photo") || text.startsWith("Lens") || text.startsWith("Remote");
        if (!news) lasting = text;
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
        android.graphics.Bitmap raw = android.graphics.BitmapFactory.decodeFile(photo.getPath(), o);
        if (raw == null) return;
        // Phone photos are stored sideways with a rotation tag; turn the copy as the tag says.
        int turn = 0;
        try {
            switch (new android.media.ExifInterface(photo.getPath()).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, 1)) {
                case android.media.ExifInterface.ORIENTATION_ROTATE_90: turn = 90; break;
                case android.media.ExifInterface.ORIENTATION_ROTATE_180: turn = 180; break;
                case android.media.ExifInterface.ORIENTATION_ROTATE_270: turn = 270; break;
                default: break;
            }
        } catch (IOException e) {
            // no tag: as stored
        }
        android.graphics.Matrix m = new android.graphics.Matrix();
        m.postRotate(turn);
        android.graphics.Bitmap b = turn == 0 ? raw : android.graphics.Bitmap.createBitmap(raw, 0, 0, raw.getWidth(), raw.getHeight(), m, true);
        main.post(() -> {
            if (thumb == null) return;
            // The frame takes the photo's shape: 128 dp on the long side.
            ViewGroup.LayoutParams lp = thumb.getLayoutParams();
            boolean tall = b.getHeight() > b.getWidth();
            lp.width = tall ? dp(72) : dp(128);
            lp.height = tall ? dp(128) : dp(72);
            thumb.setLayoutParams(lp);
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
                phoneCam = future.get().bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, unseen, phone);
                phoneCam.getCameraControl().setZoomRatio(phoneZoom());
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
                lensBtn.setContentDescription("Switch lens (now " + lensLabel().substring(6) + ")");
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
        // Upright or sideways as the screen is now: the camera was set up for the screen as it was when
        // the live view opened, and turning the phone rebuilds the screen without restarting it.
        if (getDisplay() != null) phone.setTargetRotation(getDisplay().getRotation());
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
