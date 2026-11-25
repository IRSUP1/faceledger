package com.faceledger.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Matrix;
import android.hardware.display.DisplayManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.Size;
import android.view.Display;

import androidx.annotation.NonNull;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;
import androidx.lifecycle.LifecycleRegistry;

import com.google.common.util.concurrent.ListenableFuture;

import java.io.ByteArrayOutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The phone's own camera ("phone:back" / "phone:front"), read natively with CameraX so pictures keep
 * coming while the app is in the background or the screen is off (the watch service holds the camera
 * foreground-service type). Not tied to the screen's lifecycle: it runs until stop().
 */
@SuppressLint("UnsafeOptInUsageError")
final class PhoneCameraSource extends FrameSource {
    private static final String TAG = "FLCamera";
    private final Context ctx;
    private final boolean front;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService exec = Executors.newSingleThreadExecutor();
    private final AlwaysOn owner = new AlwaysOn();
    private final ByteArrayOutputStream jpeg = new ByteArrayOutputStream(128 * 1024);
    private ProcessCameraProvider provider;
    private ImageAnalysis analysis;
    private DisplayManager.DisplayListener rotationListener;
    private volatile boolean stopped;

    PhoneCameraSource(Context ctx, String url, int fps, int width, Sink sink) {
        super(url, fps, width, sink);
        this.ctx = ctx.getApplicationContext();
        this.front = url.toLowerCase().contains("front") || url.toLowerCase().contains("user");
    }

    static boolean hasPermission(Context ctx) {
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    void start() {
        sink.status("connecting", "");
        if (!hasPermission(ctx)) { sink.status("error", "cam_err_permission"); return; }
        main.post(() -> {
            final ListenableFuture<ProcessCameraProvider> f = ProcessCameraProvider.getInstance(ctx);
            f.addListener(() -> {
                try {
                    provider = f.get();
                    bind();
                } catch (Throwable e) {
                    Log.e(TAG, "camera provider", e);
                    sink.status("error", "cam_err_open");
                }
            }, ContextCompat.getMainExecutor(ctx));
        });
    }

    @SuppressWarnings("deprecation")
    private void bind() {
        if (stopped) return;
        analysis = new ImageAnalysis.Builder()
                .setTargetResolution(new Size(1280, 720))
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                .setTargetRotation(displayRotation())
                .build();
        analysis.setAnalyzer(exec, this::analyze);
        CameraSelector sel = front ? CameraSelector.DEFAULT_FRONT_CAMERA : CameraSelector.DEFAULT_BACK_CAMERA;
        try {
            if (!provider.hasCamera(sel)) sel = front ? CameraSelector.DEFAULT_BACK_CAMERA : CameraSelector.DEFAULT_FRONT_CAMERA;
        } catch (Exception ignored) { /* use the default */ }
        owner.resume();
        provider.bindToLifecycle(owner, sel, analysis);
        // keep pictures upright when the phone is turned
        DisplayManager dm = (DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
        rotationListener = new DisplayManager.DisplayListener() {
            @Override public void onDisplayAdded(int id) {}
            @Override public void onDisplayRemoved(int id) {}
            @Override public void onDisplayChanged(int id) { if (analysis != null) analysis.setTargetRotation(displayRotation()); }
        };
        dm.registerDisplayListener(rotationListener, main);
    }

    private int displayRotation() {
        DisplayManager dm = (DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
        Display d = dm.getDisplay(Display.DEFAULT_DISPLAY);
        return d != null ? d.getRotation() : 0;
    }

    private void analyze(@NonNull ImageProxy img) {
        try {
            if (stopped || !wantFrame()) return;
            int rot = img.getImageInfo().getRotationDegrees();
            Bitmap src = img.toBitmap();
            int w = src.getWidth(), h = src.getHeight();
            boolean turned = rot == 90 || rot == 270;
            int outW = turned ? h : w;
            float scale = Math.min(1f, (float) width / outW);
            Matrix m = new Matrix();
            m.postRotate(rot);
            m.postScale(scale, scale);
            Bitmap out = Bitmap.createBitmap(src, 0, 0, w, h, m, true);
            jpeg.reset();
            out.compress(Bitmap.CompressFormat.JPEG, 78, jpeg);
            if (out != src) out.recycle();
            src.recycle();
            send(jpeg.toByteArray());
        } catch (Throwable e) {
            Log.w(TAG, "phone camera frame", e);
        } finally {
            img.close();
        }
    }

    @Override
    void stop() {
        stopped = true;
        main.post(() -> {
            try {
                if (provider != null && analysis != null) provider.unbind(analysis);
            } catch (Throwable ignored) { /* already closed */ }
            if (rotationListener != null) ((DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE)).unregisterDisplayListener(rotationListener);
            owner.destroy();
            exec.shutdown();
        });
    }

    /** A lifecycle that stays "on" while the source runs, so the camera is not closed with the screen. */
    static final class AlwaysOn implements LifecycleOwner {
        private final LifecycleRegistry reg = new LifecycleRegistry(this);
        void resume() { reg.setCurrentState(Lifecycle.State.RESUMED); }
        void destroy() { if (reg.getCurrentState() != Lifecycle.State.INITIALIZED) reg.setCurrentState(Lifecycle.State.DESTROYED); }
        @NonNull @Override public Lifecycle getLifecycle() { return reg; }
    }
}
