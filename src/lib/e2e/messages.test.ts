import { beforeAll, describe, expect, it, vi } from 'vitest';
import { initCrypto, generateSigningKeyPair, generateHybridKeyPair, toBase64Url, wipe } from '../crypto';
import { messageKeyAt, newEpochKey } from './keys';
import { lockMessage, signMessage } from './codec';

// Fake server: the directory and the chat key come from here.
const state = vi.hoisted(() => ({
  devPub: new Uint8Array(32),
  revokedAt: null as number | null,
  noDevices: false,
  epochKey: new Uint8Array(32),
}));

vi.mock('../supabase', () => ({ supabase: {} }));
vi.mock('./keyring', () => ({
  E2eError: class extends Error {},
  createEpoch: vi.fn(),
  deviceSigningKey: vi.fn(),
  latestEpoch: vi.fn(),
  onWipeKeys: vi.fn(),
  trackChain: (c: unknown) => c,
  publicKeys: vi.fn(async (_me: string, ids: string[]) => {
    const m = new Map();
    for (const id of ids) {
      m.set(id, {
        userId: id,
        signPub: new Uint8Array(32),
        hybridPub: generateHybridKeyPair().publicKey,
        devices: state.noDevices ? [] : [{ deviceId: DEV, signPub: state.devPub, createdAt: 0, revokedAt: state.revokedAt }],
        keyChanged: false,
      });
    }
    return m;
  }),
  openEpochKey: vi.fn(async () => state.epochKey.slice()),
}));

import { decryptMessages, UNVERIFIED_TEXT } from './messages';
import { getMediaRef, isLockedSrc, lockedPathOf, clearMediaRefs } from './lockedSrc';
import type { MediaRef } from './codec';

const CHAT = 'chat-x';
const ME = '11111111-1111-4111-8111-111111111111';
const SARA = '22222222-2222-4222-8222-222222222222';
const DEV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let devSeed: Uint8Array;

beforeAll(async () => {
  await initCrypto();
  const kp = generateSigningKeyPair();
  devSeed = kp.seed;
  state.devPub = kp.publicKey;
  state.epochKey = newEpochKey();
});

function row(id: string, n: number, text: string, extra: Record<string, unknown> = {}, sender = SARA, media?: MediaRef) {
  const mk = messageKeyAt(state.epochKey, CHAT, 1, DEV, n);
  const enc = lockMessage(mk, CHAT, id, { type: media ? 'image' : 'text', content: text, replyToId: null, ...(media ? { media } : {}) });
  wipe(mk);
  const sig = signMessage(devSeed, { chatId: CHAT, messageId: id, senderId: sender, deviceId: DEV, epoch: 1, n, enc });
  return {
    id, chat_id: CHAT, sender_id: sender, content: null, type: 'e2e', created_at: new Date(1000 + n).toISOString(),
    enc: toBase64Url(enc), key_epoch: 1, key_device: DEV, key_n: n, sig: toBase64Url(sig), ...extra,
  };
}

describe('decryptMessages', () => {
  it('a device registered AFTER the keys were cached is still recognised (bug 2026-11-20)', async () => {
    const NEW = '44444444-4444-4444-8444-444444444444';
    state.noDevices = true; // first lookup (e.g. opening the chat): no device keys yet
    await decryptMessages(ME, [{ ...row('x0', 0, 'early', {}, NEW), key_device: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }]);
    state.noDevices = false; // then their device registers and sends
    const out = await decryptMessages(ME, [row('x1', 1, 'hello', {}, NEW)]);
    expect(out[0].content).toBe('hello');
  });

  it('opens a batch in any order, and leaves plain rows alone', async () => {
    const rows = [row('m5', 5, 'five'), row('m0', 0, 'zero'), row('m9', 9, 'nine'),
      { id: 'p', chat_id: CHAT, sender_id: SARA, content: 'plain hi', type: 'text', created_at: new Date().toISOString() }];
    const out = await decryptMessages(ME, rows);
    expect(out.map((r) => r.content)).toEqual(['five', 'zero', 'nine', 'plain hi']);
    expect(out[0].type).toBe('text');
    expect(out[0].e2e).toBe('ok');
  });

  it('a tampered message is not shown', async () => {
    const r = row('m1', 1, 'real');
    const bad = { ...r, key_n: 2 }; // claims another step
    const out = await decryptMessages(ME, [bad]);
    expect(out[0].content).toBe(UNVERIFIED_TEXT);
    expect(out[0].e2e).toBe('unverified');
  });

  it('a deleted message is an empty tombstone', async () => {
    const out = await decryptMessages(ME, [{ ...row('m2', 2, 'gone'), is_deleted: true, enc: null }]);
    expect(out[0].content).toBeNull();
  });

  it('messages from a removed device after its removal are refused', async () => {
    state.revokedAt = 1000 + 3; // removed between step 2 and step 4
    // (a sender not seen before, so the 5-minute key cache doesn't hide the removal)
    const ZED = '33333333-3333-4333-8333-333333333333';
    const out = await decryptMessages(ME, [row('a', 2, 'before', {}, ZED), row('b', 4, 'after', {}, ZED)]);
    expect(out[0].content).toBe('before');
    expect(out[1].e2e).toBe('unverified');
    state.revokedAt = null;
  });
});

describe('locked photos (Phase 4 4b)', () => {
  const ref = (chat: string): MediaRef => ({ path: chat + '/00112233445566778899aabbccddeeff', key: 'A'.repeat(43), size: 1234, mime: 'image/jpeg', width: 10, height: 20 });

  it('a locked photo gets a local id + its reference, and the id is remembered', async () => {
    clearMediaRefs();
    const out = await decryptMessages(ME, [row('ph1', 20, '', {}, SARA, ref(CHAT))]);
    expect(out[0].type).toBe('image');
    const src = (out[0] as { media_url?: string }).media_url!;
    expect(isLockedSrc(src)).toBe(true);
    expect(lockedPathOf(src)).toBe(CHAT + '/00112233445566778899aabbccddeeff');
    expect((out[0] as { media_ref?: MediaRef }).media_ref).toEqual(ref(CHAT));
    expect(getMediaRef(src)).toEqual(ref(CHAT));
  });

  it('a reference into ANOTHER chat folder is ignored (a sender can not show a file from another chat)', async () => {
    clearMediaRefs();
    const out = await decryptMessages(ME, [row('ph2', 21, '', {}, SARA, ref('other-chat'))]);
    expect((out[0] as { media_url?: string }).media_url).toBeUndefined();
    expect((out[0] as { media_ref?: MediaRef }).media_ref).toBeUndefined();
    expect(out[0].e2e).toBe('ok');
  });

  it('a message without media has no media fields', async () => {
    const out = await decryptMessages(ME, [row('ph3', 22, 'hi')]);
    expect('media_ref' in out[0]).toBe(false);
  });
});
