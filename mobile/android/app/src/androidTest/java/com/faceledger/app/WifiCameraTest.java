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
}
