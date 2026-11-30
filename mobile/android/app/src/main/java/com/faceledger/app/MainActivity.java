package com.faceledger.app;

import android.content.Intent;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FLCameraPlugin.class); // Wi-Fi / IP cameras (RTSP, MJPEG) and the Wi-Fi camera scan
        registerPlugin(FLDevicePlugin.class); // save/share files and print through Android
        registerPlugin(FLBioPlugin.class); // fingerprint unlock (Android's BiometricPrompt)
        super.onCreate(savedInstanceState);
        // camera pictures are served to the page as image files (FrameStore), not as text over the bridge
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse r = FrameStore.intercept(request);
                return r != null ? r : super.shouldInterceptRequest(view, request);
            }
        });
        // full-quality camera video, laid over the camera tiles of the page
        VideoLayer.attach(this, getBridge().getWebView());
        // the counter phone watches for customers all day: keep the screen on while the app is open
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Back button: let the page close what is open (dialog, customer, settings section, other tab);
        // the page keeps one history step while something is open. With nothing open, leave as usual.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                if (wv != null && wv.canGoBack()) {
                    wv.goBack();
                } else {
                    // nothing left to close: go to the home screen but keep running (and watching)
                    moveTaskToBack(true);
                }
            }
        });
        handleIntent(getIntent());
        // reopened by the watch service after a restart: keep watching from the background
        if (getIntent() != null && getIntent().getBooleanExtra("fl_background", false)) moveTaskToBack(true);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    /** Opened by tapping a customer alert: show that customer. */
    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String id = intent.getStringExtra("fl_customer");
        if (id != null && !id.isEmpty()) FLDevicePlugin.openCustomer(id);
        intent.removeExtra("fl_customer");
    }
}
