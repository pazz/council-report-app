package io.github.pazz.councilreport;

import android.content.Intent;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONException;

/** Bridge for the web app: open the live view, and hand over the photos it took (files/inbox). */
@CapacitorPlugin(name = "Dc1")
public class Dc1Plugin extends Plugin {
    private File inbox() {
        return new File(getContext().getFilesDir(), "inbox");
    }

    @PluginMethod
    public void openLive(PluginCall call) {
        getActivity().startActivity(new Intent(getContext(), LiveActivity.class));
        call.resolve();
    }

    /** The live view's options (Settings): startInLive (default true), upright (sides or rows) and songSeconds (how long the song name shows after a change; 0 never; default 10) and hiddenTaps (with the buttons hidden, a tap "show"s them, default, or "fire"s the nearest one). */
    @PluginMethod
    public void getLiveOptions(PluginCall call) {
        android.content.SharedPreferences p = getContext().getSharedPreferences("live", android.content.Context.MODE_PRIVATE);
        JSObject o = new JSObject();
        o.put("startInLive", p.getBoolean("startInLive", true));
        o.put("songSeconds", p.getInt("songSeconds", 10));
        o.put("upright", p.getString("upright", "sides"));
        o.put("hiddenTaps", p.getString("hiddenTaps", "show"));
        call.resolve(o);
    }

    @PluginMethod
    public void setLiveOptions(PluginCall call) {
        android.content.SharedPreferences.Editor e = getContext().getSharedPreferences("live", android.content.Context.MODE_PRIVATE).edit();
        Boolean start = call.getBoolean("startInLive");
        if (start != null) e.putBoolean("startInLive", start);
        String upright = call.getString("upright");
        if ("sides".equals(upright) || "rows".equals(upright)) e.putString("upright", upright);
        String taps = call.getString("hiddenTaps");
        if ("show".equals(taps) || "fire".equals(taps)) e.putString("hiddenTaps", taps);
        Integer seconds = call.getInt("songSeconds");
        if (seconds != null && seconds >= 0 && seconds <= 60) e.putInt("songSeconds", seconds);
        e.apply();
        call.resolve();
    }

    @PluginMethod
    public void inbox(PluginCall call) {
        JSArray items = new JSArray();
        File[] notes = inbox().listFiles((d, name) -> name.endsWith(".json"));
        if (notes != null) for (File note : notes) {
            try {
                JSObject j = new JSObject(new String(Files.readAllBytes(note.toPath()), StandardCharsets.UTF_8));
                j.put("path", new File(inbox(), j.getString("file")).getAbsolutePath());
                items.put(j);
            } catch (Exception e) {
                note.delete(); // unreadable note: drop it so it does not block every import
            }
        }
        JSObject out = new JSObject();
        out.put("items", items);
        call.resolve(out);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        try {
            JSArray paths = call.getArray("paths");
            for (int i = 0; i < paths.length(); i++) {
                File f = new File(paths.getString(i));
                if (!f.getParentFile().equals(inbox())) continue; // only ever delete inside the inbox
                f.delete();
                new File(f.getPath() + ".json").delete();
            }
            call.resolve();
        } catch (JSONException e) {
            call.reject(e.getMessage());
        }
    }
}
