package com.faceledger.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import androidx.lifecycle.Lifecycle;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Fingerprint unlock. A shortcut for the PIN, never a replacement: the page asks for the PIN again
 * whenever this plugin says so.
 *
 * - Android's own BiometricPrompt sheet is used (BIOMETRIC_STRONG); the app draws no sensor icon.
 * - Each user who turns it on gets a key in the Android Keystore that can only be used after a
 *   fingerprint check and that Android destroys when fingerprints on the phone are added or removed.
 *   A destroyed key turns the feature off for that user.
 * - The PIN is required again after 3 failed tries or a system lockout, after the phone restarts,
 *   and 72 hours after the last PIN entry.
 * - Nothing secret is stored: only on/off flags and when the PIN was last entered.
 */
@CapacitorPlugin(name = "FLBio")
public class FLBioPlugin extends Plugin {
    private static final String PREFS = "fl_bio";
    private static final String STORE = "AndroidKeyStore";
    private static final long PIN_MAX_AGE_MS = 72L * 60 * 60 * 1000;
    private static final int MAX_FAILS = 3;
    private static volatile boolean showing;

    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private static String alias(String uid) { return "fl.bio." + uid; }

    private static String uid(PluginCall call) {
        String u = call.getString("userId", "");
        return u == null ? "" : u.replaceAll("[^A-Za-z0-9_-]", "");
    }

    /** A fingerprint (class 3 biometric) sensor with at least one fingerprint saved. */
    private boolean supported() {
        if (Build.VERSION.SDK_INT < 23) return false;
        try {
            return BiometricManager.from(getContext()).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        } catch (Exception e) { return false; }
    }

    private int bootCount() {
        if (Build.VERSION.SDK_INT < 24) return -1;
        try { return Settings.Global.getInt(getContext().getContentResolver(), Settings.Global.BOOT_COUNT); } catch (Exception e) { return -1; }
    }

    private boolean hasKey(String uid) {
        try { KeyStore ks = KeyStore.getInstance(STORE); ks.load(null); return ks.containsAlias(alias(uid)); } catch (Exception e) { return false; }
    }

    private void deleteKey(String uid) {
        try { KeyStore ks = KeyStore.getInstance(STORE); ks.load(null); ks.deleteEntry(alias(uid)); } catch (Exception ignored) { /* nothing to delete */ }
    }

    /** A signature object waiting for a fingerprint. Throws KeyPermanentlyInvalidatedException when fingerprints changed. */
    private Signature signer(String uid) throws Exception {
        KeyStore ks = KeyStore.getInstance(STORE);
        ks.load(null);
        PrivateKey key = (PrivateKey) ks.getKey(alias(uid), null);
        if (key == null) throw new KeyPermanentlyInvalidatedException("no key");
        Signature s = Signature.getInstance("SHA256withECDSA");
        s.initSign(key);
        return s;
    }

