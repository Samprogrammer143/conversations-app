package com.samcan.conversations;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Intent;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager.Authenticators;
import androidx.biometric.BiometricPrompt;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.messaging.FirebaseMessaging;
import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What only Android can do, for the app's window (src/phone/native.ts says what each is). */
@CapacitorPlugin(
    name = "Pigeon",
    permissions = {
        @Permission(alias = "notify", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "place", strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }),
        @Permission(alias = "placeAlways", strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION })
    }
)
public class PigeonPlugin extends Plugin {
    private static WeakReference<PigeonPlugin> now = new WeakReference<>(null);
    private JSObject opening = new JSObject();

    @Override
    public void load() {
        now = new WeakReference<>(this);
        opening = where(getActivity().getIntent());
    }

    // ------------------------------------------------------------ what opened the app

    private static JSObject where(Intent i) {
        String to = i == null ? null : i.getStringExtra("open");
        // (Brought back from the recent apps, Android hands over the same intent: it isn't a new tap.)
        if (to == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return new JSObject();
        i.removeExtra("open");
        try {
            JSObject at = new JSObject(to);
            return at.has("ring") ? at.put("locked", MainActivity.locked) : at;
        } catch (JSONException e) {
            return new JSObject();
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject to = where(intent);
        if (to.length() == 0) return;
        if (hasListeners("opened")) notifyListeners("opened", to);
        else opening = to;
    }

    @PluginMethod
    public void opened(PluginCall call) {
        call.resolve(opening);
        opening = new JSObject();
    }

    // ------------------------------------------------------------ a fingerprint

    @PluginMethod
    public void confirm(PluginCall call) {
        KeyguardManager k = getContext().getSystemService(KeyguardManager.class);
        if (k == null || !k.isDeviceSecure()) {
            call.resolve(new JSObject().put("ok", false).put("none", true));
            return;
        }
        getActivity().runOnUiThread(() -> {
            BiometricPrompt p = new BiometricPrompt(
                getActivity(),
                ContextCompat.getMainExecutor(getContext()),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult r) {
                        call.resolve(new JSObject().put("ok", true));
                    }

                    @Override
                    public void onAuthenticationError(int code, @NonNull CharSequence why) {
                        call.resolve(new JSObject().put("ok", false));
                    }
                }
            );
            try {
                p.authenticate(
                    new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(call.getString("title", "Is it you?"))
                        .setSubtitle(call.getString("sub", ""))
                        .setAllowedAuthenticators(Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL)
                        .build()
                );
            } catch (RuntimeException e) {
                call.resolve(new JSObject().put("ok", false));
            }
        });
    }

    // ------------------------------------------------------------ notifications

    static void token(String token) {
        PigeonPlugin p = now.get();
        if (p != null) p.notifyListeners("token", new JSObject().put("token", token));
    }

