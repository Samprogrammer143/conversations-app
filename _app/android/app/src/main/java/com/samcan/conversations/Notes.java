package com.samcan.conversations;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the phone's PCs tell it (src/shared/phone-news.ts), as Android's notifications. The same one
 * can come twice, from the app's connection and as a push: it shows once. Percy's messages are one
 * conversation with him, with his face; everything else is a notification each.
 */
final class Notes {
    private static final String PERCY = "percy";
    private static final int KEEP_PERCY = 8;
    private static final int KEEP_SEEN = 200;

    private Notes() {}

    static SharedPreferences store(Context c) {
        return c.getSharedPreferences("pigeon", Context.MODE_PRIVATE);
    }

    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager m = c.getSystemService(NotificationManager.class);
        channel(m, "percy", "Percy", "What Percy writes to you", NotificationManager.IMPORTANCE_HIGH);
        channel(m, "asks", "Questions and approvals", "A chat waits for your answer", NotificationManager.IMPORTANCE_HIGH);
        channel(m, "joining", "New PCs", "A PC wants to join your workspace", NotificationManager.IMPORTANCE_HIGH);
        channel(m, "finished", "Finished chats", "A chat finished or stopped", NotificationManager.IMPORTANCE_DEFAULT);
    }

    @androidx.annotation.RequiresApi(26)
    private static void channel(NotificationManager m, String id, String name, String about, int how) {
        NotificationChannel ch = new NotificationChannel(id, name, how);
        ch.setDescription(about);
        // On the lock screen as your phone's own setting has it.
        m.createNotificationChannel(ch);
    }

    /** One message from a PC: something to show, to take away, or for the widget. */
    static synchronized void take(Context c, JSONObject m) throws JSONException {
        switch (m.optString("k")) {
            case "show":
                show(c, m.getJSONObject("news"));
                break;
            case "clear": {
                JSONArray tags = m.optJSONArray("tags");
                if (tags != null) clear(c, tags, m.optLong("at", System.currentTimeMillis()));
                break;
            }
            case "ring":
                Ring.start(c, m);
                break;
            case "hush":
                Ring.hush(c, m.getString("id"), m.optBoolean("taken"));
                break;
            case "usage":
                PigeonWidget.usage(c, m);
                break;
            default:
        }
    }

    static synchronized void show(Context c, JSONObject n) throws JSONException {
        String tag = n.getString("tag");
        long at = n.optLong("at", System.currentTimeMillis());
        if (!fresh(c, tag, at) || (MainActivity.front && MainActivity.pc.equals(n.optString("device", MainActivity.pc)))) return;
        channels(c);
        if ("percy".equals(n.optString("kind"))) percy(c, n, tag, at);
        else other(c, n, tag, at);
    }

    /** When it was last shown or taken away here; 0: never. */
    private static long seenAt(Context c, String tag) throws JSONException {
        JSONArray seen = new JSONArray(store(c).getString("seen", "[]"));
        for (int i = 0; i < seen.length(); i++) if (seen.getJSONArray(i).getString(0).equals(tag)) return seen.getJSONArray(i).getLong(1);
        return 0;
    }

    /** Not shown (or taken away) before; from now on it has been. */
    static boolean fresh(Context c, String tag, long at) throws JSONException {
        SharedPreferences p = store(c);
        JSONArray seen = new JSONArray(p.getString("seen", "[]"));
        for (int i = 0; i < seen.length(); i++) {
            JSONArray one = seen.getJSONArray(i);
            if (one.getString(0).equals(tag) && one.getLong(1) >= at) return false;
        }
        JSONArray next = new JSONArray();
        for (int i = Math.max(0, seen.length() - KEEP_SEEN + 1); i < seen.length(); i++) {
            if (!seen.getJSONArray(i).getString(0).equals(tag)) next.put(seen.getJSONArray(i));
        }
        next.put(new JSONArray().put(tag).put(at));
        p.edit().putString("seen", next.toString()).apply();
        return true;
    }

    private static PendingIntent opensNews(Context c, JSONObject n, String tag) throws JSONException {
        JSONObject to = new JSONObject();
        for (String k : new String[] { "device", "chat", "percy" }) if (n.has(k)) to.put(k, n.get(k));
        if ("joining".equals(n.optString("kind"))) to.put("screen", "needs");
        if ("percy".equals(n.optString("kind"))) to.put("screen", "percy");
        return opens(c, to, tag);
    }

    /** Opens the app at a place (`Opening` in native.ts). */
    static PendingIntent opens(Context c, JSONObject to, String tag) {
        return PendingIntent.getActivity(c, tag.hashCode(), intent(c, to, tag), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Intent intent(Context c, JSONObject to, String tag) {
        return new Intent(c, MainActivity.class)
            .setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("pigeon-app:" + Uri.encode(tag)))
            .putExtra("open", to.toString())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    static NotificationCompat.Builder base(Context c, String channel, long at) {
        return new NotificationCompat.Builder(c, channel).setSmallIcon(R.drawable.ic_stat_pigeon).setColor(0xFF5F709A).setAutoCancel(true).setWhen(at).setShowWhen(true);
    }

    private static void other(Context c, JSONObject n, String tag, long at) throws JSONException {
        String kind = n.optString("kind");
        boolean asks = "question".equals(kind) || "approval".equals(kind);
        String text = n.optString("text");
        NotificationCompat.Builder b = base(c, asks ? "asks" : "joining".equals(kind) ? "joining" : "finished", at)
            .setContentTitle(n.optString("title"))
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(opensNews(c, n, tag))
            .setPriority("finished".equals(kind) ? NotificationCompat.PRIORITY_DEFAULT : NotificationCompat.PRIORITY_HIGH);
        if (asks) b.setSubText("approval".equals(kind) ? "Needs your OK" : "Asks you");
        post(c, tag, b.build());
    }

    static Person who(Context c) {
        Bitmap face = BitmapFactory.decodeResource(c.getResources(), R.drawable.percy);
        return new Person.Builder().setName("Percy").setKey(PERCY).setImportant(true).setIcon(IconCompat.createWithAdaptiveBitmap(face)).build();
    }

    private static void percy(Context c, JSONObject n, String tag, long at) throws JSONException {
        JSONArray all = messages(c);
        all.put(new JSONObject().put("tag", tag).put("text", n.optString("text")).put("at", at));
        while (all.length() > KEEP_PERCY) all.remove(0);
        store(c).edit().putString("percy", all.toString()).putString("percyDevice", n.optString("device")).apply();
        chat(c, all, n, false);
    }

    /** The conversation with him, as it is now. `quiet`: only something was taken out of it. */
    private static void chat(Context c, JSONArray all, JSONObject last, boolean quiet) throws JSONException {
        Person him = who(c);
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(new Person.Builder().setName("You").build());
        long at = 0;
        for (int i = 0; i < all.length(); i++) {
            JSONObject m = all.getJSONObject(i);
            at = m.getLong("at");
            style.addMessage(m.getString("text"), at, him);
        }
        JSONObject to = new JSONObject().put("screen", "percy");
        ShortcutManagerCompat.pushDynamicShortcut(
            c,
            new ShortcutInfoCompat.Builder(c, PERCY).setShortLabel("Percy").setLongLived(true).setPerson(him).setIcon(him.getIcon()).setIntent(intent(c, to, PERCY)).build()
        );
        NotificationCompat.Builder b = base(c, "percy", at)
            .setStyle(style)
            .setShortcutId(PERCY)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .addPerson(him)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOnlyAlertOnce(quiet)
            .setContentIntent(opensNews(c, last, PERCY));
        post(c, PERCY, b.build());
    }

    private static JSONArray messages(Context c) {
        try {
            return new JSONArray(store(c).getString("percy", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    @SuppressLint("MissingPermission")
    private static void post(Context c, String tag, Notification n) {
        NotificationManagerCompat m = NotificationManagerCompat.from(c);
        if (m.areNotificationsEnabled()) m.notify(tag, 1, n);
    }

    /** Read or over, as of `at` (the PC's clock; 0: whatever is there). A newer one, of a chat that finished again, stays. */
    static synchronized void clear(Context c, JSONArray tags, long at) throws JSONException {
        NotificationManagerCompat m = NotificationManagerCompat.from(c);
        JSONArray all = messages(c);
        JSONArray left = new JSONArray();
        for (int i = 0; i < all.length(); i++) {
            boolean gone = false;
            for (int t = 0; t < tags.length(); t++) gone |= tags.getString(t).equals(all.getJSONObject(i).getString("tag"));
            if (!gone) left.put(all.get(i));
        }
        for (int t = 0; t < tags.length(); t++) {
            String tag = tags.getString(t);
            if (at > 0 && seenAt(c, tag) > at) continue;
            m.cancel(tag, 1);
            // (A push of it may still be on its way: too late now.)
            if (at > 0) fresh(c, tag, at);
        }
        if (left.length() == all.length()) return;
        store(c).edit().putString("percy", left.toString()).apply();
        if (left.length() == 0) m.cancel(PERCY, 1);
        else if (showing(c)) chat(c, left, new JSONObject().put("kind", "percy").put("device", store(c).getString("percyDevice", "")), true);
    }

    /** His conversation is on the screen's list still (you may have swiped it away). */
    private static boolean showing(Context c) {
        for (android.service.notification.StatusBarNotification s : c.getSystemService(NotificationManager.class).getActiveNotifications()) if (PERCY.equals(s.getTag())) return true;
        return false;
    }

    /** This phone was removed: nothing pushed to it opens any more, and nothing it was told stays. */
    static synchronized void forget(Context c) {
        boolean asked = store(c).getBoolean("asked", false);
        store(c).edit().clear().putBoolean("asked", asked).commit();
        NotificationManagerCompat.from(c).cancelAll();
        ShortcutManagerCompat.removeAllDynamicShortcuts(c);
        PigeonWidget.redraw(c);
    }

    /** You opened his chat: all of it is read. */
    static synchronized void percyRead(Context c) {
        store(c).edit().remove("percy").apply();
        NotificationManagerCompat.from(c).cancel(PERCY, 1);
        Ring.seen(c);
    }
}
