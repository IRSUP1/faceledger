package com.faceledger.app;

import android.graphics.Bitmap;
import android.graphics.SurfaceTexture;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLSurface;
import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;
import android.view.Surface;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;

/**
 * The decoder draws each video picture into a SurfaceTexture on a private OpenGL context. From there:
 *  - every picture is drawn, at full quality and full rate (up to 4K, 60 a second), onto the on-screen
 *    video view of this camera, when there is one (see {@link VideoLayer});
 *  - when the page wants a picture for face recognition, it is drawn scaled down to the requested width
 *    into an off-screen buffer, read back, and saved as a JPEG on a separate thread (so compressing
 *    never holds up the on-screen video).
 * Works with any hardware decoder, because the GPU does the colour conversion.
 */
final class GlGrabber implements SurfaceTexture.OnFrameAvailableListener {
    interface Ready { void onSurface(Surface s); }

    private static final String TAG = "FLCamera";
    private static final String VS =
            "attribute vec2 aPos; attribute vec2 aTex; uniform mat4 uM; uniform float uFlip; varying vec2 vT;\n"
            // for read-back y is flipped (uFlip -1) so glReadPixels (bottom row first) gives the picture the right way up
            + "void main(){ gl_Position = vec4(aPos.x, uFlip * aPos.y, 0.0, 1.0); vT = (uM * vec4(aTex, 0.0, 1.0)).xy; }";
    private static final String FS =
            "#extension GL_OES_EGL_image_external : require\n"
            + "precision mediump float; varying vec2 vT; uniform samplerExternalOES uS;\n"
            + "void main(){ gl_FragColor = texture2D(uS, vT); }";
    // the recording's stamp (camera name, date, time): a small picture drawn over the video
    private static final String VS2 = "attribute vec2 aPos; attribute vec2 aTex; varying vec2 vT; void main(){ gl_Position = vec4(aPos, 0.0, 1.0); vT = aTex; }";
    private static final String FS2 = "precision mediump float; varying vec2 vT; uniform sampler2D uS; void main(){ gl_FragColor = texture2D(uS, vT); }";
    private static final float[] TEX_UP = {0, 1, 1, 1, 0, 0, 1, 0};
    private static final float[] POS = {-1, -1, 1, -1, -1, 1, 1, 1};
    private static final float[] TEX = {0, 0, 1, 0, 0, 1, 1, 1};

    private final FrameSource owner;
    private HandlerThread thread;
    private Handler h;
    private EGLDisplay dpy = EGL14.EGL_NO_DISPLAY;
    private EGLContext ctx = EGL14.EGL_NO_CONTEXT;
    private EGLSurface pbuf = EGL14.EGL_NO_SURFACE;
    private int oesTex, prog, aPos, aTex, uM, uS, uFlip;
    private EGLConfig config;
    // recording (see Recorder)
    private Recorder rec;
    private EGLSurface recSurf = EGL14.EGL_NO_SURFACE;
    private int prog2, aPos2, aTex2, uS2, stampTex;
    private Bitmap stampBmp;
    private long stampSecond = -1;
    private final FloatBuffer texUp = floats(TEX_UP);
    private volatile float lastFps;
    // on-screen video view
    private EGLSurface win = EGL14.EGL_NO_SURFACE;
    private int winW, winH;
    // pictures per second actually arriving from the camera, reported to the page
    private int counted;
    /** pictures drawn on screen so far (tests) */
    volatile long drawn;
    private long countFrom;
    private final java.util.concurrent.ExecutorService encoder = java.util.concurrent.Executors.newSingleThreadExecutor();
    private final java.util.concurrent.atomic.AtomicBoolean encoding = new java.util.concurrent.atomic.AtomicBoolean();
    private int fbo, fboTex, fboW, fboH;
    private SurfaceTexture st;
    private Surface surface;
    private volatile int vw, vh;
    private volatile float par = 1f;
    private volatile boolean released;
    private final float[] mtx = new float[16];
    private final FloatBuffer posBuf = floats(POS), texBuf = floats(TEX);
    private ByteBuffer pixels;
    private Bitmap bmp;
    private final ByteArrayOutputStream jpeg = new ByteArrayOutputStream(128 * 1024);

    GlGrabber(FrameSource owner) { this.owner = owner; }

