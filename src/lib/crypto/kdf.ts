// Turning one key into many (sub-keys), hashing, and turning a password or
// Candy Key into a key (Argon2id).
import { CryptoError } from './errors';
import { concatBytes, encodeParts, readU32be, requireLength, u32be, utf8 } from './bytes';
import { randomBytes, sodium } from './sodium';

const LABEL_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function label(name: string): Uint8Array {
  if (!LABEL_RE.test(name)) throw new CryptoError('BAD_INPUT', 'Bad label');
  return utf8(name);
}

/**
 * Sub-key from a parent key: keyed BLAKE2b over (domain, label, info...).
 * Different labels give unrelated keys; the parent can't be worked out from a
 * sub-key. Example: deriveKey(ark, 'profile-key').
 */
export function deriveKey(parent: Uint8Array, name: string, info: Uint8Array[] = [], length = 32): Uint8Array {
  if (!(parent instanceof Uint8Array) || parent.length < 32 || parent.length > 64) {
    throw new CryptoError('BAD_INPUT', 'Parent key must be 32-64 bytes');
  }
  if (!Number.isInteger(length) || length < 16 || length > 64) throw new CryptoError('BAD_INPUT', 'Bad key length');
  const msg = encodeParts(utf8('sweet/kdf/v1'), label(name), ...info);
  return sodium().crypto_generichash(length, msg, parent);
}

/** 32-byte hash of labelled parts (BLAKE2b-256). Not for passwords. */
export function hashParts(name: string, ...parts: Uint8Array[]): Uint8Array {
  return sodium().crypto_generichash(32, encodeParts(utf8('sweet/hash/v1'), label(name), ...parts), null);
}

// ---------------------------------------------------------------------------
// Argon2id: deliberately slow and memory-hungry, so guessing passwords is
// expensive even with big computers. The settings are stored next to every
// lock made with them, so a lock made on a strong PC still opens on a
// low-end phone (it just takes a little longer there).
//
// NOTE for later phases: Argon2id blocks the thread it runs on. Phase 2 must
// run it inside a Web Worker so the screen never freezes (performance rule).
// ---------------------------------------------------------------------------

export interface Argon2Params {
  opsLimit: number; // passes over memory
  memLimitKiB: number; // memory used, in KiB
  salt: Uint8Array; // 16 random bytes, unique per lock
}

export type Argon2Profile = 'standard' | 'light';

/** standard = 64 MiB x 3 passes; light (low-end phones) = 32 MiB x 4 passes.
 * Both are above the OWASP minimum (19 MiB x 2). */
const PROFILES: Record<Argon2Profile, { opsLimit: number; memLimitKiB: number }> = {
  standard: { opsLimit: 3, memLimitKiB: 64 * 1024 },
  light: { opsLimit: 4, memLimitKiB: 32 * 1024 },
};

/** Accepted range when OPENING a lock. Lower = too weak; higher = could be
 * used by a malicious server to freeze or crash the phone. */
export const ARGON2_LIMITS = {
  minOps: 2,
  maxOps: 10,
  minMemKiB: 19 * 1024,
  maxMemKiB: 256 * 1024,
} as const;

const ARGON2_PARAMS_VERSION = 1;
const SALT_BYTES = 16;
export const ARGON2_PARAMS_BYTES = 1 + 4 + 4 + SALT_BYTES; // 25

export function newArgon2Params(profile: Argon2Profile = 'standard'): Argon2Params {
  return { ...PROFILES[profile], salt: randomBytes(SALT_BYTES) };
}

function checkParams(p: Argon2Params): void {
  requireLength(p.salt, SALT_BYTES, 'Argon2 salt');
  const L = ARGON2_LIMITS;
  if (
    !Number.isInteger(p.opsLimit) ||
    !Number.isInteger(p.memLimitKiB) ||
    p.opsLimit < L.minOps ||
    p.opsLimit > L.maxOps ||
    p.memLimitKiB < L.minMemKiB ||
    p.memLimitKiB > L.maxMemKiB
  ) {
    throw new CryptoError('WEAK_PARAMS', 'Argon2 settings outside the allowed range');
  }
}

/** Password / Candy Key -> key. Same secret + same params = same key, always. */
export function stretchSecret(secret: string | Uint8Array, params: Argon2Params, length = 32): Uint8Array {
  checkParams(params);
  if (!Number.isInteger(length) || length < 16 || length > 64) throw new CryptoError('BAD_INPUT', 'Bad key length');
  // NFC: the same password typed on two different keyboards (e.g. "é" as one
  // character or as "e" + accent) must give the same key.
  const input = typeof secret === 'string' ? utf8(secret.normalize('NFC')) : secret;
  if (input.length === 0) throw new CryptoError('BAD_INPUT', 'Empty secret');
  const s = sodium();
  return s.crypto_pwhash(
    length,
    input,
    params.salt,
    params.opsLimit,
    params.memLimitKiB * 1024,
    s.crypto_pwhash_ALG_ARGON2ID13,
  );
}

/** [version 1][ops u32][memKiB u32][salt 16] = 25 bytes */
export function encodeArgon2Params(p: Argon2Params): Uint8Array {
  checkParams(p);
  return concatBytes(new Uint8Array([ARGON2_PARAMS_VERSION]), u32be(p.opsLimit), u32be(p.memLimitKiB), p.salt);
}

export function decodeArgon2Params(b: Uint8Array): Argon2Params {
  if (!(b instanceof Uint8Array) || b.length !== ARGON2_PARAMS_BYTES) throw new CryptoError('BAD_FORMAT', 'Bad Argon2 params');
  if (b[0] !== ARGON2_PARAMS_VERSION) throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown Argon2 params version');
  const p: Argon2Params = { opsLimit: readU32be(b, 1), memLimitKiB: readU32be(b, 5), salt: b.slice(9) };
  checkParams(p);
  return p;
}
