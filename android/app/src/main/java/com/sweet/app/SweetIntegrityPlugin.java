package com.sweet.app;

import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Debug;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Rooted / modified phone checks (encryption Phase 3, step 3e-d-1).
 *
 * Sweet's OWN checks only: no Google, no network (the Frida port check talks to
 * 127.0.0.1 on this phone and nothing else). Returns a list of finding kinds;
 * the app turns them into plain words (src/lib/native/integrity.ts).
 *
 * Kinds:
 *   su                  a "su" (root) program exists
 *   root_app            a root manager is installed (Magisk, KernelSU, APatch, SuperSU…)
 *   hooking             a hooking tool is active or installed (Frida, Xposed, LSPosed…)
 *   debugger            a debugger is attached to Sweet right now
 *   test_keys           the system is signed with public test keys (a custom / modified build)
 *   debuggable_system   the whole system is in debug mode (ro.debuggable=1)
 *   bootloader_unlocked the bootloader is unlocked (the system can't prove it's untouched)
 *
 * Sweet's OWN debug build is NOT a finding (it's checked on the system, never on
 * Sweet's own "debuggable" flag), and neither are USB debugging / Developer options.
 *
 * Honest limit: a skilled user can hide all of these. This catches most cases, not all.
 */
@CapacitorPlugin(name = "SweetIntegrity")
public class SweetIntegrityPlugin extends Plugin {

    private static final String[] SU_PATHS = {
            "/system/bin/su", "/system/xbin/su", "/sbin/su", "/system/sbin/su", "/vendor/bin/su",
            "/su/bin/su", "/data/local/su", "/data/local/bin/su", "/data/local/xbin/su",
            "/system/bin/.ext/su", "/system/usr/we-need-root/su", "/cache/su", "/data/su", "/dev/su",
            "/system/app/Superuser.apk", "/system/app/SuperSU.apk",
    };

    private static final String[] ROOT_FILES = {
            "/sbin/.magisk", "/cache/.disable_magisk", "/dev/.magisk.unblock", "/data/adb/magisk",
            "/data/adb/ksu", "/data/adb/ap",
    };

    /** Must match the <queries> list in AndroidManifest.xml (Android 11+ hides other apps otherwise). */
    private static final String[] ROOT_PACKAGES = {
            "com.topjohnwu.magisk", "io.github.vvb2060.magisk", "io.github.huskydg.magisk",
            "me.weishu.kernelsu", "me.bmax.apatch", "eu.chainfire.supersu",
            "com.koushikdutta.superuser", "com.noshufou.android.su", "com.thirdparty.superuser",
            "com.kingroot.kinguser", "com.kingo.root",
    };

    private static final String[] HOOK_PACKAGES = {
            "de.robv.android.xposed.installer", "org.lsposed.manager", "org.meowcat.edxposed.manager",
            "com.saurik.substrate",
    };

    private static final String[] HOOK_CLASSES = {
            "de.robv.android.xposed.XposedBridge", "de.robv.android.xposed.XC_MethodHook",
    };

    @PluginMethod
    public void check(PluginCall call) {
        // Plugin calls run on Capacitor's background thread, so the file and
        // socket checks never block the screen.
        Set<String> found = new LinkedHashSet<>();
        try {
            if (anyFileExists(SU_PATHS)) found.add("su");
            if (anyFileExists(ROOT_FILES) || anyPackageInstalled(ROOT_PACKAGES)) found.add("root_app");
            if (hookingFound()) found.add("hooking");
            if (Debug.isDebuggerConnected() || Debug.waitingForDebugger()) found.add("debugger");
            String tags = Build.TAGS;
            if (tags != null && tags.contains("test-keys")) found.add("test_keys");
            if ("1".equals(prop("ro.debuggable"))) found.add("debuggable_system");
            if (bootloaderUnlocked()) found.add("bootloader_unlocked");
        } catch (Throwable t) {
            // A check that crashes is simply skipped; never stop the app for it.
        }
        JSObject ret = new JSObject();
        JSArray kinds = new JSArray();
        for (String k : found) kinds.put(k);
        ret.put("kinds", kinds);
        call.resolve(ret);
    }

    // ------------------------------------------------- hardware attestation (3e-d-2)

