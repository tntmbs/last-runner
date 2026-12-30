package io.github.tntmbs.lastrunner;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(UpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    public void onStart() {
        super.onStart();
        if (bridge != null) bridge.triggerWindowJSEvent("appback");
    }

    @Override
    public void onStop() {
        if (bridge != null) bridge.triggerWindowJSEvent("appaway");
        super.onStop();
    }
}
