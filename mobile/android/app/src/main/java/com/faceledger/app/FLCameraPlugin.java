package com.faceledger.app;

import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import android.Manifest;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Map;
import org.json.JSONObject;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Wi-Fi cameras for the FaceLedger page (offline/src/cameras.js):
 *   start({id, url, fps, width, pull})  begin sending "frame" {id, jpeg(base64)} and "status" {id, status, detail};
 *                                 with pull: "frame" {id, seq}, the picture itself at /_flcam/<id>/<seq> (see FrameStore)
 *   ack({id})                     the page finished the last picture; the next may be sent
 *   stop({id}), snapshot({url}) -> {jpeg}, scan() -> {found:[{ip, ports, guess}]}
 */
@CapacitorPlugin(name = "FLCamera", permissions = { @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }) })
public class FLCameraPlugin extends Plugin {
    private final Map<String, FrameSource> sources = new ConcurrentHashMap<>();
    private final ExecutorService work = Executors.newCachedThreadPool();
    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void start(PluginCall call) {
        final String id = call.getString("id");
        String url = call.getString("url");
        if (id == null || url == null || url.trim().isEmpty()) { call.reject("id and url are needed"); return; }
        if (url.startsWith("phone:") && getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "cameraPermission");
            return;
        }
        stopSource(id);
        final boolean pull = Boolean.TRUE.equals(call.getBoolean("pull", false));
        FrameSource.Sink sink = new FrameSource.Sink() {
            @Override
            public void frame(byte[] jpeg) {
                if (!sources.containsKey(id)) return;
                JSObject o = new JSObject();
                o.put("id", id);
                if (pull) o.put("seq", FrameStore.put(id, jpeg));
                else o.put("jpeg", Base64.encodeToString(jpeg, Base64.NO_WRAP));
                notifyListeners("frame", o);
            }

            @Override
            public void status(String status, String detail) {
                if (!sources.containsKey(id)) return;
                // recording was on and the camera came back (reconnected, restarted): carry on recording
                if ("live".equals(status) && recordWanted.containsKey(id)) main.postDelayed(() -> startRec(id), 1500);
                JSObject o = new JSObject();
                o.put("id", id);
                o.put("status", status);
                o.put("detail", detail == null ? "" : detail);
                notifyListeners("status", o);
            }

            @Override
            public void info(int width, int height, float fps) {
                if (!sources.containsKey(id)) return;
                JSObject o = new JSObject();
                o.put("id", id);
                o.put("width", width);
                o.put("height", height);
                o.put("fps", Math.round(fps * 10) / 10.0);
                notifyListeners("info", o);
            }
        };
        try {
            FrameSource src = FrameSource.create(getContext(), url.trim(), call.getInt("fps", 4), call.getInt("width", 960), sink);
            src.id = id;
            sources.put(id, src);
            src.start();
            call.resolve();
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        }
    }

    /**
     * Where this camera's tile is on the page, so its full-quality video is shown exactly there
     * (see VideoLayer). CSS pixels; x,y,w,h the whole tile, cx,cy,cw,ch the part of it in view.
     * show false (covered by a dialog, scrolled away, another screen): the video is hidden.
     */
    @PluginMethod
    public void view(PluginCall call) {
        final String id = call.getString("id");
        if (id == null) { call.reject("id is needed"); return; }
        final boolean show = Boolean.TRUE.equals(call.getBoolean("show", false));
        final float dpr = call.getFloat("dpr", 1f);
        final float[] r = {
                call.getFloat("x", 0f), call.getFloat("y", 0f), call.getFloat("w", 0f), call.getFloat("h", 0f),
                call.getFloat("cx", 0f), call.getFloat("cy", 0f), call.getFloat("cw", 0f), call.getFloat("ch", 0f)};
        final String name = call.getString("name", "");
        final long rec = (long) (double) call.getDouble("rec", 0d);
        getActivity().runOnUiThread(() -> VideoLayer.place(id, show, r, dpr, name, rec));
        call.resolve();
    }

    /** Face boxes, names and the watch zone drawn over the video (fractions of the picture, 0..1). */
    @PluginMethod
    public void overlay(PluginCall call) {
        final String id = call.getString("id");
        if (id == null) { call.reject("id is needed"); return; }
        final JSArray faces = call.getArray("faces", new JSArray());
        final JSObject zone = call.getObject("zone", null);
        getActivity().runOnUiThread(() -> VideoLayer.overlay(id, faces, zone));
        call.resolve();
    }

    // ---------- face engine (see FaceEngine) ----------

    /** faceEngine(): load the on-phone face engine; {ready, engine, loadMs, error}. */
    @PluginMethod
    public void faceEngine(PluginCall call) {
        FaceEngine.get(getContext()).status(new FaceEngine.Done() {
            @Override public void done(JSObject r) { call.resolve(r); }
            @Override public void failed(String e) { call.reject(e); }
        });
    }

    /**
     * faces({id, seq, width, score, features, roi}) for a camera's picture (the one numbered seq, or
     * the newest), or faces({jpeg: base64, ...}) for a picture from the page. Result: {seq, width,
     * height, faces: [{x, y, w, h, score, lm: [10], d: [128]}], decodeMs, detectMs, featureMs}.
     */
    @PluginMethod
    public void faces(PluginCall call) {
        byte[] jpeg = null;
        long seq = 0;
        String b64 = call.getString("jpeg");
        if (b64 != null) {
            jpeg = Base64.decode(b64, Base64.DEFAULT);
        } else {
            String id = call.getString("id");
            if (id == null) { call.reject("id or jpeg is needed"); return; }
            long want = (long) (double) call.getDouble("seq", 0d);
            if (want > 0) { jpeg = FrameStore.get(id, want); seq = want; }
            if (jpeg == null) {
                Object[] l = FrameStore.latest(id);
                if (l != null) { seq = (Long) l[0]; jpeg = (byte[]) l[1]; }
            }
            if (jpeg == null) { call.reject("no_picture"); return; }
        }
        int[] roi = null;
        JSObject r = call.getObject("roi", null);
        if (r != null) roi = new int[]{r.optInt("x"), r.optInt("y"), r.optInt("w"), r.optInt("h")};
        String key = b64 == null ? call.getString("id") + "/" + seq : null;
        FaceEngine.get(getContext()).faces(jpeg, seq, key, call.getInt("width", 640), call.getFloat("score", 0.6f),
                !Boolean.FALSE.equals(call.getBoolean("features", true)), roi, new FaceEngine.Done() {
                    @Override public void done(JSObject res) { call.resolve(res); }
                    @Override public void failed(String e) { call.reject(e); }
                });
    }

    /** faceCodes({id, seq, faces: [{x, y, w, h, lm: [10]}]}): face codes for faces found by faces(). */
    @PluginMethod
    public void faceCodes(PluginCall call) {
        String id = call.getString("id");
        long seq = (long) (double) call.getDouble("seq", 0d);
        if (id == null) { call.reject("id is needed"); return; }
        JSArray faces = call.getArray("faces", new JSArray());
        float[][] rows = new float[faces.length()][];
        try {
            for (int i = 0; i < faces.length(); i++) {
                JSONObject f = faces.getJSONObject(i);
                org.json.JSONArray lm = f.getJSONArray("lm");
                float[] r = new float[14];
                r[0] = (float) f.getDouble("x"); r[1] = (float) f.getDouble("y"); r[2] = (float) f.getDouble("w"); r[3] = (float) f.getDouble("h");
                for (int k = 0; k < 10 && k < lm.length(); k++) r[4 + k] = (float) lm.getDouble(k);
                rows[i] = r;
            }
        } catch (Exception e) { call.reject("bad faces"); return; }
        FaceEngine.get(getContext()).codes(FrameStore.get(id, seq), id + "/" + seq, rows, new FaceEngine.Done() {
            @Override public void done(JSObject res) { call.resolve(res); }
            @Override public void failed(String e) { call.reject(e); }
        });
    }

    // ---------- recording ----------
    // cameras the owner wants recorded (id -> name), kept while the camera restarts or reconnects
    private final Map<String, String> recordWanted = new java.util.concurrent.ConcurrentHashMap<>();

    /** record({id, on, name}): start or stop recording a Wi-Fi camera. Events: "recording" {id, on, ...}. */
    @PluginMethod
    public void record(PluginCall call) {
        String id = call.getString("id");
        if (id == null) { call.reject("id is needed"); return; }
        if (Boolean.TRUE.equals(call.getBoolean("on", false))) {
            FrameSource src = sources.get(id);
            if (src == null) { call.reject("rec_not_live"); return; }
            recordWanted.put(id, call.getString("name", "Camera"));
            startRec(id);
        } else {
            recordWanted.remove(id);
            FrameSource src = sources.get(id);
            if (src != null) src.stopRecording();
        }
        call.resolve();
    }

    private void recStarted(String id, Recorder r) {
        JSObject o = new JSObject();
        o.put("id", id); o.put("on", true);
        o.put("width", r.width); o.put("height", r.height); o.put("fps", r.fps); o.put("since", r.startedAt);
        notifyListeners("recording", o);
    }

    private void startRec(final String id) {
        FrameSource src = sources.get(id);
        String name = recordWanted.get(id);
        if (src == null || name == null) return;
        // already recording (the page asked again, e.g. after it was reloaded): say so
        Recorder now = src.recorder();
        if (now != null) { recStarted(id, now); return; }
        src.startRecording(name, new Recorder.Listener() {
            @Override
            public void started(Recorder r) { recStarted(id, r); }

            @Override
            public void ended(Recorder r, String reason) {
                // still wanted and worth waiting for (the camera reconnecting); not when the phone is full,
                // cannot record this camera, or its encoder failed (it would only fail again)
                boolean again = recordWanted.containsKey(id) && !"rec_storage_full".equals(reason) && !"rec_not_supported".equals(reason) && !"rec_failed".equals(reason);
                if (!again) recordWanted.remove(id);
                JSObject o = new JSObject();
                o.put("id", id); o.put("on", false);
                // still wanted: the camera is reconnecting and recording goes on when it is back
                o.put("reason", again ? "rec_waiting" : reason);
                if (r != null) { o.put("files", r.files); o.put("bytes", r.bytes); o.put("ms", r.elapsedMs()); }
                notifyListeners("recording", o);
            }
        });
    }

    /** What is being recorded now (the page asks after it was reloaded): {list: [{id, on, since}]}. on false: waiting for the camera. */
    @PluginMethod
    public void recordState(PluginCall call) {
        JSArray list = new JSArray();
        for (String id : recordWanted.keySet()) {
            FrameSource src = sources.get(id);
            Recorder r = src == null ? null : src.recorder();
            JSObject o = new JSObject();
            o.put("id", id);
            o.put("on", r != null);
            if (r != null) o.put("since", r.startedAt);
            list.put(o);
        }
        JSObject res = new JSObject();
        res.put("list", list);
        call.resolve(res);
    }

    /** All recordings made by this app, newest first: [{uri, name, size, duration, at}]. */
    @PluginMethod
    public void recordings(PluginCall call) {
        JSArray out = new JSArray();
        long used = 0;
        java.util.List<JSObject> list = new java.util.ArrayList<>();
        try {
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                android.net.Uri base = android.provider.MediaStore.Video.Media.getContentUri(android.provider.MediaStore.VOLUME_EXTERNAL_PRIMARY);
                String[] cols = {android.provider.MediaStore.Video.Media._ID, android.provider.MediaStore.Video.Media.DISPLAY_NAME,
                        android.provider.MediaStore.Video.Media.SIZE, android.provider.MediaStore.Video.Media.DURATION, android.provider.MediaStore.Video.Media.DATE_ADDED};
                try (android.database.Cursor c = getContext().getContentResolver().query(base, cols,
                        android.provider.MediaStore.Video.Media.RELATIVE_PATH + " LIKE ? AND " + android.provider.MediaStore.Video.Media.IS_PENDING + " = 0",
                        new String[]{android.os.Environment.DIRECTORY_MOVIES + "/FaceLedger%"}, android.provider.MediaStore.Video.Media.DATE_ADDED + " DESC")) {
                    while (c != null && c.moveToNext()) {
                        JSObject o = new JSObject();
                        o.put("uri", android.content.ContentUris.withAppendedId(base, c.getLong(0)).toString());
                        o.put("name", c.getString(1));
                        o.put("size", c.getLong(2));
                        o.put("duration", c.getLong(3));
                        o.put("at", c.getLong(4) * 1000);
                        used += c.getLong(2);
                        list.add(o);
                    }
                }
            }
            java.io.File[] files = Recorder.ownDir(getContext()).listFiles();
            if (files != null) for (java.io.File f : files) {
                if (!f.getName().endsWith(".mp4")) continue;
                JSObject o = new JSObject();
                o.put("uri", android.net.Uri.fromFile(f).toString());
                o.put("name", f.getName());
                o.put("size", f.length());
                o.put("duration", durationOf(f));
                o.put("at", f.lastModified());
                used += f.length();
                list.add(o);
            }
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
            return;
        }
        java.util.Collections.sort(list, (a, b) -> Long.compare(b.optLong("at"), a.optLong("at")));
        for (JSObject o : list) out.put(o);
        JSObject r = new JSObject();
        r.put("list", out);
        r.put("used", used);
        r.put("free", Recorder.freeBytes(getContext()));
        call.resolve(r);
    }

    private static long durationOf(java.io.File f) {
        android.media.MediaMetadataRetriever m = new android.media.MediaMetadataRetriever();
        try {
            m.setDataSource(f.getAbsolutePath());
            String d = m.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION);
            return d == null ? 0 : Long.parseLong(d);
        } catch (Exception e) {
            return 0;
        } finally {
            try { m.release(); } catch (Exception ignored) { }
        }
    }

    private android.net.Uri openable(String s) {
        android.net.Uri u = android.net.Uri.parse(s);
        if ("file".equals(u.getScheme())) {
            java.io.File f = new java.io.File(u.getPath());
            if (!f.getAbsolutePath().startsWith(Recorder.ownDir(getContext()).getAbsolutePath())) throw new SecurityException("not a recording");
            return androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
        }
        return u;
    }

    /** Play in the phone's video player. */
    @PluginMethod
    public void recordingOpen(PluginCall call) {
        try {
            android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW);
            i.setDataAndType(openable(call.getString("uri", "")), "video/mp4");
            i.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION | android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    /** Send through the share sheet (WhatsApp, Drive, email...). */
    @PluginMethod
    public void recordingShare(PluginCall call) {
        try {
            android.content.Intent send = new android.content.Intent(android.content.Intent.ACTION_SEND);
            send.setType("video/mp4");
            send.putExtra(android.content.Intent.EXTRA_STREAM, openable(call.getString("uri", "")));
            send.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
            android.content.Intent chooser = android.content.Intent.createChooser(send, call.getString("name", "FaceLedger video"));
            chooser.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    /** Delete a recording (the page asks the owner first). */
    @PluginMethod
    public void recordingDelete(PluginCall call) {
        try {
            String s = call.getString("uri", "");
            android.net.Uri u = android.net.Uri.parse(s);
            boolean ok;
            if ("file".equals(u.getScheme())) {
                java.io.File f = new java.io.File(u.getPath());
                ok = f.getAbsolutePath().startsWith(Recorder.ownDir(getContext()).getAbsolutePath()) && f.delete();
            } else {
                ok = getContext().getContentResolver().delete(u, null, null) > 0;
            }
            if (!ok) { call.reject("rec_delete_failed"); return; }
            call.resolve();
        } catch (Exception e) {
            call.reject("rec_delete_failed");
        }
    }

    @PermissionCallback
    private void cameraPermission(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) start(call);
        else {
            JSObject o = new JSObject();
            o.put("id", call.getString("id"));
            o.put("status", "error");
            o.put("detail", "cam_err_permission");
            notifyListeners("status", o);
            call.reject("cam_err_permission");
        }
    }

    /** App hidden / screen off: fewer pictures a second from every camera; back to normal when shown. */
    @PluginMethod
    public void setBackground(PluginCall call) {
        FrameSource.background = Boolean.TRUE.equals(call.getBoolean("on", false));
        FrameSource.backgroundFps = Math.max(1, Math.min(10, call.getInt("fps", 3)));
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        String id = call.getString("id");
        if (id != null) { stopSource(id); getActivity().runOnUiThread(() -> VideoLayer.remove(id)); }
        call.resolve();
    }

    @PluginMethod
    public void ack(PluginCall call) {
        String id = call.getString("id");
        FrameSource s = id == null ? null : sources.get(id);
        if (s != null) s.ack();
        call.resolve();
    }

    /** One picture, for the "Test connection" button. */
    @PluginMethod
    public void snapshot(final PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) { call.reject("cam_need_url"); return; }
        final AtomicBoolean done = new AtomicBoolean();
        final String[] lastError = {""};
        final FrameSource[] src = new FrameSource[1];
        FrameSource.Sink sink = new FrameSource.Sink() {
            @Override
            public void frame(byte[] jpeg) {
                if (!done.compareAndSet(false, true)) return;
                JSObject o = new JSObject();
                o.put("jpeg", Base64.encodeToString(jpeg, Base64.NO_WRAP));
                call.resolve(o);
                main.post(() -> src[0].stop());
            }

            @Override
            public void status(String status, String detail) {
                if ("error".equals(status) && detail != null) lastError[0] = detail;
            }
        };
        try {
            src[0] = FrameSource.create(getContext(), url.trim(), 2, 1280, sink);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }
        src[0].start();
        main.postDelayed(() -> {
            if (!done.compareAndSet(false, true)) return;
            src[0].stop();
            call.reject(lastError[0].isEmpty() ? "cam_no_picture" : lastError[0]);
        }, 15000);
    }

    @PluginMethod
    public void scan(final PluginCall call) {
        work.execute(() -> {
            try {
                call.resolve(LanScanner.scan());
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    private void stopSource(String id) {
        FrameStore.forget(id);
        FrameSource old = sources.remove(id);
        if (old != null) old.stop();
    }

    @Override
    protected void handleOnDestroy() {
        for (String id : sources.keySet()) stopSource(id);
        work.shutdownNow();
    }
}
