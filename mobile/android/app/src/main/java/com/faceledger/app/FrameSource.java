package com.faceledger.app;

import android.content.Context;
import android.net.Uri;
import android.os.SystemClock;

/**
 * One Wi-Fi camera feed. Subclasses turn the camera's video into JPEG pictures and hand them to the
 * {@link Sink}; this base class paces them: at most {@code fps} pictures a second, and never a new one
 * while the page is still working on the last (the page acknowledges each picture with ack()).
 */
abstract class FrameSource {
    interface Sink {
        void frame(byte[] jpeg);
        /** status is "connecting", "live" or "error"; detail is an i18n key the page translates, or plain text. */
        void status(String status, String detail);
        /** What the camera really sends: picture size and pictures per second (measured). */
        default void info(int width, int height, float fps) { }
    }

    /** App in the background / screen off: fewer pictures to save battery (see FLCamera.setBackground). */
    static volatile boolean background;
    static volatile int backgroundFps = 3;

    /** The page's camera id (for the on-screen video view). */
    volatile String id = "";
    final String url;
    final int fps;
    final int width;
    final Sink sink;
    // pictures sent but not yet acknowledged by the page: two may be on the way at once, so the
    // round trip to the page does not halve the picture rate
    private final java.util.concurrent.atomic.AtomicInteger inFlight = new java.util.concurrent.atomic.AtomicInteger();
    private volatile long lastSent;

    FrameSource(String url, int fps, int width, Sink sink) {
        this.url = url;
        this.fps = Math.max(1, Math.min(15, fps));
        this.width = Math.max(160, Math.min(1920, width));
        this.sink = sink;
    }

    /** True when the page is ready for another picture and enough time has passed. */
    boolean wantFrame() {
        long now = SystemClock.elapsedRealtime();
        // a picture the page never acknowledged (reload, crash) must not stall the feed for ever
        if (inFlight.get() >= 2) { if (now - lastSent < 5000) return false; inFlight.set(0); }
        int f = background ? Math.min(fps, backgroundFps) : fps;
        return now - lastSent >= 1000L / f;
    }

    void send(byte[] jpeg) {
        inFlight.incrementAndGet();
        lastSent = SystemClock.elapsedRealtime();
        sink.frame(jpeg);
    }

    void ack() {
        for (;;) { int n = inFlight.get(); if (n <= 0 || inFlight.compareAndSet(n, n - 1)) return; } // (updateAndGet needs Android 7)
    }

    /** Recording (Wi-Fi cameras): see Recorder. */
    void startRecording(String name, Recorder.Listener l) { l.ended(null, "rec_not_supported"); }
    void stopRecording() { }
    boolean recording() { return false; }
    Recorder recorder() { return null; }

    /** How far the shown picture is behind what the camera sends (ms), or -1 when not known. */
    long delayMs() { return -1; }

    abstract void start();

    abstract void stop();

    static FrameSource create(Context ctx, String url, int fps, int width, Sink sink) {
        String scheme = Uri.parse(url).getScheme();
        scheme = scheme == null ? "" : scheme.toLowerCase();
        switch (scheme) {
            case "phone":
                return new PhoneCameraSource(ctx, url, fps, width, sink);
            case "rtsp":
                return new RtspSource(ctx, url, fps, width, sink);
            case "http":
            case "https":
                return new HttpSource(url, fps, width, sink);
            default:
                throw new IllegalArgumentException("Camera address must start with rtsp:// or http://");
        }
    }
}
