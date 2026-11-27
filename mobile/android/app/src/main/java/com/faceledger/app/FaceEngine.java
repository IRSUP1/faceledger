package com.faceledger.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import org.opencv.android.OpenCVLoader;
import org.opencv.android.Utils;
import org.opencv.core.Mat;
import org.opencv.core.Rect;
import org.opencv.core.Size;
import org.opencv.imgproc.Imgproc;
import org.opencv.objdetect.FaceDetectorYN;
import org.opencv.objdetect.FaceRecognizerSF;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * The phone app's face engine, on the phone itself (nothing is sent anywhere), with OpenCV:
 *  - YuNet (OpenCV Zoo, MIT licence) finds faces, from about 10 px wide, with 5 landmarks;
 *  - SFace (OpenCV Zoo, Apache 2.0 licence, 99.4% on LFW) turns each face, aligned on its landmarks,
 *    into a 128-number "face code".
 * Face codes are scaled so the usual match limit (SFace: 1.128 between unit vectors) becomes 0.5, the
 * same scale the page's matcher has always used.
 *
 * One engine thread for the whole app; calls are answered in order.
 */
final class FaceEngine {
    interface Done { void done(JSObject result); void failed(String error); }

    private static final String TAG = "FLFace";
    static final float SCALE = 0.5f / 1.128f;
    private static FaceEngine instance;

    private final Context ctx;
    private final Handler h;
    private FaceDetectorYN det;
    private FaceRecognizerSF rec;
    private volatile String error;
    private volatile boolean ready;
    private long loadMs;
    // the last picture decoded (for face codes asked for afterwards, see codes())
    private Mat cached;
    private String cachedKey;

    private FaceEngine(Context c) {
        ctx = c.getApplicationContext();
        HandlerThread t = new HandlerThread("fl-face");
        t.start();
        h = new Handler(t.getLooper());
        h.post(this::load);
    }

    static synchronized FaceEngine get(Context c) {
        if (instance == null) instance = new FaceEngine(c);
        return instance;
    }

    private void load() {
        long t0 = SystemClock.elapsedRealtime();
        try {
            if (!OpenCVLoader.initLocal()) throw new IllegalStateException("OpenCV did not load");
            File dir = new File(ctx.getNoBackupFilesDir(), "faces");
            String yunet = copyAsset("faces/yunet.onnx", new File(dir, "yunet.onnx"));
            String sface = copyAsset("faces/sface_int8.onnx", new File(dir, "sface_int8.onnx"));
            det = FaceDetectorYN.create(yunet, "", new Size(640, 360), 0.6f, 0.3f, 50);
            rec = FaceRecognizerSF.create(sface, "");
            // the first run of each model sets itself up (slow): do it now, not on the first customer
            Mat warm = Mat.zeros(360, 640, org.opencv.core.CvType.CV_8UC3), out = new Mat(), al = Mat.zeros(112, 112, org.opencv.core.CvType.CV_8UC3), ft = new Mat();
            det.setInputSize(new Size(640, 360));
            det.detect(warm, out);
            rec.feature(al, ft);
            warm.release(); out.release(); al.release(); ft.release();
            ready = true;
            loadMs = SystemClock.elapsedRealtime() - t0;
            Log.i(TAG, "face engine ready in " + loadMs + " ms");
        } catch (Throwable e) {
            error = String.valueOf(e.getMessage());
            Log.e(TAG, "face engine failed to load", e);
        }
    }

    private String copyAsset(String asset, File out) throws Exception {
        //noinspection ResultOfMethodCallIgnored
        out.getParentFile().mkdirs();
        long size;
        try (android.content.res.AssetFileDescriptor fd = ctx.getAssets().openFd(asset)) { size = fd.getLength(); } catch (Exception e) { size = -1; }
        if (out.exists() && size > 0 && out.length() == size) return out.getAbsolutePath();
        File tmp = new File(out.getPath() + ".part");
        try (InputStream in = ctx.getAssets().open(asset); OutputStream os = new FileOutputStream(tmp)) {
            byte[] b = new byte[1 << 16];
            for (int n; (n = in.read(b)) > 0; ) os.write(b, 0, n);
        }
        if (!tmp.renameTo(out)) throw new IllegalStateException("could not store " + asset);
        return out.getAbsolutePath();
    }

    /** Is it ready (models loaded)? Answers after loading has finished. */
    void status(Done d) {
        h.post(() -> {
            JSObject r = new JSObject();
            r.put("ready", ready);
            r.put("engine", "yunet+sface");
            r.put("loadMs", loadMs);
            if (error != null) r.put("error", error);
            d.done(r);
        });
    }

    /**
     * Faces in a JPEG picture. detectWidth: the picture is shrunk to this width for finding faces (YuNet
     * works best around 640); face codes are made from the full picture. roi: only this part (zone).
     */
    void faces(byte[] jpeg, long seq, int detectWidth, float score, boolean features, int[] roi, Done d) { faces(jpeg, seq, null, detectWidth, score, features, roi, d); }

