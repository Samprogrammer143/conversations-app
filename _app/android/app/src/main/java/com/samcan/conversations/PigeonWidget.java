package com.samcan.conversations;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.widget.RemoteViews;
import androidx.appcompat.content.res.AppCompatResources;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The home screen's widget: each plan's usage as clock rings, as in the app (src/phone/app/Usage.tsx).
 * The thin one outside is the session, the thick one inside the week.
 */
public class PigeonWidget extends AppWidgetProvider {
    private static final int[] COL = { R.id.plan1, R.id.plan2, R.id.plan3 };
    private static final int[] LIGHT = { R.id.light1, R.id.light2, R.id.light3 };
    private static final int[] DARK = { R.id.dark1, R.id.dark2, R.id.dark3 };

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        m.updateAppWidget(ids, draw(c));
    }

    static boolean here(Context c) {
        return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, PigeonWidget.class)).length > 0;
    }

    /** New numbers ({ usage: [{ name, session: { pct, resets }, week }], at }); a plan it doesn't name keeps the ones it had. */
    static synchronized void usage(Context c, JSONObject d) throws JSONException {
        JSONArray next = d.optJSONArray("usage");
        if (next == null) return;
        long at = d.optLong("at", System.currentTimeMillis());
        JSONObject all = saved(c);
        for (int i = 0; i < next.length(); i++) {
            JSONObject p = next.getJSONObject(i);
            JSONObject was = all.optJSONObject(p.getString("name"));
            if (was == null || was.optLong("at") <= at) all.put(p.getString("name"), p.put("at", at));
        }
        Notes.store(c).edit().putString("usage", all.toString()).apply();
        redraw(c);
    }

    static void redraw(Context c) {
        AppWidgetManager.getInstance(c).updateAppWidget(new ComponentName(c, PigeonWidget.class), draw(c));
    }

    private static JSONObject saved(Context c) {
        try {
            return new JSONObject(Notes.store(c).getString("usage", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /** How much is used, 0 to 100 (its time is over: nothing yet), or -1 when the plan has no such limit. */
    private static int pct(JSONObject p, String which) {
        JSONObject l = p.optJSONObject(which);
        if (l == null) return -1;
        long resets = l.optLong("resets", 0);
        return resets > 0 && resets <= System.currentTimeMillis() ? 0 : Math.max(0, Math.min(100, l.optInt("pct")));
    }

    static RemoteViews draw(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        JSONObject all = saved(c);
        int at = 0;
        for (String name : new String[] { "Claude", "ChatGPT", "Google" }) {
            JSONObject p = all.optJSONObject(name);
            if (p == null) continue;
            int session = pct(p, "session");
            int week = pct(p, "week");
            if (session < 0 && week < 0) continue;
            v.setViewVisibility(COL[at], View.VISIBLE);
            v.setImageViewBitmap(LIGHT[at], rings(c, name, session, week, false));
            v.setImageViewBitmap(DARK[at], rings(c, name, session, week, true));
            v.setContentDescription(COL[at], name + (session < 0 ? "" : ", session " + session + "% used") + (week < 0 ? "" : ", week " + week + "% used"));
            at++;
        }
        for (int i = at; i < 3; i++) v.setViewVisibility(COL[i], View.GONE);
        v.setViewVisibility(R.id.rings, at == 0 ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.none, at == 0 ? View.VISIBLE : View.GONE);
        try {
            v.setOnClickPendingIntent(R.id.widget, Notes.opens(c, new JSONObject().put("screen", "usage"), "widget"));
        } catch (JSONException ignored) {}
        return v;
    }

    /** Drawn 72 across as in the app, at 120dp so it stays sharp when the widget shows it larger. A plan with one limit gets one ring, as wide as the others' pair. */
    private static Bitmap rings(Context c, String name, int session, int week, boolean dark) {
        Configuration k = new Configuration(c.getResources().getConfiguration());
        k.uiMode = (k.uiMode & ~Configuration.UI_MODE_NIGHT_MASK) | (dark ? Configuration.UI_MODE_NIGHT_YES : Configuration.UI_MODE_NIGHT_NO);
        Context in = c.createConfigurationContext(k);
        int px = Math.round(120 * in.getResources().getDisplayMetrics().density);
        Bitmap b = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas g = new Canvas(b);
        g.scale(px / 72f, px / 72f);
        if (session >= 0 && week >= 0) {
            ring(in, g, 34, 3, session, R.color.widget_session);
            ring(in, g, 25.5f, 8, week, R.color.widget_week);
        } else if (week >= 0) ring(in, g, 31.5f, 8, week, R.color.widget_week);
        else ring(in, g, 31.5f, 8, session, R.color.widget_session);
        Drawable logo = AppCompatResources.getDrawable(in, "Claude".equals(name) ? R.drawable.logo_claude : "ChatGPT".equals(name) ? R.drawable.logo_openai : R.drawable.logo_gemini);
        if (logo != null) {
            logo.setBounds(26, 26, 46, 46);
            logo.draw(g);
        }
        return b;
    }

    private static void ring(Context c, Canvas g, float r, float w, int pct, int color) {
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(w);
        p.setColor(c.getColor(R.color.widget_track));
        g.drawCircle(36, 36, r, p);
        if (pct <= 0) return;
        p.setStrokeCap(Paint.Cap.ROUND);
        p.setColor(c.getColor(pct >= 90 ? R.color.widget_hot : pct >= 70 ? R.color.widget_warm : color));
        g.drawArc(36 - r, 36 - r, 36 + r, 36 + r, -90, 3.6f * pct, false, p);
    }
}