    private void makeKey(String uid) throws Exception {
        deleteKey(uid);
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(alias(uid), KeyProperties.PURPOSE_SIGN)
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= 24) b.setInvalidatedByBiometricEnrollment(true);
        if (Build.VERSION.SDK_INT >= 30) b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        else b.setUserAuthenticationValidityDurationSeconds(-1);
        KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE);
        g.initialize(b.build());
        g.generateKeyPair();
    }

    private void turnOff(String uid, boolean changed) {
        deleteKey(uid);
        SharedPreferences.Editor e = prefs().edit().remove(uid + ".on").remove(uid + ".fail");
        if (changed) e.putBoolean(uid + ".changed", true);
        e.apply();
    }

    /** On for this user, with a key that still works? Turns the feature off if fingerprints changed. */
    private boolean enabled(String uid) {
        if (!prefs().getBoolean(uid + ".on", false)) return false;
        if (!hasKey(uid)) { turnOff(uid, true); return false; }
        try { signer(uid); return true; }
        catch (KeyPermanentlyInvalidatedException e) { turnOff(uid, true); return false; }
        catch (Exception e) { return true; } // cannot tell right now (e.g. keystore busy): the prompt will decide
    }

    /** Why the PIN is needed before a fingerprint is accepted again, or null. */
    private String pinReason(String uid) {
        SharedPreferences p = prefs();
        if (p.getBoolean(uid + ".fail", false)) return "failed";
        long el = p.getLong(uid + ".el", -1);
        if (el < 0) return "restart";
        int boot = bootCount(), was = p.getInt(uid + ".boot", -1);
        long now = SystemClock.elapsedRealtime();
        if (boot >= 0 ? boot != was : now < el) return "restart";
        if (now < el) return "restart";
        if (now - el > PIN_MAX_AGE_MS) return "time";
        return null;
    }

    @PluginMethod
    public void status(PluginCall call) {
        String u = uid(call);
        JSObject r = new JSObject();
        boolean sup = supported();
        boolean on = sup && !u.isEmpty() && enabled(u);
        String why = on ? pinReason(u) : null;
        r.put("supported", sup);
        r.put("enabled", on);
        r.put("needPin", why != null);
        r.put("reason", why == null ? "" : why);
        r.put("changed", prefs().getBoolean(u + ".changed", false));
        r.put("ask", prefs().getBoolean(u + ".ask", false));
        call.resolve(r);
    }

    /** The user typed the right PIN: fingerprint may be used again (until a restart, 72 hours, or 3 failures). */
    @PluginMethod
    public void pinEntered(PluginCall call) {
        String u = uid(call);
        if (!u.isEmpty()) {
            prefs().edit().putLong(u + ".el", SystemClock.elapsedRealtime()).putInt(u + ".boot", bootCount())
                    .remove(u + ".fail").remove(u + ".changed").apply();
        }
        call.resolve();
    }

    @PluginMethod
    public void setAsk(PluginCall call) {
        String u = uid(call);
        if (!u.isEmpty()) prefs().edit().putBoolean(u + ".ask", Boolean.TRUE.equals(call.getBoolean("on", false))).apply();
        call.resolve();
    }

    @PluginMethod
    public void disable(PluginCall call) {
        String u = uid(call);
        boolean was = !u.isEmpty() && prefs().getBoolean(u + ".on", false);
        if (!u.isEmpty()) { turnOff(u, false); prefs().edit().remove(u + ".changed").apply(); }
        JSObject r = new JSObject();
        r.put("wasEnabled", was);
        call.resolve(r);
    }

    /** Turn fingerprint off for everyone on this phone except the listed users (the owners). */
    @PluginMethod
    public void disableOthers(PluginCall call) {
        Set<String> keep = new HashSet<>();
        JSArray arr = call.getArray("keep");
        try { if (arr != null) for (Object o : arr.toList()) keep.add(String.valueOf(o)); } catch (Exception ignored) { /* keep nobody */ }
        List<String> off = new ArrayList<>();
        for (Map.Entry<String, ?> e : prefs().getAll().entrySet()) {
            String k = e.getKey();
            if (k.endsWith(".on") && Boolean.TRUE.equals(e.getValue())) {
                String u = k.substring(0, k.length() - 3);
                if (!keep.contains(u)) off.add(u);
            }
        }
        JSArray out = new JSArray();
        for (String u : off) { turnOff(u, false); out.put(u); }
        JSObject r = new JSObject();
        r.put("disabled", out);
        call.resolve(r);
    }

    /** Turn fingerprint on for this user (the page has just checked their PIN): one fingerprint check confirms it. */
    @PluginMethod
    public void enable(PluginCall call) {
        String u = uid(call);
        if (u.isEmpty() || !supported()) { done(call, "unavailable"); return; }
        try { makeKey(u); } catch (Exception e) { deleteKey(u); done(call, "unavailable"); return; }
        show(call, u, true);
    }

    /** Ask for a fingerprint to unlock (or to confirm an action). Refuses when the PIN is required. */
    @PluginMethod
    public void prompt(PluginCall call) {
        String u = uid(call);
        if (u.isEmpty() || !supported()) { done(call, "unavailable"); return; }
        if (!prefs().getBoolean(u + ".on", false)) { done(call, "off"); return; }
        if (!enabled(u)) { done(call, "invalidated"); return; }
        String why = pinReason(u);
        if (why != null) { JSObject r = new JSObject(); r.put("result", "pin"); r.put("reason", why); call.resolve(r); return; }
        show(call, u, false);
    }

    private static void done(PluginCall call, String result) {
        JSObject r = new JSObject();
        r.put("result", result);
        call.resolve(r);
    }

    private void show(final PluginCall call, final String u, final boolean enabling) {
        final FragmentActivity act = (FragmentActivity) getActivity();
        if (act == null) { if (enabling) deleteKey(u); done(call, "unavailable"); return; }
        act.runOnUiThread(() -> {
            // never over another app or while the app is in the background
            if (showing || !act.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
                if (enabling) deleteKey(u);
                done(call, showing ? "busy" : "background");
                return;
            }
            final Signature sig;
            try { sig = signer(u); }
            catch (KeyPermanentlyInvalidatedException e) { turnOff(u, !enabling); done(call, enabling ? "unavailable" : "invalidated"); return; }
            catch (Exception e) { if (enabling) deleteKey(u); done(call, "unavailable"); return; }

            final boolean[] over = { false };
            final int[] fails = { 0 };
            final BiometricPrompt[] holder = new BiometricPrompt[1];
            holder[0] = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
                private void finish(String result) {
                    if (over[0]) return;
                    over[0] = true; showing = false;
                    if (enabling && !"ok".equals(result)) deleteKey(u);
                    done(call, result);
                }
                @Override public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult res) {
                    try {
                        // the key only signs after a real fingerprint match: this is the proof
                        Signature s = res.getCryptoObject() != null ? res.getCryptoObject().getSignature() : null;
                        if (s == null) { finish("cancel"); return; }
                        s.update(UUID.randomUUID().toString().getBytes(StandardCharsets.UTF_8));
                        s.sign();
                        SharedPreferences.Editor e = prefs().edit().remove(u + ".fail").remove(u + ".changed");
                        if (enabling) e.putBoolean(u + ".on", true);
                        e.apply();
                        finish("ok");
                    } catch (Exception e) { finish("cancel"); }
                }
                @Override public void onAuthenticationFailed() {
                    fails[0]++;
                    if (fails[0] >= MAX_FAILS && !over[0]) {
                        if (!enabling) prefs().edit().putBoolean(u + ".fail", true).apply();
                        finish("failed3");
                        try { holder[0].cancelAuthentication(); } catch (Exception ignored) { /* already closing */ }
                    }
                }
                @Override public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                    switch (code) {
                        case BiometricPrompt.ERROR_NEGATIVE_BUTTON: finish("usePin"); break;
                        case BiometricPrompt.ERROR_LOCKOUT:
                        case BiometricPrompt.ERROR_LOCKOUT_PERMANENT:
                            if (!enabling) prefs().edit().putBoolean(u + ".fail", true).apply();
                            finish("lockout"); break;
                        case BiometricPrompt.ERROR_NO_BIOMETRICS:
                        case BiometricPrompt.ERROR_HW_NOT_PRESENT:
                        case BiometricPrompt.ERROR_HW_UNAVAILABLE: finish("unavailable"); break;
                        default: finish("cancel"); // closed by the user or by the system
                    }
                }
            });
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(call.getString("title", "Unlock FaceLedger"))
                    .setSubtitle(call.getString("subtitle", ""))
                    .setNegativeButtonText(call.getString("negative", "Use PIN"))
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setConfirmationRequired(false)
                    .build();
            try {
                showing = true;
                holder[0].authenticate(info, new BiometricPrompt.CryptoObject(sig));
            } catch (Exception e) {
                showing = false; over[0] = true;
                if (enabling) deleteKey(u);
                done(call, "unavailable");
            }
        });
    }
}