    /** key: names the picture (camera + number), so face codes asked for later can reuse it. */
    void faces(byte[] jpeg, long seq, String key, int detectWidth, float score, boolean features, int[] roi, Done d) {
        h.post(() -> {
            if (!ready) { d.failed(error != null ? error : "face_engine_loading"); return; }
            long t0 = SystemClock.elapsedRealtime();
            Bitmap bmp = null;
            Mat rgba = new Mat(), bgr = new Mat(), small = new Mat(), faces = new Mat();
            try {
                bmp = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
                if (bmp == null) { d.failed("bad picture"); return; }
                Utils.bitmapToMat(bmp, rgba);
                Imgproc.cvtColor(rgba, bgr, Imgproc.COLOR_RGBA2BGR);
                if (key != null) { if (cached != null) cached.release(); cached = bgr.clone(); cachedKey = key; }
                long tDecode = SystemClock.elapsedRealtime();
                int W = bgr.cols(), H = bgr.rows();
                // the watch zone only (fractions of the picture are turned into pixels by the page)
                int ox = 0, oy = 0;
                Mat area = bgr;
                if (roi != null) {
                    ox = Math.max(0, Math.min(W - 2, roi[0])); oy = Math.max(0, Math.min(H - 2, roi[1]));
                    int rw = Math.max(2, Math.min(W - ox, roi[2])), rh = Math.max(2, Math.min(H - oy, roi[3]));
                    area = bgr.submat(new Rect(ox, oy, rw, rh));
                }
                float s = Math.min(1f, detectWidth / (float) area.cols());
                Mat in = area;
                if (s < 1f) { Imgproc.resize(area, small, new Size(Math.round(area.cols() * s), Math.round(area.rows() * s)), 0, 0, Imgproc.INTER_AREA); in = small; }
                det.setInputSize(in.size());
                det.setScoreThreshold(score);
                det.detect(in, faces);
                long tDetect = SystemClock.elapsedRealtime();
                JSArray list = new JSArray();
                Mat row = new Mat(1, 15, org.opencv.core.CvType.CV_32F), aligned = new Mat(), feat = new Mat();
                for (int i = 0; i < faces.rows(); i++) {
                    float[] f = new float[15];
                    faces.get(i, 0, f);
                    // back to the full picture's pixels
                    for (int k = 0; k < 14; k++) f[k] = f[k] / s + (k % 2 == 0 ? ox : oy);
                    JSObject o = new JSObject();
                    o.put("x", f[0]); o.put("y", f[1]); o.put("w", f[2]); o.put("h", f[3]); o.put("score", f[14]);
                    JSArray lm = new JSArray();
                    for (int k = 4; k < 14; k++) lm.put(Double.valueOf(f[k]));
                    o.put("lm", lm);
                    if (features) {
                        row.put(0, 0, f);
                        rec.alignCrop(bgr, row, aligned);
                        rec.feature(aligned, feat);
                        float[] v = new float[(int) feat.total()];
                        feat.get(0, 0, v);
                        double n = 0;
                        for (float x : v) n += x * x;
                        n = Math.sqrt(n);
                        JSArray dv = new JSArray();
                        for (float x : v) dv.put(Double.valueOf(Math.round(x / n * SCALE * 1e6) / 1e6));
                        o.put("d", dv);
                    }
                    list.put(o);
                }
                row.release(); aligned.release(); feat.release();
                long tEnd = SystemClock.elapsedRealtime();
                JSObject r = new JSObject();
                r.put("seq", seq);
                r.put("width", W);
                r.put("height", H);
                r.put("faces", list);
                r.put("decodeMs", tDecode - t0);
                r.put("detectMs", tDetect - tDecode);
                r.put("featureMs", tEnd - tDetect);
                d.done(r);
            } catch (Throwable e) {
                Log.w(TAG, "face check failed", e);
                d.failed(String.valueOf(e.getMessage()));
            } finally {
                rgba.release(); bgr.release(); small.release(); faces.release();
                if (bmp != null) bmp.recycle();
            }
        });
    }

    /**
     * Face codes for faces already found in a picture (rows: x, y, w, h, 10 landmark numbers), only for
     * the faces that need one now: a face recognised a moment ago and still in place is not coded again.
     */
    void codes(byte[] jpeg, String key, float[][] rows, Done d) {
        h.post(() -> {
            if (!ready) { d.failed("face_engine_loading"); return; }
            long t0 = SystemClock.elapsedRealtime();
            Mat bgr = null, rgba = new Mat(), row = new Mat(1, 15, org.opencv.core.CvType.CV_32F), aligned = new Mat(), feat = new Mat();
            Bitmap bmp = null;
            boolean own = false;
            try {
                if (key != null && key.equals(cachedKey) && cached != null) bgr = cached;
                else {
                    if (jpeg == null) { d.failed("no_picture"); return; }
                    bmp = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
                    if (bmp == null) { d.failed("bad picture"); return; }
                    Utils.bitmapToMat(bmp, rgba);
                    bgr = new Mat(); own = true;
                    Imgproc.cvtColor(rgba, bgr, Imgproc.COLOR_RGBA2BGR);
                }
                JSArray list = new JSArray();
                for (float[] r : rows) {
                    float[] f = new float[15];
                    System.arraycopy(r, 0, f, 0, Math.min(14, r.length));
                    f[14] = 1f;
                    row.put(0, 0, f);
                    rec.alignCrop(bgr, row, aligned);
                    rec.feature(aligned, feat);
                    float[] v = new float[(int) feat.total()];
                    feat.get(0, 0, v);
                    double n = 0;
                    for (float x : v) n += x * x;
                    n = Math.sqrt(n);
                    JSArray dv = new JSArray();
                    for (float x : v) dv.put(Double.valueOf(Math.round(x / n * SCALE * 1e6) / 1e6));
                    list.put(dv);
                }
                JSObject r = new JSObject();
                r.put("codes", list);
                r.put("featureMs", SystemClock.elapsedRealtime() - t0);
                r.put("reused", !own);
                d.done(r);
            } catch (Throwable e) {
                Log.w(TAG, "face codes failed", e);
                d.failed(String.valueOf(e.getMessage()));
            } finally {
                if (own && bgr != null) bgr.release();
                rgba.release(); row.release(); aligned.release(); feat.release();
                if (bmp != null) bmp.recycle();
            }
        });
    }
}
