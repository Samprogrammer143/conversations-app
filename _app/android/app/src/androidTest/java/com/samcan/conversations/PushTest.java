package com.samcan.conversations;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.service.notification.StatusBarNotification;
import android.view.View;
import android.widget.FrameLayout;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Pushes and notifications on a real Android: node scripts/phone-test.mjs. */
@RunWith(AndroidJUnit4.class)
public class PushTest {
    private final Context c = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final NotificationManager m = c.getSystemService(NotificationManager.class);

    @Before
    public void empty() throws Exception {
        InstrumentationRegistry.getInstrumentation().getUiAutomation().grantRuntimePermission(c.getPackageName(), "android.permission.POST_NOTIFICATIONS");
        Notes.store(c).edit().clear().commit();
        m.cancelAll();
        MainActivity.front = false;
        Thread.sleep(300);
    }

    private StatusBarNotification shown(String tag, boolean want) throws InterruptedException {
        for (int i = 0; i < 20; i++) {
            StatusBarNotification is = null;
            for (StatusBarNotification s : m.getActiveNotifications()) if (tag.equals(s.getTag())) is = s;
            if ((is != null) == want) return is;
            Thread.sleep(100);
        }
        return null;
    }

    private JSONObject percy(String id, String text, long at) throws Exception {
        return new JSONObject().put("k", "show").put("news", new JSONObject().put("kind", "percy").put("tag", "percy:" + id).put("title", "Percy").put("text", text).put("at", at).put("percy", id));
    }

    /** Sealed by src/shared/relay-crypto.ts itself (scripts/phone-test.mjs hands it over). */
    @Test
    public void opensWhatThePcSealed() throws Exception {
        String key = InstrumentationRegistry.getArguments().getString("key");
        String sealed = InstrumentationRegistry.getArguments().getString("sealed");
        assertNotNull(key);
        JSONObject o = PushService.open(key, sealed, System.currentTimeMillis());
        assertEquals("“Checkout” is done. 🐦", o.getJSONObject("news").getString("text"));
        assertThrows(Exception.class, () -> PushService.open(key, sealed, System.currentTimeMillis() + 48 * 3_600_000L));
        assertThrows(Exception.class, () -> PushService.open(PushService.key(c), sealed, System.currentTimeMillis()));
    }

    @Test
    public void percyIsAConversationWithHisFace() throws Exception {
        Notes.take(c, percy("a", "Morning!", 1000));
        Notes.take(c, percy("b", "Two orders came in overnight.", 2000));
        Thread.sleep(400);
        StatusBarNotification s = shown("percy", true);
        assertNotNull(s);
        Notification n = s.getNotification();
        assertEquals("percy", n.getChannelId());
        assertEquals(NotificationManager.IMPORTANCE_HIGH, m.getNotificationChannel("percy").getImportance());
        assertEquals(2, n.extras.getParcelableArray(Notification.EXTRA_MESSAGES).length);
        assertEquals("Two orders came in overnight.", String.valueOf(n.extras.getCharSequence(Notification.EXTRA_TEXT)));
        // One read on a PC goes; with the last, all of it.
        Notes.take(c, new JSONObject().put("k", "clear").put("tags", new JSONArray().put("percy:b")));
        Thread.sleep(400);
        assertEquals("Morning!", String.valueOf(shown("percy", true).getNotification().extras.getCharSequence(Notification.EXTRA_TEXT)));
        Notes.take(c, new JSONObject().put("k", "clear").put("tags", new JSONArray().put("percy:a")));
        assertNull(shown("percy", false));
    }

    @Test
    public void theSameOneShowsOnce() throws Exception {
        JSONObject n = new JSONObject().put("k", "show").put("news", new JSONObject().put("kind", "finished").put("tag", "chat:x").put("title", "Checkout").put("text", "Done.").put("at", 1000));
        Notes.take(c, n);
        assertNotNull(shown("chat:x", true));
        m.cancelAll();
        assertNull(shown("chat:x", false));
        Notes.take(c, n);
        Thread.sleep(400);
        assertNull(shown("chat:x", false));
        assertEquals(0, m.getActiveNotifications().length);
    }

    @Test
    public void notWhileTheAppIsOnTheScreen() throws Exception {
        MainActivity.front = true;
        MainActivity.pc = "home";
        Notes.take(c, percy("c", "Hi", 1000));
        Thread.sleep(400);
        assertEquals(0, m.getActiveNotifications().length);
        // Another PC's isn't on the screen: it shows.
        JSONObject n = percy("d", "Hi from the laptop", 1000);
        n.getJSONObject("news").put("device", "laptop");
        Notes.take(c, n);
        assertNotNull(shown("percy", true));
        MainActivity.front = false;
        MainActivity.pc = "";
    }

