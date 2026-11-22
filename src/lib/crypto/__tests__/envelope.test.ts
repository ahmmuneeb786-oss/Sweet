import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, randomBytes } from '../sodium';
import { generateKey } from '../aead';
import { ctx } from '../context';
import { openData, openDataText, readEnvelopeHeader, sealData } from '../envelope';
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

const where = ctx('msg.body', 'chat-1', 'msg-1');

describe('secret-key envelope', () => {
  it('round-trips text exactly (emoji, accents, empty)', () => {
    const key = generateKey();
    for (const t of ['hi 🍬', '', 'é vs é', '\u0000 null byte', 'x'.repeat(10_000)]) {
      expect(openDataText(key, sealData(key, t, where), where)).toBe(t);
    }
  });

  it('round-trips random binary of many sizes (0 B .. 1 MB)', () => {
    const key = generateKey();
    for (const n of [0, 1, 15, 16, 17, 255, 256, 4096, 65_536, 1_048_576]) {
      const data = n === 0 ? new Uint8Array(0) : n > 65536 ? new Uint8Array(n).fill(7) : randomBytes(n);
      expect(toHex(openData(key, sealData(key, data, where), where))).toBe(toHex(data));
    }
  });

  it('carries and authenticates the key id', () => {
    const key = generateKey();
    const env = sealData(key, 'a', where, new Uint8Array([1, 2, 3]));
    expect(Array.from(readEnvelopeHeader(env).keyId)).toEqual([1, 2, 3]);
    const bad = env.slice();
    bad[4] ^= 1; // change key id
    expectCode(() => openData(key, bad, where), 'DECRYPT_FAILED');
  });

  it('never reuses a nonce (10 000 seals)', () => {
    const key = generateKey();
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i++) seen.add(toHex(sealData(key, 'same', where).subarray(4, 28)));
    expect(seen.size).toBe(10_000);
  });

  it('fails with the wrong key', () => {
    expectCode(() => openData(generateKey(), sealData(generateKey(), 'a', where), where), 'DECRYPT_FAILED');
  });

  it('fails when opened in a different place (context)', () => {
    const key = generateKey();
    const env = sealData(key, 'secret', where);
    for (const other of [
      ctx('msg.body', 'chat-1', 'msg-2'),
      ctx('msg.body', 'chat-2', 'msg-1'),
      ctx('msg.caption', 'chat-1', 'msg-1'),
      ctx('msg.body', 'chat-1msg-1'),
      ctx('msg.body', 'chat-1', 'msg-1', ''),
    ]) {
      expectCode(() => openData(key, env, other), 'DECRYPT_FAILED');
    }
  });

  it('context parts can never be confused', () => {
    const key = generateKey();
    const env = sealData(key, 'a', ctx('p', 'ab', 'c'));
    expectCode(() => openData(key, env, ctx('p', 'a', 'bc')), 'DECRYPT_FAILED');
    const env2 = sealData(key, 'a', ctx('p', 5));
    expectCode(() => openData(key, env2, ctx('p', '5')), 'DECRYPT_FAILED');
  });

  it('every single changed bit is detected', () => {
    const key = generateKey();
    const env = sealData(key, 'tamper me', where, new Uint8Array([9]));
    for (let i = 0; i < env.length; i++) {
      for (let bit = 0; bit < 8; bit++) {
        const bad = env.slice();
        bad[i] ^= 1 << bit;
        expectCode(() => openData(key, bad, where), 'DECRYPT_FAILED', 'BAD_FORMAT', 'UNSUPPORTED_VERSION');
      }
    }
  });

  it('rejects truncated or extended envelopes', () => {
    const key = generateKey();
    const env = sealData(key, 'abc', where);
    for (let n = 0; n < env.length; n++) {
      expectCode(() => openData(key, env.subarray(0, n), where), 'DECRYPT_FAILED', 'BAD_FORMAT');
    }
    const longer = new Uint8Array(env.length + 1);
    longer.set(env);
    expectCode(() => openData(key, longer, where), 'DECRYPT_FAILED');
  });

  it('refuses unknown versions and suites instead of guessing', () => {
    const key = generateKey();
    const env = sealData(key, 'a', where);
    const v2 = env.slice();
    v2[1] = 2;
    expectCode(() => openData(key, v2, where), 'UNSUPPORTED_VERSION');
    const s9 = env.slice();
    s9[2] = 9;
    expectCode(() => openData(key, s9, where), 'UNSUPPORTED_VERSION');
  });

  it('rejects bad inputs from our own code', () => {
    expectCode(() => sealData(new Uint8Array(31), 'a', where), 'BAD_INPUT');
    expectCode(() => sealData(generateKey(), 'a', where, new Uint8Array(65)), 'BAD_INPUT');
    expectCode(() => ctx('Bad Purpose'), 'BAD_INPUT');
    expectCode(() => ctx('ok', 1.5), 'BAD_INPUT');
  });
});
