package com.sweet.app;

import android.os.Build;
import android.os.Bundle;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge starts.
        registerPlugin(SweetChromePlugin.class);
        registerPlugin(SweetBiometricPlugin.class);
        registerPlugin(SweetIntegrityPlugin.class);
        registerPlugin(SweetLocationPlugin.class);
        super.onCreate(savedInstanceState);

        // Transparent system bars on every Android version (15+ forces this
        // anyway), so SweetChrome's theme colours show behind them the same
        // way everywhere. Recommended by Capacitor 8's SystemBars docs.
        EdgeToEdge.enable(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // No grey scrim over the 3-button navigation bar.
            getWindow().setNavigationBarContrastEnforced(false);
        }
    }
}
