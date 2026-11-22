import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, isCryptoReady, randomBytes, sodium } from '../sodium';
import { ctx } from '../context';
import { generateSigningKeyPair, sign, signingKeyPairFromSeed, verify } from '../sign';
import {
  ARGON2_LIMITS,
  decodeArgon2Params,
  deriveKey,
  encodeArgon2Params,
  hashParts,
  newArgon2Params,
  stretchSecret,
} from '../kdf';
import { fromBase64Url, toBase64Url, toHex, utf8 } from '../bytes';
import { isCryptoError, type CryptoErrorCode } from '../errors';

function expectCode(fn: () => unknown, ...codes: CryptoErrorCode[]) {
  try {
    fn();
  } catch (e) {
    if (isCryptoError(e) && codes.includes(e.code)) return;
    throw new Error(`Expected CryptoError ${codes.join('/')} but got: ${String(e)}`);
  }
  throw new Error(`Expected CryptoError ${codes.join('/')} but nothing was thrown`);
}

describe('loading', () => {
  it('refuses to run before initCrypto, then works', async () => {
    expect(isCryptoReady()).toBe(false);
    expectCode(() => sodium(), 'NOT_READY');
    await Promise.all([initCrypto(), initCrypto()]);
    expect(isCryptoReady()).toBe(true);
  });
});

describe('signatures', () => {
  beforeAll(initCrypto);
  const devices = ctx('device-list', 'user-1');

  it('valid signature verifies', () => {
    const kp = generateSigningKeyPair();
    const msg = utf8('phone A, laptop B');
    expect(verify(kp.publicKey, devices, msg, sign(kp.seed, devices, msg))).toBe(true);
  });

  it('wrong message / key / context / changed signature all fail', () => {
    const kp = generateSigningKeyPair();
    const msg = utf8('phone A, laptop B');
    const sig = sign(kp.seed, devices, msg);
    expect(verify(kp.publicKey, devices, utf8('phone A, laptop B, spy C'), sig)).toBe(false);
    expect(verify(generateSigningKeyPair().publicKey, devices, msg, sig)).toBe(false);
    expect(verify(kp.publicKey, ctx('device-list', 'user-2'), msg, sig)).toBe(false);
    expect(verify(kp.publicKey, ctx('profile', 'user-1'), msg, sig)).toBe(false);
    for (let i = 0; i < 64; i++) {
      const bad = sig.slice();
      bad[i] ^= 1;
      expect(verify(kp.publicKey, devices, msg, bad)).toBe(false);
    }
    expect(verify(kp.publicKey, devices, msg, sig.subarray(0, 63))).toBe(false);
  });

  it('same seed always gives the same key', () => {
    const seed = randomBytes(32);
    expect(toHex(signingKeyPairFromSeed(seed).publicKey)).toBe(toHex(signingKeyPairFromSeed(seed).publicKey));
  });
});

describe('sub-keys and hashes', () => {
  beforeAll(initCrypto);

  it('deriveKey is stable and labels separate keys', () => {
    const root = randomBytes(32);
    expect(toHex(deriveKey(root, 'profile-key'))).toBe(toHex(deriveKey(root, 'profile-key')));
    expect(toHex(deriveKey(root, 'profile-key'))).not.toBe(toHex(deriveKey(root, 'personal-key')));
    expect(toHex(deriveKey(root, 'k', [utf8('ab'), utf8('c')]))).not.toBe(toHex(deriveKey(root, 'k', [utf8('a'), utf8('bc')])));
    expect(toHex(deriveKey(root, 'k'))).not.toBe(toHex(deriveKey(randomBytes(32), 'k')));
    expect(deriveKey(root, 'k', [], 64).length).toBe(64);
  });

  it('deriveKey / hashParts reject bad input', () => {
    expectCode(() => deriveKey(new Uint8Array(16), 'k'), 'BAD_INPUT');
    expectCode(() => deriveKey(randomBytes(32), 'Bad Label'), 'BAD_INPUT');
    expectCode(() => deriveKey(randomBytes(32), 'k', [], 8), 'BAD_INPUT');
    expect(hashParts('x', utf8('a')).length).toBe(32);
  });
});

describe('Argon2id (password / Candy Key -> key)', () => {
  beforeAll(initCrypto);

  it('same secret + same settings = same key; anything different = different key', () => {
    const p = newArgon2Params('light');
    const a = stretchSecret('correct horse', p);
    expect(toHex(stretchSecret('correct horse', p))).toBe(toHex(a));
    expect(toHex(stretchSecret('correct horsf', p))).not.toBe(toHex(a));
    expect(toHex(stretchSecret('correct horse', { ...p, salt: randomBytes(16) }))).not.toBe(toHex(a));
  });

  it('a password typed on two different keyboards gives the same key (NFC)', () => {
    const p = newArgon2Params('light');
    expect(toHex(stretchSecret('café', p))).toBe(toHex(stretchSecret('café', p)));
  });

  it('settings encode/decode exactly', () => {
    const p = newArgon2Params('standard');
    const back = decodeArgon2Params(encodeArgon2Params(p));
    expect(back.opsLimit).toBe(p.opsLimit);
    expect(back.memLimitKiB).toBe(p.memLimitKiB);
    expect(toHex(back.salt)).toBe(toHex(p.salt));
  });

  it('refuses weak or phone-crashing settings (a malicious server cannot downgrade or freeze us)', () => {
    const p = newArgon2Params('light');
    const L = ARGON2_LIMITS;
    for (const bad of [
      { ...p, opsLimit: L.minOps - 1 },
      { ...p, opsLimit: L.maxOps + 1 },
      { ...p, memLimitKiB: L.minMemKiB - 1 },
      { ...p, memLimitKiB: L.maxMemKiB + 1 },
      { ...p, opsLimit: 2.5 },
    ]) {
      expectCode(() => stretchSecret('pw', bad), 'WEAK_PARAMS');
      expectCode(() => encodeArgon2Params(bad), 'WEAK_PARAMS');
    }
    const enc = encodeArgon2Params(p);
    const weak = enc.slice();
    weak.set([0, 0, 0, 1], 1); // opsLimit = 1
    expectCode(() => decodeArgon2Params(weak), 'WEAK_PARAMS');
    const v9 = enc.slice();
    v9[0] = 9;
    expectCode(() => decodeArgon2Params(v9), 'UNSUPPORTED_VERSION');
    expectCode(() => stretchSecret('', p), 'BAD_INPUT');
  });
});

describe('base64', () => {
  it('round-trips every length and rejects anything non-canonical', () => {
    for (let n = 0; n < 70; n++) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 0xff);
      expect(toHex(fromBase64Url(toBase64Url(b)))).toBe(toHex(b));
    }
    expectCode(() => fromBase64Url('abc='), 'BAD_FORMAT');
    expectCode(() => fromBase64Url('a'), 'BAD_FORMAT');
    expectCode(() => fromBase64Url('ab+/'), 'BAD_FORMAT');
    expectCode(() => fromBase64Url('AB'), 'BAD_FORMAT'); // non-zero leftover bits
  });
});
