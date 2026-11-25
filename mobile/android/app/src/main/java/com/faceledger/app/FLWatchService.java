package com.faceledger.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/**
 * Keeps FaceLedger watching the counter with the app in the background or the screen off:
 * a foreground service (the permanent "watching" notification Android requires), a CPU wake lock
 * and a Wi-Fi lock so cameras keep streaming. If the app is swiped away or killed, it is reopened
 * (with "Display over other apps" allowed) or the owner gets a "tap to resume" notification.
 */
public class FLWatchService extends Service {
    static final String PREFS = "fl_watch";
    static final String CH_WATCH = "fl_watch";
    static final String CH_ALERT = "fl_alerts";
    static final int ID_WATCH = 4401, ID_RESUME = 4402;
    static volatile boolean running;

    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE); }

    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        SharedPreferences p = prefs(c);
        NotificationChannel w = new NotificationChannel(CH_WATCH, p.getString("chWatch", "Watching the counter"), NotificationManager.IMPORTANCE_LOW);
        w.setShowBadge(false);
        nm.createNotificationChannel(w);
        NotificationChannel a = new NotificationChannel(CH_ALERT, p.getString("chAlert", "Customers at the counter"), NotificationManager.IMPORTANCE_HIGH);
        a.enableVibration(true);
        nm.createNotificationChannel(a);
    }

    static PendingIntent openApp(Context c, String customerId, int req) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (customerId != null) i.putExtra("fl_customer", customerId);
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @SuppressLint("WakelockTimeout")
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        channels(this);
        SharedPreferences p = prefs(this);
        boolean restarted = intent == null; // Android restarted us after killing the app
        boolean camera = !restarted && intent.getBooleanExtra("camera", false) && PhoneCameraSource.hasPermission(this);
        Notification n = new NotificationCompat.Builder(this, CH_WATCH)
                .setSmallIcon(R.drawable.ic_stat_watch)
                .setContentTitle(p.getString("title", "FaceLedger is watching the counter"))
                .setContentText(p.getString("text", "Customers are recognised even when the app is closed."))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(openApp(this, null, 1))
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE | (camera ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA : 0);
                startForeground(ID_WATCH, n, type);
            } else {
                startForeground(ID_WATCH, n);
            }
        } catch (Exception e) {
            // not allowed to start from here (e.g. restarted in the background): ask the owner to open the app
            resumeNotice(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        if (cpu == null) {
            cpu = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "faceledger:watch");
            cpu.setReferenceCounted(false);
            cpu.acquire();
        }
        if (wifi == null) {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            if (wm != null) {
                //noinspection deprecation
                wifi = wm.createWifiLock(Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF, "faceledger:cameras");
                wifi.setReferenceCounted(false);
                wifi.acquire();
            }
        }
        if (restarted) reopen(this); // the page was killed with the app: bring it back
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // swiped away from recent apps: the page (and the recogniser in it) is gone
        if (prefs(this).getBoolean("watch", false)) reopen(this);
        super.onTaskRemoved(rootIntent);
    }

    /** Reopen the app in the background-capable way Android allows, otherwise ask with a notification. */
    static void reopen(Context c) {
        if (Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(c)) {
            try {
                c.startActivity(new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("fl_background", true));
                return;
            } catch (Exception ignored) { /* fall through to the notification */ }
        }
        resumeNotice(c);
    }

    static void resumeNotice(Context c) {
        channels(c);
        SharedPreferences p = prefs(c);
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return;
        Notification n = new NotificationCompat.Builder(c, CH_ALERT)
                .setSmallIcon(R.drawable.ic_stat_watch)
                .setContentTitle(p.getString("resumeTitle", "FaceLedger stopped watching"))
                .setContentText(p.getString("resumeText", "Tap to start watching the counter again."))
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(openApp(c, null, 2))
                .build();
        try { NotificationManagerCompat.from(c).notify(ID_RESUME, n); } catch (SecurityException ignored) { /* no permission */ }
    }

    @Override
    public void onDestroy() {
        running = false;
        if (cpu != null && cpu.isHeld()) cpu.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        cpu = null;
        wifi = null;
        super.onDestroy();
    }
}
