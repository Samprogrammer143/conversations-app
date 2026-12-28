package com.samcan.conversations;

import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * A call with Percy goes on (src/phone/call.ts has the call itself). While this runs, Android leaves
 * the app its microphone behind another app or a dark screen, the sound goes where a phone call's
 * goes, and a notification says so, with "Hang up" in it.
 */
public class CallService extends Service {
    private static final int NOTE = 7;
    static final String CHANNEL = "call";
    /** No call is longer (the locks let go by themselves, should the app die). */
    private static final long LONGEST_MS = 3 * 60 * 60_000L;
    private static final int[] HEADSETS = {
        AudioDeviceInfo.TYPE_BLE_HEADSET,
        AudioDeviceInfo.TYPE_HEARING_AID,
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES
    };

    private static boolean speaker = false;
    /** He called, and you picked up. */
    private static boolean his = false;
    /** (Told to stop before Android had it going: it may only stop once it has shown its notification.) */
    private static boolean wanted = false;
    private static CallService now = null;

    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioManager audio;
    private AudioFocusRequest focus;
    private PowerManager.WakeLock awake;
    private PowerManager.WakeLock ear;
    private Object modes;
    private boolean held = false;
    private long since = 0;

    /** With the app in front and the microphone allowed: Android asks for both. */
    static void start(Context c, boolean answers) {
        speaker = false;
        his = answers;
        wanted = true;
        ContextCompat.startForegroundService(c, new Intent(c, CallService.class).setAction("start"));
    }

    static void on(long since) {
        if (now == null) return;
        now.since = since;
        now.show();
    }

    static void speaker(boolean on) {
        speaker = on;
        if (now != null) now.route();
    }

    static void stop(Context c) {
        wanted = false;
        if (now != null) c.stopService(new Intent(c, CallService.class));
    }

    @Nullable
    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        if (i != null && "hang".equals(i.getAction())) {
            // (The app hangs up and then ends this. Should it be gone, there is no call to end.)
            if (!PigeonPlugin.call("hang")) stopSelf();
            else main.postDelayed(this::stopSelf, 3000);
            return START_NOT_STICKY;
        }
        boolean first = now == null;
        now = this;
        if (!show() || !wanted) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (first) sound();
        return START_NOT_STICKY;
    }

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Calls with Percy", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("While you are on the phone with him");
        c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    /** The notification; false: Android didn't let it be one of a call. */
    private boolean show() {
        channel(this);
        JSONObject to = new JSONObject();
        try {
            to.put("screen", "call");
        } catch (JSONException e) {
            // (It can't fail.)
        }
        PendingIntent hang = PendingIntent.getService(this, 1, new Intent(this, CallService.class).setAction("hang"), PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_pigeon)
            .setColor(0xFF5F709A)
            .setContentTitle("Percy")
            .setContentText(since > 0 ? "On the phone with you" : his ? "Connecting…" : "Calling…")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(Notes.opens(this, to, CHANNEL))
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(Notes.who(this), hang))
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        if (since > 0) b.setUsesChronometer(true).setWhen(since).setShowWhen(true);
        try {
            ServiceCompat.startForeground(this, NOTE, b.build(), Build.VERSION.SDK_INT >= 30 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0);
            return true;
        } catch (RuntimeException e) {
            Log.w("Pigeon", "a call can't go on in the background", e);
            return false;
        }
    }

    // ------------------------------------------------------------ the sound

    @SuppressLint("WakelockTimeout")
    private void sound() {
        audio = getSystemService(AudioManager.class);
        PowerManager power = getSystemService(PowerManager.class);
        awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pigeon:call");
        awake.acquire(LONGEST_MS);
        if (power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) ear = power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "pigeon:ear");
        // Music pauses. (Who has the sound isn't asked for more: the app's own player asks for it too.)
        if (Build.VERSION.SDK_INT >= 26) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setOnAudioFocusChangeListener((x) -> {}, main)
                .build();
            audio.requestAudioFocus(focus);
        }
        audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
        audio.registerAudioDeviceCallback(devices, main);
        // A real phone call, answered meanwhile: he waits, and you are only heard there.
        if (Build.VERSION.SDK_INT >= 31) {
            AudioManager.OnModeChangedListener l = this::mode;
            modes = l;
            audio.addOnModeChangedListener(getMainExecutor(), l);
        }
        route();
    }

    private void mode(int is) {
        boolean other = is == AudioManager.MODE_IN_CALL;
        if (other == held) return;
        held = other;
        PigeonPlugin.call(held ? "hold" : "back");
        if (!held) {
            audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            route();
        }
    }

    private final AudioDeviceCallback devices = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] d) {
            route();
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] d) {
            route();
        }
    };

    /** The loudspeaker; or a headset when there is one, else the ear. */
    private void route() {
        if (audio == null) return;
        boolean headset = false;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                AudioDeviceInfo to = null;
                for (int type : speaker ? new int[] { AudioDeviceInfo.TYPE_BUILTIN_SPEAKER } : HEADSETS) if (to == null) to = device(type);
                headset = !speaker && to != null;
                if (to == null) to = device(AudioDeviceInfo.TYPE_BUILTIN_EARPIECE);
                if (to == null) audio.clearCommunicationDevice();
                else audio.setCommunicationDevice(to);
            } else {
                for (AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) for (int type : HEADSETS) headset |= d.getType() == type;
                audio.setSpeakerphoneOn(speaker);
            }
        } catch (RuntimeException e) {
            Log.w("Pigeon", "the sound stays where it is", e);
        }
        // Held to the ear, the screen goes dark: a cheek presses nothing.
        if (ear == null) return;
        boolean dark = !speaker && !headset;
        if (dark && !ear.isHeld()) ear.acquire(LONGEST_MS);
        else if (!dark && ear.isHeld()) ear.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY);
    }

    @androidx.annotation.RequiresApi(31)
    private AudioDeviceInfo device(int type) {
        for (AudioDeviceInfo d : audio.getAvailableCommunicationDevices()) if (d.getType() == type) return d;
        return null;
    }

    /** The app was swiped away, and the call with it. */
    @Override
    public void onTaskRemoved(Intent i) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (now == this) now = null;
        main.removeCallbacksAndMessages(null);
        if (audio != null) {
            audio.unregisterAudioDeviceCallback(devices);
            if (Build.VERSION.SDK_INT >= 31) {
                if (modes != null) audio.removeOnModeChangedListener((AudioManager.OnModeChangedListener) modes);
                audio.clearCommunicationDevice();
            } else audio.setSpeakerphoneOn(false);
            audio.setMode(AudioManager.MODE_NORMAL);
            if (Build.VERSION.SDK_INT >= 26 && focus != null) audio.abandonAudioFocusRequest(focus);
        }
        if (awake != null && awake.isHeld()) awake.release();
        if (ear != null && ear.isHeld()) ear.release();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
