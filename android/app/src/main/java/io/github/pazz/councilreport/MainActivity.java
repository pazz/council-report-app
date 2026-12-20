package io.github.pazz.councilreport;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(Dc1Plugin.class);
        registerPlugin(Dc1CameraPlugin.class);
        registerPlugin(ReportPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // The live view is the main screen: open it on a fresh start (not when Android restores the
        // app, nor when coming back from the live view), unless turned off in Settings.
        if (savedInstanceState == null && getSharedPreferences("live", MODE_PRIVATE).getBoolean("startInLive", true))
            startActivity(new android.content.Intent(this, LiveActivity.class));
    }
}
