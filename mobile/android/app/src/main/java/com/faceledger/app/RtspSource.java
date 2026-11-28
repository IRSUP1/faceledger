package com.faceledger.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.view.Surface;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.rtsp.RtspMediaSource;

/**
 * RTSP camera (Imou/Dahua, Hikvision/Ezviz, Tapo, Reolink, ...): ExoPlayer decodes the stream with the
 * phone's hardware decoder (H.264 or H.265, up to 4K 60) onto a {@link GlGrabber} surface, which shows
 * it on screen at full quality and turns pictures into JPEGs for face recognition. Credentials in the address (rtsp://user:pass@ip/...) are used for Basic or Digest login.
 * Video only, interleaved over TCP (reliable on busy shop Wi-Fi), small buffer for low delay, and it
 * reconnects by itself after a power cut or Wi-Fi drop.
 */
@SuppressLint("UnsafeOptInUsageError")
final class RtspSource extends FrameSource {
    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());
    private ExoPlayer player;
    private GlGrabber gl;
    private volatile boolean stopped;
    private boolean retryPending;

    RtspSource(Context ctx, String url, int fps, int width, Sink sink) {
        super(url, fps, width, sink);
        this.ctx = ctx.getApplicationContext();
    }

    @Override
    void start() {
        sink.status("connecting", "");
        gl = new GlGrabber(this);
        final GlGrabber g = gl;
        gl.start(surface -> main.post(() -> { VideoLayer.register(id, g); open(surface); }));
    }

    private void open(Surface surface) {
        if (stopped) return;
        DefaultLoadControl load = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(500, 3000, 250, 250)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();
        player = new ExoPlayer.Builder(ctx).setLoadControl(load).build();
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true).build());
        player.setVolume(0f);
        player.setVideoSurface(surface);
        player.addListener(new Player.Listener() {
            @Override
            public void onVideoSizeChanged(VideoSize vs) {
                if (gl != null) gl.setVideoSize(vs.width, vs.height, vs.pixelWidthHeightRatio);
            }

            @Override
            public void onRenderedFirstFrame() { sink.status("live", ""); }

            @Override
            public void onPlayerError(PlaybackException e) {
                if (stopped) return;
                sink.status("error", describe(e));
                retry(4000);
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED) retry(1000); // camera closed the session
            }
        });
        RtspMediaSource source = new RtspMediaSource.Factory()
                .setForceUseRtpTcp(true)
                .setTimeoutMs(8000)
                .createMediaSource(MediaItem.fromUri(url));
        player.setMediaSource(source);
        player.setPlayWhenReady(true);
        player.prepare();
    }

    private void retry(long delayMs) {
        if (retryPending || stopped) return;
        retryPending = true;
        main.postDelayed(() -> {
            retryPending = false;
            if (stopped || player == null) return;
            sink.status("connecting", "");
            player.seekToDefaultPosition();
            player.prepare();
            player.setPlayWhenReady(true);
        }, delayMs);
    }

    /** A short reason the shop owner can act on (i18n keys the page translates). */
    static String describe(PlaybackException e) {
        StringBuilder all = new StringBuilder(String.valueOf(e.getMessage()));
        for (Throwable c = e.getCause(); c != null; c = c.getCause()) all.append(' ').append(c.getClass().getSimpleName()).append(' ').append(c.getMessage());
        String m = all.toString();
        if (m.contains("401") || m.contains("Unauthorized")) return "cam_err_auth";
        if (m.contains("404") || m.contains("Not Found") || m.contains("454")) return "cam_err_path";
        switch (e.errorCode) {
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED:
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT:
                return "cam_err_unreachable";
            case PlaybackException.ERROR_CODE_DECODER_INIT_FAILED:
            case PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED:
            case PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES:
                return "cam_err_decoder";
            default:
                return e.getErrorCodeName();
        }
    }

    @Override
    void startRecording(String name, Recorder.Listener l) {
        GlGrabber g = gl;
        if (g == null) l.ended(null, "rec_not_live"); else g.startRecording(ctx, name, l);
    }

    @Override
    void stopRecording() { GlGrabber g = gl; if (g != null) g.stopRecording(); }

    @Override
    boolean recording() { GlGrabber g = gl; return g != null && g.recording(); }

    @Override
    Recorder recorder() { GlGrabber g = gl; return g == null ? null : g.recorder(); }

    @Override
    void stop() {
        stopped = true;
        main.post(() -> {
            if (player != null) { player.release(); player = null; }
            if (gl != null) { VideoLayer.unregister(id, gl); gl.release(); gl = null; }
        });
    }
}
