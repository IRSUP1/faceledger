package com.faceledger.app;

import android.Manifest;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;

/**
 * Things a web page cannot do inside the Android app:
 *   share({name, base64, mime})  save or send a file (backup, CSV, statement picture) through the
 *                                Android share sheet: Files, Google Drive, WhatsApp, email...
 *   print({html, name})          print a receipt or report through Android printing
 *                                (Wi-Fi / Bluetooth printers via their print service, or Save as PDF)
 *   keepRunning({on, camera, texts})  start/stop the background watch service
 *   status()                     what Android allows: notifications, battery, reopen-after-restart
 *   openSettings({what})         battery | overlay | notifications | autostart | app
 *   notify({title, body, customerId, urgent})   a customer alert; tapping it opens that customer
 *   event "open" {customerId}    the owner tapped an alert
 */
@CapacitorPlugin(name = "FLDevice", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class FLDevicePlugin extends Plugin {
    private WebView printView; // kept alive until the print job has its pages
    private static FLDevicePlugin instance;

    private volatile boolean resumed;

    @Override
    public void load() {
        instance = this;
        resumed = true;
        prefetchScanner();
    }

    @Override protected void handleOnResume() { resumed = true; }
    @Override protected void handleOnPause() { resumed = false; }
    @Override protected void handleOnDestroy() { if (instance == this) instance = null; }

    // ---------- watchdog (see FLWatchService): is the page still there and answering? ----------

    /** The plugin of the live page, or null when the page is gone (the app was closed or destroyed). */
    static FLDevicePlugin live() { return instance; }
    boolean isResumed() { return resumed; }

    /** Ask the page to answer; it calls watchBeat back. Not a timer in the page, so it is never throttled. */
    void ping() {
        try {
            final WebView w = getBridge().getWebView();
            w.post(() -> { try { w.evaluateJavascript("window.__flBeat&&window.__flBeat()", null); } catch (Exception ignored) { /* page going away */ } });
        } catch (Exception ignored) { /* no page */ }
    }

    /** The page stopped answering while nobody is looking at it: load it again. */
    void reloadPage() {
        try {
            final WebView w = getBridge().getWebView();
            w.post(() -> { try { w.reload(); } catch (Exception ignored) { /* page going away */ } });
        } catch (Exception ignored) { /* no page */ }
    }

    @PluginMethod
    public void watchBeat(PluginCall call) {
        FLWatchService.beat(getContext());
        call.resolve();
    }

    // ---------- barcode scanning with the phone's camera (Google's code scanner, Play services) ----------

    /** Google downloads the scanner on first use; fetch it now, while the phone may be online, so the
     *  first scan also works without internet later. */
    private void prefetchScanner() {
        try {
            com.google.android.gms.common.moduleinstall.ModuleInstallClient mi = com.google.android.gms.common.moduleinstall.ModuleInstall.getClient(getContext());
            com.google.android.gms.common.moduleinstall.ModuleInstallRequest req = com.google.android.gms.common.moduleinstall.ModuleInstallRequest.newBuilder()
                    .addApi(com.google.mlkit.vision.codescanner.GmsBarcodeScanning.getClient(getContext())).build();
            mi.installModules(req);
        } catch (Throwable ignored) { /* no Play services: the scan button explains it when used */ }
    }

    /** Opens the camera scanner; resolves {code, format} or {cancelled:true}. */
    @PluginMethod
    public void scanBarcode(final PluginCall call) {
        try {
            com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions opts = new com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions.Builder()
                    .setBarcodeFormats(com.google.mlkit.vision.barcode.common.Barcode.FORMAT_ALL_FORMATS)
                    .enableAutoZoom()
                    .build();
            com.google.mlkit.vision.codescanner.GmsBarcodeScanning.getClient(getActivity(), opts).startScan()
                    .addOnSuccessListener((b) -> {
                        JSObject o = new JSObject();
                        o.put("code", b.getRawValue() == null ? "" : b.getRawValue());
                        o.put("format", b.getFormat());
                        call.resolve(o);
                    })
                    .addOnCanceledListener(() -> { JSObject o = new JSObject(); o.put("cancelled", true); call.resolve(o); })
                    .addOnFailureListener((e) -> call.reject("scan_unavailable", e instanceof Exception ? (Exception) e : null));
        } catch (Throwable e) {
            call.reject("scan_unavailable");
        }
    }

    /** Called by MainActivity when the app is opened from an alert. */
    static void openCustomer(String id) {
        if (instance == null || id == null) return;
        JSObject o = new JSObject();
        o.put("customerId", id);
        instance.notifyListeners("open", o, true);
    }

    // ---------- in-app update: download the new APK and stream it straight into Android's installer ----------
    // No APK file is saved where the user can see or keep it; Android installs from the stream and
    // clears it. The update must be signed with the same key as the installed app (it always is).

    private boolean canInstall() {
        if (Build.VERSION.SDK_INT < 26) return true;
        try { return getContext().getPackageManager().canRequestPackageInstalls(); } catch (Exception e) { return false; }
    }

    /** The installed build number (Android versionCode) and whether this app may install updates. */
    @PluginMethod
    public void appBuild(PluginCall call) {
        JSObject o = new JSObject();
        long vc = 0; String vn = "";
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            vc = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : (long) pi.versionCode;
            vn = pi.versionName;
        } catch (Exception e) { /* keep 0 */ }
        o.put("build", vc);
        o.put("versionName", vn);
        o.put("canInstall", canInstall());
        call.resolve(o);
    }

    /** Open Android's "allow installing apps from FaceLedger" screen (one-time, remembered). */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("no_settings"); }
    }

    /** Download the APK at {url} and feed it straight into Android's installer, with progress events. */
    @PluginMethod
    public void installUpdate(final PluginCall call) {
        final String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) { call.reject("bad_url"); return; }
        if (!canInstall()) { call.reject("need_permission"); return; }
        new Thread(() -> {
            PackageInstaller.Session session = null;
            try {
                emitUpdate("downloading", 0, null);
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(40000);
                conn.setInstanceFollowRedirects(true);
                int code = conn.getResponseCode();
                if (code != 200) { emitUpdate("failed", 0, "http_" + code); call.reject("http_" + code); return; }
                long total = conn.getContentLengthLong();
                PackageInstaller installer = getContext().getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                if (total > 0) params.setSize(total);
                int sessionId = installer.createSession(params);
                session = installer.openSession(sessionId);
                byte[] buf = new byte[65536];
                long written = 0; int lastPct = -1, n;
                try (InputStream in = conn.getInputStream(); OutputStream out = session.openWrite("fl", 0, total > 0 ? total : -1)) {
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        written += n;
                        if (total > 0) {
                            int pct = (int) (written * 100L / total);
                            if (pct != lastPct) { lastPct = pct; emitUpdate("downloading", pct, null); }
                        }
                    }
                    session.fsync(out);
                }
                conn.disconnect();
                emitUpdate("installing", 100, null);
                Intent intent = new Intent(getContext(), UpdateReceiver.class);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent pi = PendingIntent.getBroadcast(getContext(), sessionId, intent, flags);
                session.commit(pi.getIntentSender());
                session.close();
                call.resolve();
            } catch (Exception e) {
                if (session != null) { try { session.abandon(); } catch (Exception x) { /* ignore */ } }
                emitUpdate("failed", 0, e.getMessage());
                call.reject("install_failed", e);
            }
        }).start();
    }

    private void emitUpdate(String state, int pct, String message) {
        JSObject o = new JSObject();
        o.put("state", state);
        o.put("pct", pct);
        if (message != null) o.put("message", message);
        notifyListeners("update", o, true);
    }

    /** Called by UpdateReceiver with the install result. */
    static void onInstallResult(String state, String message) {
        if (instance == null) return;
        JSObject o = new JSObject();
        o.put("state", state);
        if (message != null) o.put("message", message);
        instance.notifyListeners("update", o, true);
    }

    // ---------- automatic backup to a folder the owner picks once (Android's own folder picker) ----------

    /** Opens Android's folder picker; resolves {uri, name}, or {} if the owner cancelled. */
    @PluginMethod
    public void backupPickFolder(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, i, "backupFolderPicked");
    }

    @ActivityCallback
    private void backupFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != android.app.Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(new JSObject());
            return;
        }
        Uri tree = data.getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception e) {
            call.reject("This folder cannot be used for backups. Please choose another one.");
            return;
        }
        DocumentFile dir = DocumentFile.fromTreeUri(getContext(), tree);
        JSObject o = new JSObject();
        o.put("uri", tree.toString());
        o.put("name", dir != null && dir.getName() != null ? dir.getName() : "FaceLedger");
        call.resolve(o);
    }

    /** Is the chosen folder still there and writable (permission kept)? */
    @PluginMethod
    public void backupFolderOk(PluginCall call) {
        JSObject o = new JSObject();
        o.put("ok", folder(call.getString("uri")) != null);
        call.resolve(o);
    }

    private DocumentFile folder(String uri) {
        if (uri == null) return null;
        try {
            Uri u = Uri.parse(uri);
            boolean held = false;
            for (android.content.UriPermission p : getContext().getContentResolver().getPersistedUriPermissions()) {
                if (p.getUri().equals(u) && p.isWritePermission()) held = true;
            }
            DocumentFile d = DocumentFile.fromTreeUri(getContext(), u);
            return held && d != null && d.exists() && d.canWrite() ? d : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** Write {name} = base64 into the folder (replacing the previous copy safely), check it, keep the newest
     *  {keep} files whose names match {pattern} (the dated files of older builds; 0 = remove them). Resolves {size}. */
    @PluginMethod
    public void backupWrite(PluginCall call) {
        final String uri = call.getString("uri"), name = call.getString("name"), b64 = call.getString("base64");
        final String pattern = call.getString("pattern", "^FaceLedger-auto-\\d{4}-\\d{2}-\\d{2}\\.db$");
        final int keep = call.getInt("keep", 30);
        if (uri == null || name == null || b64 == null) { call.reject("missing data"); return; }
        new Thread(() -> {
            try {
                DocumentFile dir = folder(uri);
                if (dir == null) { call.reject("folder_lost"); return; }
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                // Write the new copy beside the old one first, check it, and only then swap it in — so a
                // crash or a full disk half-way never damages the one good backup.
                final String tmpName = name + ".new";
                DocumentFile f = null;
                DocumentFile tmp = dir.findFile(tmpName);
                if (tmp != null) tmp.delete();
                tmp = dir.createFile("application/octet-stream", tmpName);
                boolean swapped = false;
                if (tmp != null) {
                    try {
                        try (OutputStream os = getContext().getContentResolver().openOutputStream(tmp.getUri(), "wt")) {
                            if (os == null) throw new java.io.IOException("cannot write");
                            os.write(bytes);
                        }
                        if (DocumentFile.fromSingleUri(getContext(), tmp.getUri()).length() == bytes.length) {
                            DocumentFile old = dir.findFile(name);
                            if (old != null) old.delete();
                            if (tmp.renameTo(name) && dir.findFile(name) != null) { f = dir.findFile(name); swapped = true; }
                        }
                    } catch (Exception ignore) { /* fall through to the direct write */ }
                }
                if (!swapped) {
                    // this folder cannot rename (some cloud folders): write the file directly
                    DocumentFile left = dir.findFile(tmpName);
                    if (left != null) left.delete();
                    f = dir.findFile(name);
                    if (f == null) f = dir.createFile("application/octet-stream", name);
                    if (f == null) { call.reject("Could not create the backup file in this folder."); return; }
                    try (OutputStream os = getContext().getContentResolver().openOutputStream(f.getUri(), "wt")) {
                        if (os == null) throw new java.io.IOException("cannot write");
                        os.write(bytes);
                    }
                }
                long len = DocumentFile.fromSingleUri(getContext(), f.getUri()).length();
                if (len != bytes.length) { call.reject("The backup file did not verify (" + len + " of " + bytes.length + " bytes)."); return; }
                // dated backups from older builds: keep the newest {keep} only
                List<String> autos = new ArrayList<>();
                for (DocumentFile x : dir.listFiles()) if (x.isFile() && x.getName() != null && x.getName().matches(pattern)) autos.add(x.getName());
                Collections.sort(autos, Collections.reverseOrder());
                for (int i = keep; i < autos.size(); i++) {
                    DocumentFile old = dir.findFile(autos.get(i));
                    if (old != null) old.delete();
                }
                JSObject o = new JSObject();
                o.put("size", bytes.length);
                o.put("name", f.getName());
                call.resolve(o);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        }, "fl-backup").start();
    }

    @PluginMethod
    public void keepRunning(PluginCall call) {
        Context c = getContext();
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        SharedPreferences.Editor e = FLWatchService.prefs(c).edit().putBoolean("watch", on);
        for (String k : new String[]{"title", "text", "resumeTitle", "resumeText", "chWatch", "chAlert"}) {
            String v = call.getString(k);
            if (v != null) e.putString(k, v);
        }
        e.apply();
        Intent svc = new Intent(c, FLWatchService.class);
        if (on) {
            svc.putExtra("camera", Boolean.TRUE.equals(call.getBoolean("camera", false)));
            try {
                ContextCompat.startForegroundService(c, svc);
            } catch (Exception ex) {
                call.reject(String.valueOf(ex.getMessage()));
                return;
            }
        } else {
            c.stopService(svc);
        }
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context c = getContext();
        JSObject o = new JSObject();
        o.put("notifications", NotificationManagerCompat.from(c).areNotificationsEnabled());
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        o.put("battery", Build.VERSION.SDK_INT < 23 || pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        o.put("reopen", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(c));
        o.put("running", FLWatchService.running);
        o.put("maker", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase());
        o.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(o);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String what = call.getString("what", "app");
        Context c = getContext();
        String pkg = c.getPackageName();
        try {
            if ("notifications".equals(what)) {
                if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
                    requestPermissionForAlias("notifications", call, "notificationsResult");
                    return;
                }
                Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
                getActivity().startActivity(i);
            } else if ("battery".equals(what) && Build.VERSION.SDK_INT >= 23) {
                @SuppressWarnings("BatteryLife")
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + pkg));
                getActivity().startActivity(i);
            } else if ("overlay".equals(what) && Build.VERSION.SDK_INT >= 23) {
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + pkg)));
            } else if ("autostart".equals(what)) {
                if (!openMakerAutostart()) openAppDetails(pkg);
            } else {
                openAppDetails(pkg);
            }
            call.resolve();
        } catch (Exception e) {
            try { openAppDetails(pkg); call.resolve(); } catch (Exception e2) { call.reject(String.valueOf(e2.getMessage())); }
        }
    }

    @PermissionCallback
    private void notificationsResult(PluginCall call) { call.resolve(); }

    private void openAppDetails(String pkg) {
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)));
    }

    /** The "auto-start" / "background" screens phone makers add on top of Android. */
    private boolean openMakerAutostart() {
        String[][] screens = {
                {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},     // Xiaomi, Redmi, POCO
                {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"}, // Oppo, Realme
                {"com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"},
                {"com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"},
                {"com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"},
                {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"}, // Vivo, iQOO
                {"com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"},
                {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"}, // Huawei, Honor
                {"com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
                {"com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity"},                    // Tecno, Infinix, itel
                {"com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"},               // Samsung
                {"com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity"},
        };
        for (String[] s : screens) {
            Intent i = new Intent().setComponent(new ComponentName(s[0], s[1])).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (i.resolveActivity(getContext().getPackageManager()) != null) {
                try { getContext().startActivity(i); return true; } catch (Exception ignored) { /* try the next */ }
            }
        }
        return false;
    }

    /** WhatsApp (https://wa.me/...) and SMS (sms:...) links: the page cannot open them inside the app. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (!(url.startsWith("https://wa.me/") || url.startsWith("sms:") || url.startsWith("tel:"))) { call.reject("bad_url"); return; }
        try {
            // tel: opens the dialer with the number typed in; the app never places a call itself (it has no CALL_PHONE permission)
            Intent i = new Intent(url.startsWith("tel:") ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, android.net.Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("no_app"); }
    }

    @PluginMethod
    public void notify(PluginCall call) {
        Context c = getContext();
        FLWatchService.channels(c);
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) { call.resolve(); return; }
        String id = call.getString("customerId");
        int nid = 5000 + Math.abs((id == null ? "new" : id).hashCode() % 4000);
        Notification n = new NotificationCompat.Builder(c, FLWatchService.CH_ALERT)
                .setSmallIcon(R.drawable.ic_stat_watch)
                .setContentTitle(call.getString("title", "FaceLedger"))
                .setContentText(call.getString("body", ""))
                .setStyle(new NotificationCompat.BigTextStyle().bigText(call.getString("body", "")))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setDefaults(Boolean.TRUE.equals(call.getBoolean("urgent", false)) ? NotificationCompat.DEFAULT_ALL : NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_LIGHTS)
                .setContentIntent(FLWatchService.openApp(c, id == null ? "" : id, nid))
                .build();
        try { NotificationManagerCompat.from(c).notify(nid, n); } catch (SecurityException ignored) { /* permission removed */ }
        call.resolve();
    }

    @PluginMethod
    public void share(PluginCall call) {
        String name = call.getString("name", "faceledger-file");
        String b64 = call.getString("base64");
        String mime = call.getString("mime", "application/octet-stream");
        if (b64 == null) { call.reject("no file"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "share");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
                f.delete();
            String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
            File out = new File(dir, safe);
            try (FileOutputStream os = new FileOutputStream(out)) {
                os.write(Base64.decode(b64, Base64.DEFAULT));
            }
            Context ctx = getContext();
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", out);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_SUBJECT, safe);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, safe);
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            JSObject r = new JSObject();
            r.put("name", safe);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void print(final PluginCall call) {
        final String html = call.getString("html", "");
        final String name = call.getString("name", "FaceLedger");
        getActivity().runOnUiThread(() -> {
            try {
                WebView wv = new WebView(getActivity());
                wv.getSettings().setJavaScriptEnabled(false);
                wv.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                        PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(name);
                        pm.print(name, adapter, new PrintAttributes.Builder().build());
                        call.resolve();
                    }
                });
                printView = wv;
                wv.loadDataWithBaseURL("https://localhost/", html, "text/html", "UTF-8", null);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }
}
