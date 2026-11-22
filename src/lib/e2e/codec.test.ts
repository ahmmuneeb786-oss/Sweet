import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, generateKey, generateSigningKeyPair, randomBytes } from '../crypto';
import { isCryptoError } from '../crypto/errors';
import { decodePayload, encodePayload, lockMessage, signMessage, unlockMessage, verifyMessage } from './codec';

beforeAll(initCrypto);

const CHAT = 'chat-1';
const MSG = '44444444-4444-4444-8444-444444444444';
const ALI = '11111111-1111-4111-8111-111111111111';
const DEV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function throwsCrypto(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    expect(isCryptoError(e)).toBe(true);
    return;
  }
  throw new Error('expected CryptoError');
}

describe('message payload', () => {
  it('round-trips text, emoji, replies and file names', () => {
    const p = { type: 'text', content: 'hi 🍬 سلام', replyToId: 'r1', fileName: null, mediaUrl: null };
    expect(decodePayload(encodePayload(p))).toEqual(p);
    const f = { type: 'file', content: 'doc.pdf', replyToId: null, fileName: 'doc.pdf', mediaUrl: null };
    expect(decodePayload(encodePayload(f))).toEqual(f);
  });

  it('refuses junk, unknown versions and bad types', () => {
    throwsCrypto(() => decodePayload(new Uint8Array([1, 2, 3])));
    throwsCrypto(() => decodePayload(new TextEncoder().encode('{"v":2,"t":"text"}')));
    throwsCrypto(() => encodePayload({ type: 'Bad Type!', content: 'x', replyToId: null }));
    throwsCrypto(() => encodePayload({ type: 'text', content: 'x'.repeat(70_000), replyToId: null }));
  });
});

describe('locked messages', () => {
  it('opens with the right key in the right place only', () => {
    const key = generateKey();
    const enc = lockMessage(key, CHAT, MSG, { type: 'text', content: 'secret', replyToId: null });
    expect(unlockMessage(key, CHAT, MSG, enc).content).toBe('secret');
    throwsCrypto(() => unlockMessage(generateKey(), CHAT, MSG, enc));
    throwsCrypto(() => unlockMessage(key, 'other-chat', MSG, enc)); // moved to another chat
    throwsCrypto(() => unlockMessage(key, CHAT, '55555555-5555-4555-8555-555555555555', enc)); // swapped id
  });

  it('the same text locks to different bytes every time', () => {
    const key = generateKey();
    const a = lockMessage(key, CHAT, MSG, { type: 'text', content: 'same', replyToId: null });
    const b = lockMessage(key, CHAT, MSG, { type: 'text', content: 'same', replyToId: null });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });
});

describe('message signatures', () => {
  it('verifies, and any change breaks it', () => {
    const dev = generateSigningKeyPair();
    const m = { chatId: CHAT, messageId: MSG, senderId: ALI, deviceId: DEV, epoch: 2, n: 5, enc: randomBytes(80) };
    const sig = signMessage(dev.seed, m);
    expect(verifyMessage(dev.publicKey, m, sig)).toBe(true);
    expect(verifyMessage(dev.publicKey, { ...m, n: 6 }, sig)).toBe(false);
    expect(verifyMessage(dev.publicKey, { ...m, epoch: 3 }, sig)).toBe(false);
    expect(verifyMessage(dev.publicKey, { ...m, senderId: '22222222-2222-4222-8222-222222222222' }, sig)).toBe(false);
    expect(verifyMessage(dev.publicKey, { ...m, enc: randomBytes(80) }, sig)).toBe(false);
    expect(verifyMessage(dev.publicKey, { ...m, messageId: 'x' }, sig)).toBe(false);
    expect(verifyMessage(generateSigningKeyPair().publicKey, m, sig)).toBe(false);
    expect(verifyMessage(dev.publicKey, m, new Uint8Array(10))).toBe(false);
  });
});

describe('GIF link inside the lock (3c-c)', () => {
  it('round-trips an https link; refuses or drops anything else', () => {
    const p = { type: 'gif', content: null, replyToId: null, fileName: null, mediaUrl: 'https://media.giphy.com/media/abc/giphy.gif' };
    expect(decodePayload(encodePayload(p))).toEqual(p);
    throwsCrypto(() => encodePayload({ ...p, mediaUrl: 'http://insecure.example/x.gif' }));
    throwsCrypto(() => encodePayload({ ...p, mediaUrl: 'javascript:alert(1)' }));
    const sneaky = new TextEncoder().encode(JSON.stringify({ v: 1, t: 'gif', c: null, r: null, u: 'javascript:alert(1)' }));
    expect(decodePayload(sneaky).mediaUrl).toBeNull();
  });

  it('a message without a link decodes with mediaUrl null (older senders)', () => {
    expect(decodePayload(encodePayload({ type: 'text', content: 'hi', replyToId: null })).mediaUrl).toBeNull();
  });
});
