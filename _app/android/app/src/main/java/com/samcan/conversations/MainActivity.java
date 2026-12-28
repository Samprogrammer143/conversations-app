package com.samcan.conversations;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.lang.ref.WeakReference;

public class MainActivity extends BridgeActivity {
    /** The app is on the screen: what would be a notification shows in it instead. */
    static volatile boolean front = false;
    /** The PC it works through now (only what that one says is on the screen). */
    static volatile String pc = "";
    /** A call was taken with the phone locked: only the call shows, and nothing else of the app. */
    static volatile boolean locked = false;

    /** The app has this long to show the call before the lock screen comes back. */
    private static final long COMES_MS = 30_000;
    private static WeakReference<MainActivity> now = new WeakReference<>(null);
    private final Handler main = new Handler(Looper.getMainLooper());
    private View cover;
    private BroadcastReceiver unlocks;

    @Override
    public void onCreate(Bundle state) {
        registerPlugin(PigeonPlugin.class);
        now = new WeakReference<>(this);
        locked = false;
        boolean over = Ring.answered(this, getIntent()) != null && isLocked();
        if (over) showsLocked(locked = true);
        super.onCreate(state);
        if (over) overLock();
        Notes.channels(this);
    }

    @Override
    protected void onNewIntent(Intent i) {
        if (Ring.answered(this, i) != null && isLocked()) overLock();
        super.onNewIntent(i);
    }

    // ------------------------------------------------------------ a call over the lock screen

    /** The app that's open already comes up over the lock screen (its window has to know before it does). */
    static void comes() {
        MainActivity a = now.get();
        if (a != null && a.isLocked()) a.overLock();
    }

    private boolean isLocked() {
        return getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    private void showsLocked(boolean on) {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(on);
            setTurnScreenOn(on);
        } else if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
    }

    private void overLock() {
        showsLocked(locked = true);
        if (cover == null) {
            cover = getLayoutInflater().inflate(R.layout.coming, null);
            addContentView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        main.removeCallbacksAndMessages(null);
        main.postDelayed(this::leave, COMES_MS);
        if (unlocks != null) return;
        unlocks = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                unlocked();
            }
        };
        ContextCompat.registerReceiver(this, unlocks, new IntentFilter(Intent.ACTION_USER_PRESENT), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    /** The call's screen is up, and hides the rest of the app itself. */
    void callShows() {
        main.removeCallbacksAndMessages(null);
        if (cover != null) ((ViewGroup) cover.getParent()).removeView(cover);
        cover = null;
    }

    /** The phone was unlocked meanwhile: the app is yours again. */
    void unlocked() {
        if (!locked) return;
        ends();
        PigeonPlugin.call("open");
    }

    /** The call is over, or never came: back to the lock screen. */
    void leave() {
        if (!locked) return;
        // (Behind it first: nothing of the app may be seen.)
        boolean still = isLocked();
        if (still) moveTaskToBack(true);
        ends();
        if (!still) PigeonPlugin.call("open");
    }

    private void ends() {
        showsLocked(locked = false);
        callShows();
        if (unlocks != null) unregisterReceiver(unlocks);
        unlocks = null;
    }

    // ------------------------------------------------------------ the window

    /** Light or dark changed while it's open: the clock and icons change with it (Capacitor keeps the ones it started with). */
    @Override
    public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        boolean light = (now.uiMode & Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_YES;
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(light);
        bars.setAppearanceLightNavigationBars(light);
        getWindow().getDecorView().setBackgroundColor(getColor(R.color.app_back));
    }

    @Override
    public void onResume() {
        super.onResume();
        front = true;
        if (locked && !isLocked()) unlocked();
    }

    @Override
    public void onPause() {
        front = false;
        super.onPause();
    }

    @Override
    public void onDestroy() {
        if (locked) ends();
        super.onDestroy();
    }
}
