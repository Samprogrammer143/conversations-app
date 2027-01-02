package com.samcan.conversations;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Percy calls you: the phone rings as for any call, with your own ringtone, whether the app is open or
 * not. What you do about it goes back to his PC (src/main/percy/ring.ts), sealed as everything is.
 * Answered, it is a call like any other, in the app's window (src/phone/call.ts).
 */
public class Ring extends BroadcastReceiver {
    private static final String CHANNEL = "ring";
    private static final String TAG = "ring";
    private static final String MISSED = "missed";
    private static final long DAY = 24 * 60 * 60_000L;

    /** What rings now (`PhoneRing` in src/shared/phone-news.ts). */
    private static JSONObject now = null;
    private static final Handler main = new Handler(Looper.getMainLooper());

    // ------------------------------------------------------------ it rings, and it stops

    /** The same one can come twice, over the app's connection and as a push. */
    static synchronized void start(Context c, JSONObject r) throws JSONException {
        String id = r.getString("id");
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled() || !Notes.fresh(c, "ring:" + id, r.getLong("at"))) return;
        long left = r.optLong("ms", 40_000) - Math.max(0, System.currentTimeMillis() - r.getLong("at"));
        // (It reached this phone too late: he has given up by now.)
        if (left < 3000) return;
        if (now != null || busy(c)) {
            say(c, r, "busy", null);
            missed(c, r);
            return;
        }
        now = r;
        post(c, note(c, r, CHANNEL).setTimeoutAfter(left).build(), Notification.FLAG_INSISTENT);
        main.postAtTime(() -> end(c, id, true), TAG, SystemClock.uptimeMillis() + left);
        say(c, r, "ringing", null);
    }

    /** The PC says that it's over. `taken`: you have dealt with it, here or on another phone. */
    static synchronized void hush(Context c, String id, boolean taken) throws JSONException {
        // (The ring itself may still be on its way: too late now.)
        Notes.fresh(c, "ring:" + id, System.currentTimeMillis() + DAY);
        if (now == null) NotificationManagerCompat.from(c).cancel(TAG, 1);
        else end(c, id, !taken);
    }

    /** Nobody took it: a missed call, as from anyone. */
    private static synchronized void end(Context c, String id, boolean missed) {
        JSONObject r = now;
        if (r == null || !r.optString("id").equals(id)) return;
        stop(c);
        if (missed) missed(c, r);
    }

    private static synchronized void stop(Context c) {
        silence(c);
        RingActivity.close();
    }
    private static synchronized void silence(Context c) {
        now = null;
        main.removeCallbacksAndMessages(TAG);
        NotificationManagerCompat.from(c).cancel(TAG, 1);
    }

    /** You reached for the volume or the power button: it rings on without a sound. */
    static synchronized void quiet(Context c) {
        if (now == null) return;
        CallService.channel(c);
        long left = now.optLong("ms", 40_000) - Math.max(0, System.currentTimeMillis() - now.optLong("at"));
        post(c, note(c, now, CallService.CHANNEL).setSilent(true).setTimeoutAfter(Math.max(1000, left)).build(), 0);
    }

    static synchronized boolean on(String id) {
        return now != null && now.optString("id").equals(id);
    }

    /** "Answer" on the full screen, which stays until the app has come. */
    static void picked(Context c, JSONObject r) {
        silence(c);
        say(c, r, "answer", null);
    }

    /** You took it: the window has the call from here on (null: it wasn't a ring that opened it). */
    static synchronized JSONObject answered(Context c, Intent i) {
        String s = i == null ? null : i.getStringExtra("answer");
        if (s == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null;
        i.removeExtra("answer");
        try {
            JSONObject r = new JSONObject(s);
            stop(c);
            say(c, r, "answer", null);
            return r;
        } catch (JSONException e) {
            return null;
        }
    }

    static void decline(Context c, JSONObject r, Runnable then) {
        stop(c);
        say(c, r, "decline", then);
    }

    /** "Decline" in the notification. */
    @Override
    public void onReceive(Context c, Intent i) {
        try {
            PendingResult going = goAsync();
            decline(c, new JSONObject(i.getStringExtra("ring")), going::finish);
        } catch (JSONException e) {
            Log.w("Pigeon", "not a ring");
        }
    }

    /** On a call already, or another one rings. */
    private static boolean busy(Context c) {
        int m = c.getSystemService(AudioManager.class).getMode();
        return m != AudioManager.MODE_NORMAL && m != AudioManager.MODE_CALL_SCREENING;
    }

    // ------------------------------------------------------------ how it looks

    static Intent answers(Context c, JSONObject r) {
        JSONObject to = new JSONObject();
        try {
            to.put("screen", "call").put("ring", r.getString("id"));
            if (r.has("device")) to.put("device", r.getString("device"));
        } catch (JSONException e) {
            // (Both are strings.)
        }
        return Notes.intent(c, to, TAG).putExtra("answer", r.toString());
    }

    private static NotificationCompat.Builder note(Context c, JSONObject r, String channel) {
        channel(c);
        int f = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        String why = r.optString("why");
        PendingIntent full = PendingIntent.getActivity(c, 2, RingActivity.of(c, r), f);
        PendingIntent no = PendingIntent.getBroadcast(c, 3, new Intent(c, Ring.class).putExtra("ring", r.toString()), f);
        PendingIntent yes = PendingIntent.getActivity(c, 4, answers(c, r), f);
        return new NotificationCompat.Builder(c, channel)
            .setSmallIcon(R.drawable.ic_stat_pigeon)
            .setColor(0xFF5F709A)
            .setContentTitle("Percy is calling")
            .setContentText(why.isEmpty() ? "Pigeon" : why)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            .setContentIntent(full)
            .setFullScreenIntent(full, true)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(Notes.who(c), no, yes));
    }

    @SuppressLint("MissingPermission")
    private static void post(Context c, Notification n, int flags) {
        n.flags |= flags;
        NotificationManagerCompat.from(c).notify(TAG, 1, n);
    }

    private static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Percy calls", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Your phone rings when he calls you");
        ch.setSound(
            Settings.System.DEFAULT_RINGTONE_URI,
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        );
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[] { 0, 1000, 1000 });
        c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    @SuppressLint("MissingPermission")
    private static void missed(Context c, JSONObject r) {
        try {
            Notes.channels(c);
            JSONObject to = new JSONObject().put("screen", "percy");
            if (r.has("device")) to.put("device", r.getString("device"));
            NotificationManagerCompat.from(c).notify(
                MISSED,
                1,
                Notes.base(c, "percy", r.optLong("at"))
                    .setContentTitle("Percy called")
                    .setContentText(r.optString("why").isEmpty() ? "You missed it" : r.optString("why"))
                    .setCategory(Build.VERSION.SDK_INT >= 31 ? NotificationCompat.CATEGORY_MISSED_CALL : NotificationCompat.CATEGORY_CALL)
                    .setSilent(true)
                    .setContentIntent(Notes.opens(c, to, MISSED))
                    .build()
            );
        } catch (JSONException e) {
            Log.w("Pigeon", "not a ring");
        }
    }

    /** You opened his chat, where it stands too. */
    static void seen(Context c) {
        NotificationManagerCompat.from(c).cancel(MISSED, 1);
    }

    // ------------------------------------------------------------ what you did about it, to his PC

    /** By the app's own connection when the app is there, and by the relay itself: whichever gets through. */
    private static void say(Context c, JSONObject r, String what, Runnable then) {
        String id = r.optString("id");
        PigeonPlugin.rang(r.optString("device"), id, what);
        String to = r.optString("say");
        new Thread(() -> {
            try {
                if (!to.isEmpty()) send(to, PushService.seal(PushService.key(c), new JSONObject().put("ring", id).put("what", what), System.currentTimeMillis()));
            } catch (Exception e) {
                // (He gives up by himself, then.)
                Log.w("Pigeon", "his PC didn't hear \"" + what + "\": " + e.getClass().getSimpleName());
            } finally {
                if (then != null) then.run();
            }
        }).start();
    }

    /** A few sealed words to one PC, whether the app is open or not. */
    static void send(String to, String sealed) throws Exception {
        byte[] body = sealed.getBytes(StandardCharsets.UTF_8);
        for (int again = 1; ; again--) {
            HttpURLConnection h = (HttpURLConnection) new URL(to).openConnection();
            try {
                h.setConnectTimeout(3000);
                h.setReadTimeout(3000);
                h.setRequestMethod("POST");
                h.setDoOutput(true);
                h.setFixedLengthStreamingMode(body.length);
                h.setRequestProperty("content-type", "text/plain");
                try (OutputStream o = h.getOutputStream()) {
                    o.write(body);
                }
                if (h.getResponseCode() / 100 == 2 || again == 0) return;
            } catch (java.io.IOException e) {
                if (again == 0) throw e;
            } finally {
                h.disconnect();
            }
            Thread.sleep(500);
        }
    }
}
