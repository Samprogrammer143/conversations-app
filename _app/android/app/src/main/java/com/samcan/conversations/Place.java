package com.samcan.conversations;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.location.LocationRequest;
import android.os.Build;
import android.os.CancellationSignal;
import android.util.Log;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Where you are, for Percy, once you have switched it on: what building this is and what is around it.
 * The phone asks a public map (OpenStreetMap) with the position and nothing else, and tells his PCs the
 * names it got back, sealed as everything is; the position itself stays here. So do the places the phone
 * has been in the last two weeks, which are only counted: a usual place or a new one.
 */
public class Place extends BroadcastReceiver {
    private static final int DAYS = 14;
    private static final int KEEP = 60;
    /** Closer than this is the same place, in metres. */
    private static final float SAME = 60;
    private static final float SAME_LATER = 90;
    /** With a worse fix than this no building can be told from the next, only the town. */
    private static final float ROUGH = 120;
    /** Faster than this you are on your way, in metres a second. */
    private static final float MOVING = 3;
    /** The relay takes no more than this from a closed app, sealed. */
    private static final int MOST = 1900;
    /** What a map knows that isn't a place to be. */
    private static final Set<String> THINGS = new HashSet<>(java.util.Arrays.asList("artwork", "information", "vending_machine", "charging_station", "clock", "bench", "waste_basket", "post_box", "telephone", "parking_entrance", "bicycle_parking", "outdoor_seating", "picnic_table", "memorial", "roof"));
    private static final Set<String> KINDS = new HashSet<>(java.util.Arrays.asList("amenity", "shop", "leisure", "tourism", "healthcare", "office", "craft", "club", "sport", "historic", "railway", "aeroway", "building", "landuse"));

    private static final ExecutorService one = Executors.newSingleThreadExecutor();

    private static SharedPreferences store(Context c) {
        return c.getSharedPreferences("place", Context.MODE_PRIVATE);
    }

    // ------------------------------------------------------------ on and off

    static boolean isOn(Context c) {
        return store(c).getBoolean("on", false);
    }

