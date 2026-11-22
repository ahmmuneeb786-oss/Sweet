// Sealing a key (or small data) for ONE person, quantum-safe.
//
// Hybrid = two different locks at once, and an attacker must break BOTH:
//   - X25519: classic, very well studied
//   - ML-KEM-768 (FIPS 203): designed to resist future quantum computers
// If either one is ever broken (a quantum computer, or a bug in the newer
// ML-KEM code), the other still protects the data. Same idea as Signal's PQXDH
// and Apple's PQ3.
//
// Sealed envelopes are anonymous: they prove nothing about who sent them.
// Sender proof comes from signatures (sign.ts) in later phases.
//
// Seal layout (suite 0x02), see docs/encryption/FORMATS.md:
//   [0]'S' [1]0x01 [2]0x02 [3..35) sender's one-time X25519 public key
//   [35..1123) ML-KEM ciphertext [24] nonce [rest] ciphertext + tag
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { CryptoError } from './errors';
import { concatBytes, encodeParts, requireLength, utf8, wipe } from './bytes';
import { aeadDecrypt, aeadEncrypt, NONCE_BYTES, TAG_BYTES } from './aead';
import { FORMAT_V1, MAGIC, SUITE_HYBRID_SEAL } from './envelope';
import { randomBytes, sodium } from './sodium';
import type { Ctx } from './context';

const X_BYTES = 32;
export const MLKEM_PUBLIC_BYTES = 1184;
const MLKEM_CT_BYTES = 1088;
const MLKEM_SEED_BYTES = 64;

const TYPE_PUBLIC = 0x10;
const TYPE_SECRET = 0x11;
export const HYBRID_PUBLIC_KEY_BYTES = 3 + X_BYTES + MLKEM_PUBLIC_BYTES; // 1219
export const HYBRID_SECRET_KEY_BYTES = 3 + X_BYTES + MLKEM_SEED_BYTES; // 99
const SEAL_HEADER_BYTES = 3 + X_BYTES + MLKEM_CT_BYTES; // 1123
export const HYBRID_SEAL_OVERHEAD = SEAL_HEADER_BYTES + NONCE_BYTES + TAG_BYTES; // 1163

export interface HybridPublicKey {
  x25519: Uint8Array; // 32
  mlkem: Uint8Array; // 1184
}

/** SECRET. ML-KEM is kept as its 64-byte seed (FIPS 203 allows this); the
 * full key is rebuilt from it when needed. */
export interface HybridSecretKey {
  x25519: Uint8Array; // 32
  mlkemSeed: Uint8Array; // 64
}

export interface HybridKeyPair {
  publicKey: HybridPublicKey;
  secretKey: HybridSecretKey;
}

export function generateHybridKeyPair(): HybridKeyPair {
  const secretKey: HybridSecretKey = { x25519: randomBytes(X_BYTES), mlkemSeed: randomBytes(MLKEM_SEED_BYTES) };
  return { publicKey: hybridPublicFromSecret(secretKey), secretKey };
}

export function hybridPublicFromSecret(sk: HybridSecretKey): HybridPublicKey {
  requireLength(sk.x25519, X_BYTES, 'X25519 secret');
  requireLength(sk.mlkemSeed, MLKEM_SEED_BYTES, 'ML-KEM seed');
  const kem = ml_kem768.keygen(sk.mlkemSeed);
  wipe(kem.secretKey);
  return { x25519: sodium().crypto_scalarmult_base(sk.x25519), mlkem: kem.publicKey };
}

export function encodeHybridPublicKey(pk: HybridPublicKey): Uint8Array {
  requireLength(pk.x25519, X_BYTES, 'X25519 public');
  requireLength(pk.mlkem, MLKEM_PUBLIC_BYTES, 'ML-KEM public');
  return concatBytes(new Uint8Array([MAGIC, FORMAT_V1, TYPE_PUBLIC]), pk.x25519, pk.mlkem);
}

export function decodeHybridPublicKey(b: Uint8Array): HybridPublicKey {
  checkKeyHeader(b, TYPE_PUBLIC, HYBRID_PUBLIC_KEY_BYTES);
  return { x25519: b.slice(3, 3 + X_BYTES), mlkem: b.slice(3 + X_BYTES) };
}

/** Only ever store this INSIDE an encrypted envelope. */
export function encodeHybridSecretKey(sk: HybridSecretKey): Uint8Array {
  requireLength(sk.x25519, X_BYTES, 'X25519 secret');
  requireLength(sk.mlkemSeed, MLKEM_SEED_BYTES, 'ML-KEM seed');
  return concatBytes(new Uint8Array([MAGIC, FORMAT_V1, TYPE_SECRET]), sk.x25519, sk.mlkemSeed);
}

export function decodeHybridSecretKey(b: Uint8Array): HybridSecretKey {
  checkKeyHeader(b, TYPE_SECRET, HYBRID_SECRET_KEY_BYTES);
  return { x25519: b.slice(3, 3 + X_BYTES), mlkemSeed: b.slice(3 + X_BYTES) };
}

