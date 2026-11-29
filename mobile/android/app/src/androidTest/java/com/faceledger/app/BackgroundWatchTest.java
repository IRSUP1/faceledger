package com.faceledger.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.accessibilityservice.AccessibilityService;
import android.app.Instrumentation;
import android.app.NotificationManager;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.FileInputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The real app on an Android emulator: a Wi-Fi camera (RTSP, simulated on the CI runner at
 * 10.0.2.2:8554/face, streaming a face video) is watched while the app is
 *   1. on screen, 2. in the background (home screen), 3. in the background with the screen off.
 * Recognition must keep running in 2 and 3, the watch service must be on, and a "new face"
 * notification must be posted while the app is in the background.
 */
@RunWith(AndroidJUnit4.class)
public class BackgroundWatchTest {
    private static final String TAG = "FLTest";
    private final Instrumentation inst = InstrumentationRegistry.getInstrumentation();
    private WebView web;

    private String js(String code) throws Exception {
        final AtomicReference<String> out = new AtomicReference<>();
        final CountDownLatch done = new CountDownLatch(1);
        inst.runOnMainSync(() -> web.evaluateJavascript(code, (r) -> { out.set(r); done.countDown(); }));
        // the emulator has no real GPU: one face check can keep the page busy for a long time
        if (!done.await(240, TimeUnit.SECONDS)) throw new AssertionError("page did not answer: " + code);
        return out.get();
    }

    private boolean jsTrue(String expr) throws Exception { return "true".equals(js("!!(" + expr + ")")); }

    private void waitFor(String expr, long seconds, String what) throws Exception {
        long end = SystemClock.elapsedRealtime() + seconds * 1000, nextLog = 0;
        while (SystemClock.elapsedRealtime() < end) {
            if (SystemClock.elapsedRealtime() > nextLog) {
                nextLog = SystemClock.elapsedRealtime() + 15000;
                try { Log.i(TAG, "waiting for " + what + " · " + js("JSON.stringify({hidden:document.hidden,stats:window.__fl&&window.__fl.vision&&window.__fl.vision.stats,backend:window.__fl&&window.__fl.vision&&window.__fl.vision.backend})")); }
                catch (Throwable busy) { Log.i(TAG, "waiting for " + what + " · page busy"); }
            }
            try { if (jsTrue(expr)) return; } catch (Throwable busy) { Log.i(TAG, "page busy: " + busy.getMessage()); }
            SystemClock.sleep(1000);
        }
        throw new AssertionError("timed out: " + what);
    }

    private JSONObject stats() throws Exception {
        String r = js("JSON.stringify(window.__fl && window.__fl.vision ? window.__fl.vision.stats : {})");
        return new JSONObject(new JSONObject("{\"v\":" + r + "}").getString("v"));
    }

    private void shell(String cmd) throws Exception {
        ParcelFileDescriptor pfd = inst.getUiAutomation().executeShellCommand(cmd);
        try (FileInputStream in = new FileInputStream(pfd.getFileDescriptor())) {
            byte[] b = new byte[4096];
            //noinspection StatementWithEmptyBody
            while (in.read(b) > 0) { }
        }
    }

    private boolean newFaceNotification() {
        NotificationManager nm = inst.getTargetContext().getSystemService(NotificationManager.class);
        for (StatusBarNotification n : nm.getActiveNotifications()) {
            if (FLWatchService.CH_ALERT.equals(n.getNotification().getChannelId())) return true;
        }
        return false;
    }

    @Test
    public void keepsWatchingInBackgroundAndWithScreenOff() throws Exception {
        String camera = InstrumentationRegistry.getArguments().getString("faceRtsp", "rtsp://shop:L2AB34@10.0.2.2:8554/face");
        String pkg = inst.getTargetContext().getPackageName();
        inst.getUiAutomation().grantRuntimePermission(pkg, Manifest.permission.CAMERA);
        // the owner allows notifications (the app asks for this the first time it starts watching)
        if (android.os.Build.VERSION.SDK_INT >= 33) inst.getUiAutomation().grantRuntimePermission(pkg, Manifest.permission.POST_NOTIFICATIONS);
        shell("input keyevent KEYCODE_WAKEUP");
        shell("wm dismiss-keyguard");

        long t0 = SystemClock.elapsedRealtime();
        ActivityScenario<MainActivity> sc = ActivityScenario.launch(MainActivity.class);
        sc.onActivity((a) -> web = a.getBridge().getWebView());
        try {
            run(camera, t0);
        } finally {
            // always leave the emulator clean, so a failure cannot keep the test run waiting
            shell("input keyevent KEYCODE_WAKEUP");
            inst.getTargetContext().stopService(new android.content.Intent(inst.getTargetContext(), FLWatchService.class));
            sc.close();
        }
    }

