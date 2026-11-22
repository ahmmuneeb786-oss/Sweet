// The lock itself: XChaCha20-Poly1305 (authenticated encryption).
// "Authenticated" = any change to the junk, even one bit, makes opening fail.
// The 24-byte random nonce is big enough that random nonces never repeat.
import { CryptoError } from './errors';
import { requireLength } from './bytes';
import { randomBytes, sodium } from './sodium';

export const KEY_BYTES = 32;
export const NONCE_BYTES = 24;
export const TAG_BYTES = 16;

export function aeadEncrypt(key: Uint8Array, plaintext: Uint8Array, ad: Uint8Array): { nonce: Uint8Array; ciphertext: Uint8Array } {
  requireLength(key, KEY_BYTES, 'Key');
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = sodium().crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, ad, null, nonce, key);
  return { nonce, ciphertext };
}

export function aeadDecrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, ad: Uint8Array): Uint8Array {
  requireLength(key, KEY_BYTES, 'Key');
  requireLength(nonce, NONCE_BYTES, 'Nonce');
  if (ciphertext.length < TAG_BYTES) throw new CryptoError('DECRYPT_FAILED', 'Could not open');
  try {
    return sodium().crypto_aead_xchacha20poly1305_ietf_decrypt(null, ciphertext, ad, nonce, key);
  } catch {
    // Same error for every reason (wrong key / place / tampered), on purpose.
    throw new CryptoError('DECRYPT_FAILED', 'Could not open');
  }
}

/** A new random 32-byte key. */
export function generateKey(): Uint8Array {
  return randomBytes(KEY_BYTES);
}