function checkKeyHeader(b: Uint8Array, type: number, len: number): void {
  if (!(b instanceof Uint8Array) || b.length < 3 || b[0] !== MAGIC) throw new CryptoError('BAD_FORMAT', 'Not a Sweet key');
  if (b[1] !== FORMAT_V1) throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown key version');
  if (b[2] !== type || b.length !== len) throw new CryptoError('BAD_FORMAT', 'Wrong key type');
}

/** Both shared secrets + everything public about this exchange go into one
 * hash (same construction idea as X-Wing), giving the encryption key. */
function combine(ssKem: Uint8Array, ssX: Uint8Array, kemCt: Uint8Array, ephX: Uint8Array, rcpt: HybridPublicKey): Uint8Array {
  const s = sodium();
  const rcptKemHash = s.crypto_generichash(32, rcpt.mlkem, null);
  return s.crypto_generichash(
    32,
    encodeParts(utf8('sweet/hybrid-seal/v1'), ssKem, ssX, kemCt, ephX, rcpt.x25519, rcptKemHash),
    null,
  );
}

function x25519(secret: Uint8Array, pub: Uint8Array): Uint8Array {
  try {
    const out = sodium().crypto_scalarmult(secret, pub);
    if (out.every((b) => b === 0)) throw new Error('zero');
    return out;
  } catch {
    // libsodium refuses "weak" public keys that would give an all-zero secret.
    throw new CryptoError('DECRYPT_FAILED', 'Bad X25519 key');
  }
}

/** Seal data so only the owner of `recipient`'s secret key can open it. */
export function sealTo(recipient: HybridPublicKey, data: Uint8Array, context: Ctx): Uint8Array {
  requireLength(recipient.x25519, X_BYTES, 'X25519 public');
  requireLength(recipient.mlkem, MLKEM_PUBLIC_BYTES, 'ML-KEM public');
  const s = sodium();
  const ephSecret = randomBytes(X_BYTES);
  const ephPublic = s.crypto_scalarmult_base(ephSecret);
  let kem: { cipherText: Uint8Array; sharedSecret: Uint8Array };
  try {
    kem = ml_kem768.encapsulate(recipient.mlkem);
  } catch {
    wipe(ephSecret);
    throw new CryptoError('BAD_FORMAT', 'Bad ML-KEM public key');
  }
  let ssX: Uint8Array | null = null;
  let key: Uint8Array | null = null;
  try {
    ssX = x25519(ephSecret, recipient.x25519);
    key = combine(kem.sharedSecret, ssX, kem.cipherText, ephPublic, recipient);
    const header = concatBytes(new Uint8Array([MAGIC, FORMAT_V1, SUITE_HYBRID_SEAL]), ephPublic, kem.cipherText);
    const { nonce, ciphertext } = aeadEncrypt(key, data, encodeParts(header, context));
    return concatBytes(header, nonce, ciphertext);
  } finally {
    wipe(ephSecret, kem.sharedSecret, ssX, key);
  }
}

/** Open a sealed envelope with your secret key. Throws DECRYPT_FAILED if it
 * isn't for you, the context differs, or anything was changed. */
export function openSealed(secretKey: HybridSecretKey, env: Uint8Array, context: Ctx): Uint8Array {
  if (!(env instanceof Uint8Array) || env.length < 3 || env[0] !== MAGIC) throw new CryptoError('BAD_FORMAT', 'Not a Sweet envelope');
  if (env[1] !== FORMAT_V1) throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown envelope version');
  if (env[2] !== SUITE_HYBRID_SEAL) throw new CryptoError('BAD_FORMAT', 'Not a sealed envelope');
  if (env.length < HYBRID_SEAL_OVERHEAD) throw new CryptoError('BAD_FORMAT', 'Truncated envelope');
  const header = env.subarray(0, SEAL_HEADER_BYTES);
  const ephPublic = env.subarray(3, 3 + X_BYTES);
  const kemCt = env.subarray(3 + X_BYTES, SEAL_HEADER_BYTES);
  const nonce = env.subarray(SEAL_HEADER_BYTES, SEAL_HEADER_BYTES + NONCE_BYTES);
  const ciphertext = env.subarray(SEAL_HEADER_BYTES + NONCE_BYTES);

  const myPublic = hybridPublicFromSecret(secretKey);
  const kemKeys = ml_kem768.keygen(secretKey.mlkemSeed);
  let ssKem: Uint8Array | null = null;
  let ssX: Uint8Array | null = null;
  let key: Uint8Array | null = null;
  try {
    // ML-KEM never fails here on a wrong ciphertext: it returns a random-looking
    // secret instead ("implicit rejection"), so the AEAD check below fails.
    ssKem = ml_kem768.decapsulate(kemCt, kemKeys.secretKey);
    ssX = x25519(secretKey.x25519, ephPublic);
    key = combine(ssKem, ssX, kemCt, ephPublic, myPublic);
    return aeadDecrypt(key, nonce, ciphertext, encodeParts(header, context));
  } catch (e) {
    if (e instanceof CryptoError) throw e;
    throw new CryptoError('DECRYPT_FAILED', 'Could not open');
  } finally {
    wipe(kemKeys.secretKey, ssKem, ssX, key);
  }
}