    @Test
    public void aLateClearLeavesANewerOne() throws Exception {
        for (long at : new long[] { 1000, 5000 }) {
            Notes.take(c, new JSONObject().put("k", "show").put("news", new JSONObject().put("kind", "finished").put("tag", "chat:x").put("title", "Checkout").put("text", "Done.").put("at", at)));
        }
        Notes.take(c, new JSONObject().put("k", "clear").put("at", 3000).put("tags", new JSONArray().put("chat:x")));
        Thread.sleep(400);
        assertNotNull(shown("chat:x", true));
        Notes.take(c, new JSONObject().put("k", "clear").put("at", 6000).put("tags", new JSONArray().put("chat:x")));
        assertNull(shown("chat:x", false));
    }

    @Test
    public void aRemovedPhoneOpensNothingMore() throws Exception {
        String key = PushService.key(c);
        Notes.take(c, percy("a", "Morning!", 1000));
        assertNotNull(shown("percy", true));
        Notes.forget(c);
        assertNull(shown("percy", false));
        assertFalse(key.equals(PushService.key(c)));
        assertEquals("[]", Notes.store(c).getString("percy", "[]"));
    }

    @Test
    public void takenBackBeforeItCame() throws Exception {
        Notes.take(c, new JSONObject().put("k", "clear").put("tags", new JSONArray().put("ask:1")));
        Notes.take(c, new JSONObject().put("k", "show").put("news", new JSONObject().put("kind", "question").put("tag", "ask:1").put("title", "A").put("text", "B").put("at", 1000)));
        Thread.sleep(400);
        assertEquals(0, m.getActiveNotifications().length);
    }

    /** The widget as a home screen draws it, light and dark: kept as pictures to look at. */
    @Test
    public void widgetDrawsEachPlan() throws Exception {
        long later = System.currentTimeMillis() + 3_600_000;
        JSONArray usage = new JSONArray()
            .put(new JSONObject().put("name", "Claude").put("session", new JSONObject().put("pct", 62).put("resets", later)).put("week", new JSONObject().put("pct", 24).put("resets", later)))
            .put(new JSONObject().put("name", "ChatGPT").put("session", JSONObject.NULL).put("week", new JSONObject().put("pct", 74).put("resets", later)))
            .put(new JSONObject().put("name", "Google").put("session", JSONObject.NULL).put("week", new JSONObject().put("pct", 95).put("resets", 1000)));
        PigeonWidget.usage(c, new JSONObject().put("usage", usage).put("at", 2000));
        // (An older reading that comes late changes nothing.)
        PigeonWidget.usage(c, new JSONObject().put("usage", new JSONArray().put(new JSONObject().put("name", "Claude").put("session", new JSONObject().put("pct", 1)))).put("at", 1000));
        for (int night : new int[] { Configuration.UI_MODE_NIGHT_NO, Configuration.UI_MODE_NIGHT_YES }) {
            Configuration k = new Configuration(c.getResources().getConfiguration());
            k.uiMode = (k.uiMode & ~Configuration.UI_MODE_NIGHT_MASK) | night;
            Context in = c.createConfigurationContext(k);
            Bitmap[] b = new Bitmap[1];
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                View v = PigeonWidget.draw(c).apply(in, new FrameLayout(in));
                float d = in.getResources().getDisplayMetrics().density;
                int w = Math.round(346 * d);
                int h = Math.round(158 * d);
                v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
                v.layout(0, 0, w, h);
                b[0] = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                v.draw(new Canvas(b[0]));
                // (Rings only: the numbers are for a screen reader.)
                assertEquals("Claude, session 62% used, week 24% used", String.valueOf(v.findViewById(R.id.plan1).getContentDescription()));
                assertEquals("ChatGPT, week 74% used", String.valueOf(v.findViewById(R.id.plan2).getContentDescription()));
                assertEquals("Google, week 0% used", String.valueOf(v.findViewById(R.id.plan3).getContentDescription()));
            });
            try (FileOutputStream f = new FileOutputStream(new File(c.getExternalFilesDir(null), night == Configuration.UI_MODE_NIGHT_YES ? "widget-dark.png" : "widget.png"))) {
                b[0].compress(Bitmap.CompressFormat.PNG, 100, f);
            }
        }
    }
}
