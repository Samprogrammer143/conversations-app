package com.samcan.conversations;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

/** What the phone makes of a position, with a made-up map: node scripts/phone-test.mjs. */
@RunWith(AndroidJUnit4.class)
public class PlaceTest {
    private static final double LA = 10.0;
    private static final double LO = 20.0;
    private static final TimeZone UTC = TimeZone.getTimeZone("UTC");
    private static final long DAY = 24 * 60 * 60_000L;

    private static JSONObject at(String name, String key, String value, double la, double lo, double size) throws Exception {
        JSONObject p = new JSONObject().put("osm_key", key).put("osm_value", value).put("district", "Old Town").put("city", "Springfield").put("country", "Nowhere");
        if (name != null) p.put("name", name);
        if (size > 0) p.put("extent", new JSONArray().put(lo - size).put(la + size).put(lo + size).put(la - size));
        return new JSONObject().put("properties", p).put("geometry", new JSONObject().put("coordinates", new JSONArray().put(lo).put(la)));
    }

    private static JSONObject map(JSONObject... f) throws Exception {
        JSONArray a = new JSONArray();
        for (JSONObject x : f) a.put(x);
        return new JSONObject().put("features", a);
    }

    @Test
    public void theBuildingFirstThenWhatIsNear() throws Exception {
        JSONObject p = Place.made(
            map(
                at("Big Park", "leisure", "park", LA, LO, 0.01),
                at("Clock Museum", "tourism", "museum", LA, LO, 0.0005),
                at("A Statue", "tourism", "artwork", LA, LO, 0),
                at("Main Road", "highway", "residential", LA, LO, 0.01),
                at("Blue Line", "railway", "subway", LA, LO, 0.01),
                at("Far Books", "shop", "books", LA + 0.0005, LO, 0),
                at("Corner Café", "amenity", "cafe", LA + 0.0001, LO, 0),
                at(null, "building", "apartments", LA, LO, 0.0002)
            ),
            LA,
            LO
        );
        assertEquals("[[\"Clock Museum\",\"museum\"],[\"Big Park\",\"park\"]]", p.getJSONArray("in").toString());
        assertEquals("[[\"Corner Café\",\"cafe\",11],[\"Far Books\",\"shop, books\",55]]", p.getJSONArray("near").toString());
        assertEquals("[\"Old Town\",\"Springfield\",\"Nowhere\"]", p.getJSONArray("area").toString());
        // The position is nowhere in it.
        assertFalse(p.toString().contains("20.0"));
    }

    @Test
    public void aHouseWithoutANameIsStillAHouse() throws Exception {
        JSONObject p = Place.made(map(at(null, "building", "apartments", LA, LO, 0.0002), at(null, "place", "house", LA, LO, 0)), LA, LO);
        assertEquals("[[\"\",\"building, apartments\",-1]]", p.getJSONArray("near").toString());
        assertEquals(0, Place.made(new JSONObject(), LA, LO).getJSONArray("area").length());
    }

    @Test
    public void asksForNothingButThePosition() {
        assertEquals("?lat=10.12346&lon=-20.00000&lang=en&limit=1", Place.query(10.123456, -20, 10, true));
        assertTrue(Place.query(10, 20, 10, false).startsWith("?lat=10.00000&lon=20.00000&lang=en&radius=0.030&limit=40&osm_tag="));
    }

    @Test
    public void countsDaysAndNightsForTwoWeeks() throws Exception {
        JSONArray seen = new JSONArray();
        JSONObject p = new JSONObject();
        long noon = 1000 * DAY + DAY / 2;
        for (int i = 0; i < 20; i++) {
            Place.count(seen, LA, LO, noon + i * DAY, UTC, p);
            if (i % 2 == 0) Place.count(seen, LA + 0.0003, LO, noon + i * DAY - 9 * 60 * 60_000L, UTC, p);
        }
        assertEquals(14, p.getInt("days"));
        assertEquals(7, p.getInt("nights"));
        assertEquals(1, seen.length());
        // Somewhere else is new; and what is two weeks old is gone.
        Place.count(seen, LA + 0.01, LO, noon + 20 * DAY, UTC, p);
        assertEquals(1, p.getInt("days"));
        assertEquals(2, seen.length());
        Place.count(seen, LA + 0.02, LO, noon + 60 * DAY, UTC, p);
        assertEquals(1, seen.length());
    }

    @Test
    public void fitsThroughTheRelayWithoutThePosition() throws Exception {
        Context c = InstrumentationRegistry.getInstrumentation().getTargetContext();
        JSONObject[] f = new JSONObject[40];
        for (int i = 0; i < 40; i++) f[i] = at("店" + i + "😀".repeat(40), "shop", "a_very_long_kind_of_shop_indeed_it_is", LA + i / 1e5, LO, 0);
        JSONObject p = Place.made(map(f), LA, LO).put("m", 20);
        String key = PushService.key(c);
        String s = Place.sealed(key, p, System.currentTimeMillis());
        assertTrue(s.length() <= 1900);
        JSONObject back = PushService.open(key, s, System.currentTimeMillis()).getJSONObject("place");
        assertTrue(back.getJSONArray("near").length() > 0);
        assertTrue(PushService.open(key, Place.sealed(key, null, System.currentTimeMillis()), System.currentTimeMillis()).isNull("place"));
    }
}
