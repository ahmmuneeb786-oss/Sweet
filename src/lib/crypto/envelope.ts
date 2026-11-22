// Sweet envelope v1 (secret-key): the format every piece of encrypted data is
// stored in. Byte layout (docs/encryption/FORMATS.md is the source of truth):
//
//   [0]      0x53  'S' magic
//   [1]      0x01  format version
//   [2]      0x01  suite: XChaCha20-Poly1305 with a shared secret key
//   [3]      L     key id length (0-64)
//   [4..4+L) key id (which key: e.g. chat key epoch); not secret
//   [24]     nonce
//   [rest]   ciphertext + 16-byte tag
//
// The header bytes AND the context are authenticated: changing the version,
// key id, or opening it "somewhere else" all make opening fail.
import { CryptoError } from './errors';
import { concatBytes, encodeParts, fromUtf8, utf8 } from './bytes';
import { aeadDecrypt, aeadEncrypt, NONCE_BYTES, TAG_BYTES } from './aead';
import type { Ctx } from './context';

export const MAGIC = 0x53;
export const FORMAT_V1 = 0x01;
export const SUITE_SECRETBOX = 0x01;
export const SUITE_HYBRID_SEAL = 0x02;
export const MAX_KEY_ID = 64;

export interface EnvelopeHeader {
  version: number;
  suite: number;
  keyId: Uint8Array;
}

function adFor(header: Uint8Array, context: Ctx): Uint8Array {
  return encodeParts(header, context);
}

/** Lock data with a secret key, tied to a context. */
export function sealData(key: Uint8Array, data: Uint8Array | string, context: Ctx, keyId: Uint8Array = new Uint8Array(0)): Uint8Array {
  if (!(keyId instanceof Uint8Array) || keyId.length > MAX_KEY_ID) throw new CryptoError('BAD_INPUT', 'Key id too long');
  const plaintext = typeof data === 'string' ? utf8(data) : data;
  const header = concatBytes(new Uint8Array([MAGIC, FORMAT_V1, SUITE_SECRETBOX, keyId.length]), keyId);
  const { nonce, ciphertext } = aeadEncrypt(key, plaintext, adFor(header, context));
  return concatBytes(header, nonce, ciphertext);
}

/** Read the (unencrypted) header, e.g. to find which key to use. Does NOT
 * prove the envelope is genuine; only opening does that. */
export function readEnvelopeHeader(env: Uint8Array): EnvelopeHeader {
  if (!(env instanceof Uint8Array) || env.length < 3 || env[0] !== MAGIC) throw new CryptoError('BAD_FORMAT', 'Not a Sweet envelope');
  if (env[1] !== FORMAT_V1) throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown envelope version');
  const suite = env[2];
  if (suite === SUITE_SECRETBOX) {
    if (env.length < 4) throw new CryptoError('BAD_FORMAT', 'Truncated envelope');
    const L = env[3];
    if (L > MAX_KEY_ID || env.length < 4 + L) throw new CryptoError('BAD_FORMAT', 'Bad key id');
    return { version: env[1], suite, keyId: env.slice(4, 4 + L) };
  }
  if (suite === SUITE_HYBRID_SEAL) return { version: env[1], suite, keyId: new Uint8Array(0) };
  throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown envelope suite');
}

/** Open data locked with sealData. Throws DECRYPT_FAILED for a wrong key,
 * wrong context or any tampering; never returns garbage. */
export function openData(key: Uint8Array, env: Uint8Array, context: Ctx): Uint8Array {
  const h = readEnvelopeHeader(env);
  if (h.suite !== SUITE_SECRETBOX) throw new CryptoError('BAD_FORMAT', 'Not a secret-key envelope');
  const headerLen = 4 + h.keyId.length;
  if (env.length < headerLen + NONCE_BYTES + TAG_BYTES) throw new CryptoError('BAD_FORMAT', 'Truncated envelope');
  const header = env.subarray(0, headerLen);
  const nonce = env.subarray(headerLen, headerLen + NONCE_BYTES);
  const ciphertext = env.subarray(headerLen + NONCE_BYTES);
  return aeadDecrypt(key, nonce, ciphertext, adFor(header, context));
}

export function openDataText(key: Uint8Array, env: Uint8Array, context: Ctx): string {
  return fromUtf8(openData(key, env, context));
}
