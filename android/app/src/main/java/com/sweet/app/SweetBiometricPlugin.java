package com.sweet.app;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.security.keystore.StrongBoxUnavailableException;
import android.util.Base64;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Sweet ID's fingerprint keys (encryption Phase 2, step 2a).
 *
 * A key pair is created INSIDE the phone's secure chip (Android Keystore,
 * StrongBox when the phone has one). The private half can never leave the
 * chip, not even to Sweet, and it only signs after a strong biometric
 * (fingerprint / secure face) check. The server sends a random challenge,
 * the chip signs it, the server verifies with the public half: the same
 * proof a passkey gives, without needing a website domain.
 *
 * Also: wrapSecret / unwrapSecret keep the account master key on this phone
 * encrypted by a chip-held AES key (no fingerprint per use: App Lock is the
 * everyday gate, per the owner's "no locks on locks" rule).
 *
 * Called from src/lib/native/biometric.ts.
 */
@CapacitorPlugin(name = "SweetBiometric")
public class SweetBiometricPlugin extends Plugin {

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS_RE = "^sweet\\.[a-z0-9._-]{1,48}$";

    // ---------------------------------------------------------------- status

    @PluginMethod
    public void status(PluginCall call) {
        BiometricManager bm = BiometricManager.from(getContext());
        JSObject ret = new JSObject();
        ret.put("strong", describe(bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)));
        boolean screenLock = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                && bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS;
        ret.put("screenLockKeys", screenLock);
        ret.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    private static String describe(int code) {
        switch (code) {
            case BiometricManager.BIOMETRIC_SUCCESS: return "available";
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED: return "none_enrolled";
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE: return "no_hardware";
            case BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE: return "unavailable";
            case BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED: return "security_update";
            default: return "unknown";
        }
    }

    // ------------------------------------------------------- signing keys

    @PluginMethod
    public void createSigningKey(PluginCall call) {
        String alias = call.getString("alias", "");
        if (!alias.matches(ALIAS_RE)) { call.reject("Bad alias", "BAD_INPUT"); return; }
        boolean allowScreenLock = Boolean.TRUE.equals(call.getBoolean("allowScreenLock", false));
        boolean invalidateOnNew = Boolean.TRUE.equals(call.getBoolean("invalidateOnNewBiometric", true));
        if (allowScreenLock && Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            call.reject("Screen-lock keys need Android 11+", "UNSUPPORTED");
            return;
        }
        try {
            deleteEntry(alias); // never keep an old key under the same name
            KeyPair kp;
            try {
                kp = generate(alias, allowScreenLock, invalidateOnNew, Build.VERSION.SDK_INT >= Build.VERSION_CODES.P);
            } catch (Exception e) {
                if (!isStrongBoxError(e)) throw e;
                kp = generate(alias, allowScreenLock, invalidateOnNew, false);
            }
            JSObject ret = new JSObject();
            ret.put("publicKey", b64(kp.getPublic().getEncoded())); // SPKI DER, EC P-256
            ret.put("security", securityLevel(kp.getPrivate()));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not create key", "KEY_ERROR");
        }
    }

    private static boolean isStrongBoxError(Exception e) {
        Throwable t = e;
        while (t != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && t instanceof StrongBoxUnavailableException) return true;
            t = t.getCause();
        }
        return false;
    }

    private KeyPair generate(String alias, boolean allowScreenLock, boolean invalidateOnNew, boolean strongBox) throws Exception {
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int types = KeyProperties.AUTH_BIOMETRIC_STRONG;
            if (allowScreenLock) types |= KeyProperties.AUTH_DEVICE_CREDENTIAL;
            b.setUserAuthenticationParameters(0, types); // 0 = check on EVERY use
        } else {
            b.setUserAuthenticationValidityDurationSeconds(-1); // biometric on every use
        }
        // Adding a new fingerprint to the phone (e.g. a family member's) kills
        // the key, so a new finger can never silently gain access.
        b.setInvalidatedByBiometricEnrollment(invalidateOnNew);
        if (strongBox) b.setIsStrongBoxBacked(true);
        KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE);
        kpg.initialize(b.build());
        return kpg.generateKeyPair();
    }

    private static String securityLevel(PrivateKey key) {
        try {
            KeyFactory f = KeyFactory.getInstance(key.getAlgorithm(), KEYSTORE);
            KeyInfo info = f.getKeySpec(key, KeyInfo.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                int lvl = info.getSecurityLevel();
                if (lvl == KeyProperties.SECURITY_LEVEL_STRONGBOX) return "strongbox";
                if (lvl == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT) return "tee";
                if (lvl == KeyProperties.SECURITY_LEVEL_SOFTWARE) return "software";
                return "unknown";
            }
            //noinspection deprecation
            return info.isInsideSecureHardware() ? "tee" : "software";
        } catch (Exception e) {
            return "unknown";
        }
    }

    private static boolean keyAllowsScreenLock(PrivateKey key) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false;
        try {
            KeyFactory f = KeyFactory.getInstance(key.getAlgorithm(), KEYSTORE);
            KeyInfo info = f.getKeySpec(key, KeyInfo.class);
            return (info.getUserAuthenticationType() & KeyProperties.AUTH_DEVICE_CREDENTIAL) != 0;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void sign(PluginCall call) {
        String alias = call.getString("alias", "");
        if (!alias.matches(ALIAS_RE)) { call.reject("Bad alias", "BAD_INPUT"); return; }
        final byte[] challenge;
        try {
            challenge = Base64.decode(call.getString("challenge", ""), Base64.NO_WRAP);
        } catch (IllegalArgumentException e) {
            call.reject("Bad challenge", "BAD_INPUT");
            return;
        }
        if (challenge.length < 16 || challenge.length > 1024) { call.reject("Bad challenge", "BAD_INPUT"); return; }

        final Signature sig;
        final boolean screenLock;
        try {
            KeyStore ks = KeyStore.getInstance(KEYSTORE);
            ks.load(null);
            PrivateKey pk = (PrivateKey) ks.getKey(alias, null);
            if (pk == null) { call.reject("No key", "NO_KEY"); return; }
            screenLock = keyAllowsScreenLock(pk);
            sig = Signature.getInstance("SHA256withECDSA");
            sig.initSign(pk);
        } catch (KeyPermanentlyInvalidatedException e) {
            // A fingerprint was added/removed: this key is dead forever.
            call.reject("Key invalidated", "KEY_INVALIDATED");
            return;
        } catch (Exception e) {
            call.reject("Could not use key", "KEY_ERROR");
            return;
        }

        String title = call.getString("title", "Confirm it's you");
        String subtitle = call.getString("subtitle", null);
        String cancel = call.getString("cancelText", "Cancel");

        getActivity().runOnUiThread(() -> {
            BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder().setTitle(title);
            if (subtitle != null) info.setSubtitle(subtitle);
            if (screenLock) {
                info.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG
                        | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
            } else {
                info.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG);
                info.setNegativeButtonText(cancel);
            }
            BiometricPrompt prompt = new BiometricPrompt((FragmentActivity) getActivity(),
                    ContextCompat.getMainExecutor(getContext()),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            try {
                                BiometricPrompt.CryptoObject co = result.getCryptoObject();
                                Signature s = co != null ? co.getSignature() : null;
                                if (s == null) { call.reject("No signature", "KEY_ERROR"); return; }
                                s.update(challenge);
                                JSObject ret = new JSObject();
                                ret.put("signature", b64(s.sign())); // DER-encoded ECDSA
                                call.resolve(ret);
                            } catch (Exception e) {
                                call.reject("Signing failed", "KEY_ERROR");
                            }
                        }

                        @Override
                        public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                            call.reject(msg.toString(), errorCode(code));
                        }
                        // onAuthenticationFailed = one wrong finger; the prompt stays open.
                    });
            prompt.authenticate(info.build(), new BiometricPrompt.CryptoObject(sig));
        });
    }

    private static String errorCode(int code) {
        switch (code) {
            case BiometricPrompt.ERROR_USER_CANCELED:
            case BiometricPrompt.ERROR_NEGATIVE_BUTTON:
            case BiometricPrompt.ERROR_CANCELED:
                return "CANCELLED";
            case BiometricPrompt.ERROR_LOCKOUT:
                return "LOCKOUT";
            case BiometricPrompt.ERROR_LOCKOUT_PERMANENT:
                return "LOCKOUT_PERMANENT";
            case BiometricPrompt.ERROR_NO_BIOMETRICS:
                return "NONE_ENROLLED";
            default:
                return "AUTH_ERROR";
        }
    }

    @PluginMethod
    public void hasKey(PluginCall call) {
        String alias = call.getString("alias", "");
        if (!alias.matches(ALIAS_RE)) { call.reject("Bad alias", "BAD_INPUT"); return; }
        try {
            KeyStore ks = KeyStore.getInstance(KEYSTORE);
            ks.load(null);
            JSObject ret = new JSObject();
            ret.put("exists", ks.containsAlias(alias));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Keystore error", "KEY_ERROR");
        }
    }

    @PluginMethod
    public void deleteKey(PluginCall call) {
        String alias = call.getString("alias", "");
        if (!alias.matches(ALIAS_RE)) { call.reject("Bad alias", "BAD_INPUT"); return; }
        try {
            deleteEntry(alias);
            call.resolve();
        } catch (Exception e) {
            call.reject("Keystore error", "KEY_ERROR");
        }
    }

    private static void deleteEntry(String alias) throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(alias)) ks.deleteEntry(alias);
    }

    // ------------------------------------------- local secret wrapping (AES)

    private static SecretKey wrapKey(String alias) throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(alias)) return (SecretKey) ks.getKey(alias, null);
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        kg.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return kg.generateKey();
    }

    @PluginMethod
    public void wrapSecret(PluginCall call) {
        String alias = call.getString("alias", "");
        if (!alias.matches(ALIAS_RE)) { call.reject("Bad alias", "BAD_INPUT"); return; }
        try {
            byte[] data = Base64.decode(call.getString("data", ""), Base64.NO_WRAP);
            if (data.length < 1 || data.length > 4096) { call.reject("Bad data", "BAD_INPUT"); return; }
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, wrapKey(alias)); // the chip picks a random IV
            c.updateAAD(alias.getBytes(StandardCharsets.UTF_8));
            byte[] ct = c.doFinal(data);
            JSObject ret = new JSObject();
            ret.put("iv", b64(c.getIV()));
            ret.put("ciphertext", b64(ct));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not wrap", "KEY_ERROR");
        }
    }

    @PluginMethod
    public void unwrapSecret(PluginCall call) {
        String alias = call.getString("alias", "");
        if (!alias.matches(ALIAS_RE)) { call.reject("Bad alias", "BAD_INPUT"); return; }
        try {
            KeyStore ks = KeyStore.getInstance(KEYSTORE);
            ks.load(null);
            if (!ks.containsAlias(alias)) { call.reject("No key", "NO_KEY"); return; }
            byte[] iv = Base64.decode(call.getString("iv", ""), Base64.NO_WRAP);
            byte[] ct = Base64.decode(call.getString("ciphertext", ""), Base64.NO_WRAP);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, (SecretKey) ks.getKey(alias, null), new GCMParameterSpec(128, iv));
            c.updateAAD(alias.getBytes(StandardCharsets.UTF_8));
            JSObject ret = new JSObject();
            ret.put("data", b64(c.doFinal(ct)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not unwrap", "UNWRAP_FAILED");
        }
    }

    private static String b64(byte[] b) {
        return Base64.encodeToString(b, Base64.NO_WRAP);
    }
}
