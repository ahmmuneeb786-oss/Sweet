import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, randomBytes } from '../sodium';
import { ctx } from '../context';
import {
  decodeHybridPublicKey,
  decodeHybridSecretKey,
  encodeHybridPublicKey,
  encodeHybridSecretKey,
  generateHybridKeyPair,
  hybridPublicFromSecret,
  HYBRID_PUBLIC_KEY_BYTES,
  HYBRID_SEAL_OVERHEAD,
  openSealed,
  sealTo,
} from '../hybrid';
import { isCryptoError, type CryptoErrorCode } from '../errors';
import { toHex } from '../bytes';

beforeAll(initCrypto);

function expectCode(fn: () => unknown, ...codes: CryptoErrorCode[]) {
  try {
    fn();
  } catch (e) {
    if (isCryptoError(e) && codes.includes(e.code)) return;
    throw new Error(`Expected CryptoError ${codes.join('/')} but got: ${String(e)}`);
  }
  throw new Error(`Expected CryptoError ${codes.join('/')} but nothing was thrown`);
}

const where = ctx('chat-key', 'chat-1', 3);

describe('hybrid (X25519 + ML-KEM-768) sealing', () => {
  it('round-trips and has the expected size', () => {
    const alice = generateHybridKeyPair();
    const chatKey = randomBytes(32);
    const env = sealTo(alice.publicKey, chatKey, where);
    expect(env.length).toBe(HYBRID_SEAL_OVERHEAD + 32);
    expect(toHex(openSealed(alice.secretKey, env, where))).toBe(toHex(chatKey));
  });

  it('round-trips many random payload sizes', () => {
    const kp = generateHybridKeyPair();
    for (const n of [0, 1, 32, 99, 1000, 5000]) {
      const data = n ? randomBytes(n) : new Uint8Array(0);
      expect(toHex(openSealed(kp.secretKey, sealTo(kp.publicKey, data, where), where))).toBe(toHex(data));
    }
  });

  it('every seal is different, even for the same data', () => {
    const kp = generateHybridKeyPair();
    const d = randomBytes(32);
    expect(toHex(sealTo(kp.publicKey, d, where))).not.toBe(toHex(sealTo(kp.publicKey, d, where)));
  });

  it('only the recipient can open it', () => {
    const alice = generateHybridKeyPair();
    const eve = generateHybridKeyPair();
    expectCode(() => openSealed(eve.secretKey, sealTo(alice.publicKey, randomBytes(32), where), where), 'DECRYPT_FAILED');
  });

  it('needs BOTH halves: right X25519 + wrong ML-KEM fails, and the other way round', () => {
    const alice = generateHybridKeyPair();
    const eve = generateHybridKeyPair();
    const env = sealTo(alice.publicKey, randomBytes(32), where);
    expectCode(() => openSealed({ x25519: alice.secretKey.x25519, mlkemSeed: eve.secretKey.mlkemSeed }, env, where), 'DECRYPT_FAILED');
    expectCode(() => openSealed({ x25519: eve.secretKey.x25519, mlkemSeed: alice.secretKey.mlkemSeed }, env, where), 'DECRYPT_FAILED');
  });

  it('fails in a different context', () => {
    const kp = generateHybridKeyPair();
    const env = sealTo(kp.publicKey, randomBytes(32), where);
    expectCode(() => openSealed(kp.secretKey, env, ctx('chat-key', 'chat-1', 4)), 'DECRYPT_FAILED');
  });

  it('every changed byte is detected (each position, all of ~1.2 KB)', () => {
    const kp = generateHybridKeyPair();
    const env = sealTo(kp.publicKey, randomBytes(32), where);
    for (let i = 0; i < env.length; i++) {
      const bad = env.slice();
      bad[i] ^= 0x01 << (i % 8);
      expectCode(() => openSealed(kp.secretKey, bad, where), 'DECRYPT_FAILED', 'BAD_FORMAT', 'UNSUPPORTED_VERSION');
    }
  });

  it('rejects truncated envelopes', () => {
    const kp = generateHybridKeyPair();
    const env = sealTo(kp.publicKey, randomBytes(8), where);
    for (const n of [0, 1, 2, 3, 35, 1122, 1123, 1146, env.length - 1]) {
      expectCode(() => openSealed(kp.secretKey, env.subarray(0, n), where), 'DECRYPT_FAILED', 'BAD_FORMAT');
    }
  });

  it('opening does not change the secret key passed in', () => {
    const kp = generateHybridKeyPair();
    const before = toHex(encodeHybridSecretKey(kp.secretKey));
    openSealed(kp.secretKey, sealTo(kp.publicKey, randomBytes(32), where), where);
    expect(toHex(encodeHybridSecretKey(kp.secretKey))).toBe(before);
  });

  it('keys encode/decode, and the public key is rebuilt from the secret key', () => {
    const kp = generateHybridKeyPair();
    const pub = encodeHybridPublicKey(kp.publicKey);
    expect(pub.length).toBe(HYBRID_PUBLIC_KEY_BYTES);
    const back = decodeHybridPublicKey(pub);
    expect(toHex(encodeHybridPublicKey(back))).toBe(toHex(pub));
    const sk = decodeHybridSecretKey(encodeHybridSecretKey(kp.secretKey));
    expect(toHex(encodeHybridPublicKey(hybridPublicFromSecret(sk)))).toBe(toHex(pub));
    // a public key can't be decoded as a secret key or vice versa
    expectCode(() => decodeHybridSecretKey(pub), 'BAD_FORMAT');
    expectCode(() => decodeHybridPublicKey(encodeHybridSecretKey(kp.secretKey)), 'BAD_FORMAT');
  });

  it('refuses weak (all-zero) X25519 public keys', () => {
    const kp = generateHybridKeyPair();
    expectCode(() => sealTo({ x25519: new Uint8Array(32), mlkem: kp.publicKey.mlkem }, randomBytes(32), where), 'DECRYPT_FAILED');
  });
});
