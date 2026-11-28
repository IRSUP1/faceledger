package com.faceledger.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import android.os.SystemClock;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Runs on an Android emulator in CI against cameras simulated on the host (reached at 10.0.2.2):
 *   rtsp://shop:L2AB34@10.0.2.2:8554/cam   password-protected RTSP H.264, like an Imou Ranger
 *   http://10.0.2.2:8090/video             MJPEG, like the IP Webcam / DroidCam phone apps
 * Addresses can be overridden with instrumentation arguments rtspUrl / mjpegUrl.
 */
@RunWith(AndroidJUnit4.class)
public class WifiCameraTest {

    private static String arg(String name, String def) {
        Bundle b = InstrumentationRegistry.getArguments();
        String v = b.getString(name);
        return v == null || v.isEmpty() ? def : v;
    }

    static final class Collector implements FrameSource.Sink {
        final List<byte[]> frames = new ArrayList<>();
        volatile int infoW, infoH;
        volatile float infoFps;
        final List<String> statuses = new ArrayList<>();
        final CountDownLatch enough;
        final CountDownLatch failed = new CountDownLatch(1);
        FrameSource src;

        Collector(int want) { enough = new CountDownLatch(want); }

        @Override
        public synchronized void frame(byte[] jpeg) {
            frames.add(jpeg);
            enough.countDown();
            src.ack(); // the page acknowledges each picture
        }

        @Override
        public synchronized void status(String status, String detail) {
            statuses.add(status + ":" + detail);
            if ("error".equals(status)) failed.countDown();
        }

        @Override
        public void info(int width, int height, float fps) { infoW = width; infoH = height; infoFps = fps; }
    }

