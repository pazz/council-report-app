package io.github.pazz.councilreport;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.ArrayList;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * Reports from the app: the council's form filled in inside the app (CouncilFormActivity; the user
 * checks it and presses Submit), and the councillor letter handed to an email app complete, with
 * the recipients, subject, text and photos. Photos come as files the web app wrote to cache/share.
 */
@CapacitorPlugin(name = "Report")
public class ReportPlugin extends Plugin {

    // Only files the web app wrote for this, never anything else of the app's.
    private ArrayList<File> files(PluginCall call) throws JSONException {
        File share = new File(getContext().getCacheDir(), "share");
        ArrayList<File> out = new ArrayList<>();
        JSArray uris = call.getArray("files", new JSArray());
        for (int i = 0; i < uris.length(); i++) {
            String p = Uri.parse(uris.getString(i)).getPath();
            File f = p != null ? new File(p) : null;
            if (f == null || !f.isFile() || !share.equals(f.getParentFile())) throw new JSONException("not a shared file: " + p);
            out.add(f);
        }
        return out;
    }

    /** url: the form (default the parking form); fields: [[start of the form's label, value], ...]; files: URIs from the web app; hint: the first line shown. Resolves {submitted}. */
    @PluginMethod
    public void councilForm(PluginCall call) {
        try {
            JSONArray fields = call.getArray("fields", new JSArray());
            String url = call.getString("url", CouncilFormActivity.FORM);
            // Only the council's and the police's own pages.
            if (!url.startsWith("https://liverpool.gov.uk/") && !url.startsWith("https://www.merseyside.police.uk/"))
                throw new JSONException("not a council or police page: " + url);
            ArrayList<String> paths = new ArrayList<>();
            for (File f : files(call)) paths.add(f.getAbsolutePath());
            Intent i = new Intent(getContext(), CouncilFormActivity.class);
            i.putExtra("fields", fields.toString());
            i.putExtra("url", url);
            i.putExtra("hint", call.getString("hint", ""));
            i.putStringArrayListExtra("files", paths);
            startActivityForResult(call, i, "formDone");
        } catch (JSONException e) {
            call.reject(e.getMessage());
        }
    }

    @ActivityCallback
    private void formDone(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject o = new JSObject();
        o.put("submitted", result.getResultCode() == Activity.RESULT_OK);
        call.resolve(o);
    }

    /** The council's ward councillors (its ModernGov web service), as XML. Runs off the main thread. */
    @PluginMethod
    public void councillors(PluginCall call) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(
                    "https://councillors.liverpool.gov.uk/mgWebService.asmx/GetCouncillorsByWard").openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            if (c.getResponseCode() != 200) throw new java.io.IOException("the council answered " + c.getResponseCode());
            try (java.io.InputStream in = c.getInputStream()) {
                JSObject o = new JSObject();
                o.put("xml", new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
                call.resolve(o);
            }
        } catch (Exception e) {
            call.reject("Councillor list not fetched: " + e.getMessage());
        }
    }

    /** to, cc: addresses; subject; text; files: URIs from the web app. Opens the email app with all of it. */
    @PluginMethod
    public void email(PluginCall call) {
        try {
            ArrayList<Uri> uris = new ArrayList<>();
            for (File f : files(call)) uris.add(FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f));
            JSArray to = call.getArray("to", new JSArray());
            String[] addresses = new String[to.length()];
            for (int k = 0; k < to.length(); k++) addresses[k] = to.getString(k);

            Intent i = new Intent(uris.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
            i.setType(uris.isEmpty() ? "text/plain" : "image/jpeg");
            i.putExtra(Intent.EXTRA_EMAIL, addresses);
            JSArray cc = call.getArray("cc", new JSArray());
            if (cc.length() > 0) {
                String[] copies = new String[cc.length()];
                for (int k = 0; k < cc.length(); k++) copies[k] = cc.getString(k);
                i.putExtra(Intent.EXTRA_CC, copies);
            }
            i.putExtra(Intent.EXTRA_SUBJECT, call.getString("subject", ""));
            i.putExtra(Intent.EXTRA_TEXT, call.getString("text", ""));
            if (uris.size() > 1) i.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            else if (uris.size() == 1) i.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            if (!uris.isEmpty()) {
                ClipData clip = ClipData.newRawUri("", uris.get(0));
                for (int k = 1; k < uris.size(); k++) clip.addItem(new ClipData.Item(uris.get(k)));
                i.setClipData(clip); // so the read permission covers every photo
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            // Only email apps (Thunderbird, Gmail...), not every app that takes a picture: those that
            // take both mailto: links and this kind of message. Each gets its own explicit intent, one
            // per app: where an app has several (Gmail also offers Chat), the one that writes emails.
            android.content.pm.PackageManager pm = getContext().getPackageManager();
            java.util.Map<String, String> mail = new java.util.HashMap<>(); // package -> its mailto: screen
            for (android.content.pm.ResolveInfo r : pm.queryIntentActivities(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:")), 0))
                mail.put(r.activityInfo.packageName, r.activityInfo.name);
            java.util.LinkedHashMap<String, Intent> byApp = new java.util.LinkedHashMap<>();
            for (android.content.pm.ResolveInfo r : pm.queryIntentActivities(i, 0)) {
                String app = r.activityInfo.packageName;
                if (!mail.containsKey(app)) continue;
                if (byApp.containsKey(app) && !r.activityInfo.name.equals(mail.get(app))) continue;
                Intent t = new Intent(i);
                t.setClassName(app, r.activityInfo.name);
                byApp.put(app, t);
            }
            ArrayList<Intent> targets = new ArrayList<>(byApp.values());
            if (targets.isEmpty()) throw new android.content.ActivityNotFoundException();
            // The app's own short list, not Android's share sheet: that adds people to send straight to
            // (one tap from an email to the wrong person) and showed K-9 but not Thunderbird, which share
            // a screen name. The app used last comes first.
            android.content.SharedPreferences prefs = getContext().getSharedPreferences("report", android.content.Context.MODE_PRIVATE);
            String last = prefs.getString("emailApp", "");
            targets.sort((x, y) -> Boolean.compare(!x.getComponent().getPackageName().equals(last), !y.getComponent().getPackageName().equals(last)));
            if (targets.size() == 1) getActivity().startActivity(targets.get(0));
            else {
                String[] names = new String[targets.size()];
                for (int k = 0; k < names.length; k++) {
                    try {
                        names[k] = pm.getApplicationLabel(pm.getApplicationInfo(targets.get(k).getComponent().getPackageName(), 0)).toString();
                    } catch (android.content.pm.PackageManager.NameNotFoundException e) {
                        names[k] = targets.get(k).getComponent().getPackageName();
                    }
                }
                new android.app.AlertDialog.Builder(getActivity())
                        .setTitle("Write the email with")
                        .setItems(names, (d, which) -> {
                            Intent t = targets.get(which);
                            prefs.edit().putString("emailApp", t.getComponent().getPackageName()).apply();
                            getActivity().startActivity(t);
                        })
                        .setNegativeButton("Cancel", null)
                        .show();
            }
            call.resolve();
        } catch (JSONException e) {
            call.reject(e.getMessage());
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("No email app on this phone");
        }
    }
}
