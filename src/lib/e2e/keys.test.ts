import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, generateHybridKeyPair, generateSigningKeyPair, randomBytes, equalBytes, toHex } from '../crypto';
import { isCryptoError } from '../crypto/errors';
import {
  certifyDevice,
  verifyDeviceCert,
  keyCommit,
  newEpochKey,
  signEpoch,
  verifyEpoch,
  sealEpochKeyFor,
  openEpochKeyCopy,
  chainStart,
  chainStep,
  chainMessageKey,
  messageKeyAt,
  SendChain,
  epochNeeded,
  cooldownLeft,
  CHAIN_LIMIT,
  EPOCH_LIFETIME_MS,
  PROTECTIVE_EPOCH_LIFETIME_MS,
  REFRESH_COOLDOWN_MS,
  RESET_COOLDOWN_MS,
  type EpochStatement,
} from './keys';

beforeAll(initCrypto);

const ALI = '11111111-1111-4111-8111-111111111111';
const SARA = '22222222-2222-4222-8222-222222222222';
const EVE = '33333333-3333-4333-8333-333333333333';
const DEV_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEV_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CHAT = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f';

function expectCryptoError(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    expect(isCryptoError(e)).toBe(true);
    return;
  }
  throw new Error('expected a CryptoError');
}

describe('device certificates', () => {
  it('a device key certified by the identity key verifies', () => {
    const id = generateSigningKeyPair();
    const dev = generateSigningKeyPair();
    const cert = certifyDevice(id.seed, ALI, DEV_A, dev.publicKey);
    expect(verifyDeviceCert(id.publicKey, ALI, DEV_A, dev.publicKey, cert)).toBe(true);
  });

  it('fails for another account, another device id, another key or another identity', () => {
    const id = generateSigningKeyPair();
    const other = generateSigningKeyPair();
    const dev = generateSigningKeyPair();
    const cert = certifyDevice(id.seed, ALI, DEV_A, dev.publicKey);
    expect(verifyDeviceCert(id.publicKey, SARA, DEV_A, dev.publicKey, cert)).toBe(false);
    expect(verifyDeviceCert(id.publicKey, ALI, DEV_B, dev.publicKey, cert)).toBe(false);
    expect(verifyDeviceCert(id.publicKey, ALI, DEV_A, other.publicKey, cert)).toBe(false);
    expect(verifyDeviceCert(other.publicKey, ALI, DEV_A, dev.publicKey, cert)).toBe(false);
  });

  it('never throws on junk', () => {
    const id = generateSigningKeyPair();
    expect(verifyDeviceCert(id.publicKey, 'nope', DEV_A, new Uint8Array(3), new Uint8Array(64))).toBe(false);
  });
});

