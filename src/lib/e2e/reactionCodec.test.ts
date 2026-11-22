import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, generateKey, generateSigningKeyPair, randomBytes } from '../crypto';
import { isCryptoError } from '../crypto/errors';
import {
  applyReaction,
  decodeReactions,
  encodeReactions,
  lockReactions,
  MAX_REACTIONS_PER_CHAT,
  signReactions,
  summarise,
  unlockReactions,
  verifyReactions,
  type ReactionMap,
} from './reactionCodec';

beforeAll(initCrypto);

const CHAT = 'chat-1';
const ALI = '11111111-1111-4111-8111-111111111111';
const SARA = '22222222-2222-4222-8222-222222222222';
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

describe('reaction maps', () => {
  it('set, change, remove; one reaction per message', () => {
    let m = applyReaction({}, 'm1', '❤️');
    m = applyReaction(m, 'm2', '😂');
    m = applyReaction(m, 'm1', '👍'); // change
    expect(m).toEqual({ m2: '😂', m1: '👍' });
    m = applyReaction(m, 'm2', null); // remove
    expect(m).toEqual({ m1: '👍' });
  });

  it('keeps at most the newest MAX reactions', () => {
    let m = {};
    for (let i = 0; i < MAX_REACTIONS_PER_CHAT + 5; i++) m = applyReaction(m, `m${i}`, '❤️');
    expect(Object.keys(m).length).toBe(MAX_REACTIONS_PER_CHAT);
    expect('m0' in m).toBe(false);
    expect(`m${MAX_REACTIONS_PER_CHAT + 4}` in m).toBe(true);
  });

  it('decoding drops junk entries and refuses unknown versions', () => {
    const raw = new TextEncoder().encode(JSON.stringify({ v: 1, r: { a: '❤️', b: 5, c: '', d: 'x'.repeat(40) } }));
    expect(decodeReactions(raw)).toEqual({ a: '❤️' });
    throwsCrypto(() => decodeReactions(new TextEncoder().encode('{"v":2,"r":{}}')));
    throwsCrypto(() => decodeReactions(new Uint8Array([1, 2])));
    expect(decodeReactions(encodeReactions({ x: '🍬' }))).toEqual({ x: '🍬' });
  });
});

describe('locked reactions', () => {
  it('open only with the right key, chat and person', () => {
    const key = generateKey();
    const enc = lockReactions(key, CHAT, ALI, { m1: '❤️' });
    expect(unlockReactions(key, CHAT, ALI, enc)).toEqual({ m1: '❤️' });
    throwsCrypto(() => unlockReactions(generateKey(), CHAT, ALI, enc));
    throwsCrypto(() => unlockReactions(key, 'other', ALI, enc));
    throwsCrypto(() => unlockReactions(key, CHAT, SARA, enc)); // can't pass Ali's row off as Sara's
  });

  it('signature covers the version: an old row replayed as new fails', () => {
    const dev = generateSigningKeyPair();
    const m = { chatId: CHAT, userId: ALI, deviceId: DEV, epoch: 1, n: 3, version: 4, enc: randomBytes(60) };
    const sig = signReactions(dev.seed, m);
    expect(verifyReactions(dev.publicKey, m, sig)).toBe(true);
    expect(verifyReactions(dev.publicKey, { ...m, version: 5 }, sig)).toBe(false);
    expect(verifyReactions(dev.publicKey, { ...m, userId: SARA }, sig)).toBe(false);
    expect(verifyReactions(dev.publicKey, { ...m, enc: randomBytes(60) }, sig)).toBe(false);
    expect(verifyReactions(generateSigningKeyPair().publicKey, m, sig)).toBe(false);
  });
});

describe('summarise for the chat screen', () => {
  it('counts per emoji and marks mine', () => {
    const s = summarise(new Map<string, ReactionMap>([[ALI, { m1: '❤️', m2: '😂' }], [SARA, { m1: '❤️' }]]), ALI);
    expect(s.m1.reactions).toEqual([{ reaction: '❤️', user_id: ALI, count: 2 }]);
    expect(s.m1.userMap).toEqual({ '❤️': ALI });
    expect(s.m2.reactions[0].count).toBe(1);
    const sara = summarise(new Map([[ALI, { m1: '❤️' }]]), SARA);
    expect(sara.m1.userMap).toEqual({});
  });
});