    private void run(String camera, long t0) throws Exception {

        // first start: create the owner straight through the app's own API
        waitFor("window.fl && document.querySelector('#setupForm')", 120, "first-run screen");
        Log.i(TAG, "STARTUP first screen in " + (SystemClock.elapsedRealtime() - t0) + " ms");
        // the app checks GitHub for updates and sends stats a few seconds after launch; on the emulator
        // that would pop a dialog over the camera tiles mid-test. Mark both as just done so they stay quiet.
        js("try{localStorage.setItem('fl.updateCheck',String(Date.now()+1e11));localStorage.setItem('fl.statsSent',String(Date.now()));localStorage.setItem('fl.statsNoticed','1')}catch(e){}");
        js("window.fl.call('local.set',{lang:'en'}).then(()=>window.fl.call('auth.setupOwner',{name:'Owner',pin:'1234'}))");
        waitFor("document.querySelector('#camGrid')", 60, "counter screen");

        // a Wi-Fi camera pointed at the simulated counter
        js("window.fl.call('local.set',{cameras:[{id:'w1',name:'Counter',kind:'stream',preset:'custom',url:'" + camera + "',fps:4,enabled:true}],"
                + "recognition:{threshold:0.5,margin:0.04,mode:'fast',intervalMs:300,visitGapMin:10,sound:false,minFace:40}})");
        long tv = SystemClock.elapsedRealtime();
        waitFor("window.__fl.vision && window.__fl.vision.ready", 240, "face models loaded");
        Log.i(TAG, "STARTUP face models ready in " + (SystemClock.elapsedRealtime() - tv) + " ms, engine " + js("window.__fl.vision.backend"));
        assertTrue("the phone's own face engine is used: " + js("window.__fl.vision.backend"), js("window.__fl.vision.backend").contains("YuNet"));
        long tf = SystemClock.elapsedRealtime();
        waitFor("window.__fl.vision.stats.faces > 0", 300, "a face seen on screen");
        Log.i(TAG, "FIRST FACE seen " + (SystemClock.elapsedRealtime() - tf) + " ms after the models were ready; engine "
                + js("window.__fl.vision.backend") + ", one check " + js("window.__fl.vision.stats.lastMs") + " ms");
        assertTrue("watch service running", FLWatchService.running);

        // smooth picture on screen: pictures shown per second, and the longest time the page was blocked
        js("(function(){var v=[...window.__fl.vision.views.values()][0];window.__sm={cs0:window.__fl.vision.stats.checkMsSum||0,cc0:window.__fl.vision.stats.checkCount||0,lt:[],tr0:(window.__flTrace||[]).length,s0:v.shown||0,r0:v.received||0,d0:window.__fl.vision.stats.detections,longest:0,t0:Date.now()};"
                + "try{new PerformanceObserver(function(l){l.getEntries().forEach(function(e){window.__sm.longest=Math.max(window.__sm.longest,e.duration);if(e.duration>300)window.__sm.lt.push([Math.round(e.startTime),Math.round(e.duration)])})}).observe({type:'longtask'})}catch(e){}})()");
        SystemClock.sleep(15_000);
        JSONObject sm = new JSONObject(new JSONObject("{\"v\":" + js("(function(){var v=[...window.__fl.vision.views.values()][0];var s=window.__sm;var sec=(Date.now()-s.t0)/1000;"
                + "return JSON.stringify({fps:((v.shown||0)-s.s0)/sec,arrived:((v.received||0)-s.r0)/sec,checks:(window.__fl.vision.stats.detections-s.d0)/sec,longest:Math.round(s.longest),engine:window.__fl.vision.backend,checkMs:Math.round(((window.__fl.vision.stats.checkMsSum||0)-s.cs0)/Math.max(1,(window.__fl.vision.stats.checkCount||0)-s.cc0)),engineMs:window.__fl.vision.stats.engineMs})})()") + "}").getString("v"));
        Log.i(TAG, "SMOOTH on screen: " + sm);
        // both face engines on the same picture, on this device: average time of one face check
        js("(async()=>{const v=window.__fl.vision,view=[...v.views.values()][0],c=view.display;const avg=(a)=>Math.round(a.slice(1).reduce((x,y)=>x+y,0)/(a.length-1));"
                + "const n=[];for(let i=0;i<6;i++){const t=performance.now();await v.engine.camera(view.cam.id,view.nseq,{nativeWidth:640},null);n.push(performance.now()-t)}"
                + "const w=await v.classic(true);const r=[];for(let i=0;i<6;i++){const t=performance.now();await w.detect(c,{inputSize:416,scoreThreshold:0.4});r.push(performance.now()-t)}"
                + "window.__cmp={phone:avg(n),classic:avg(r)}})().catch(e=>{window.__cmp={error:String(e)}})");
        waitFor("window.__cmp", 180, "engine comparison");
        Log.i(TAG, "ENGINES on this device (one face check, same picture): " + js("JSON.stringify(window.__cmp)"));
        // the camera's own video is shown by the app over its tile, at the camera's full rate
        final int[] views = new int[1];
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> views[0] = VideoLayer.shown());
        long d0 = VideoLayer.drawn("w1");
        SystemClock.sleep(3000);
        long d1 = VideoLayer.drawn("w1");
        Log.i(TAG, "NATIVE VIDEO: " + views[0] + " view(s) shown, " + ((d1 - d0) / 3.0) + " pictures a second drawn on screen");
        assertEquals("the camera's video view is shown over its tile", 1, views[0]);
        assertTrue("the video view is drawn: " + (d1 - d0), d1 - d0 >= 10);
        // what was running during the long freezes (for diagnosis)
        Log.i(TAG, "LONG TASKS: " + js("JSON.stringify(window.__sm.lt)") + " TRACE: " + js("JSON.stringify((window.__flTrace||[]).slice(window.__sm.tr0))"));
        // how many pictures the phone makes depends on its hardware (the emulator decodes and draws in
        // software, far slower than a phone); what must hold everywhere: the page shows what arrives
        assertTrue("page shows the pictures that arrive: " + sm, sm.getDouble("fps") >= 0.9 * sm.getDouble("arrived") && sm.getDouble("fps") > 1);
        // recognition itself never blocks the page: every timed step of it (decoding pictures, drawing,
        // recognising, saving) stays short. The emulator sometimes pauses the whole page by itself for
        // up to ~1 s (seen with and without recognition), so any pause only has to stay under 1.5 s.
        org.json.JSONArray tr = new org.json.JSONArray(new JSONObject("{\"v\":" + js("JSON.stringify((window.__flTrace||[]).slice(window.__sm.tr0))") + "}").getString("v"));
        int slowest = 0; String slowName = "";
        for (int i = 0; i < tr.length(); i++) { int d = tr.getJSONArray(i).getInt(2); if (d > slowest) { slowest = d; slowName = tr.getJSONArray(i).getString(0); } }
        assertTrue("no step of recognition blocks the page for a whole face check: " + slowName + " " + slowest + " ms", slowest < 700);
        assertTrue("the page is never frozen for long: " + sm, sm.getInt("longest") < 1500);

