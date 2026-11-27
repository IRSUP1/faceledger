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
        getActivity().runOnUiThread(() -> VideoLayer.place(id, show, r, dpr, name));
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
