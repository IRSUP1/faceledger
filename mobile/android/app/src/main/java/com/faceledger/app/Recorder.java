package com.faceledger.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.StatFs;
import android.provider.MediaStore;
import android.util.Log;
import android.view.Surface;

import java.io.File;
import java.nio.ByteBuffer;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Records one camera to MP4 files with the phone's hardware H.264 encoder. The GL thread of the camera
 * (see GlGrabber) draws every picture into {@link #inputSurface()}; this class takes the encoded video
 * from the encoder on its own thread and writes it into files.
 *
 * Files: Movies/FaceLedger (Android 10 and newer, also in the Gallery) or the app's own Movies folder
 * (older phones), named "FaceLedger <camera> <date time>.mp4". A new file starts every 15 minutes, so a
 * crash or power cut loses at most the last few minutes. Recordings are never deleted by the app;
 * recording stops by itself when the phone has less than 500 MB free.
 */
final class Recorder {
    interface Listener {
        void started(Recorder r);
        void ended(Recorder r, String reason);
    }

    private static final String TAG = "FLRecorder";
    static final long SEGMENT_MS = 15 * 60_000L;
    static final long MIN_FREE = 500L * 1024 * 1024;
    static volatile long segmentMsForTests = 0;

    final String cameraId, cameraName;
    final int width, height, fps;
    private final Context ctx;
    private final Listener listener;
    private MediaCodec encoder;
    private Surface input;
    private Thread drain;
    private volatile boolean stopping;
    private final long startedAt = System.currentTimeMillis();
    // current file
    private MediaMuxer muxer;
    private int track = -1;
    private MediaFormat outFormat;
    private Uri pendingUri;
    private ParcelFileDescriptor pfd;
    private File file;
    private long segmentStart;
    private boolean rotateRequested;
    volatile int files;
    volatile long bytes;

    private Recorder(Context ctx, String id, String name, int w, int h, int fps, Listener l) {
        this.ctx = ctx.getApplicationContext();
        this.cameraId = id;
        this.cameraName = name == null || name.isEmpty() ? "Camera" : name;
        this.width = w;
        this.height = h;
        this.fps = fps;
        this.listener = l;
    }

    /** The largest size up to the camera's own that this phone's encoder can record, keeping the shape. */
    static int[] fitSize(int srcW, int srcH, int fps) {
        MediaCodecInfo.VideoCapabilities caps = null;
        for (MediaCodecInfo info : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
            if (!info.isEncoder()) continue;
            for (String t : info.getSupportedTypes()) {
                if (!t.equalsIgnoreCase(MediaFormat.MIMETYPE_VIDEO_AVC)) continue;
                MediaCodecInfo.VideoCapabilities c = info.getCapabilitiesForType(t).getVideoCapabilities();
                if (caps == null || c.getSupportedWidths().getUpper() > caps.getSupportedWidths().getUpper()) caps = c;
            }
        }
        int[][] tries = {{srcW, srcH}, {2560, 1440}, {1920, 1080}, {1280, 720}, {960, 540}, {640, 360}};
        for (int[] t : tries) {
            int w = Math.min(srcW, t[0]);
            int h = Math.round(w * (float) srcH / srcW);
            if (h > t[1]) { h = t[1]; w = Math.round(h * (float) srcW / srcH); }
            w = w & ~15; h = h & ~15; // encoders want multiples of 16
            if (w < 160 || h < 90) continue;
            if (caps == null) return new int[]{w, h, Math.min(fps, 30)};
            try {
                if (caps.areSizeAndRateSupported(w, h, fps)) return new int[]{w, h, fps};
                if (caps.areSizeAndRateSupported(w, h, 30) && fps > 30) return new int[]{w, h, 30};
            } catch (IllegalArgumentException ignored) { }
        }
        return new int[]{640, 352, Math.min(fps, 30)};
    }

    static Recorder start(Context ctx, String id, String name, int srcW, int srcH, int srcFps, Listener l) throws Exception {
        if (freeBytes(ctx) < MIN_FREE) throw new IllegalStateException("rec_storage_full");
        int fps = Math.max(5, Math.min(60, srcFps > 0 ? srcFps : 25));
        int[] s = fitSize(srcW, srcH, fps);
        Recorder r = new Recorder(ctx, id, name, s[0], s[1], s[2], l);
        r.open();
        return r;
    }

    private void open() throws Exception {
        MediaFormat f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height);
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        // about 0.07 bits per pixel: clear CCTV pictures (4K 30 ~ 17 Mbit/s, 1080p 25 ~ 3.6 Mbit/s)
        int bitrate = (int) Math.max(1_000_000, Math.min(40_000_000L, (long) (width * (long) height * fps * 0.07)));
        f.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
        f.setInteger(MediaFormat.KEY_FRAME_RATE, fps);
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2);
        encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
        encoder.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        input = encoder.createInputSurface();
        encoder.start();
        drain = new Thread(this::drainLoop, "fl-rec-" + cameraId);
        drain.start();
        Log.i(TAG, "recording " + cameraName + " at " + width + "x" + height + " " + fps + " fps, " + bitrate / 1000 + " kbit/s");
    }

    Surface inputSurface() { return input; }

    long elapsedMs() { return System.currentTimeMillis() - startedAt; }

    /** Stop and finish the last file (any thread). */
    void stop() {
        if (stopping) return;
        stopping = true;
        try { encoder.signalEndOfInputStream(); } catch (Throwable ignored) { }
    }

    private void drainLoop() {
        MediaCodec.BufferInfo bi = new MediaCodec.BufferInfo();
        String reason = "stopped";
        long lastSpaceCheck = 0;
        try {
            while (true) {
                int ix = encoder.dequeueOutputBuffer(bi, 100_000);
                if (ix == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    outFormat = encoder.getOutputFormat();
                    newFile();
                    continue;
                }
                if (ix < 0) {
                    if (stopping && ix == MediaCodec.INFO_TRY_AGAIN_LATER && System.currentTimeMillis() - stoppedCheck() > 3000) break;
                    continue;
                }
                ByteBuffer buf = encoder.getOutputBuffer(ix);
                boolean eos = (bi.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                boolean config = (bi.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0;
                boolean key = (bi.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0;
                if (!config && bi.size > 0 && buf != null && muxer != null) {
                    // a new file every 15 minutes, starting on a key picture so it plays on its own
                    long seg = segmentMsForTests > 0 ? segmentMsForTests : SEGMENT_MS;
                    if (System.currentTimeMillis() - segmentStart > seg) {
                        if (!rotateRequested) { requestKeyFrame(); rotateRequested = true; }
                        if (key) { closeFile(); newFile(); rotateRequested = false; }
                    }
                    buf.position(bi.offset);
                    buf.limit(bi.offset + bi.size);
                    muxer.writeSampleData(track, buf, bi);
                    bytes += bi.size;
                }
                encoder.releaseOutputBuffer(ix, false);
                if (eos) break;
                long now = System.currentTimeMillis();
                if (now - lastSpaceCheck > 5000) {
                    lastSpaceCheck = now;
                    if (freeBytes(ctx) < MIN_FREE) { reason = "rec_storage_full"; stop(); }
                }
            }
        } catch (Throwable t) {
            Log.e(TAG, "recording failed", t);
            reason = "rec_failed";
        } finally {
            try { closeFile(); } catch (Throwable ignored) { }
            try { encoder.stop(); } catch (Throwable ignored) { }
            try { encoder.release(); } catch (Throwable ignored) { }
            try { input.release(); } catch (Throwable ignored) { }
            listener.ended(this, reason);
        }
    }

    private long stopRequestedAt;
    private long stoppedCheck() { if (stopRequestedAt == 0) stopRequestedAt = System.currentTimeMillis(); return stopRequestedAt; }

    private void requestKeyFrame() {
        try {
            android.os.Bundle b = new android.os.Bundle();
            b.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0);
            encoder.setParameters(b);
        } catch (Throwable ignored) { }
    }

    private void newFile() throws Exception {
        String when = new SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.US).format(new Date());
        String name = "FaceLedger " + cameraName.replaceAll("[\\\\/:*?\"<>|]", "_") + " " + when + ".mp4";
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Video.Media.DISPLAY_NAME, name);
            v.put(MediaStore.Video.Media.MIME_TYPE, "video/mp4");
            v.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/FaceLedger");
            v.put(MediaStore.Video.Media.IS_PENDING, 1);
            v.put(MediaStore.Video.Media.DESCRIPTION, "FaceLedger camera " + cameraName);
            ContentResolver cr = ctx.getContentResolver();
            pendingUri = cr.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
            if (pendingUri == null) throw new IllegalStateException("rec_failed");
            pfd = cr.openFileDescriptor(pendingUri, "rw");
            muxer = new MediaMuxer(pfd.getFileDescriptor(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        } else {
            File dir = ownDir(ctx);
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            file = new File(dir, name);
            muxer = new MediaMuxer(file.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        }
        track = muxer.addTrack(outFormat);
        muxer.start();
        segmentStart = System.currentTimeMillis();
        files++;
    }

    private void closeFile() {
        if (muxer == null) return;
        try { muxer.stop(); } catch (Throwable t) { Log.w(TAG, "muxer stop", t); }
        try { muxer.release(); } catch (Throwable ignored) { }
        muxer = null;
        try { if (pfd != null) pfd.close(); } catch (Throwable ignored) { }
        pfd = null;
        if (pendingUri != null) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Video.Media.IS_PENDING, 0);
            try { ctx.getContentResolver().update(pendingUri, v, null, null); } catch (Throwable t) { Log.w(TAG, "publish", t); }
            pendingUri = null;
        }
        file = null;
    }

    static File ownDir(Context ctx) {
        File m = ctx.getExternalFilesDir(Environment.DIRECTORY_MOVIES);
        return new File(m != null ? m : ctx.getFilesDir(), "FaceLedger");
    }

    static long freeBytes(Context ctx) {
        try {
            File d = Build.VERSION.SDK_INT >= 29 ? Environment.getExternalStorageDirectory() : ownDir(ctx).getParentFile();
            if (d == null) d = ctx.getFilesDir();
            return new StatFs(d.getPath()).getAvailableBytes();
        } catch (Throwable t) {
            return Long.MAX_VALUE;
        }
    }
}
