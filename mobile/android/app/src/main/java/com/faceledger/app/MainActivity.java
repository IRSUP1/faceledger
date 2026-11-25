package com.faceledger.app;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FLCameraPlugin.class); // Wi-Fi / IP cameras (RTSP, MJPEG) and the Wi-Fi camera scan
        registerPlugin(FLDevicePlugin.class); // save/share files and print through Android
        super.onCreate(savedInstanceState);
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
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
    }
}