    /** Where a push reaches this phone; null when this build has no Firebase, or Google can't be reached. */
    private void address(Consumer<String> then) {
        AtomicBoolean done = new AtomicBoolean();
        Consumer<String> once = (t) -> {
            if (done.compareAndSet(false, true)) then.accept(t);
        };
        new Handler(Looper.getMainLooper()).postDelayed(() -> once.accept(null), 5000);
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener((t) -> {
                String is = t.isSuccessful() ? t.getResult() : null;
                // (It came after all: said on its own.)
                if (done.get() && is != null) token(is);
                once.accept(is);
            });
        } catch (IllegalStateException e) {
            once.accept(null);
        }
    }

    private boolean allowed() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    @PluginMethod
    public void notifyState(PluginCall call) {
        boolean asked = Build.VERSION.SDK_INT < 33 || Notes.store(getContext()).getBoolean("asked", false);
        boolean widget = PigeonWidget.here(getContext());
        address((t) -> call.resolve(new JSObject().put("allowed", allowed()).put("asked", asked).put("widget", widget).put("fullScreen", fullScreen()).put("token", t == null ? JSObject.NULL : t)));
    }

    /** A call of his may light up the phone (since Android 14 that can be switched off). */
    private boolean fullScreen() {
        return Build.VERSION.SDK_INT < 34 || getContext().getSystemService(NotificationManager.class).canUseFullScreenIntent();
    }

    @PluginMethod
    public void openRingSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 34) getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.fromParts("package", getContext().getPackageName(), null)));
        call.resolve();
    }

    @PluginMethod
    public void askNotify(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || allowed()) {
            call.resolve(new JSObject().put("allowed", allowed()));
            return;
        }
        Notes.store(getContext()).edit().putBoolean("asked", true).apply();
        requestPermissionForAlias("notify", call, "asked");
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        call.resolve(new JSObject().put("allowed", allowed()));
    }

    @PluginMethod
    public void openNotifySettings(PluginCall call) {
        Intent i = Build.VERSION.SDK_INT >= 26
            ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
            : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        getActivity().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void pushKey(PluginCall call) {
        call.resolve(new JSObject().put("key", PushService.key(getContext())));
    }

    /** The PC the app works through: another one's news is a notification, app open or not. */
    @PluginMethod
    public void here(PluginCall call) {
        MainActivity.pc = call.getString("device", "");
        call.resolve();
    }

    /** This phone was removed. */
    @PluginMethod
    public void forget(PluginCall call) {
        Notes.forget(getContext());
        Place.off(getContext());
        try {
            FirebaseMessaging.getInstance().deleteToken().addOnCompleteListener((t) -> call.resolve());
        } catch (IllegalStateException e) {
            call.resolve();
        }
    }

    /** A message from a PC that came over the app's own connection. */
    @PluginMethod
    public void take(PluginCall call) {
        try {
            Notes.take(getContext(), new JSONObject(call.getString("message", "{}")));
            call.resolve();
        } catch (JSONException e) {
            call.reject("Not a message");
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        try {
            JSONArray tags = call.getArray("tags");
            if (tags != null) Notes.clear(getContext(), tags, 0);
            if (Boolean.TRUE.equals(call.getBoolean("percy"))) Notes.percyRead(getContext());
            call.resolve();
        } catch (JSONException e) {
            call.reject("Not a list");
        }
    }

    // ------------------------------------------------------------ a call with Percy

    /** What this phone says of a ring, for the app to tell his PC over its own connection. */
    static void rang(String device, String ring, String what) {
        PigeonPlugin p = now.get();
        if (p != null) p.notifyListeners("rang", new JSObject().put("device", device).put("ring", ring).put("what", what));
    }

    /** Taken with the phone locked: the call's screen is up now. */
    @PluginMethod
    public void callShown(PluginCall call) {
        getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).callShows());
        call.resolve();
    }

    /** The rest of the app is only for whoever can unlock the phone. */
    @PluginMethod
    public void unlock(PluginCall call) {
        KeyguardManager k = getContext().getSystemService(KeyguardManager.class);
        if (Build.VERSION.SDK_INT < 26 || !k.isKeyguardLocked()) {
            call.resolve(new JSObject().put("ok", !k.isKeyguardLocked()));
            return;
        }
        getActivity().runOnUiThread(() ->
            k.requestDismissKeyguard(getActivity(), new KeyguardManager.KeyguardDismissCallback() {
                @Override
                public void onDismissSucceeded() {
                    ((MainActivity) getActivity()).unlocked();
                    call.resolve(new JSObject().put("ok", true));
                }

                @Override
                public void onDismissCancelled() {
                    call.resolve(new JSObject().put("ok", false));
                }

                @Override
                public void onDismissError() {
                    call.resolve(new JSObject().put("ok", false));
                }
            })
        );
    }

    /** For the call in the window: "hang", "hold", "back" or "open" (the phone was unlocked). False: there is no window. */
    static boolean call(String what) {
        PigeonPlugin p = now.get();
        if (p == null || !p.hasListeners("call")) return false;
        p.notifyListeners("call", new JSObject().put("do", what));
        return true;
    }

    @PluginMethod
    public void callStart(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                CallService.start(getContext(), Boolean.TRUE.equals(call.getBoolean("answers")));
                // (The volume buttons are for him now.)
                getActivity().setVolumeControlStream(AudioManager.STREAM_VOICE_CALL);
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("It can't go on in the background");
            }
        });
    }

    @PluginMethod
    public void callOn(PluginCall call) {
        long since = call.getData().optLong("since", System.currentTimeMillis());
        getActivity().runOnUiThread(() -> CallService.on(since));
        call.resolve();
    }

    @PluginMethod
    public void callSpeaker(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on"));
        getActivity().runOnUiThread(() -> CallService.speaker(on));
        call.resolve();
    }

    @PluginMethod
    public void callStop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            CallService.stop(getContext());
            getActivity().setVolumeControlStream(AudioManager.USE_DEFAULT_STREAM_TYPE);
            ((MainActivity) getActivity()).leave();
        });
        call.resolve();
    }

    /** The window is gone, and the call was in it. */
    @Override
    protected void handleOnDestroy() {
        CallService.stop(getContext());
        super.handleOnDestroy();
    }

    // ------------------------------------------------------------ where you are (Place.java)

    private void placeIs(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(Place.state(getContext())));
        } catch (JSONException e) {
            call.reject("No place");
        }
    }

    @PluginMethod
    public void placeState(PluginCall call) {
        placeIs(call);
    }

    /** On, with where his PCs hear this phone; or off, and all it kept is gone. */
    @PluginMethod
    public void place(PluginCall call) {
        if (Boolean.TRUE.equals(call.getBoolean("on"))) Place.on(getContext(), call.getArray("say", new com.getcapacitor.JSArray()));
        else Place.off(getContext());
        placeIs(call);
    }

    /** Where it is right now. */
    @PluginMethod
    public void placeLook(PluginCall call) {
        Place.look(getContext().getApplicationContext(), () -> placeIs(call));
    }

    /** Android's own question; `always`: also while the app is closed (since Android 11 that is a page of its settings). */
    @PluginMethod
    public void placeAsk(PluginCall call) {
        boolean always = Boolean.TRUE.equals(call.getBoolean("always"));
        if (always ? Place.always(getContext()) : Place.may(getContext())) placeIs(call);
        else if (always && Build.VERSION.SDK_INT < 29) placeIs(call);
        else requestPermissionForAlias(always ? "placeAlways" : "place", call, "placeAsked");
    }

    @PermissionCallback
    private void placeAsked(PluginCall call) {
        Place.follow(getContext());
        placeIs(call);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null)));
        call.resolve();
    }

    // ------------------------------------------------------------ the widget

    @PluginMethod
    public void widget(PluginCall call) {
        try {
            PigeonWidget.usage(getContext(), new JSONObject(call.getString("data", "{}")));
            call.resolve();
        } catch (JSONException e) {
            call.reject("Not usage");
        }
    }
}