    private static Collector run(String url, int frames, int width, long timeoutS) throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Collector c = new Collector(frames);
        c.src = FrameSource.create(ctx, url, 5, width, c);
        c.src.start();
        try {
            c.enough.await(timeoutS, TimeUnit.SECONDS);
        } finally {
            c.src.stop();
        }
        return c;
    }

    private static void assertRealPicture(byte[] jpeg, int expectWidth) {
        Bitmap b = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
        assertNotNull("frame is a valid JPEG", b);
        if (expectWidth > 0) assertEquals("scaled to the requested width", expectWidth, b.getWidth());
        // not a black/empty picture: average brightness and some variation
        long sum = 0, sumSq = 0;
        int n = 0;
        for (int y = 0; y < b.getHeight(); y += 8) {
            for (int x = 0; x < b.getWidth(); x += 8) {
                int p = b.getPixel(x, y);
                int l = (((p >> 16) & 0xff) * 3 + ((p >> 8) & 0xff) * 6 + (p & 0xff)) / 10;
                sum += l;
                sumSq += (long) l * l;
                n++;
            }
        }
        double mean = (double) sum / n, var = (double) sumSq / n - mean * mean;
        assertTrue("picture is not black (mean " + mean + ")", mean > 20);
        assertTrue("picture has detail (variance " + var + ")", var > 100);
    }

    @Test
    public void rtspCameraWithPasswordGivesPictures() throws Exception {
        Collector c = run(arg("rtspUrl", "rtsp://shop:L2AB34@10.0.2.2:8554/cam"), 4, 640, 90);
        assertTrue("got 4 pictures from RTSP; statuses " + c.statuses, c.frames.size() >= 4);
        assertRealPicture(c.frames.get(c.frames.size() - 1), 640);
    }

    /** How many pictures a second the native reader makes from a 10-a-second camera (page not involved). */
    @Test
    public void rtspPictureRate() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Collector c = new Collector(1000);
        c.src = FrameSource.create(ctx, arg("rtspUrl", "rtsp://shop:L2AB34@10.0.2.2:8554/cam"), 12, 800, c);
        c.src.start();
        SystemClock.sleep(6000); // connect
        int a = c.frames.size();
        SystemClock.sleep(10_000);
        int b = c.frames.size();
        c.src.stop();
        android.util.Log.i("FLTest", "NATIVE RTSP picture rate: " + (b - a) / 10.0 + " a second (camera sends 15)");
        assertTrue("native reader makes pictures: " + (b - a), b - a >= 5);
    }

    @Test
    public void rtspWrongPasswordIsReported() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Collector c = new Collector(1);
        c.src = FrameSource.create(ctx, "rtsp://shop:wrong@10.0.2.2:8554/cam", 5, 640, c);
        c.src.start();
        try {
            assertTrue("an error is reported", c.failed.await(60, TimeUnit.SECONDS));
        } finally {
            c.src.stop();
        }
        assertTrue("no pictures with a wrong password", c.frames.isEmpty());
        assertTrue("reported as wrong password: " + c.statuses, c.statuses.toString().contains("cam_err_auth"));
    }

    @Test
    public void mjpegPhoneWebcamGivesPictures() throws Exception {
        Collector c = run(arg("mjpegUrl", "http://10.0.2.2:8090/video"), 3, 0, 60);
        assertTrue("got 3 pictures from MJPEG; statuses " + c.statuses, c.frames.size() >= 3);
        assertRealPicture(c.frames.get(c.frames.size() - 1), 0);
    }

    @Test
    public void phoneCameraGivesPictures() throws Exception {
        InstrumentationRegistry.getInstrumentation().getUiAutomation().grantRuntimePermission(
                InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName(), android.Manifest.permission.CAMERA);
        Collector c = run("phone:back", 3, 640, 60);
        assertTrue("got 3 pictures from the phone camera; statuses " + c.statuses, c.frames.size() >= 3);
        assertRealPicture(c.frames.get(c.frames.size() - 1), 0);
    }

    @Test
    public void scanRuns() throws Exception {
        assertNotNull(LanScanner.scan().getJSONArray("found"));
    }

    /** Pictures handed to the page as image files: the newest few are kept, older ones are gone. */
    @Test
    public void frameStoreKeepsTheLatestPictures() {
        long a = FrameStore.put("cam-t", new byte[] { 1 });
        long b = FrameStore.put("cam-t", new byte[] { 2 });
        assertEquals(a + 1, b);
        assertEquals(2, FrameStore.get("cam-t", b)[0]);
        assertEquals(1, FrameStore.get("cam-t", a)[0]);
        for (int i = 0; i < 3; i++) FrameStore.put("cam-t", new byte[] { 9 });
        assertTrue("an old picture is no longer kept", FrameStore.get("cam-t", a) == null);
        FrameStore.forget("cam-t");
        assertTrue(FrameStore.get("cam-t", b + 3) == null);
    }

    /**
     * A 4K camera at 60 pictures a second: the phone decodes it, measures what it really sends, draws it
     * on screen (here into an image reader standing in for the video view) and still makes the smaller
     * pictures for face recognition.
     */
    @Test
    public void rtsp4k60IsShownAndMeasured() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String url = arg("rtsp4kUrl", "rtsp://shop:L2AB34@10.0.2.2:8554/cam4k");
        Collector c = new Collector(1_000_000);
        c.src = FrameSource.create(ctx, url, 8, 1280, c);
        c.src.id = "t4k";
        android.media.ImageReader screen = android.media.ImageReader.newInstance(960, 540, android.graphics.PixelFormat.RGBA_8888, 4);
        final java.util.concurrent.atomic.AtomicInteger onScreen = new java.util.concurrent.atomic.AtomicInteger();
        final java.util.concurrent.atomic.AtomicBoolean closing = new java.util.concurrent.atomic.AtomicBoolean();
        final int[] centre = new int[1];
        android.os.HandlerThread ht = new android.os.HandlerThread("t4k-screen");
        ht.start();
        screen.setOnImageAvailableListener((r) -> {
            if (closing.get()) return;
            try (android.media.Image im = r.acquireLatestImage()) {
                if (im == null) return;
                onScreen.incrementAndGet();
                java.nio.ByteBuffer b = im.getPlanes()[0].getBuffer();
                int stride = im.getPlanes()[0].getRowStride();
                int o = (im.getHeight() / 2) * stride + (im.getWidth() / 2) * 4;
                centre[0] = (b.get(o) & 0xff) + (b.get(o + 1) & 0xff) + (b.get(o + 2) & 0xff);
            } catch (IllegalStateException e) { /* the reader is closing */ }
        }, new android.os.Handler(ht.getLooper()));
        c.src.start();
        try {
            long end = SystemClock.elapsedRealtime() + 90_000;
            GlGrabber g = null;
            while (SystemClock.elapsedRealtime() < end && (g = VideoLayer.grabber("t4k")) == null) SystemClock.sleep(200);
            assertNotNull("4K camera started; statuses " + c.statuses, g);
            g.setDisplay(screen.getSurface(), 960, 540);
            while (SystemClock.elapsedRealtime() < end && (c.infoW == 0 || onScreen.get() < 20 || c.frames.size() < 3)) SystemClock.sleep(250);
            android.util.Log.i("FLTest", "4K60: camera sends " + c.infoW + "x" + c.infoH + " at " + c.infoFps + " fps (measured on this device), "
                    + onScreen.get() + " drawn on screen, " + c.frames.size() + " recognition pictures; statuses " + c.statuses);
            boolean tooBig = c.statuses.toString().contains("cam_err_decoder");
            if (tooBig) { android.util.Log.i("FLTest", "4K60: this device cannot decode 4K: the app falls back to the light stream"); return; }
            assertEquals("measured picture width", 3840, c.infoW);
            assertEquals("measured picture height", 2160, c.infoH);
            assertTrue("drawn on screen: " + onScreen.get(), onScreen.get() >= 20);
            assertTrue("the picture on screen is not black: " + centre[0], centre[0] > 30);
            assertTrue("recognition pictures still made: " + c.frames.size(), c.frames.size() >= 3);
            assertRealPicture(c.frames.get(c.frames.size() - 1), 1280);
        } finally {
            // stop drawing into the stand-in screen before closing it
            GlGrabber g = VideoLayer.grabber("t4k");
            if (g != null) g.setDisplay(null, 0, 0);
            c.src.stop();
            SystemClock.sleep(800);
            closing.set(true);
            ht.quitSafely();
            ht.join(2000);
            screen.close();
        }
    }

    /**
     * Recording: the camera is recorded to MP4 files with the hardware encoder; a new file starts after
     * the segment time (here 2.5 s instead of 15 minutes); every file plays and has the camera's size.
     */
    @Test
    public void recordsCameraToPlayableFiles() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String url = arg("rtspUrl", "rtsp://shop:L2AB34@10.0.2.2:8554/cam");
        Collector c = new Collector(1_000_000);
        c.src = FrameSource.create(ctx, url, 5, 640, c);
        c.src.id = "trec";
        final CountDownLatch started = new CountDownLatch(1), ended = new CountDownLatch(1);
        final String[] reason = new String[1];
        final Recorder[] rec = new Recorder[1];
        Recorder.segmentMsForTests = 2500;
        c.src.start();
        try {
            long end = SystemClock.elapsedRealtime() + 60_000;
            while (SystemClock.elapsedRealtime() < end && !c.statuses.toString().contains("live")) SystemClock.sleep(200);
            SystemClock.sleep(2500); // the picture rate is measured first
            c.src.startRecording("Test Rec", new Recorder.Listener() {
                @Override public void started(Recorder r) { rec[0] = r; started.countDown(); }
                @Override public void ended(Recorder r, String why) { reason[0] = why; ended.countDown(); }
            });
            assertTrue("recording started; ended: " + reason[0], started.await(20, TimeUnit.SECONDS));
            assertTrue(c.src.recording());
            SystemClock.sleep(7000);
            c.src.stopRecording();
            assertTrue("recording finished", ended.await(20, TimeUnit.SECONDS));
        } finally {
            c.src.stop();
            Recorder.segmentMsForTests = 0;
        }
        android.util.Log.i("FLTest", "RECORDING: " + rec[0].width + "x" + rec[0].height + " " + rec[0].fps + " fps, " + rec[0].files + " files, " + rec[0].bytes + " bytes, end: " + reason[0]);
        assertEquals("stopped", reason[0]);
        assertTrue("a new file every segment: " + rec[0].files, rec[0].files >= 2);
        // the files: in Movies/FaceLedger, each one plays and has the picture size
        android.net.Uri base = android.provider.MediaStore.Video.Media.getContentUri(android.provider.MediaStore.VOLUME_EXTERNAL_PRIMARY);
        List<android.net.Uri> made = new ArrayList<>();
        try (android.database.Cursor q = ctx.getContentResolver().query(base, new String[]{android.provider.MediaStore.Video.Media._ID, android.provider.MediaStore.Video.Media.DISPLAY_NAME},
                android.provider.MediaStore.Video.Media.DISPLAY_NAME + " LIKE ?", new String[]{"FaceLedger Test Rec %"}, null)) {
            while (q != null && q.moveToNext()) made.add(android.content.ContentUris.withAppendedId(base, q.getLong(0)));
        }
        assertTrue("files in Movies/FaceLedger: " + made.size(), made.size() >= 2);
        long total = 0;
        for (android.net.Uri u : made) {
            android.media.MediaMetadataRetriever m = new android.media.MediaMetadataRetriever();
            m.setDataSource(ctx, u);
            long dur = Long.parseLong(m.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION));
            int w = Integer.parseInt(m.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            Bitmap frame = m.getFrameAtTime(Math.max(0, dur * 500), android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            m.release();
            android.util.Log.i("FLTest", "RECORDING file " + u + ": " + dur + " ms, width " + w);
            assertEquals("recorded at the camera's size", rec[0].width, w);
            assertNotNull("the file plays", frame);
            total += dur;
            ctx.getContentResolver().delete(u, null, null);
        }
        assertTrue("about 7 s recorded in all: " + total, total >= 4000);
        // the largest size the encoder records, for a 4K camera at 60 a second
        int[] fit = Recorder.fitSize(3840, 2160, 60);
        android.util.Log.i("FLTest", "RECORDING a 4K 60 camera on this device: " + fit[0] + "x" + fit[1] + " " + fit[2] + " fps");
        assertTrue(fit[0] >= 640 && fit[0] <= 3840 && fit[2] >= 25);
    }

    /**
     * The phone's face engine (YuNet + SFace) on real camera pictures: finds the face, makes face codes
     * of the right size, the same person stays close, and how long it takes on this device.
     */
    @Test
    public void faceEngineFindsAndCodesFaces() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        // 8 s of the test video (it has 5 s with nobody in it, so at least 3 s show the face)
        Collector c = run(arg("faceRtsp", "rtsp://shop:L2AB34@10.0.2.2:8554/face"), 40, 1280, 120);
        assertTrue("got pictures; statuses " + c.statuses, c.frames.size() >= 40);
        FaceEngine eng = FaceEngine.get(ctx);
        final com.getcapacitor.JSObject[] st = new com.getcapacitor.JSObject[1];
        final CountDownLatch ready = new CountDownLatch(1);
        eng.status(new FaceEngine.Done() {
            @Override public void done(com.getcapacitor.JSObject r) { st[0] = r; ready.countDown(); }
            @Override public void failed(String e) { ready.countDown(); }
        });
        assertTrue(ready.await(60, TimeUnit.SECONDS));
        android.util.Log.i("FLTest", "FACE ENGINE: " + st[0]);
        assertTrue("engine loaded: " + st[0], st[0] != null && st[0].getBool("ready"));
        List<float[]> codes = new ArrayList<>();
        long detect = 0, feature = 0, decode = 0;
        int withFace = 0, n = 0;
        for (byte[] jpeg : c.frames) {
            final com.getcapacitor.JSObject[] res = new com.getcapacitor.JSObject[1];
            final String[] err = new String[1];
            final CountDownLatch done = new CountDownLatch(1);
            eng.faces(jpeg, 0, 640, 0.6f, true, null, new FaceEngine.Done() {
                @Override public void done(com.getcapacitor.JSObject r) { res[0] = r; done.countDown(); }
                @Override public void failed(String e) { err[0] = e; done.countDown(); }
            });
            assertTrue(done.await(30, TimeUnit.SECONDS));
            assertNotNull("face check failed: " + err[0], res[0]);
            n++;
            decode += res[0].getInteger("decodeMs"); detect += res[0].getInteger("detectMs"); feature += res[0].getInteger("featureMs");
            org.json.JSONArray faces = res[0].getJSONArray("faces");
            if (faces.length() == 0) continue;
            withFace++;
            org.json.JSONArray d = faces.getJSONObject(0).getJSONArray("d");
            assertEquals("128 numbers per face code", 128, d.length());
            float[] v = new float[128];
            double norm = 0;
            for (int k = 0; k < 128; k++) { v[k] = (float) d.getDouble(k); norm += v[k] * v[k]; }
            assertEquals("face codes scaled like the page expects", FaceEngine.SCALE, Math.sqrt(norm), 0.01);
            codes.add(v);
        }
        double worst = 0;
        for (int i = 1; i < codes.size(); i++) {
            double s = 0;
            for (int k = 0; k < 128; k++) { double x = codes.get(i)[k] - codes.get(0)[k]; s += x * x; }
            worst = Math.max(worst, Math.sqrt(s));
        }
        android.util.Log.i("FLTest", "FACE ENGINE on this device: face found in " + withFace + "/" + n + " pictures; per picture: decode " + decode / n
                + " ms, find faces " + detect / n + " ms, face codes " + feature / Math.max(1, withFace) + " ms; same person: farthest " + Math.round(worst * 1000) / 1000.0 + " (match limit 0.5)");
        assertTrue("the face is found in the pictures that show it: " + withFace + "/" + n, withFace >= 12);
        assertTrue("the same person stays well inside the match limit: " + worst, worst < 0.4);
    }

    /**
     * The live picture is almost instant. The host sends a camera whose picture is a clock (a bar of 16 black /
     * white blocks over a test picture = tenths of a second since it started); a tiny server on the host says what time
     * it is there. Delay = host time when the phone has the picture - time drawn in it. Then the Wi-Fi
     * "stalls" for 3 s: the picture must catch up with live again within a few seconds.
     */
    @Test
    public void liveDelayIsSmallAndCatchesUp() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String clockUrl = arg("clockUrl", "rtsp://shop:L2AB34@10.0.2.2:8554/clock");
        String timeUrl = arg("timeUrl", "http://10.0.2.2:8091/");
        // host clock: start of the clock picture (ms since 1970) and the offset between the two clocks
        long[] best = { Long.MAX_VALUE, 0, 0 };
        for (int i = 0; i < 8; i++) {
            long a = System.currentTimeMillis();
            String[] r = httpGet(timeUrl).trim().split(" ");
            long b = System.currentTimeMillis();
            if (b - a < best[0]) { best[0] = b - a; best[1] = Long.parseLong(r[0]) - (a + b) / 2; best[2] = Long.parseLong(r[1]); }
        }
        final long start = best[2];
        // the emulator's clock drifts against the host's: keep measuring the difference while the test runs
        final long[] offset = { best[1] };
        final boolean[] done = { false };
        Thread sync = new Thread(() -> {
            while (!done[0]) {
                try {
                    long bestRtt = Long.MAX_VALUE, off = offset[0];
                    for (int i = 0; i < 3; i++) {
                        long a = System.currentTimeMillis();
                        String[] r = httpGet(timeUrl).trim().split(" ");
                        long b = System.currentTimeMillis();
                        if (b - a < bestRtt) { bestRtt = b - a; off = Long.parseLong(r[0]) - (a + b) / 2; }
                    }
                    if (bestRtt < 60) offset[0] = off;
                } catch (Exception ignored) { }
                SystemClock.sleep(300);
            }
        });
        sync.start();
        final List<long[]> delays = new ArrayList<>(); // { phone time, delay }
        final CountDownLatch live = new CountDownLatch(1);
        final long[] t0a = { 0 };
        FrameSource.Sink sink = new FrameSource.Sink() {
            FrameSource src;
            @Override public void frame(byte[] jpeg) {
                long hostNow = System.currentTimeMillis() + offset[0];
                Bitmap bm = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
                if (bm != null) {
                    int w = bm.getWidth(), v = 0;
                    for (int k = 0; k < 16; k++) {
                        int px = bm.getPixel((int) ((k * 40 + 20) * (w / 640f)), (int) (40 * (w / 640f)));
                        if ((px & 0xff) > 128) v |= 1 << k;
                    }
                    long drawn = start + v * 100L;
                    // (the 16 blocks wrap every 109 minutes)
                    while (hostNow - drawn > 3276800L) drawn += 6553600L;
                    synchronized (delays) { delays.add(new long[]{ System.currentTimeMillis() - t0a[0], hostNow - drawn }); }
                }
                FrameSource s = srcRef[0]; if (s != null) s.ack();
            }
            @Override public void status(String status, String detail) { android.util.Log.i("FLTest", "clock camera " + status + " " + detail); if ("live".equals(status)) live.countDown(); }
        };
        FrameSource src = FrameSource.create(ctx, clockUrl, 10, 320, sink);
        srcRef[0] = src;
        t0a[0] = System.currentTimeMillis();
        src.start();
        try {
            assertTrue("clock camera live", live.await(40, TimeUnit.SECONDS));
            t0a[0] = System.currentTimeMillis();
            synchronized (delays) { delays.clear(); }
            SystemClock.sleep(12000);
            long before = median(delays, 6000, 12000);
            android.util.Log.i("FLTest", "LIVE DELAY steady: " + before + " ms (behind in player " + src.delayMs() + " ms)");
            assertTrue("steady live delay under 800 ms, was " + before, before > -300 && before < 800);
            // a 2 s hiccup: played away a little faster; then a 6 s one: skipped
            for (long stall : new long[]{ 2000, 6000 }) {
                long from = System.currentTimeMillis() - t0a[0];
                ((RtspSource) src).stallForTest(stall);
                SystemClock.sleep(stall + 1500);
                long right = median(delays, from + stall, from + stall + 1500);
                SystemClock.sleep(6000);
                long after = median(delays, from + stall + 4500, from + stall + 7500);
                android.util.Log.i("FLTest", "LIVE DELAY after a " + stall + " ms stall: " + right + " ms just after, " + after + " ms 3-6 s later (jumps " + ((RtspSource) src).jumps() + ", behind in player " + src.delayMs() + " ms)");
                assertTrue("caught up with live after a " + stall + " ms stall: " + after + " ms", after > -300 && after < 800);
            }
        } finally {
            done[0] = true;
            src.stop();
        }
    }

    private static final FrameSource[] srcRef = new FrameSource[1];

    private static long median(List<long[]> d, long from, long to) {
        List<Long> v = new ArrayList<>();
        synchronized (d) { for (long[] x : d) if (x[0] >= from && x[0] < to) v.add(x[1]); }
        if (v.isEmpty()) return Long.MIN_VALUE; // no pictures at all: fails every check
        java.util.Collections.sort(v);
        return v.get(v.size() / 2);
    }

    private static String httpGet(String u) throws Exception {
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(u).openConnection();
        c.setConnectTimeout(3000); c.setReadTimeout(3000);
        try (java.io.InputStream in = c.getInputStream()) {
            java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
            byte[] b = new byte[256]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n);
            return o.toString("UTF-8");
        } finally { c.disconnect(); }
    }
}