    void start(Ready ready) {
        thread = new HandlerThread("fl-camera-gl");
        thread.start();
        h = new Handler(thread.getLooper());
        h.post(() -> {
            try {
                setupEgl();
                setupGl();
                st = new SurfaceTexture(oesTex);
                st.setOnFrameAvailableListener(this, h);
                surface = new Surface(st);
                ready.onSurface(surface);
            } catch (Throwable t) {
                Log.e(TAG, "GL setup failed", t);
                owner.sink.status("error", "cam_err_decoder");
            }
        });
    }

    void setVideoSize(int w, int hgt, float pixelRatio) {
        vw = w;
        vh = hgt;
        par = pixelRatio > 0 ? pixelRatio : 1f;
    }

    private int displayGen;

    /** The on-screen view for this camera (null: none). Size in pixels. */
    void setDisplay(Surface s, int w, int hgt) {
        if (h == null) return;
        h.post(() -> { displayGen++; attachDisplay(s, w, hgt, displayGen, 0); });
    }

    // After a camera restart the previous reader may hold the view for a moment: try again shortly.
    private void attachDisplay(Surface s, int w, int hgt, int gen, int attempt) {
        {
            if (released || dpy == EGL14.EGL_NO_DISPLAY || gen != displayGen) return;
            if (win != EGL14.EGL_NO_SURFACE) {
                EGL14.eglMakeCurrent(dpy, pbuf, pbuf, ctx);
                EGL14.eglDestroySurface(dpy, win);
                win = EGL14.EGL_NO_SURFACE;
            }
            if (s == null || !s.isValid()) return;
            try {
                win = EGL14.eglCreateWindowSurface(dpy, config, s, new int[]{EGL14.EGL_NONE}, 0);
                winW = w; winH = hgt;
                if (win != EGL14.EGL_NO_SURFACE && EGL14.eglMakeCurrent(dpy, win, win, ctx)) EGL14.eglSwapInterval(dpy, 0); // never wait for the screen: the decoder must not stall
                EGL14.eglMakeCurrent(dpy, pbuf, pbuf, ctx);
            } catch (Throwable e) {
                Log.w(TAG, "on-screen video failed", e);
                win = EGL14.EGL_NO_SURFACE;
            }
            if (win == EGL14.EGL_NO_SURFACE && attempt < 10 && s.isValid())
                h.postDelayed(() -> attachDisplay(s, w, hgt, gen, attempt + 1), 250);
        }
    }

    void setDisplaySize(int w, int hgt) { if (h != null) h.post(() -> { winW = w; winH = hgt; }); }

