package com.faceledger.app;

import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FLCameraPlugin.class); // Wi-Fi / IP cameras (RTSP, MJPEG) and the Wi-Fi camera scan
        registerPlugin(FLDevicePlugin.class); // save/share files and print through Android
        super.onCreate(savedInstanceState);
        // the counter phone watches for customers all day: keep the screen on while the app is open
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
}
