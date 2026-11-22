import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, generateKey, generateSigningKeyPair, randomBytes } from '../crypto';
import { isCryptoError } from '../crypto/errors';
import {
  countUnread,
  decodeReceipt,
  encodeReceipt,
  furthest,
  isAhead,
  lockReceipt,
  readIds,
  signReceipt,
  unlockReceipt,
  verifyReceipt,
} from './receiptCodec';

beforeAll(initCrypto);

const CHAT = 'chat-1';
const ALI = '11111111-1111-4111-8111-111111111111';
const SARA = '22222222-2222-4222-8222-222222222222';
const DEV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M = { at: '2026-11-22T10:00:00.123456+00:00', id: 'm2' };

function throwsCrypto(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    expect(isCryptoError(e)).toBe(true);
    return;
  }
  throw new Error('expected CryptoError');
}

describe('receipt format', () => {
  it('round-trips and refuses junk / unknown versions', () => {
    expect(decodeReceipt(encodeReceipt(M))).toEqual(M);
    const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
    throwsCrypto(() => decodeReceipt(enc({ v: 2, read: M })));
    throwsCrypto(() => decodeReceipt(enc({ v: 1, read: { at: 'not a time', id: 'x' } })));
    throwsCrypto(() => decodeReceipt(enc({ v: 1, read: { at: M.at, id: '' } })));
    throwsCrypto(() => decodeReceipt(enc({ v: 1 })));
    throwsCrypto(() => decodeReceipt(new Uint8Array([1, 2])));
  });
});

describe('locked receipts', () => {
  it('open only with the right key, chat and person', () => {
    const key = generateKey();
    const enc = lockReceipt(key, CHAT, ALI, M);
    expect(unlockReceipt(key, CHAT, ALI, enc)).toEqual(M);
    throwsCrypto(() => unlockReceipt(generateKey(), CHAT, ALI, enc));
    throwsCrypto(() => unlockReceipt(key, 'other', ALI, enc));
    throwsCrypto(() => unlockReceipt(key, CHAT, SARA, enc)); // can't pass Ali's marker off as Sara's
  });

  it('signature covers the version: an old row replayed as new fails', () => {
    const dev = generateSigningKeyPair();
    const m = { chatId: CHAT, userId: ALI, deviceId: DEV, epoch: 1, n: 3, version: 4, enc: randomBytes(60) };
    const sig = signReceipt(dev.seed, m);
    expect(verifyReceipt(dev.publicKey, m, sig)).toBe(true);
    expect(verifyReceipt(dev.publicKey, { ...m, version: 5 }, sig)).toBe(false);
    expect(verifyReceipt(dev.publicKey, { ...m, userId: SARA }, sig)).toBe(false);
    expect(verifyReceipt(dev.publicKey, { ...m, chatId: 'other' }, sig)).toBe(false);
    expect(verifyReceipt(dev.publicKey, { ...m, enc: randomBytes(60) }, sig)).toBe(false);
    expect(verifyReceipt(generateSigningKeyPair().publicKey, m, sig)).toBe(false);
  });

  it('a reaction signature is not a receipt signature', async () => {
    const { signReactions } = await import('./reactionCodec');
    const dev = generateSigningKeyPair();
    const m = { chatId: CHAT, userId: ALI, deviceId: DEV, epoch: 1, n: 3, version: 1, enc: randomBytes(40) };
    expect(verifyReceipt(dev.publicKey, m, signReactions(dev.seed, m))).toBe(false);
  });
});

describe('markers move forwards only', () => {
  const a = { at: '2026-11-22T10:00:00Z', id: 'a' };
  const b = { at: '2026-11-22T10:00:05Z', id: 'b' };
  it('isAhead / furthest', () => {
    expect(isAhead(b, a)).toBe(true);
    expect(isAhead(a, b)).toBe(false);
    expect(isAhead(a, a)).toBe(false);
    expect(isAhead(a, null)).toBe(true);
    expect(furthest(a, b)).toBe(b);
    expect(furthest(b, a)).toBe(b);
    expect(furthest(null, a)).toBe(a);
    expect(furthest(null, null)).toBe(null);
  });
});

describe('ticks and unread counts', () => {
  const msgs = [
    { id: 'm1', sender_id: ALI, created_at: '2026-11-22T09:59:00Z' },
    { id: 'm2', sender_id: SARA, created_at: '2026-11-22T10:00:00.123456Z' },
    { id: 'm3', sender_id: ALI, created_at: '2026-11-22T10:01:00Z' },
    { id: 'm4', sender_id: SARA, created_at: '2026-11-22T10:02:00Z' },
  ];

  it('marker found: everything up to it (by position) is read', () => {
    expect([...readIds(msgs, M)]).toEqual(['m1', 'm2']);
  });

  it('a skewed clock cannot fake a read when the marker message is loaded', () => {
    const skewed = [...msgs, { id: 'm5', sender_id: ALI, created_at: '2026-11-22T09:00:00Z' }];
    expect(readIds(skewed, M).has('m5')).toBe(false);
  });

  it('marker not loaded: falls back to its time', () => {
    expect([...readIds(msgs, { at: '2026-11-22T10:01:30Z', id: 'older-page' })]).toEqual(['m1', 'm2', 'm3']);
    expect(readIds(msgs, null).size).toBe(0);
  });

  it('unread = their messages after my marker, minus hidden', () => {
    expect(countUnread(msgs, ALI, null)).toBe(2);
    expect(countUnread(msgs, ALI, M)).toBe(1);
    expect(countUnread(msgs, ALI, { at: '2026-11-22T10:02:00Z', id: 'm4' })).toBe(0);
    expect(countUnread(msgs, ALI, null, new Set(['m4']))).toBe(1);
    expect(countUnread(msgs, SARA, null)).toBe(2);
  });
});
