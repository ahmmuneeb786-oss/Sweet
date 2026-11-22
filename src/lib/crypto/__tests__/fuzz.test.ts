// Fuzzing: throw thousands of random / half-broken inputs at every function
// that reads data coming from the server. Each must either work or throw a
// clean CryptoError: never crash differently, hang, or return garbage.
import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, randomBytes, sodium } from '../sodium';
import { generateKey } from '../aead';
import { ctx } from '../context';
import { openData, readEnvelopeHeader, sealData } from '../envelope';
import { decodeHybridPublicKey, decodeHybridSecretKey, generateHybridKeyPair, openSealed, sealTo } from '../hybrid';
import { decodeArgon2Params } from '../kdf';
import { fromBase64Url, toBase64Url } from '../bytes';
import { isCryptoError } from '../errors';

beforeAll(initCrypto);

function onlyCryptoErrors(fn: () => unknown): void {
  try {
    fn();
  } catch (e) {
    if (!isCryptoError(e)) throw new Error(`Non-CryptoError escaped: ${String(e)}`);
  }
}

function mutate(b: Uint8Array): Uint8Array {
  const s = sodium();
  const out = b.slice();
  const flips = 1 + s.randombytes_uniform(4);
  for (let i = 0; i < flips && out.length; i++) out[s.randombytes_uniform(out.length)] = s.randombytes_uniform(256);
  return s.randombytes_uniform(4) === 0 ? out.subarray(0, s.randombytes_uniform(out.length + 1)) : out;
}

describe('fuzz', () => {
  const where = ctx('fuzz', 'x');

  it('random bytes into every reader', () => {
    const key = generateKey();
    const kp = generateHybridKeyPair();
    for (let i = 0; i < 3000; i++) {
      const junk = randomBytes(1 + sodium().randombytes_uniform(1300));
      if (i % 3 === 0) junk[0] = 0x53; // look like a Sweet envelope
      if (i % 3 === 0) junk[1] = 0x01;
      onlyCryptoErrors(() => openData(key, junk, where));
      onlyCryptoErrors(() => readEnvelopeHeader(junk));
      onlyCryptoErrors(() => decodeHybridPublicKey(junk));
      onlyCryptoErrors(() => decodeHybridSecretKey(junk));
      onlyCryptoErrors(() => decodeArgon2Params(junk.subarray(0, 25)));
      if (i % 10 === 0) onlyCryptoErrors(() => openSealed(kp.secretKey, junk, where));
    }
  });

  it('mutated real envelopes never open', () => {
    const key = generateKey();
    const kp = generateHybridKeyPair();
    const env = sealData(key, 'real message', where, new Uint8Array([1]));
    const sealed = sealTo(kp.publicKey, randomBytes(32), where);
    for (let i = 0; i < 3000; i++) {
      const bad = mutate(env);
      if (bad.length === env.length && bad.every((v, j) => v === env[j])) continue;
      expect(() => openData(key, bad, where)).toThrow();
      onlyCryptoErrors(() => openData(key, bad, where));
    }
    for (let i = 0; i < 300; i++) {
      const bad = mutate(sealed);
      if (bad.length === sealed.length && bad.every((v, j) => v === sealed[j])) continue;
      expect(() => openSealed(kp.secretKey, bad, where)).toThrow();
      onlyCryptoErrors(() => openSealed(kp.secretKey, bad, where));
    }
  });

  it('random text into the base64 reader', () => {
    const chars = 'ABCxyz019-_+/=. é🍬';
    for (let i = 0; i < 3000; i++) {
      let t = '';
      const n = sodium().randombytes_uniform(40);
      for (let j = 0; j < n; j++) t += chars[sodium().randombytes_uniform(chars.length)];
      onlyCryptoErrors(() => {
        const b = fromBase64Url(t);
        expect(toBase64Url(b)).toBe(t); // if it decodes, it must be canonical
      });
    }
  });
});
