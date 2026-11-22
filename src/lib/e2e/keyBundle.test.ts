import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, generateHybridKeyPair, generateKey } from '../crypto';
import { isCryptoError } from '../crypto/errors';
import { decodeBundle, encodeBundle, openBundle, sealBundle } from './keyBundle';

beforeAll(initCrypto);

const CHAT = 'chat-1';
const ALI = '11111111-1111-4111-8111-111111111111';
const SARA = '22222222-2222-4222-8222-222222222222';

function throwsCrypto(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    expect(isCryptoError(e)).toBe(true);
    return;
  }
  throw new Error('expected CryptoError');
}

const entries = () => [3, 4, 9].map((epoch) => ({ epoch, key: generateKey() }));

describe('bundle format', () => {
  it('round-trips', () => {
    const e = entries();
    expect(decodeBundle(encodeBundle(e))).toEqual(e);
  });
  it('refuses bad input', () => {
    throwsCrypto(() => encodeBundle([]));
    throwsCrypto(() => encodeBundle([{ epoch: 2, key: generateKey() }, { epoch: 2, key: generateKey() }])); // not increasing
    throwsCrypto(() => encodeBundle([{ epoch: 1, key: new Uint8Array(16) }]));
    const b = encodeBundle(entries());
    throwsCrypto(() => decodeBundle(b.slice(0, b.length - 1)));
    const v2 = b.slice();
    v2[0] = 2;
    throwsCrypto(() => decodeBundle(v2));
  });
});

describe('sealed bundles', () => {
  it('only my account opens it, only for this chat, person and range', () => {
    const me = generateHybridKeyPair();
    const e = entries();
    const { from, to, sealed } = sealBundle(me.publicKey, CHAT, ALI, e);
    expect([from, to]).toEqual([3, 9]);
    expect(openBundle(me.secretKey, CHAT, ALI, 3, 9, sealed)).toEqual(e);
    throwsCrypto(() => openBundle(generateHybridKeyPair().secretKey, CHAT, ALI, 3, 9, sealed));
    throwsCrypto(() => openBundle(me.secretKey, 'other', ALI, 3, 9, sealed));
    throwsCrypto(() => openBundle(me.secretKey, CHAT, SARA, 3, 9, sealed));
    throwsCrypto(() => openBundle(me.secretKey, CHAT, ALI, 1, 9, sealed)); // the server can't claim another range
  });
  it('is much smaller than one sealed copy per key', () => {
    const me = generateHybridKeyPair();
    const thirty = Array.from({ length: 30 }, (_, i) => ({ epoch: i + 1, key: generateKey() }));
    const { sealed } = sealBundle(me.publicKey, CHAT, ALI, thirty);
    expect(sealed.length).toBeLessThan(2500); // vs ~30 x 1.1 KB as single copies
  });
});