    private static boolean has(Context c, String permission) {
        return ContextCompat.checkSelfPermission(c, permission) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean may(Context c) {
        return has(c, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    static boolean always(Context c) {
        return may(c) && (Build.VERSION.SDK_INT < 29 || has(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION));
    }

    static JSONObject state(Context c) throws JSONException {
        JSONObject o = new JSONObject().put("on", isOn(c)).put("may", may(c)).put("always", always(c)).put("precise", has(c, Manifest.permission.ACCESS_FINE_LOCATION));
        String last = store(c).getString("place", null);
        return isOn(c) && last != null ? o.put("place", new JSONObject(last)) : o;
    }

    /** `say`: where each of his PCs hears this phone while its app is closed. */
    static void on(Context c, JSONArray say) {
        SharedPreferences.Editor e = store(c).edit().putString("say", say.toString());
        if (!isOn(c)) e.putBoolean("on", true).putLong("from", System.currentTimeMillis());
        e.apply();
        follow(c);
    }

    /** All of it goes, and his PCs are told that there is no place any more. */
    static void off(Context c) {
        if (!isOn(c)) return;
        LocationManager m = c.getSystemService(LocationManager.class);
        m.removeUpdates(intent(c));
        String say = store(c).getString("say", "[]");
        store(c).edit().clear().commit();
        one.execute(() -> tell(c, say, null));
    }

    private static long every(Context c) {
        return c.getResources().getInteger(R.integer.place_every_s) * 1000L;
    }

    private static PendingIntent intent(Context c) {
        // (Android writes the position into it, so it can't be a fixed one; it can only ever reach this class.)
        return PendingIntent.getBroadcast(c, 7, new Intent(c, Place.class), PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
    }

    /** From here on Android says now and then where the phone is, whether the app is open or not. */
    @SuppressLint("MissingPermission")
    static void follow(Context c) {
        if (!isOn(c) || !may(c)) return;
        LocationManager m = c.getSystemService(LocationManager.class);
        long every = every(c);
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                LocationRequest r = new LocationRequest.Builder(every).setMinUpdateIntervalMillis(every / 3).setQuality(LocationRequest.QUALITY_BALANCED_POWER_ACCURACY).build();
                m.requestLocationUpdates(LocationManager.FUSED_PROVIDER, r, intent(c));
            } else if (m.getAllProviders().contains(LocationManager.NETWORK_PROVIDER)) m.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, every, 0, intent(c));
        } catch (RuntimeException e) {
            Log.w("Pigeon", "no positions here: " + e.getClass().getSimpleName());
        }
    }

    /** Once, now: you switched it on, or the app is open. */
    @SuppressLint("MissingPermission")
    static void look(Context c, Runnable then) {
        if (!isOn(c) || !may(c)) {
            then.run();
            return;
        }
        LocationManager m = c.getSystemService(LocationManager.class);
        String from = Build.VERSION.SDK_INT >= 31 ? LocationManager.FUSED_PROVIDER : LocationManager.NETWORK_PROVIDER;
        try {
            if (Build.VERSION.SDK_INT >= 30) m.getCurrentLocation(from, new CancellationSignal(), one, (at) -> {
                if (at != null) found(c, at);
                then.run();
            });
            else one.execute(() -> {
                Location at = m.getLastKnownLocation(from);
                if (at != null && System.currentTimeMillis() - at.getTime() < every(c)) found(c, at);
                then.run();
            });
        } catch (RuntimeException e) {
            then.run();
        }
    }

    @Override
    public void onReceive(Context context, Intent i) {
        Context c = context.getApplicationContext();
        if (i.getAction() != null) {
            // (The phone started again, or the app is a newer one: Android has forgotten what it was asked.)
            follow(c);
            return;
        }
        Location at = i.getParcelableExtra(LocationManager.KEY_LOCATION_CHANGED);
        if (at == null || !isOn(c)) return;
        PendingResult going = goAsync();
        one.execute(() -> {
            try {
                found(c, at);
            } finally {
                going.finish();
            }
        });
    }

    // ------------------------------------------------------------ what it makes of a position

    private static void found(Context c, Location at) {
        try {
            SharedPreferences s = store(c);
            long now = System.currentTimeMillis();
            float acc = at.hasAccuracy() ? at.getAccuracy() : 1000;
            String before = s.getString("place", null);
            JSONObject was = before == null ? null : new JSONObject(before);
            float[] d = { Float.MAX_VALUE };
            if (s.contains("la")) Location.distanceBetween(Double.parseDouble(s.getString("la", "0")), Double.parseDouble(s.getString("lo", "0")), at.getLatitude(), at.getLongitude(), d);
            JSONObject p;
            SharedPreferences.Editor e = s.edit();
            if (at.hasSpeed() && at.getSpeed() > MOVING) {
                // (On the road nothing is asked of anyone.)
                p = new JSONObject().put("moving", true).put("since", was != null && was.optBoolean("moving") ? was.optLong("since", now) : now);
                e.remove("la").remove("lo");
            } else if (was != null && !was.optBoolean("moving") && d[0] < Math.max(SAME, Math.min(acc, 300))) {
                p = was;
            } else {
                p = made(ask(c, at.getLatitude(), at.getLongitude(), acc), at.getLatitude(), at.getLongitude()).put("since", now).put("m", Math.round(acc));
                e.putString("la", String.valueOf(at.getLatitude())).putString("lo", String.valueOf(at.getLongitude()));
            }
            p.put("at", now);
            if (!p.optBoolean("moving") && acc <= ROUGH) {
                JSONArray seen = new JSONArray(s.getString("seen", "[]"));
                count(seen, at.getLatitude(), at.getLongitude(), now, TimeZone.getDefault(), p);
                e.putString("seen", seen.toString());
                p.put("of", Math.min(DAYS, day(now, TimeZone.getDefault()) - day(s.getLong("from", now), TimeZone.getDefault()) + 1));
            }
            // (Switched off while the map was asked: then nothing of it is kept or told.)
            if (!isOn(c)) return;
            e.putString("place", p.toString()).commit();
            tell(c, s.getString("say", "[]"), p);
        } catch (Exception e) {
            // (No network, or the map is busy: the next position tries again. What it was isn't written down.)
            Log.w("Pigeon", "no place: " + e.getClass().getSimpleName());
        }
    }

    private static int day(long ms, TimeZone z) {
        return (int) Math.floorDiv(ms + z.getOffset(ms), 24 * 60 * 60_000L);
    }

    /** On how many of the last days the phone was at this spot, and on how many of their nights. */
    static void count(JSONArray seen, double la, double lo, long now, TimeZone z, JSONObject p) throws JSONException {
        int today = day(now, z);
        Calendar k = Calendar.getInstance(z);
        k.setTimeInMillis(now);
        boolean night = k.get(Calendar.HOUR_OF_DAY) < 5;
        JSONObject here = null;
        float nearest = SAME_LATER;
        for (int i = seen.length() - 1; i >= 0; i--) {
            JSONObject o = seen.getJSONObject(i);
            o.put("d", since(o.getJSONArray("d"), today)).put("n", since(o.getJSONArray("n"), today));
            if (o.getJSONArray("d").length() == 0) {
                seen.remove(i);
                continue;
            }
            float[] d = new float[1];
            Location.distanceBetween(o.getDouble("la"), o.getDouble("lo"), la, lo, d);
            if (d[0] < nearest) {
                nearest = d[0];
                here = o;
            }
        }
        if (here == null) {
            if (seen.length() >= KEEP) seen.remove(0);
            seen.put(here = new JSONObject().put("la", la).put("lo", lo).put("d", new JSONArray()).put("n", new JSONArray()));
        }
        add(here.getJSONArray("d"), today);
        if (night) add(here.getJSONArray("n"), today);
        p.put("days", here.getJSONArray("d").length()).put("nights", here.getJSONArray("n").length());
    }

    private static JSONArray since(JSONArray days, int today) throws JSONException {
        JSONArray out = new JSONArray();
        for (int i = 0; i < days.length(); i++) if (today - days.getInt(i) < DAYS && days.getInt(i) <= today) out.put(days.getInt(i));
        return out;
    }

    private static void add(JSONArray days, int day) throws JSONException {
        for (int i = 0; i < days.length(); i++) if (days.getInt(i) == day) return;
        days.put(day);
    }

    // ------------------------------------------------------------ the map

    /** What stands around a position, the nearest first; `town`: only where in the world it is. */
    static String query(double la, double lo, float acc, boolean town) {
        String at = String.format(Locale.ROOT, "?lat=%.5f&lon=%.5f&lang=en", la, lo);
        if (town) return at + "&limit=1";
        // (Roads, postcodes and the like are no places to be.)
        return at + String.format(Locale.ROOT, "&radius=%.3f&limit=40", Math.max(30, Math.min(acc + 20, 90)) / 1000) + "&osm_tag=!highway&osm_tag=!boundary&osm_tag=!place&osm_tag=!natural&osm_tag=!waterway&osm_tag=!public_transport";
    }

    private static JSONObject ask(Context c, double la, double lo, float acc) throws Exception {
        JSONObject found = acc > ROUGH ? null : get(c, query(la, lo, acc, false));
        JSONArray all = found == null ? null : found.optJSONArray("features");
        return all != null && all.length() > 0 ? found : get(c, query(la, lo, acc, true));
    }

    private static JSONObject get(Context c, String query) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(c.getString(R.string.map) + query).openConnection();
        try {
            h.setConnectTimeout(8000);
            h.setReadTimeout(12_000);
            h.setRequestProperty("user-agent", c.getString(R.string.map_client));
            if (h.getResponseCode() != 200) throw new java.io.IOException("the map said " + h.getResponseCode());
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            try (InputStream in = h.getInputStream()) {
                byte[] b = new byte[16_384];
                for (int n; (n = in.read(b)) > 0; ) {
                    if (all.size() + n > 300_000) throw new java.io.IOException("too much");
                    all.write(b, 0, n);
                }
            }
            return new JSONObject(all.toString("UTF-8"));
        } finally {
            h.disconnect();
        }
    }