    @Override
    public void onFrameAvailable(SurfaceTexture t) {
        if (released || st == null) return;
        try {
            st.updateTexImage(); // always take the picture, so the decoder never waits on us
            countFps();
            if (vw <= 0 || vh <= 0) return;
            st.getTransformMatrix(mtx);
            float dispW = vw * par;
            if (win != EGL14.EGL_NO_SURFACE) drawOnScreen(dispW);
            if (recSurf != EGL14.EGL_NO_SURFACE) drawRecording();
            if (encoding.get() || !owner.wantFrame()) return;
            int tw = Math.min(owner.width, Math.round(dispW)) & ~1;
            int th = Math.round(tw * vh / dispW) & ~1;
            if (tw < 2 || th < 2) return;
            ensureTarget(tw, th);
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fbo);
            GLES20.glViewport(0, 0, tw, th);
            drawQuad(-1f);
            pixels.rewind();
            GLES20.glReadPixels(0, 0, tw, th, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, pixels);
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0);
            pixels.rewind();
            bmp.copyPixelsFromBuffer(pixels);
            // compress on another thread: the on-screen video keeps its full rate meanwhile
            encoding.set(true);
            final Bitmap b = bmp;
            encoder.execute(() -> {
                try {
                    jpeg.reset();
                    b.compress(Bitmap.CompressFormat.JPEG, FrameSource.background ? 75 : 86, jpeg); // sharp; lighter when only watching in the background
                    if (!released) owner.send(jpeg.toByteArray());
                } catch (Throwable e) {
                    Log.w(TAG, "jpeg failed", e);
                } finally {
                    encoding.set(false);
                }
            });
        } catch (Throwable e) {
            Log.w(TAG, "frame grab failed", e);
        }
    }

    /** The whole picture, fitted inside the view (black bars where the shapes differ), like the page tiles. */
    private void drawOnScreen(float dispW) {
        if (!EGL14.eglMakeCurrent(dpy, win, win, ctx)) { win = EGL14.EGL_NO_SURFACE; EGL14.eglMakeCurrent(dpy, pbuf, pbuf, ctx); return; }
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0);
        GLES20.glViewport(0, 0, winW, winH);
        GLES20.glClearColor(0.067f, 0.067f, 0.067f, 1f);
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
        float va = dispW / vh, sa = (float) winW / Math.max(1, winH);
        int w = winW, hh = winH;
        if (va > sa) hh = Math.round(winW / va); else w = Math.round(winH * va);
        GLES20.glViewport((winW - w) / 2, (winH - hh) / 2, w, hh);
        drawQuad(1f);
        EGL14.eglSwapBuffers(dpy, win);
        drawn++;
        EGL14.eglMakeCurrent(dpy, pbuf, pbuf, ctx);
    }

    // ---------- recording ----------

    /** Start recording this camera (name for the stamp and the file name). Result via the listener. */
    void startRecording(android.content.Context c, String name, final Recorder.Listener l) {
        if (h == null) { l.ended(null, "rec_failed"); return; }
        h.post(() -> {
            if (rec != null) return;
            if (released || vw <= 0 || vh <= 0) { l.ended(null, "rec_not_live"); return; }
            Recorder.Listener inner = new Recorder.Listener() {
                @Override public void started(Recorder r) { }
                @Override public void ended(Recorder r, String reason) {
                    if (h != null) h.post(() -> { if (rec == r) { endRecordingSurface(); rec = null; } });
                    l.ended(r, reason);
                }
            };
            try {
                rec = Recorder.start(c, owner.id, name, Math.round(vw * par), vh, Math.round(lastFps), inner);
                recSurf = EGL14.eglCreateWindowSurface(dpy, config, rec.inputSurface(), new int[]{EGL14.EGL_NONE}, 0);
                if (recSurf == EGL14.EGL_NO_SURFACE) throw new IllegalStateException("rec_failed");
                setupStamp();
                l.started(rec);
            } catch (Throwable e) {
                Log.e(TAG, "recording could not start", e);
                Recorder r0 = rec; rec = null;
                if (r0 != null) r0.stop();
                endRecordingSurface();
                String m = e.getMessage();
                l.ended(null, m != null && m.startsWith("rec_") ? m : "rec_failed");
            }
        });
    }

    void stopRecording() {
        if (h == null) return;
        h.post(() -> {
            Recorder r = rec;
            endRecordingSurface();
            if (r != null) r.stop();
        });
    }

    boolean recording() { return rec != null; }

    Recorder recorder() { return rec; }

    private void endRecordingSurface() {
        if (recSurf != EGL14.EGL_NO_SURFACE) {
            EGL14.eglMakeCurrent(dpy, pbuf, pbuf, ctx);
            EGL14.eglDestroySurface(dpy, recSurf);
            recSurf = EGL14.EGL_NO_SURFACE;
        }
    }

    private void drawRecording() {
        Recorder r = rec;
        if (r == null) return;
        if (!EGL14.eglMakeCurrent(dpy, recSurf, recSurf, ctx)) { endRecordingSurface(); r.stop(); return; }
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0);
        GLES20.glViewport(0, 0, r.width, r.height);
        drawQuad(1f);
        drawStamp(r);
        android.opengl.EGLExt.eglPresentationTimeANDROID(dpy, recSurf, System.nanoTime());
        EGL14.eglSwapBuffers(dpy, recSurf);
        EGL14.eglMakeCurrent(dpy, pbuf, pbuf, ctx);
    }

    private void setupStamp() {
        if (prog2 == 0) {
            prog2 = GLES20.glCreateProgram();
            GLES20.glAttachShader(prog2, shader(GLES20.GL_VERTEX_SHADER, VS2));
            GLES20.glAttachShader(prog2, shader(GLES20.GL_FRAGMENT_SHADER, FS2));
            GLES20.glLinkProgram(prog2);
            aPos2 = GLES20.glGetAttribLocation(prog2, "aPos");
            aTex2 = GLES20.glGetAttribLocation(prog2, "aTex");
            uS2 = GLES20.glGetUniformLocation(prog2, "uS");
            int[] t = new int[1];
            GLES20.glGenTextures(1, t, 0);
            stampTex = t[0];
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, stampTex);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        }
        int sh = Math.max(20, rec.height / 22), sw = Math.min(rec.width - 2 * (sh / 2), sh * 16);
        if (stampBmp != null) stampBmp.recycle();
        stampBmp = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888);
        stampSecond = -1;
    }

    /** "Door · 27 Nov 2026 18:45:12" in the bottom-left corner, renewed every second. */
    private void drawStamp(Recorder r) {
        if (stampBmp == null) return;
        long sec = System.currentTimeMillis() / 1000;
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, stampTex);
        if (sec != stampSecond) {
            stampSecond = sec;
            android.graphics.Canvas c = new android.graphics.Canvas(stampBmp);
            c.drawColor(android.graphics.Color.TRANSPARENT, android.graphics.PorterDuff.Mode.CLEAR);
            android.graphics.Paint p = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            float hgt = stampBmp.getHeight();
            p.setTextSize(hgt * 0.68f);
            String text = r.cameraName + "  " + new java.text.SimpleDateFormat("dd MMM yyyy  HH:mm:ss", java.util.Locale.US).format(new java.util.Date(sec * 1000));
            float tw = Math.min(stampBmp.getWidth(), p.measureText(text) + hgt * 0.6f);
            p.setColor(android.graphics.Color.argb(140, 0, 0, 0));
            c.drawRect(0, 0, tw, hgt, p);
            p.setColor(android.graphics.Color.WHITE);
            c.drawText(text, hgt * 0.3f, hgt * 0.76f, p);
            android.opengl.GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, stampBmp, 0);
        }
        int m = stampBmp.getHeight() / 2;
        GLES20.glViewport(m, m, stampBmp.getWidth(), stampBmp.getHeight());
        GLES20.glEnable(GLES20.GL_BLEND);
        GLES20.glBlendFunc(GLES20.GL_SRC_ALPHA, GLES20.GL_ONE_MINUS_SRC_ALPHA);
        GLES20.glUseProgram(prog2);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, stampTex);
        GLES20.glUniform1i(uS2, 0);
        GLES20.glEnableVertexAttribArray(aPos2);
        GLES20.glVertexAttribPointer(aPos2, 2, GLES20.GL_FLOAT, false, 0, posBuf);
        GLES20.glEnableVertexAttribArray(aTex2);
        GLES20.glVertexAttribPointer(aTex2, 2, GLES20.GL_FLOAT, false, 0, texUp);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
        GLES20.glDisable(GLES20.GL_BLEND);
    }

    private void drawQuad(float flip) {
        GLES20.glUseProgram(prog);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTex);
        GLES20.glUniform1i(uS, 0);
        GLES20.glUniform1f(uFlip, flip);
        GLES20.glUniformMatrix4fv(uM, 1, false, mtx, 0);
        GLES20.glEnableVertexAttribArray(aPos);
        GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, posBuf);
        GLES20.glEnableVertexAttribArray(aTex);
        GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 0, texBuf);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
    }

    private void countFps() {
        long now = android.os.SystemClock.elapsedRealtime();
        if (countFrom == 0) countFrom = now;
        counted++;
        if (now - countFrom >= 2000) {
            float fps = counted * 1000f / (now - countFrom);
            lastFps = fps;
            counted = 0; countFrom = now;
            owner.sink.info(Math.round(vw * par), vh, fps);
            VideoLayer.aspect(owner.id, vh > 0 ? vw * par / vh : 0);
        }
    }

    void release() {
        if (released) return;
        released = true;
        if (h == null) return;
        encoder.shutdown();
        h.post(() -> {
            Recorder r = rec;
            endRecordingSurface();
            if (r != null) r.stop(); // the camera is closing: finish the file
            if (win != EGL14.EGL_NO_SURFACE) { EGL14.eglMakeCurrent(dpy, pbuf, pbuf, ctx); EGL14.eglDestroySurface(dpy, win); win = EGL14.EGL_NO_SURFACE; }
            if (surface != null) surface.release();
            if (st != null) { st.setOnFrameAvailableListener(null); st.release(); }
            if (dpy != EGL14.EGL_NO_DISPLAY) {
                int[] t = {oesTex, fboTex};
                GLES20.glDeleteTextures(2, t, 0);
                if (fbo != 0) GLES20.glDeleteFramebuffers(1, new int[]{fbo}, 0);
                if (prog != 0) GLES20.glDeleteProgram(prog);
                EGL14.eglMakeCurrent(dpy, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
                if (pbuf != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(dpy, pbuf);
                if (ctx != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(dpy, ctx);
                EGL14.eglReleaseThread();
            }
            if (bmp != null && !encoding.get()) bmp.recycle();
            thread.quitSafely();
        });
    }

    // ---------- GL plumbing ----------

    private void setupEgl() {
        dpy = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
        int[] ver = new int[2];
        if (!EGL14.eglInitialize(dpy, ver, 0, ver, 1)) throw new RuntimeException("eglInitialize");
        int[] attrs = {
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
                EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT | EGL14.EGL_WINDOW_BIT,
                EGL14.EGL_NONE};
        EGLConfig[] cfg = new EGLConfig[1];
        int[] n = new int[1];
        // "recordable" so the same pictures can go to the video encoder (recording); fall back without
        int[] rattrs = new int[attrs.length + 2];
        System.arraycopy(attrs, 0, rattrs, 0, attrs.length - 1);
        rattrs[attrs.length - 1] = 0x3142; // EGL_RECORDABLE_ANDROID
        rattrs[attrs.length] = 1;
        rattrs[attrs.length + 1] = EGL14.EGL_NONE;
        if ((!EGL14.eglChooseConfig(dpy, rattrs, 0, cfg, 0, 1, n, 0) || n[0] == 0)
                && (!EGL14.eglChooseConfig(dpy, attrs, 0, cfg, 0, 1, n, 0) || n[0] == 0)) throw new RuntimeException("eglChooseConfig");
        config = cfg[0];
        ctx = EGL14.eglCreateContext(dpy, cfg[0], EGL14.EGL_NO_CONTEXT, new int[]{EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE}, 0);
        if (ctx == EGL14.EGL_NO_CONTEXT) throw new RuntimeException("eglCreateContext");
        pbuf = EGL14.eglCreatePbufferSurface(dpy, cfg[0], new int[]{EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE}, 0);
        if (!EGL14.eglMakeCurrent(dpy, pbuf, pbuf, ctx)) throw new RuntimeException("eglMakeCurrent");
    }

    private void setupGl() {
        int[] t = new int[1];
        GLES20.glGenTextures(1, t, 0);
        oesTex = t[0];
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTex);
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        prog = GLES20.glCreateProgram();
        GLES20.glAttachShader(prog, shader(GLES20.GL_VERTEX_SHADER, VS));
        GLES20.glAttachShader(prog, shader(GLES20.GL_FRAGMENT_SHADER, FS));
        GLES20.glLinkProgram(prog);
        int[] ok = new int[1];
        GLES20.glGetProgramiv(prog, GLES20.GL_LINK_STATUS, ok, 0);
        if (ok[0] == 0) throw new RuntimeException("link: " + GLES20.glGetProgramInfoLog(prog));
        aPos = GLES20.glGetAttribLocation(prog, "aPos");
        aTex = GLES20.glGetAttribLocation(prog, "aTex");
        uM = GLES20.glGetUniformLocation(prog, "uM");
        uS = GLES20.glGetUniformLocation(prog, "uS");
        uFlip = GLES20.glGetUniformLocation(prog, "uFlip");
    }

    private static int shader(int type, String src) {
        int s = GLES20.glCreateShader(type);
        GLES20.glShaderSource(s, src);
        GLES20.glCompileShader(s);
        int[] ok = new int[1];
        GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0);
        if (ok[0] == 0) throw new RuntimeException("shader: " + GLES20.glGetShaderInfoLog(s));
        return s;
    }

    private void ensureTarget(int w, int hgt) {
        if (fbo != 0 && w == fboW && hgt == fboH) return;
        if (fbo != 0) {
            GLES20.glDeleteFramebuffers(1, new int[]{fbo}, 0);
            GLES20.glDeleteTextures(1, new int[]{fboTex}, 0);
        }
        int[] t = new int[1];
        GLES20.glGenTextures(1, t, 0);
        fboTex = t[0];
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, fboTex);
        GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, hgt, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glGenFramebuffers(1, t, 0);
        fbo = t[0];
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fbo);
        GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, fboTex, 0);
        if (GLES20.glCheckFramebufferStatus(GLES20.GL_FRAMEBUFFER) != GLES20.GL_FRAMEBUFFER_COMPLETE) throw new RuntimeException("framebuffer incomplete");
        fboW = w;
        fboH = hgt;
        pixels = ByteBuffer.allocateDirect(w * hgt * 4).order(ByteOrder.nativeOrder());
        if (bmp != null) bmp.recycle();
        bmp = Bitmap.createBitmap(w, hgt, Bitmap.Config.ARGB_8888);
    }

    private static FloatBuffer floats(float[] a) {
        FloatBuffer b = ByteBuffer.allocateDirect(a.length * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
        b.put(a).position(0);
        return b;
    }
}
