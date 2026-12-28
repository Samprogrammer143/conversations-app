package com.samcan.conversations;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** adb shell am broadcast -n com.samcan.conversations/.TestPush --es d <sealed> (a push), or --es token <address> (Google gave it one) */
public class TestPush extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String d = i.getStringExtra("d");
        if (d != null) PushService.arrived(c.getApplicationContext(), d);
        String token = i.getStringExtra("token");
        if (token != null) PigeonPlugin.token(token);
    }
}
