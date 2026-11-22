import { registerPlugin } from '@capacitor/core';
import { isNativeApp, nativePlatform } from '../platform';

// Sweet ID fingerprint keys inside the phone's secure chip.
// Native side: android/app/src/main/java/com/sweet/app/SweetBiometricPlugin.java
// Bytes cross the bridge as standard base64 (b64 helpers below).

export type StrongStatus = 'available' | 'none_enrolled' | 'no_hardware' | 'unavailable' | 'security_update' | 'unknown';
export type KeySecurity = 'strongbox' | 'tee' | 'software' | 'unknown';
/** Error codes the native side rejects with (error.code). */
export type BiometricErrorCode =
  | 'BAD_INPUT'
  | 'UNSUPPORTED'
  | 'KEY_ERROR'
  | 'NO_KEY'
  | 'KEY_INVALIDATED' // a fingerprint was added/removed; the key is dead
  | 'CANCELLED'
  | 'LOCKOUT' // too many wrong tries, wait ~30 s
  | 'LOCKOUT_PERMANENT' // phone needs its screen lock first
  | 'NONE_ENROLLED'
  | 'AUTH_ERROR'
  | 'UNWRAP_FAILED';

interface SweetBiometricPlugin {
  status(): Promise<{ strong: StrongStatus; screenLockKeys: boolean; sdk: number }>;
  createSigningKey(o: { alias: string; allowScreenLock?: boolean; invalidateOnNewBiometric?: boolean }): Promise<{ publicKey: string; security: KeySecurity }>;
  sign(o: { alias: string; challenge: string; title?: string; subtitle?: string; cancelText?: string }): Promise<{ signature: string }>;
  hasKey(o: { alias: string }): Promise<{ exists: boolean }>;
  deleteKey(o: { alias: string }): Promise<void>;
  wrapSecret(o: { alias: string; data: string }): Promise<{ iv: string; ciphertext: string }>;
  unwrapSecret(o: { alias: string; iv: string; ciphertext: string }): Promise<{ data: string }>;
}

const Native = registerPlugin<SweetBiometricPlugin>('SweetBiometric');

export function biometricSupported(): boolean {
  return isNativeApp() && nativePlatform() === 'android';
}

export function biometricErrorCode(e: unknown): BiometricErrorCode | undefined {
  const code = (e as { code?: unknown })?.code;
  return typeof code === 'string' ? (code as BiometricErrorCode) : undefined;
}

// ---- standard base64 (bridge format) ----
export function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function biometricStatus() {
  return Native.status();
}

/** New chip key. Returns its public half (SPKI DER, EC P-256). */
export async function createBiometricKey(alias: string, opts: { allowScreenLock?: boolean; invalidateOnNewBiometric?: boolean } = {}) {
  const r = await Native.createSigningKey({ alias, ...opts });
  return { publicKey: unb64(r.publicKey), security: r.security };
}

/** Shows the fingerprint prompt; the chip signs the challenge. Returns a DER ECDSA signature. */
export async function biometricSign(alias: string, challenge: Uint8Array, text: { title?: string; subtitle?: string; cancelText?: string } = {}) {
  const r = await Native.sign({ alias, challenge: b64(challenge), ...text });
  return unb64(r.signature);
}

export async function hasBiometricKey(alias: string) {
  return (await Native.hasKey({ alias })).exists;
}

export async function deleteBiometricKey(alias: string) {
  await Native.deleteKey({ alias });
}

/** Encrypt a small secret with a chip-held AES key (no fingerprint per use). */
export async function wrapLocalSecret(alias: string, data: Uint8Array) {
  const r = await Native.wrapSecret({ alias, data: b64(data) });
  return { iv: unb64(r.iv), ciphertext: unb64(r.ciphertext) };
}

export async function unwrapLocalSecret(alias: string, iv: Uint8Array, ciphertext: Uint8Array) {
  return unb64((await Native.unwrapSecret({ alias, iv: b64(iv), ciphertext: b64(ciphertext) })).data);
}
