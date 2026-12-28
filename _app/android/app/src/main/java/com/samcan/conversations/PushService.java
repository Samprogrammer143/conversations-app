package com.samcan.conversations;

import android.content.Context;
import android.util.Base64;
import android.util.Log;
import androidx.annotation.NonNull;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONObject;

/**
 * A push that woke this phone. It is sealed: only this phone and the PCs it told its key to (over
 * their own encrypted connection) can read it, not the relay and not Google.
 */
public class PushService extends FirebaseMessagingService {
    /** Pushes wait up to a day for a phone that's off; an older one is somebody playing it again. */
    private static final long OLDEST = 26 * 60 * 60_000L;

    /** This phone's key for what is pushed to it: made here once, kept in the app's own storage. */
    static synchronized String key(Context c) {
        String k = Notes.store(c).getString("pushKey", null);
        if (k != null) return k;
        byte[] b = new byte[32];
        new SecureRandom().nextBytes(b);
        k = text(b);
        Notes.store(c).edit().putString("pushKey", k).commit();
        return k;
    }

    /** What `seal` (src/shared/relay-crypto.ts) closed: "<iv>.<text>", AES-GCM. */
    static JSONObject open(String key, String sealed, long now) throws Exception {
        String[] p = sealed.split("\\.");
        if (p.length != 2) throw new IllegalArgumentException("not a sealed message");
        Cipher a = Cipher.getInstance("AES/GCM/NoPadding");
        a.init(Cipher.DECRYPT_MODE, new SecretKeySpec(bytes(key), "AES"), new GCMParameterSpec(128, bytes(p[0])));
        JSONObject o = new JSONObject(new String(a.doFinal(bytes(p[1])), StandardCharsets.UTF_8));
        long age = now - o.getLong("ts");
        if (age > OLDEST || age < -10 * 60_000L) throw new IllegalArgumentException("too old");
        return o.getJSONObject("body");
    }

    /** The other way, as `open` there takes it. */
    static String seal(String key, JSONObject body, long now) throws Exception {
        byte[] iv = new byte[12];
        byte[] once = new byte[9];
        SecureRandom r = new SecureRandom();
        r.nextBytes(iv);
        r.nextBytes(once);
        Cipher a = Cipher.getInstance("AES/GCM/NoPadding");
        a.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(bytes(key), "AES"), new GCMParameterSpec(128, iv));
        JSONObject o = new JSONObject().put("ts", now).put("n", text(once)).put("body", body);
        return text(iv) + "." + text(a.doFinal(o.toString().getBytes(StandardCharsets.UTF_8)));
    }

    private static String text(byte[] b) {
        return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    private static byte[] bytes(String s) {
        return Base64.decode(s, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    static void arrived(Context c, String sealed) {
        try {
            Notes.take(c, open(key(c), sealed, System.currentTimeMillis()));
        } catch (Exception e) {
            Log.w("Pigeon", "a push didn't open: " + e.getClass().getSimpleName());
        }
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage m) {
        String d = m.getData().get("d");
        if (d != null) arrived(this, d);
    }

    @Override
    public void onNewToken(@NonNull String token) {
        PigeonPlugin.token(token);
    }
}
