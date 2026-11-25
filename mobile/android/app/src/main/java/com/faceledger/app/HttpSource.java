package com.faceledger.app;

import android.net.Uri;
import android.util.Base64;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;

/**
 * HTTP camera: an MJPEG stream (the "IP Webcam" and "DroidCam" phone apps, many cheap cameras) or a
 * still-picture address that is fetched again and again. user:pass in the address is sent as Basic login.
 */
final class HttpSource extends FrameSource {
    private static final int MAX_FRAME = 8 * 1024 * 1024;
    private volatile boolean stopped;
    private volatile HttpURLConnection conn;
    private Thread thread;

    HttpSource(String url, int fps, int width, Sink sink) { super(url, fps, width, sink); }

    @Override
    void start() {
        sink.status("connecting", "");
        thread = new Thread(this::run, "fl-camera-http");
        thread.setDaemon(true);
        thread.start();
    }

    @Override
    void stop() {
        stopped = true;
        HttpURLConnection c = conn;
        if (c != null) new Thread(c::disconnect).start(); // disconnect can block; never on the caller's thread
        if (thread != null) thread.interrupt();
    }

    private void run() {
        while (!stopped) {
            boolean got = false;
            try {
                got = readOnce();
            } catch (Throwable e) {
                if (stopped) return;
                sink.status("error", describe(e));
            }
            try {
                Thread.sleep(got ? Math.max(50, 1000L / fps) : 4000);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    /** One connection: returns true if at least one picture arrived. */
    private boolean readOnce() throws IOException {
        Uri u = Uri.parse(url);
        String auth = u.getUserInfo();
        String hostPort = u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
        String clean = u.buildUpon().encodedAuthority(hostPort).build().toString();
        HttpURLConnection c = (HttpURLConnection) new URL(clean).openConnection();
        conn = c;
        try {
            c.setConnectTimeout(6000);
            c.setReadTimeout(10000);
            c.setUseCaches(false);
            if (auth != null && !auth.isEmpty()) {
                c.setRequestProperty("Authorization", "Basic " + Base64.encodeToString(auth.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
            }
            int code = c.getResponseCode();
            if (code == 401 || code == 403) throw new AuthException();
            if (code == 404) throw new PathException();
            if (code >= 400) throw new IOException("HTTP " + code);
            String type = String.valueOf(c.getContentType()).toLowerCase();
            InputStream in = new BufferedInputStream(c.getInputStream(), 64 * 1024);
            if (type.startsWith("image/")) {
                byte[] pic = readAll(in);
                if (pic.length > 0 && wantFrame()) send(pic);
                return pic.length > 0;
            }
            if (!type.contains("multipart")) throw new PathException();
            return readMjpeg(in);
        } finally {
            conn = null;
            c.disconnect();
        }
    }

    /** Cut the multipart stream into JPEGs by their start (FF D8) and end (FF D9) markers. */
    private boolean readMjpeg(InputStream in) throws IOException {
        ByteArrayOutputStream frame = new ByteArrayOutputStream(256 * 1024);
        byte[] chunk = new byte[32 * 1024];
        boolean inFrame = false, any = false;
        int prev = -1;
        int n;
        while (!stopped && (n = in.read(chunk)) > 0) {
            for (int i = 0; i < n; i++) {
                int b = chunk[i] & 0xFF;
                if (!inFrame) {
                    if (prev == 0xFF && b == 0xD8) {
                        inFrame = true;
                        frame.reset();
                        frame.write(0xFF);
                        frame.write(0xD8);
                    }
                } else {
                    frame.write(b);
                    if (prev == 0xFF && b == 0xD9) {
                        inFrame = false;
                        any = true;
                        if (wantFrame()) send(frame.toByteArray());
                    } else if (frame.size() > MAX_FRAME) {
                        inFrame = false;
                    }
                }
                prev = b;
            }
        }
        return any;
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(128 * 1024);
        byte[] b = new byte[16 * 1024];
        int n;
        while ((n = in.read(b)) > 0) {
            out.write(b, 0, n);
            if (out.size() > MAX_FRAME) throw new IOException("picture too large");
        }
        return out.toByteArray();
    }

    static String describe(Throwable e) {
        if (e instanceof AuthException) return "cam_err_auth";
        if (e instanceof PathException) return "cam_err_path";
        if (e instanceof ConnectException || e instanceof NoRouteToHostException || e instanceof SocketTimeoutException || e instanceof UnknownHostException)
            return "cam_err_unreachable";
        return String.valueOf(e.getMessage());
    }

    static final class AuthException extends IOException {}

    static final class PathException extends IOException {}
}