        // 2. home screen: the app is in the background
        inst.getUiAutomation().performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME);
        waitFor("document.hidden", 30, "page hidden after going home");
        JSONObject a = stats();
        SystemClock.sleep(90_000);
        JSONObject b = stats();
        int bgDet = b.getInt("background") - a.optInt("background", 0);
        Log.i(TAG, "BACKGROUND detections in 90 s: " + bgDet + " (faces " + (b.getInt("faces") - a.getInt("faces")) + ")");
        assertTrue("recognition kept running in the background (" + bgDet + " in 90 s)", bgDet >= 5);
        assertTrue("faces still found in the background", b.getInt("faces") > a.getInt("faces"));
        assertTrue("'new face' notification posted while in the background", newFaceNotification());
        assertTrue("watch service still running", FLWatchService.running);
        // the watchdog asked the hidden page "are you there?" and got an answer; nothing was reopened or reloaded
        int beatsBg = FLWatchService.beats;
        Log.i(TAG, "WATCHDOG beats " + beatsBg + " reloads " + FLWatchService.reloads + " reopens " + FLWatchService.reopens);
        assertTrue("the hidden page answers the watchdog (" + beatsBg + " answers)", beatsBg >= 1);

        // 3. screen off
        shell("input keyevent KEYCODE_SLEEP");
        SystemClock.sleep(3000);
        JSONObject c = stats();
        SystemClock.sleep(90_000);
        JSONObject d = stats();
        int offDet = d.getInt("background") - c.getInt("background");
        Log.i(TAG, "SCREEN OFF detections in 90 s: " + offDet);
        assertTrue("recognition kept running with the screen off (" + offDet + " in 90 s)", offDet >= 5);
        assertTrue("the page keeps answering the watchdog with the screen off (" + FLWatchService.beats + " answers)", FLWatchService.beats > beatsBg);
        assertTrue("a healthy page is never reloaded or reopened by the watchdog (reloads " + FLWatchService.reloads + ", reopens " + FLWatchService.reopens + ")", FLWatchService.reloads == 0 && FLWatchService.reopens == 0);

    }
}