    /**
     * Makes a throw-away key inside the phone's chip with the server's one-time
     * challenge, and returns the chip's certificate chain about it (leaf first,
     * standard base64 DER). The sweet-id server checks the chain; the phone
     * contacts nobody. The key is deleted right after.
     */
    @PluginMethod
    public void attest(PluginCall call) {
        String ch = call.getString("challenge");
        byte[] challenge;
        try {
            challenge = ch == null ? null : Base64.decode(ch, Base64.NO_WRAP);
        } catch (IllegalArgumentException e) {
            challenge = null;
        }
        if (challenge == null || challenge.length < 16 || challenge.length > 128) {
            call.reject("bad challenge", "BAD_INPUT");
            return;
        }
        String alias = "sweet.attest." + System.nanoTime();
        KeyStore ks = null;
        try {
            KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
            kpg.initialize(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setAttestationChallenge(challenge)
                    .build());
            kpg.generateKeyPair();
            ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            Certificate[] chain = ks.getCertificateChain(alias);
            JSArray out = new JSArray();
            if (chain != null) for (Certificate c : chain) out.put(Base64.encodeToString(c.getEncoded(), Base64.NO_WRAP));
            JSObject ret = new JSObject();
            ret.put("chain", out);
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("attestation failed", "ATTEST_FAILED");
        } finally {
            try {
                if (ks == null) {
                    ks = KeyStore.getInstance("AndroidKeyStore");
                    ks.load(null);
                }
                ks.deleteEntry(alias);
            } catch (Throwable ignored) {
                // nothing to clean up
            }
        }
    }

    // ------------------------------------------------------------------ checks

    private static boolean anyFileExists(String[] paths) {
        for (String p : paths) {
            try {
                if (new File(p).exists()) return true;
            } catch (Throwable ignored) {
                // no permission to look = not found
            }
        }
        return false;
    }

    private boolean anyPackageInstalled(String[] names) {
        PackageManager pm = getContext().getPackageManager();
        for (String n : names) {
            try {
                pm.getPackageInfo(n, 0);
                return true;
            } catch (PackageManager.NameNotFoundException ignored) {
                // not installed (or hidden from Sweet)
            } catch (Throwable ignored) {
                // keep checking the rest
            }
        }
        return false;
    }

    private boolean hookingFound() {
        if (anyPackageInstalled(HOOK_PACKAGES)) return true;
        for (String c : HOOK_CLASSES) {
            try {
                Class.forName(c, false, getClass().getClassLoader());
                return true; // Xposed / LSPosed is loaded INTO Sweet
            } catch (Throwable ignored) {
                // not loaded
            }
        }
        if (mapsMention("frida", "gum-js", "linjector", "xposed", "lspd", "substrate")) return true;
        return fridaPortOpen();
    }

    /** Looks at the libraries loaded into Sweet's own process. */
    private static boolean mapsMention(String... words) {
        try (BufferedReader r = new BufferedReader(new FileReader("/proc/self/maps"))) {
            String line;
            while ((line = r.readLine()) != null) {
                String l = line.toLowerCase(Locale.ROOT);
                for (String w : words) if (l.contains(w)) return true;
            }
        } catch (Throwable ignored) {
            // unreadable = not found
        }
        return false;
    }

    /** Frida's default port on THIS phone (127.0.0.1). Nothing leaves the phone. */
    private static boolean fridaPortOpen() {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress("127.0.0.1", 27042), 150);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static boolean bootloaderUnlocked() {
        String state = prop("ro.boot.verifiedbootstate");
        if ("orange".equalsIgnoreCase(state)) return true;
        if ("0".equals(prop("ro.boot.flash.locked"))) return true;
        return "unlocked".equalsIgnoreCase(prop("ro.boot.vbmeta.device_state"));
    }

    /** Reads a system property ("" when unknown). */
    private static String prop(String name) {
        try {
            Class<?> sp = Class.forName("android.os.SystemProperties");
            Object v = sp.getMethod("get", String.class).invoke(null, name);
            if (v instanceof String && !((String) v).isEmpty()) return ((String) v).trim();
        } catch (Throwable ignored) {
            // fall back to getprop below
        }
        Process p = null;
        try {
            p = new ProcessBuilder("getprop", name).redirectErrorStream(true).start();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                String line = r.readLine();
                return line == null ? "" : line.trim();
            }
        } catch (Throwable ignored) {
            return "";
        } finally {
            if (p != null) p.destroy();
        }
    }
}
