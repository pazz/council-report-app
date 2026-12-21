package io.github.pazz.councilreport;

import android.annotation.SuppressLint;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import org.json.JSONArray;

/**
 * A council or police form on its own page (by default Liverpool's "report problem parking"), filled in here as the desktop
 * tool did (report-parking): each value goes into the field whose label starts with the given text,
 * the photos into the file field. Never submits: the form has a reCAPTCHA, and the user checks it
 * and presses Submit. A page after that without the form, thanking, counts as sent.
 */
public class CouncilFormActivity extends AppCompatActivity {
    static final String FORM = "https://liverpool.gov.uk/contact-us/streets-and-roads/report-problem-parking/";

    private WebView web;
    private TextView note;
    private String fields;
    private final ArrayList<File> photos = new ArrayList<>();
    private String photoArg = "[]";
    private boolean sawForm, sent;
    private final Handler main = new Handler(Looper.getMainLooper());

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        fields = getIntent().getStringExtra("fields");
        String url = getIntent().getStringExtra("url");
        String hint = getIntent().getStringExtra("hint");
        ArrayList<String> paths = getIntent().getStringArrayListExtra("files");
        if (paths != null) for (String p : paths) photos.add(new File(p));
        try {
            JSONArray a = new JSONArray();
            for (File f : photos) {
                JSONArray one = new JSONArray();
                one.put(f.getName());
                one.put(f.getName().toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg");
                one.put(Base64.encodeToString(Files.readAllBytes(f.toPath()), Base64.NO_WRAP));
                a.put(one);
            }
            photoArg = a.toString();
        } catch (Exception e) {
            photoArg = "[]";
        }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xFFFAFAFA);
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(16), dp(8), dp(8), dp(8));
        note = new TextView(this);
        note.setTextColor(0xFF171717);
        note.setTextSize(15);
        note.setText(hint != null && !hint.isEmpty() ? hint : "Filling in the council form…");
        bar.addView(note, new LinearLayout.LayoutParams(0, -2, 1));
        Button close = new Button(this);
        close.setText("Close");
        close.setAllCaps(false);
        close.setOnClickListener(v -> done());
        bar.addView(close, new LinearLayout.LayoutParams(-2, -2));
        root.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        TextView line = new TextView(this);
        line.setBackgroundColor(0xFFE5E5E6);
        root.addView(line, new LinearLayout.LayoutParams(-1, 1));

        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) {
                // The cookie banner and the form's scripts come late: try again a little later (filling
                // only what is still empty, so nothing the user typed is overwritten).
                for (long ms : new long[] { 0, 1500, 4000 }) main.postDelayed(() -> fill(), ms);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            // Tapping the photo field offers the report's photos again (no other files).
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                Uri[] uris = new Uri[photos.size()];
                for (int i = 0; i < uris.length; i++)
                    uris[i] = FileProvider.getUriForFile(CouncilFormActivity.this, getPackageName() + ".fileprovider", photos.get(i));
                cb.onReceiveValue(uris);
                return true;
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        new androidx.core.view.WindowInsetsControllerCompat(getWindow(), root).setAppearanceLightStatusBars(true);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, in) -> {
            Insets s = in.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
            v.setPadding(s.left, s.top, s.right, s.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack();
                else done();
            }
        });
        web.loadUrl(url != null ? url : FORM);
    }

    // Returns "none", "sent", or JSON {empty: labels of fields still empty, photos, first: true the
    // first time (then the page scrolls to the form)}.
    private static final String FILL = "(function(F,P,first,H){"
            + "var r=document.querySelector('#ccc-reject-settings');if(r&&r.offsetParent)r.click();"
            + "if(H){var h=document.querySelector('main h1')||document.querySelector('h1');if(h)h.scrollIntoView({block:'start'});}"
            + "var fi=document.querySelector('form input[type=file]');"
            + "if(!fi){var t=(document.body?document.body.innerText:'').slice(0,3000);return /thank|received|reference/i.test(t)?'sent':'none';}"
            + "var labels=[].slice.call(document.querySelectorAll('form label')),empty=[],top=null;"
            + "F.forEach(function(f){var l=labels.find(function(x){return x.textContent.trim().indexOf(f[0])==0;});"
            + "var el=l&&document.getElementById(l.htmlFor);if(!el){empty.push(f[0]);return;}top=top||l;"
            + "if(!el.value&&f[1]){el.value=f[1];el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}"
            + "if(!el.value)empty.push(f[0]);});"
            + "if(P.length&&!fi.files.length){var dt=new DataTransfer();P.forEach(function(p){var b=atob(p[2]),u=new Uint8Array(b.length);"
            + "for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);dt.items.add(new File([u],p[0],{type:p[1]}));});"
            + "fi.files=dt.files;fi.dispatchEvent(new Event('change',{bubbles:true}));}"
            + "if(first&&top)top.scrollIntoView({block:'start'});"
            + "return JSON.stringify({empty:empty,photos:fi.files.length});})";

    private String headingAt;

    private void fill() {
        if (isFinishing()) return;
        // With nothing to fill in (a map, a menu), each new page opens at its heading, past the site's own header.
        String url = web.getUrl();
        // The report's values and photos go only into the council's and the police's own pages
        // (as ReportPlugin allows), never into a form on a site a link led to; there only the
        // thank-you page is looked for.
        Uri at = url != null ? Uri.parse(url) : null;
        String host = at != null ? at.getHost() : null;
        boolean ours = at != null && "https".equals(at.getScheme()) && host != null
                && (host.equals("liverpool.gov.uk") || host.endsWith(".liverpool.gov.uk") || host.equals("www.merseyside.police.uk"));
        boolean heading = ours && fields.equals("[]") && !url.equals(headingAt);
        if (heading) headingAt = url;
        web.evaluateJavascript(FILL + "(" + (ours ? fields : "[]") + "," + (ours ? photoArg : "[]") + "," + (ours && !sawForm) + "," + heading + ")", r -> {
            if (r == null || r.equals("null")) return;
            if (!ours && !r.equals("\"sent\"")) return;
            if (r.equals("\"sent\"")) {
                if (sawForm) {
                    sent = true;
                    note.setText("Sent. Close to go back to the app.");
                }
                return;
            }
            if (r.equals("\"none\"")) return;
            try {
                org.json.JSONObject o = new org.json.JSONObject(new org.json.JSONTokener(r).nextValue().toString());
                sawForm = true;
                JSONArray empty = o.getJSONArray("empty");
                int n = o.getInt("photos");
                boolean any = new JSONArray(fields).length() > 0;
                StringBuilder t = new StringBuilder(any ? "Filled in" : "Photos attached: " + n + ". ");
                if (any) t.append(n == 0 ? ". " : n == 1 ? ", with the photo. " : ", with " + n + " photos. ");
                if (empty.length() > 0) {
                    t.append("Still to fill in: ");
                    for (int i = 0; i < empty.length(); i++) t.append(i > 0 ? ", " : "").append(empty.getString(i));
                    t.append(". ");
                }
                t.append("Check it, then press Submit at the bottom.");
                note.setText(t);
            } catch (org.json.JSONException e) {
                // not this page
            }
        });
    }

    private void done() {
        setResult(sent ? RESULT_OK : RESULT_CANCELED);
        finish();
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (web != null) {
            ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
