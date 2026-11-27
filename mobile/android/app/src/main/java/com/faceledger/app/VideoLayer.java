package com.faceledger.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.SurfaceTexture;
import android.graphics.Typeface;
import android.util.Log;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Full-quality camera video on screen (up to 4K, 60 pictures a second): a native video view per Wi-Fi
 * camera, laid exactly over that camera's tile on the page. The phone's GPU draws each decoded picture
 * straight into it (see GlGrabber), so nothing is copied through the page. Face boxes, names and the
 * watch zone are drawn on top here, from what the page's face recognition found.
 *
 * The views do not take touches (taps go through to the page), and the page hides them whenever the
 * tile is covered (a dialog, a menu) or scrolled out of view.
 */
final class VideoLayer {
    private static final String TAG = "FLCamera";
    private static FrameLayout layer;
    private static WebView web;
    private static final Map<String, Tile> tiles = new HashMap<>();
    private static final Map<String, GlGrabber> grabbers = new HashMap<>();
    private static final Map<String, Float> aspects = new HashMap<>();

    private VideoLayer() {}

    /** Called once from MainActivity: the layer sits on top of the page's WebView. */
    static void attach(Activity a, WebView w) {
        web = w;
        ViewGroup parent = (ViewGroup) w.getParent();
        layer = new FrameLayout(a);
        layer.setClickable(false);
        layer.setFocusable(false);
        parent.addView(layer, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // ---------- camera readers (any thread) ----------

    static synchronized void register(String id, GlGrabber g) {
        if (id == null || id.isEmpty()) return;
        grabbers.put(id, g);
        Tile t = tiles.get(id);
        if (t != null && t.surface != null) g.setDisplay(t.surface, t.tv.getWidth(), t.tv.getHeight());
    }

    static synchronized void unregister(String id, GlGrabber g) {
        if (id != null && grabbers.get(id) == g) grabbers.remove(id);
    }

    static synchronized GlGrabber grabber(String id) { return grabbers.get(id); }

    /** Tests: video views showing now (UI thread), and pictures drawn on screen for a camera. */
    static int shown() { int n = 0; for (Tile t : tiles.values()) if (t.box.getVisibility() == View.VISIBLE) n++; return n; }
    static long drawn(String id) { GlGrabber g = grabber(id); return g == null ? -1 : g.drawn; }

    /** Width/height of the camera picture, for placing the face boxes. */
    static void aspect(String id, float a) {
        if (id == null || id.isEmpty() || a <= 0) return;
        synchronized (aspects) { aspects.put(id, a); }
        if (layer != null) layer.post(() -> { Tile t = tiles.get(id); if (t != null) t.ov.invalidate(); });
    }

    private static float aspectOf(String id) { synchronized (aspects) { Float a = aspects.get(id); return a == null ? 16f / 9f : a; } }

    // ---------- the page (UI thread) ----------

    static void place(String id, boolean show, float[] r, float dpr, String name, long recSince) {
        if (layer == null) return;
        Tile t = tiles.get(id);
        if (!show || r[2] <= 1 || r[3] <= 1 || r[6] <= 1 || r[7] <= 1) {
            if (t != null) t.box.setVisibility(View.INVISIBLE);
            return;
        }
        if (t == null) { t = new Tile(layer.getContext(), id); tiles.put(id, t); layer.addView(t.box); }
        t.name = name;
        t.recSince = recSince;
        float ox = web.getLeft() + web.getTranslationX(), oy = web.getTop() + web.getTranslationY();
        // the visible part of the tile...
        int cx = Math.round(ox + r[4] * dpr), cy = Math.round(oy + r[5] * dpr);
        int cw = Math.round(r[6] * dpr), ch = Math.round(r[7] * dpr);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(cw, ch);
        lp.leftMargin = cx;
        lp.topMargin = cy;
        t.box.setLayoutParams(lp);
        // ...and the whole tile inside it (cut off where it is out of view)
        int fw = Math.round(r[2] * dpr), fh = Math.round(r[3] * dpr);
        FrameLayout.LayoutParams inner = new FrameLayout.LayoutParams(fw, fh);
        inner.leftMargin = Math.round(ox + r[0] * dpr) - cx;
        inner.topMargin = Math.round(oy + r[1] * dpr) - cy;
        t.tv.setLayoutParams(inner);
        t.ov.setLayoutParams(new FrameLayout.LayoutParams(inner));
        t.box.setVisibility(View.VISIBLE);
        t.ov.invalidate();
    }

    static void overlay(String id, JSArray faces, JSObject zone) {
        Tile t = tiles.get(id);
        if (t == null) return;
        List<Face> list = new ArrayList<>();
        try {
            for (int i = 0; i < faces.length(); i++) {
                JSONObject f = faces.getJSONObject(i);
                Face o = new Face();
                o.x = (float) f.optDouble("x"); o.y = (float) f.optDouble("y");
                o.w = (float) f.optDouble("w"); o.h = (float) f.optDouble("h");
                o.label = f.optString("label", "");
                try { o.color = Color.parseColor(f.optString("color", "#9aa0a6")); } catch (IllegalArgumentException e) { o.color = Color.GRAY; }
                list.add(o);
            }
        } catch (Exception e) { Log.w(TAG, "overlay", e); }
        t.faces = list;
        t.zone = zone == null ? null : new RectF((float) zone.optDouble("x"), (float) zone.optDouble("y"),
                (float) (zone.optDouble("x") + zone.optDouble("w")), (float) (zone.optDouble("y") + zone.optDouble("h")));
        t.ov.invalidate();
    }

    /** The camera was removed from the page. */
    static void remove(String id) {
        Tile t = tiles.remove(id);
        if (t != null && layer != null) layer.removeView(t.box);
    }

    // ---------- one camera tile ----------

    private static final class Face { float x, y, w, h; int color; String label; }

    private static final class Tile implements TextureView.SurfaceTextureListener {
        final String id;
        final FrameLayout box;
        final TextureView tv;
        final Overlay ov;
        Surface surface;
        String name = "";
        long recSince;
        List<Face> faces = new ArrayList<>();
        RectF zone;

        Tile(Context c, String id) {
            this.id = id;
            box = new FrameLayout(c);
            box.setClipChildren(true);
            box.setBackgroundColor(Color.rgb(17, 17, 17));
            tv = new TextureView(c);
            tv.setOpaque(true);
            tv.setSurfaceTextureListener(this);
            ov = new Overlay(c, this);
            box.addView(tv);
            box.addView(ov);
        }

        @Override
        public void onSurfaceTextureAvailable(SurfaceTexture st, int w, int h) {
            surface = new Surface(st);
            GlGrabber g = grabber(id);
            if (g != null) g.setDisplay(surface, w, h);
        }

        @Override
        public void onSurfaceTextureSizeChanged(SurfaceTexture st, int w, int h) {
            GlGrabber g = grabber(id);
            if (g != null) g.setDisplaySize(w, h);
        }

        @Override
        public boolean onSurfaceTextureDestroyed(SurfaceTexture st) {
            GlGrabber g = grabber(id);
            if (g != null) g.setDisplay(null, 0, 0);
            if (surface != null) surface.release();
            surface = null;
            return true;
        }

        @Override
        public void onSurfaceTextureUpdated(SurfaceTexture st) { }
    }

    /** Face boxes, names, the watch zone and the camera name, like the page draws them. */
    @SuppressLint("ViewConstructor")
    private static final class Overlay extends View {
        private final Tile t;
        private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG), fill = new Paint(Paint.ANTI_ALIAS_FLAG), text = new Paint(Paint.ANTI_ALIAS_FLAG);

        Overlay(Context c, Tile t) {
            super(c);
            this.t = t;
            setClickable(false);
            setFocusable(false);
            line.setStyle(Paint.Style.STROKE);
            text.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        }

        @Override
        protected void onDraw(Canvas c) {
            float W = getWidth(), H = getHeight(), d = getResources().getDisplayMetrics().density;
            if (W < 2 || H < 2) return;
            // where the picture is inside the tile (fitted, black bars where the shapes differ)
            float a = aspectOf(t.id), pw = W, ph = W / a;
            if (ph > H) { ph = H; pw = H * a; }
            float px = (W - pw) / 2, py = (H - ph) / 2;
            if (t.zone != null) {
                line.setColor(Color.argb(217, 255, 214, 10));
                line.setStrokeWidth(Math.max(2f, d * 1.5f));
                line.setPathEffect(new DashPathEffect(new float[]{d * 6, d * 4}, 0));
                c.drawRect(px + t.zone.left * pw, py + t.zone.top * ph, px + t.zone.right * pw, py + t.zone.bottom * ph, line);
                line.setPathEffect(null);
            }
            float fs = Math.max(12 * d, Math.min(16 * d, pw / 40));
            text.setTextSize(fs);
            for (Face f : t.faces) {
                float x = px + f.x * pw, y = py + f.y * ph, w = f.w * pw, h = f.h * ph;
                line.setColor(f.color);
                line.setStrokeWidth(Math.max(2f, d * 1.5f));
                c.drawRect(x, y, x + w, y + h, line);
                if (f.label.isEmpty()) continue;
                float tw = text.measureText(f.label) + fs * 0.8f, th = fs * 1.55f;
                float ly = y - th - 4 < 0 ? y + h + 4 : y - th - 4;
                fill.setColor(f.color);
                c.drawRect(x, ly, x + tw, ly + th, fill);
                text.setColor(Color.rgb(17, 17, 17));
                c.drawText(f.label, x + fs * 0.4f, ly + fs * 1.1f, text);
            }
            if (!t.name.isEmpty()) {
                float ns = 12 * d;
                text.setTextSize(ns);
                text.setTypeface(Typeface.DEFAULT);
                float tw = text.measureText(t.name) + 16 * d;
                fill.setColor(Color.argb(115, 0, 0, 0));
                c.drawRoundRect(new RectF(8 * d, 6 * d, 8 * d + tw, 6 * d + ns * 1.6f), 6 * d, 6 * d, fill);
                text.setColor(Color.WHITE);
                c.drawText(t.name, 16 * d, 6 * d + ns * 1.2f, text);
                text.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
            }
            // recording: a red dot (blinking) and the time, top right
            if (t.recSince > 0) {
                long s = Math.max(0, (System.currentTimeMillis() - t.recSince) / 1000);
                String tm = "REC " + (s >= 3600 ? (s / 3600) + ":" + String.format(java.util.Locale.US, "%02d", (s % 3600) / 60) : String.valueOf(s / 60)) + ":" + String.format(java.util.Locale.US, "%02d", s % 60);
                float ns = 11 * d;
                text.setTextSize(ns);
                float tw = text.measureText(tm), pad = 8 * d, dot = 8 * d;
                float right = W - 8 * d, left = right - tw - dot - pad * 2 - 5 * d, top = 6 * d, bottom = top + ns * 1.6f;
                fill.setColor(Color.argb(140, 0, 0, 0));
                c.drawRoundRect(new RectF(left, top, right, bottom), 6 * d, 6 * d, fill);
                if (s % 2 == 0) { fill.setColor(Color.rgb(255, 59, 48)); c.drawCircle(left + pad + dot / 2, (top + bottom) / 2, dot / 2, fill); }
                text.setColor(Color.WHITE);
                c.drawText(tm, left + pad + dot + 5 * d, top + ns * 1.2f, text);
                postInvalidateDelayed(1000 - System.currentTimeMillis() % 1000);
            }
        }
    }
}
