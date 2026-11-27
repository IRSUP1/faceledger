package com.faceledger.app;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The latest camera pictures, handed to the page as plain image files at
 *   /_flcam/<camera id>/<picture number>
 * instead of as base64 text over the plugin bridge (a third smaller, and no text to decode on the page),
 * so the app can show bigger, sharper pictures at a higher rate.
 */
final class FrameStore {
    private static final class Pic { final long seq; final byte[] jpeg; Pic(long s, byte[] j) { seq = s; jpeg = j; } }
    // per camera: the last few pictures (the page may ask for one just after a newer one arrived)
    private static final Map<String, Pic[]> pics = new ConcurrentHashMap<>();
    private static final Map<String, Long> seqs = new ConcurrentHashMap<>();
    private static final int KEEP = 3;

    private FrameStore() {}

    static long put(String id, byte[] jpeg) {
        long seq = seqs.containsKey(id) ? seqs.get(id) + 1 : 1;
        seqs.put(id, seq);
        Pic[] ring = pics.get(id);
        if (ring == null) { ring = new Pic[KEEP]; pics.put(id, ring); }
        synchronized (ring) { ring[(int) (seq % KEEP)] = new Pic(seq, jpeg); }
        return seq;
    }

    /** The newest picture of a camera: {seq, jpeg}, or null. */
    static Object[] latest(String id) {
        Long seq = seqs.get(id);
        if (seq == null) return null;
        byte[] j = get(id, seq);
        return j == null ? null : new Object[]{seq, j};
    }

    static void forget(String id) { pics.remove(id); seqs.remove(id); }

    static byte[] get(String id, long seq) {
        Pic[] ring = pics.get(id);
        if (ring == null) return null;
        synchronized (ring) { Pic p = ring[(int) (seq % KEEP)]; return p != null && p.seq == seq ? p.jpeg : null; }
    }

    /** Called for every page request: answers /_flcam/... itself, everything else returns null. */
    static WebResourceResponse intercept(WebResourceRequest req) {
        String path = req.getUrl().getPath();
        if (path == null || !path.startsWith("/_flcam/")) return null;
        String[] p = path.substring(8).split("/");
        byte[] jpeg = null;
        try { if (p.length == 2) jpeg = get(p[0], Long.parseLong(p[1])); } catch (NumberFormatException ignored) { }
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        if (jpeg == null) return new WebResourceResponse("text/plain", "utf-8", 404, "Gone", h, new ByteArrayInputStream(new byte[0]));
        return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new ByteArrayInputStream(jpeg));
    }
}
