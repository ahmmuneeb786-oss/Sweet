// Signatures (Ed25519): prove something really came from a key's owner,
// e.g. "this is my real device list" so the server can't add a spy device.
// Every signature is tied to a context, so a signature made for one job can
// never be reused for another.
import { CryptoError } from './errors';
import { encodeParts, requireLength, utf8 } from './bytes';
import { randomBytes, sodium } from './sodium';
import type { Ctx } from './context';

export const SIGN_SEED_BYTES = 32;
export const SIGN_PUBLIC_BYTES = 32;
export const SIGNATURE_BYTES = 64;

export interface SigningKeyPair {
  publicKey: Uint8Array; // 32 bytes, shareable
  seed: Uint8Array; // 32 bytes, SECRET: the whole private key comes from it
}

export function generateSigningKeyPair(): SigningKeyPair {
  return signingKeyPairFromSeed(randomBytes(SIGN_SEED_BYTES));
}

export function signingKeyPairFromSeed(seed: Uint8Array): SigningKeyPair {
  requireLength(seed, SIGN_SEED_BYTES, 'Signing seed');
  const kp = sodium().crypto_sign_seed_keypair(seed);
  kp.privateKey.fill(0);
  return { publicKey: kp.publicKey, seed: seed.slice() };
}

function signedBytes(context: Ctx, message: Uint8Array): Uint8Array {
  return encodeParts(utf8('sweet/sig/v1'), context, message);
}

export function sign(seed: Uint8Array, context: Ctx, message: Uint8Array): Uint8Array {
  requireLength(seed, SIGN_SEED_BYTES, 'Signing seed');
  const s = sodium();
  const kp = s.crypto_sign_seed_keypair(seed);
  try {
    return s.crypto_sign_detached(signedBytes(context, message), kp.privateKey);
  } finally {
    kp.privateKey.fill(0);
  }
}

/** true only for a genuine signature. Never throws for a bad signature. */
export function verify(publicKey: Uint8Array, context: Ctx, message: Uint8Array, signature: Uint8Array): boolean {
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== SIGN_PUBLIC_BYTES) throw new CryptoError('BAD_INPUT', 'Bad public key');
  if (!(signature instanceof Uint8Array) || signature.length !== SIGNATURE_BYTES) return false;
  try {
    return sodium().crypto_sign_verify_detached(signature, signedBytes(context, message), publicKey);
  } catch {
    return false;
  }
}
