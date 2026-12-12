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

describe('locked file reference inside the lock (Phase 4 4b)', () => {
  const media = {
    path: 'chat-1/00112233445566778899aabbccddeeff',
    key: 'A'.repeat(43),
    size: 123456,
    mime: 'image/jpeg',
    width: 800,
    height: 600,
    preview: 'AAECAwQFBgcICQ==',
  };
  const p = { type: 'image', content: null, replyToId: null, fileName: null, mediaUrl: null, media };

  it('round-trips', () => {
    expect(decodePayload(encodePayload(p)).media).toEqual(media);
  });

  it('works with a REAL chat id: two user ids joined (73 characters), the bug found 2026-12-05', () => {
    const chat = '11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222';
    expect(chat.length).toBe(73);
    const m = { ...media, path: chat + '/00112233445566778899aabbccddeeff' };
    expect(decodePayload(encodePayload({ ...p, media: m })).media).toEqual(m);
  });

  it('works without width, height and preview', () => {
    const small = { path: media.path, key: media.key, size: 5, mime: 'image/png' };
    expect(decodePayload(encodePayload({ ...p, media: small })).media).toEqual(small);
  });

  it('refuses bad references when sending', () => {
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, path: '../../etc/passwd' } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, path: 'chat-1/NOTHEX' } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, path: 'a'.repeat(129) + '/00112233445566778899aabbccddeeff' } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, key: 'short' } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, size: -1 } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, size: 1.5 } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, mime: 'image/jpeg; evil' } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, width: 0 } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, preview: 'x'.repeat(4001) } }));
    throwsCrypto(() => encodePayload({ ...p, media: { ...media, preview: 'data:image/jpeg;base64,AAAA' } }));
  });

  it('drops a bad reference when reading (a sender can lie, the reader never trusts it)', () => {
    const lie = (m: unknown) => new TextEncoder().encode(JSON.stringify({ v: 1, t: 'image', c: null, r: null, m }));
    expect(decodePayload(lie({ p: '../x', k: 'A'.repeat(43), s: 1, y: 'image/png' })).media).toBeUndefined();
    expect(decodePayload(lie({ p: media.path, k: 'bad', s: 1, y: 'image/png' })).media).toBeUndefined();
    expect(decodePayload(lie('text')).media).toBeUndefined();
    expect(decodePayload(lie(null)).media).toBeUndefined();
  });

  it('a message without a reference has no media key (older senders)', () => {
    expect('media' in decodePayload(encodePayload({ type: 'text', content: 'hi', replyToId: null }))).toBe(false);
  });
});

describe('locked voice notes and documents (Phase 4 4c)', () => {
  const base = { path: 'chat-1/00112233445566778899aabbccddeeff', key: 'A'.repeat(43), size: 4242, mime: 'audio/webm' };
  const p = (media: object) => ({ type: 'voice', content: 'Voice Note', replyToId: null, media: media as never });

  it('a voice note keeps its length in seconds', () => {
    expect(decodePayload(encodePayload(p({ ...base, duration: 12.345 }))).media?.duration).toBe(12.35);
    expect(decodePayload(encodePayload(p({ ...base, duration: 0 }))).media?.duration).toBe(0);
  });

  it('a bad length is refused when sending and dropped when reading', () => {
    throwsCrypto(() => encodePayload(p({ ...base, duration: -1 })));
    throwsCrypto(() => encodePayload(p({ ...base, duration: 86401 })));
    throwsCrypto(() => encodePayload(p({ ...base, duration: Number.NaN })));
    const lie = new TextEncoder().encode(JSON.stringify({ v: 1, t: 'voice', c: null, r: null, m: { p: base.path, k: base.key, s: 1, y: 'audio/webm', d: 'long' } }));
    expect(decodePayload(lie).media).toBeUndefined();
  });

  it('a long real type works (Word, Excel, PowerPoint documents)', () => {
    for (const mime of [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.ms-excel',
      'application/pdf',
      'application/octet-stream',
    ]) {
      expect(decodePayload(encodePayload({ ...p({ ...base, mime }), type: 'file' })).media?.mime).toBe(mime);
    }
  });

  it('a type with parameters or a missing type is refused (the app cleans it first)', () => {
    throwsCrypto(() => encodePayload(p({ ...base, mime: 'audio/webm;codecs=opus' })));
    throwsCrypto(() => encodePayload(p({ ...base, mime: '' })));
    throwsCrypto(() => encodePayload(p({ ...base, mime: 'application/' + 'x'.repeat(128) })));
  });

  it('the real file name travels inside the lock', () => {
    const f = { type: 'file', content: 'Résumé final (2).pdf', replyToId: null, fileName: 'Résumé final (2).pdf', media: { ...base, mime: 'application/pdf' } };
    const back = decodePayload(encodePayload(f));
    expect(back.fileName).toBe('Résumé final (2).pdf');
    expect(back.media?.mime).toBe('application/pdf');
  });
});
