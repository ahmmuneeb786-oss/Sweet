package com.sweet.app;

import android.content.Context;
import android.content.Intent;
import android.location.LocationManager;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Phase 4 A1: is the phone's Location switch on? A WebView can't tell; when it
 * is off, asking for the position just runs out of time. With this the app
 * says "Location is turned off" and offers to open the Location settings.
 * Reads no position and sends nothing anywhere.
 */
@CapacitorPlugin(name = "SweetLocation")
public class SweetLocationPlugin extends Plugin {

    @PluginMethod
    public void isEnabled(PluginCall call) {
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        boolean on;
        if (lm == null) {
            on = false;
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            on = lm.isLocationEnabled();
        } else {
            on = lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        }
        JSObject ret = new JSObject();
        ret.put("enabled", on);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't open the Location settings");
        }
    }
}