describe('epoch keys', () => {
  function makeEpoch(members = [ALI, SARA]) {
    const dev = generateSigningKeyPair();
    const key = newEpochKey();
    const s: EpochStatement = { chatId: CHAT, epoch: 1, reason: 'first', createdBy: ALI, deviceId: DEV_A, commit: keyCommit(CHAT, 1, key), members };
    return { dev, key, s, sig: signEpoch(dev.seed, s) };
  }

  it('a signed epoch verifies, and member order does not matter', () => {
    const { dev, s, sig } = makeEpoch();
    expect(verifyEpoch(dev.publicKey, s, sig)).toBe(true);
    expect(verifyEpoch(dev.publicKey, { ...s, members: [SARA, ALI] }, sig)).toBe(true);
  });

  it('any change to the statement breaks the signature', () => {
    const { dev, s, sig } = makeEpoch();
    expect(verifyEpoch(dev.publicKey, { ...s, epoch: 2 }, sig)).toBe(false);
    expect(verifyEpoch(dev.publicKey, { ...s, reason: 'refresh' }, sig)).toBe(false);
    expect(verifyEpoch(dev.publicKey, { ...s, members: [ALI, SARA, EVE] }, sig)).toBe(false); // server adding a member
    expect(verifyEpoch(dev.publicKey, { ...s, commit: randomBytes(32) }, sig)).toBe(false); // server swapping the key
    expect(verifyEpoch(dev.publicKey, { ...s, chatId: 'other' }, sig)).toBe(false);
    expect(verifyEpoch(dev.publicKey, { ...s, deviceId: DEV_B }, sig)).toBe(false);
    expect(verifyEpoch(generateSigningKeyPair().publicKey, s, sig)).toBe(false);
  });

  it('rejects bad statements (creator not a member, duplicates, empty)', () => {
    const dev = generateSigningKeyPair();
    const base: EpochStatement = { chatId: CHAT, epoch: 1, reason: 'first', createdBy: ALI, deviceId: DEV_A, commit: randomBytes(32), members: [SARA] };
    expectCryptoError(() => signEpoch(dev.seed, base));
    expectCryptoError(() => signEpoch(dev.seed, { ...base, members: [ALI, ALI] }));
    expectCryptoError(() => signEpoch(dev.seed, { ...base, members: [] }));
    expectCryptoError(() => signEpoch(dev.seed, { ...base, members: [ALI], epoch: 0 }));
    expect(verifyEpoch(dev.publicKey, base, new Uint8Array(64))).toBe(false); // never throws
  });

  it('each member opens their own copy; the copy is bound to chat, epoch and member', () => {
    const { key, s } = makeEpoch();
    const sara = generateHybridKeyPair();
    const sealed = sealEpochKeyFor(sara.publicKey, CHAT, 1, SARA, key);
    expect(sealed.length).toBeLessThan(1300);
    const opened = openEpochKeyCopy(sara.secretKey, CHAT, 1, SARA, sealed, s.commit);
    expect(equalBytes(opened, key)).toBe(true);
    expectCryptoError(() => openEpochKeyCopy(sara.secretKey, CHAT, 2, SARA, sealed, s.commit));
    expectCryptoError(() => openEpochKeyCopy(sara.secretKey, 'other', 1, SARA, sealed, s.commit));
    expectCryptoError(() => openEpochKeyCopy(sara.secretKey, CHAT, 1, ALI, sealed, s.commit));
    expectCryptoError(() => openEpochKeyCopy(generateHybridKeyPair().secretKey, CHAT, 1, SARA, sealed, s.commit));
  });

  it('a copy of a DIFFERENT key (server swap) is refused by the commit check', () => {
    const { s } = makeEpoch();
    const sara = generateHybridKeyPair();
    const fake = sealEpochKeyFor(sara.publicKey, CHAT, 1, SARA, newEpochKey());
    expectCryptoError(() => openEpochKeyCopy(sara.secretKey, CHAT, 1, SARA, fake, s.commit));
  });
});

