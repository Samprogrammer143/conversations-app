package com.samcan.conversations;

import android.Manifest;
import android.animation.ValueAnimator;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.drawable.AnimationDrawable;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.lang.ref.WeakReference;
import org.json.JSONException;
import org.json.JSONObject;

/** The whole screen while he calls and the phone is locked or its screen dark (Figma "Percy", L1). */
public class RingActivity extends AppCompatActivity {
    private static final int[] FLIES = { R.drawable.percy_flies_1, R.drawable.percy_flies_2, R.drawable.percy_flies_3, R.drawable.percy_flies_4 };
    private static WeakReference<RingActivity> now = new WeakReference<>(null);
    private JSONObject ring = new JSONObject();

    static Intent of(Context c, JSONObject r) {
        return new Intent(c, RingActivity.class).putExtra("ring", r.toString()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
    }

    static void close() {
        RingActivity a = now.get();
        if (a != null) a.runOnUiThread(a::finish);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        now = new WeakReference<>(this);
        setContentView(R.layout.ring);
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.ring), (v, in) -> {
            androidx.core.graphics.Insets b = in.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(b.left, b.top, b.right, b.bottom);
            return in;
        });
        flies(findViewById(R.id.percy));
        findViewById(R.id.decline).setOnClickListener((v) -> Ring.decline(getApplicationContext(), ring, null));
        findViewById(R.id.answer).setOnClickListener((v) -> answer());
        ContextCompat.registerReceiver(this, dark, new IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED);
        // Back only takes the sound away: a call isn't declined by accident.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                Ring.quiet(getApplicationContext());
                moveTaskToBack(true);
            }
        });
        show(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        show(i);
    }

    private void show(Intent i) {
        try {
            ring = new JSONObject(i.getStringExtra("ring"));
        } catch (JSONException | NullPointerException e) {
            ring = new JSONObject();
        }
        // (Opened when it was over already.)
        if (!Ring.on(ring.optString("id"))) {
            finish();
            return;
        }
        TextView why = findViewById(R.id.why);
        why.setText(ring.optString("why"));
        why.setVisibility(ring.optString("why").isEmpty() ? View.GONE : View.VISIBLE);
    }

    /** Whole pixels of the screen for each of his, so that they stay square. */
    private void flies(ImageView v) {
        int cell = Math.max(1, Math.round(6 * getResources().getDisplayMetrics().density));
        AnimationDrawable all = new AnimationDrawable();
        all.setOneShot(false);
        for (int id : FLIES) {
            Drawable d = getDrawable(id);
            d.setFilterBitmap(false);
            all.addFrame(d, 110);
        }
        Drawable first = all.getFrame(0);
        ViewGroup.LayoutParams p = v.getLayoutParams();
        p.width = ((BitmapDrawable) first).getBitmap().getWidth() * cell;
        p.height = ((BitmapDrawable) first).getBitmap().getHeight() * cell;
        v.setLayoutParams(p);
        boolean moves = Build.VERSION.SDK_INT < 26 || ValueAnimator.areAnimatorsEnabled();
        v.setImageDrawable(moves ? all : first);
        if (moves) all.start();
    }

    private void answer() {
        KeyguardManager k = getSystemService(KeyguardManager.class);
        // Android can only ask for the microphone with the phone unlocked.
        boolean asks = checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED;
        if (asks && k.isKeyguardLocked() && Build.VERSION.SDK_INT >= 26) {
            k.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override
                public void onDismissSucceeded() {
                    open();
                }
            });
        } else open();
    }

    private void open() {
        Ring.picked(getApplicationContext(), ring);
        ((TextView) findViewById(R.id.says)).setText("Connecting…");
        for (int id : new int[] { R.id.why, R.id.decline, R.id.answer }) findViewById(id).setVisibility(View.INVISIBLE);
        MainActivity.comes();
        startActivity(Ring.answers(this, ring));
        if (Build.VERSION.SDK_INT >= 34) overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0);
        else overridePendingTransition(0, 0);
    }

    /** The power button: he stops making a noise, as any caller does. */
    private final BroadcastReceiver dark = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            Ring.quiet(c.getApplicationContext());
        }
    };

    @Override
    public boolean onKeyDown(int key, KeyEvent e) {
        if (key != KeyEvent.KEYCODE_VOLUME_DOWN && key != KeyEvent.KEYCODE_VOLUME_UP) return super.onKeyDown(key, e);
        if (e.getRepeatCount() == 0) Ring.quiet(getApplicationContext());
        return true;
    }

    @Override
    protected void onDestroy() {
        unregisterReceiver(dark);
        if (now.get() == this) now = new WeakReference<>(null);
        super.onDestroy();
    }
}