    /** "museum", "shop, clothes", "building, apartments"; null: nothing you could be at. */
    private static String kind(String k, String v) {
        if (!KINDS.contains(k) || v.isEmpty() || "no".equals(v) || "vacant".equals(v) || THINGS.contains(v)) return null;
        if ("railway".equals(k) && !"station".equals(v)) return null;
        v = cut(v.replace('_', ' '), 30);
        if ("yes".equals(v)) return k;
        return "shop".equals(k) || "office".equals(k) || "building".equals(k) || "landuse".equals(k) ? k + ", " + v : v;
    }

    private static String cut(String s, int most) {
        return s.length() <= most ? s : s.substring(0, most - 1) + "…";
    }

    private static String text(JSONObject o, String k) {
        return o.isNull(k) ? "" : cut(o.optString(k).trim(), 60);
    }

    /** The map's answer, as a few names: what you seem to be in (the smallest first), what is near (the nearest first), and the town. */
    static JSONObject made(JSONObject map, double la, double lo) throws JSONException {
        List<Object[]> in = new ArrayList<>();
        List<Object[]> near = new ArrayList<>();
        String house = null;
        JSONArray areas = new JSONArray();
        JSONArray all = map.optJSONArray("features");
        for (int i = 0; all != null && i < all.length(); i++) {
            JSONObject f = all.getJSONObject(i);
            JSONObject t = f.optJSONObject("properties");
            if (t == null) continue;
            if (areas.length() == 0) for (String k : new String[] { "district", "city", "state", "country" }) {
                String v = text(t, k);
                if (!v.isEmpty() && !areas.toString().contains(JSONObject.quote(v))) areas.put(v);
            }
            String k = kind(t.optString("osm_key"), t.optString("osm_value"));
            if (k == null) continue;
            String name = text(t, "name");
            JSONArray box = t.optJSONArray("extent");
            boolean inside = box != null && box.length() == 4 && lo >= box.getDouble(0) && lo <= box.getDouble(2) && la <= box.getDouble(1) && la >= box.getDouble(3);
            if (name.isEmpty()) {
                // (A house without a name is still a house, or a block of flats.)
                if (house == null && "building".equals(t.optString("osm_key"))) house = k;
                continue;
            }
            JSONArray mid = f.optJSONObject("geometry") == null ? null : f.getJSONObject("geometry").optJSONArray("coordinates");
            if (mid == null || mid.length() != 2) continue;
            float[] d = new float[1];
            Location.distanceBetween(la, lo, mid.getDouble(1), mid.getDouble(0), d);
            if (inside) {
                Location.distanceBetween(box.getDouble(1), box.getDouble(0), box.getDouble(3), box.getDouble(2), d);
                in.add(new Object[] { Math.round(d[0]), name, k });
            } else near.add(new Object[] { box == null ? Math.round(d[0]) : -1, name, k, Math.round(d[0]) });
        }
        Collections.sort(in, (a, b) -> Integer.compare((int) a[0], (int) b[0]));
        Collections.sort(near, (a, b) -> Integer.compare((int) a[3], (int) b[3]));
        Set<String> names = new HashSet<>();
        JSONArray ins = new JSONArray();
        for (Object[] x : in) if (ins.length() < 3 && names.add((String) x[1])) ins.put(new JSONArray().put(x[1]).put(x[2]));
        JSONArray nears = new JSONArray();
        if (house != null && ins.length() == 0) nears.put(new JSONArray().put("").put(house).put(-1));
        for (Object[] x : near) if (nears.length() < 7 && names.add((String) x[1])) nears.put(new JSONArray().put(x[1]).put(x[2]).put(x[0]));
        return new JSONObject().put("in", ins).put("near", nears).put("area", areas);
    }

    // ------------------------------------------------------------ to his PCs

    /** What is sealed for them: as much of it as the relay takes. */
    static String sealed(String key, JSONObject place, long now) throws Exception {
        JSONObject p = place == null ? null : new JSONObject(place.toString());
        while (true) {
            String s = PushService.seal(key, new JSONObject().put("place", p == null ? JSONObject.NULL : p), now);
            JSONArray near = p == null ? null : p.optJSONArray("near");
            if (s.length() <= MOST || near == null || near.length() == 0) return s;
            near.remove(near.length() - 1);
        }
    }

    private static void tell(Context c, String say, JSONObject p) {
        try {
            JSONArray to = new JSONArray(say);
            for (int i = 0; i < to.length(); i++) {
                try {
                    Ring.send(to.getString(i), sealed(PushService.key(c), p, System.currentTimeMillis()));
                } catch (java.io.IOException e) {
                    Log.w("Pigeon", "a PC wasn't told the place: " + e.getClass().getSimpleName());
                }
            }
        } catch (Exception e) {
            Log.w("Pigeon", "the place wasn't told: " + e.getClass().getSimpleName());
        }
    }
}