describe('per-message chain', () => {
  it('reader and sender get the same key for every message', () => {
    const k = newEpochKey();
    const send = new SendChain(k, CHAT, 3, DEV_A);
    for (let i = 0; i < 25; i++) {
      const { n, key } = send.next();
      expect(n).toBe(i);
      expect(toHex(messageKeyAt(k, CHAT, 3, DEV_A, n))).toBe(toHex(key));
    }
  });

  it('every message key is different, and devices/epochs/chats never share a chain', () => {
    const k = newEpochKey();
    const seen = new Set<string>();
    for (const [dev, ep, chat] of [[DEV_A, 1, CHAT], [DEV_B, 1, CHAT], [DEV_A, 2, CHAT], [DEV_A, 1, 'other']] as const) {
      for (let n = 0; n < 10; n++) seen.add(toHex(messageKeyAt(k, chat, ep, dev, n)));
    }
    expect(seen.size).toBe(40);
  });

  it('a chain can resume from a later index', () => {
    const k = newEpochKey();
    const a = new SendChain(k, CHAT, 1, DEV_A, 7);
    expect(a.nextIndex).toBe(7);
    expect(toHex(a.next().key)).toBe(toHex(messageKeyAt(k, CHAT, 1, DEV_A, 7)));
  });

  it('one-way: a step reveals neither the earlier step nor earlier message keys', () => {
    const k = newEpochKey();
    const c0 = chainStart(k, CHAT, 1, DEV_A);
    const c1 = chainStep(c0);
    const m0 = chainMessageKey(c0);
    // Everything reachable forwards from c1 must not contain c0 or m0.
    let c = c1;
    for (let i = 0; i < 50; i++) {
      expect(equalBytes(c, c0)).toBe(false);
      expect(equalBytes(chainMessageKey(c), m0)).toBe(false);
      c = chainStep(c);
    }
  });

  it('destroy() wipes the chain and stops it', () => {
    const send = new SendChain(newEpochKey(), CHAT, 1, DEV_A);
    send.next();
    send.destroy();
    expect(send.exhausted).toBe(true);
    expectCryptoError(() => send.next());
  });

  it('the chain stops at its limit', () => {
    const send = new SendChain(newEpochKey(), CHAT, 1, DEV_A, CHAIN_LIMIT - 1);
    send.next();
    expect(send.exhausted).toBe(true);
    expectCryptoError(() => send.next());
    expectCryptoError(() => messageKeyAt(newEpochKey(), CHAT, 1, DEV_A, CHAIN_LIMIT));
  });

  it('a message near the end of a chain is still quick to read (low-end phones)', () => {
    const k = newEpochKey();
    const t = performance.now();
    messageKeyAt(k, CHAT, 1, DEV_A, CHAIN_LIMIT - 1);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe('when a fresh key is due', () => {
  const now = 1_000_000_000_000;
  const cur = { epoch: 4, createdAt: now - 1000, members: [ALI, SARA] };

  it('first message, member change, 24 h, 1 h protective, used-up chain', () => {
    expect(epochNeeded(null, [ALI, SARA], now)).toBe('first');
    expect(epochNeeded(cur, [SARA, ALI], now)).toBe(null);
    expect(epochNeeded(cur, [ALI, SARA, EVE], now)).toBe('member');
    expect(epochNeeded(cur, [ALI], now)).toBe('member');
    expect(epochNeeded({ ...cur, createdAt: now - EPOCH_LIFETIME_MS }, [ALI, SARA], now)).toBe('time');
    expect(epochNeeded({ ...cur, createdAt: now - EPOCH_LIFETIME_MS + 1 }, [ALI, SARA], now)).toBe(null);
    // protective mode: after 1 h, saved as plain 'time' (never reveals a rooted phone)
    expect(epochNeeded({ ...cur, createdAt: now - PROTECTIVE_EPOCH_LIFETIME_MS }, [ALI, SARA], now, { protective: true })).toBe('time');
    expect(epochNeeded({ ...cur, createdAt: now - PROTECTIVE_EPOCH_LIFETIME_MS + 1 }, [ALI, SARA], now, { protective: true })).toBe(null);
    expect(epochNeeded({ ...cur, createdAt: now - PROTECTIVE_EPOCH_LIFETIME_MS }, [ALI, SARA], now)).toBe(null);
    expect(epochNeeded(cur, [ALI, SARA], now, { chainUsedUp: true })).toBe('time');
    // Reset my keys (3e-e): keys made before my reset are replaced on my next send; later ones are kept
    expect(epochNeeded(cur, [ALI, SARA], now, { resetAt: cur.createdAt + 1 })).toBe('reset');
    expect(epochNeeded(cur, [ALI, SARA], now, { resetAt: cur.createdAt })).toBe(null);
    expect(epochNeeded(cur, [ALI, SARA], now, { resetAt: null })).toBe(null);
    // a member change still wins (it also needs a fresh key)
    expect(epochNeeded(cur, [ALI], now, { resetAt: cur.createdAt + 1 })).toBe('member');
  });

  it('cooldowns: refresh 1 h, reset 72 h', () => {
    expect(REFRESH_COOLDOWN_MS).toBe(3_600_000);
    expect(RESET_COOLDOWN_MS).toBe(259_200_000);
    expect(cooldownLeft(null, REFRESH_COOLDOWN_MS, now)).toBe(0);
    expect(cooldownLeft(now - 1000, REFRESH_COOLDOWN_MS, now)).toBe(REFRESH_COOLDOWN_MS - 1000);
    expect(cooldownLeft(now - REFRESH_COOLDOWN_MS, REFRESH_COOLDOWN_MS, now)).toBe(0);
  });
});
