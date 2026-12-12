import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, sodium } from '../sodium';
import { isCryptoError, type CryptoErrorCode } from '../errors';
import { fromHex, fromUtf8, toHex, utf8 } from '../bytes';
import { MEDIA_HEADER_BYTES, PIECE_BYTES, lockFile, newFileKey, unlockFile } from '../media';
import { MIN_PADDED_BYTES, padme, paddedPlainSize } from '../padme';
import { MEDIA_V1 } from './media-fixtures';

beforeAll(initCrypto);

const CHAT = 'chat-1';
const CIPHER_PIECE = PIECE_BYTES + 16;

async function expectCode(p: Promise<unknown>, ...codes: CryptoErrorCode[]) {
  try {
    await p;
  } catch (e) {
    if (isCryptoError(e) && codes.includes(e.code)) return;
    throw new Error(`Expected CryptoError ${codes.join('/')} but got: ${String(e)}`);
  }
  throw new Error(`Expected CryptoError ${codes.join('/')} but nothing was thrown`);
}

/** Deterministic pseudo-random bytes (so a failure is reproducible). */
function pattern(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

async function bytesOf(b: Blob): Promise<Uint8Array> {
  return new Uint8Array(await b.arrayBuffer());
}

async function lockedBytes(n: number, key = newFileKey()) {
  const data = pattern(n);
  const locked = await lockFile(new Blob([data as BlobPart]), key, { chatId: CHAT });
  return { data, key, locked, raw: await bytesOf(locked.blob) };
}

const blobOf = (u: Uint8Array) => new Blob([u as BlobPart]);

describe('Padmé size classes', () => {
  it('never smaller than the input, deterministic, whole numbers', () => {
    for (let n = 0; n < 5000; n++) {
      const p = padme(n);
      expect(p).toBeGreaterThanOrEqual(n);
      expect(Number.isInteger(p)).toBe(true);
      expect(padme(n)).toBe(p);
    }
  });

  it('adds at most 12% (sizes from 1 KiB up), also for huge sizes', () => {
    let worst = 0;
    for (let n = 1024; n < 3_000_000; n += 37) worst = Math.max(worst, (padme(n) - n) / n);
    for (const n of [2 ** 31 + 1, 2 ** 32 - 1, 2 ** 40 + 12345, 2 ** 52 + 1]) worst = Math.max(worst, (padme(n) - n) / n);
    expect(worst).toBeLessThanOrEqual(0.12);
  });

  it('is monotonic and exact on powers of two', () => {
    let prev = 0;
    for (let n = 0; n < 20000; n++) {
      const p = padme(n);
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
    for (let e = 1; e < 50; e++) expect(padme(2 ** e)).toBe(2 ** e);
  });

  it('puts close sizes in the same class (that is the point)', () => {
    expect(padme(1_000_001)).toBe(padme(1_000_700));
    expect(padme(100_001)).toBe(padme(100_050));
  });

  it('small files all look the same (minimum)', () => {
    expect(paddedPlainSize(8)).toBe(MIN_PADDED_BYTES);
    expect(paddedPlainSize(8 + 700)).toBe(MIN_PADDED_BYTES);
    expect(paddedPlainSize(MIN_PADDED_BYTES + 1)).toBeGreaterThan(MIN_PADDED_BYTES);
  });

  it('rejects bad lengths', () => {
    expect(() => padme(-1)).toThrow();
    expect(() => padme(1.5)).toThrow();
  });
});

describe('lock / unlock a file', () => {
  const sizes = [0, 1, 7, 1016, 1017, PIECE_BYTES - 9, PIECE_BYTES - 8, PIECE_BYTES - 1, PIECE_BYTES, PIECE_BYTES + 1, 3 * PIECE_BYTES + 5, 1_000_000];
  for (const n of sizes) {
    it(`round-trips ${n} bytes exactly`, async () => {
      const { data, key, locked } = await lockedBytes(n);
      expect(locked.realSize).toBe(n);
      const back = await unlockFile(locked.blob, key, { chatId: CHAT });
      expect(back.size).toBe(n);
      expect(toHex(await bytesOf(back))).toBe(toHex(data));
    });
  }

  it('stored size = header + padded plain + 16 per piece (what the server sees)', async () => {
    for (const n of [0, 5, 5000, PIECE_BYTES, 200_000]) {
      const { locked } = await lockedBytes(n);
      const plain = paddedPlainSize(8 + n);
      const pieces = Math.ceil(plain / PIECE_BYTES);
      expect(locked.storedSize).toBe(MEDIA_HEADER_BYTES + plain + 16 * pieces);
    }
  });

  it('two files of nearly the same size are stored with the same size', async () => {
    const a = await lockedBytes(300_000);
    const b = await lockedBytes(300_400);
    expect(a.locked.storedSize).toBe(b.locked.storedSize);
  });

  it('each file gets its own id and different locked bytes, even for the same input', async () => {
    const key = newFileKey();
    const data = blobOf(pattern(5000));
    const a = await lockFile(data, key, { chatId: CHAT });
    const b = await lockFile(data, key, { chatId: CHAT });
    expect(toHex(a.fileId)).not.toBe(toHex(b.fileId));
    expect(toHex(await bytesOf(a.blob))).not.toBe(toHex(await bytesOf(b.blob)));
  });

  it('the locked bytes do not contain the plain bytes', async () => {
    const marker = utf8('SWEET-SECRET-MARKER-0123456789');
    const key = newFileKey();
    const { blob } = await lockFile(blobOf(marker), key, { chatId: CHAT });
    expect(toHex(await bytesOf(blob))).not.toContain(toHex(marker));
  });

  it('works with every yield setting (screen stays responsive)', async () => {
    for (const yieldEvery of [1, 2, 8, 16]) {
      const key = newFileKey();
      const data = pattern(5 * PIECE_BYTES + 3);
      const { blob } = await lockFile(blobOf(data), key, { chatId: CHAT, yieldEvery });
      const back = await unlockFile(blob, key, { chatId: CHAT, yieldEvery });
      expect(toHex(await bytesOf(back))).toBe(toHex(data));
    }
  });

  it('hands control back to the screen while working', async () => {
    const key = newFileKey();
    // Other timers get their turn BETWEEN pieces: count how often a 1 ms timer fires while a 40-piece
    // file is locked and opened with a yield after every piece (an idle fast machine can't finish before the first tick).
    let ticks = 0;
    const timer = setInterval(() => ticks++, 1);
    const { blob } = await lockFile(blobOf(pattern(40 * PIECE_BYTES)), key, { chatId: CHAT, yieldEvery: 1 });
    await unlockFile(blob, key, { chatId: CHAT, yieldEvery: 1 });
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(0);
  });

  it('big file (50 MB) round-trips and stays responsive', async () => {
    const key = newFileKey();
    const n = 50 * 1024 * 1024;
    const big = pattern(n, 7);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 5);
    const t0 = Date.now();
    const { blob, storedSize } = await lockFile(blobOf(big), key, { chatId: CHAT });
    const back = await unlockFile(blob, key, { chatId: CHAT });
    const ms = Date.now() - t0;
    clearInterval(timer);
    expect(back.size).toBe(n);
    const a = sodium().crypto_hash_sha256(big);
    const b = sodium().crypto_hash_sha256(await bytesOf(back));
    expect(toHex(b)).toBe(toHex(a));
    expect(storedSize).toBeLessThan(n * 1.13);
    expect(ticks).toBeGreaterThan(0); // the event loop was never blocked for the whole job
    console.log(`50 MB lock+unlock: ${ms} ms, stored ${storedSize} bytes (+${(((storedSize - n) / n) * 100).toFixed(1)}%)`);
  }, 120_000);
});

describe('anything wrong = MEDIA_CORRUPT, never garbage', () => {
  const open = (raw: Uint8Array, key: Uint8Array, chatId = CHAT) => unlockFile(blobOf(raw), key, { chatId });

  it('wrong key', async () => {
    const { raw } = await lockedBytes(5000);
    await expectCode(open(raw, newFileKey()), 'MEDIA_CORRUPT');
  });

  it('wrong chat (a locked file moved to another chat)', async () => {
    const { raw, key } = await lockedBytes(5000);
    await expectCode(open(raw, key, 'chat-2'), 'MEDIA_CORRUPT');
  });

  it('wrong file id (header edited, or pieces moved under another header)', async () => {
    const a = await lockedBytes(5 * PIECE_BYTES);
    const b = await lockedBytes(5 * PIECE_BYTES, a.key);
    const moved = a.raw.slice();
    moved.set(b.raw.subarray(3, 19), 3); // a's pieces under b's file id
    await expectCode(open(moved, a.key), 'MEDIA_CORRUPT');
    // a piece of b put into a
    const mixed = a.raw.slice();
    mixed.set(b.raw.subarray(MEDIA_HEADER_BYTES, MEDIA_HEADER_BYTES + CIPHER_PIECE), MEDIA_HEADER_BYTES);
    await expectCode(open(mixed, a.key), 'MEDIA_CORRUPT');
  });

  it('a flipped bit anywhere (header, every piece, tag)', async () => {
    const { raw, key } = await lockedBytes(3 * PIECE_BYTES);
    const spots = [0, 1, 2, 3, 10, 19, 22, 23, MEDIA_HEADER_BYTES, MEDIA_HEADER_BYTES + 100, MEDIA_HEADER_BYTES + CIPHER_PIECE - 1, MEDIA_HEADER_BYTES + CIPHER_PIECE, raw.length - 1, raw.length - 20];
    for (const at of spots) {
      const bad = raw.slice();
      bad[at] ^= 0x01;
      await expectCode(open(bad, key), 'MEDIA_CORRUPT', 'UNSUPPORTED_VERSION');
    }
  });

  it('two pieces swapped', async () => {
    const { raw, key } = await lockedBytes(4 * PIECE_BYTES);
    const p = (i: number) => raw.slice(MEDIA_HEADER_BYTES + i * CIPHER_PIECE, MEDIA_HEADER_BYTES + (i + 1) * CIPHER_PIECE);
    const swapped = raw.slice();
    swapped.set(p(2), MEDIA_HEADER_BYTES + 1 * CIPHER_PIECE);
    swapped.set(p(1), MEDIA_HEADER_BYTES + 2 * CIPHER_PIECE);
    await expectCode(open(swapped, key), 'MEDIA_CORRUPT');
  });

  it('last piece dropped (cut at a piece boundary)', async () => {
    const { raw, key, locked } = await lockedBytes(4 * PIECE_BYTES);
    expect(locked.storedSize).toBeGreaterThan(MEDIA_HEADER_BYTES + 3 * CIPHER_PIECE);
    const cut = raw.slice(0, raw.length - (raw.length - MEDIA_HEADER_BYTES) % CIPHER_PIECE || raw.length - CIPHER_PIECE);
    await expectCode(open(cut, key), 'MEDIA_CORRUPT');
  });

  it('a middle piece dropped', async () => {
    const { raw, key } = await lockedBytes(4 * PIECE_BYTES);
    const gone = new Uint8Array(raw.length - CIPHER_PIECE);
    gone.set(raw.subarray(0, MEDIA_HEADER_BYTES + CIPHER_PIECE));
    gone.set(raw.subarray(MEDIA_HEADER_BYTES + 2 * CIPHER_PIECE), MEDIA_HEADER_BYTES + CIPHER_PIECE);
    await expectCode(open(gone, key), 'MEDIA_CORRUPT');
  });

  it('an extra piece added (copy of the first piece, or random bytes)', async () => {
    const { raw, key } = await lockedBytes(3 * PIECE_BYTES);
    const first = raw.subarray(MEDIA_HEADER_BYTES, MEDIA_HEADER_BYTES + CIPHER_PIECE);
    const longer = new Uint8Array(raw.length + first.length);
    longer.set(raw);
    longer.set(first, raw.length);
    await expectCode(open(longer, key), 'MEDIA_CORRUPT');
    const junk = new Uint8Array(raw.length + 100);
    junk.set(raw);
    junk.set(pattern(100, 9), raw.length);
    await expectCode(open(junk, key), 'MEDIA_CORRUPT');
  });

  it('cut in the middle of a piece, or almost empty', async () => {
    const { raw, key } = await lockedBytes(3 * PIECE_BYTES);
    await expectCode(open(raw.slice(0, raw.length - 1), key), 'MEDIA_CORRUPT');
    await expectCode(open(raw.slice(0, raw.length - 500), key), 'MEDIA_CORRUPT');
    await expectCode(open(raw.slice(0, MEDIA_HEADER_BYTES + 5), key), 'MEDIA_CORRUPT');
    await expectCode(open(raw.slice(0, MEDIA_HEADER_BYTES), key), 'MEDIA_CORRUPT');
    await expectCode(open(new Uint8Array(0), key), 'MEDIA_CORRUPT');
  });

  it('not a Sweet file at all', async () => {
    await expectCode(open(pattern(5000, 3), newFileKey()), 'MEDIA_CORRUPT');
  });

  it('unknown version is refused, never guessed', async () => {
    const { raw, key } = await lockedBytes(100);
    const v2 = raw.slice();
    v2[1] = 0x02;
    await expectCode(open(v2, key), 'UNSUPPORTED_VERSION');
  });

  it('padding that is not zero, or a lied real length, is refused', async () => {
    // Build a hand-made locked file with the same keys/format but a bad inside.
    const key = newFileKey();
    const { raw, fileId } = await (async () => {
      const r = await lockFile(blobOf(utf8('hello')), key, { chatId: CHAT });
      return { raw: await bytesOf(r.blob), fileId: r.fileId };
    })();
    const sod = sodium();
    const head = raw.slice(0, MEDIA_HEADER_BYTES);
    const where = (await import('../context')).ctx('media.file', CHAT, toHex(fileId));
    const { encodeParts, u32be } = await import('../bytes');
    const nonce = new Uint8Array(24);
    const ad = encodeParts(head, u32be(0), new Uint8Array([1]), where);
    const makeFile = (plain: Uint8Array) => {
      const ct = sod.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad, null, nonce, key);
      const f = new Uint8Array(head.length + ct.length);
      f.set(head);
      f.set(ct, head.length);
      return f;
    };
    const good = new Uint8Array(MIN_PADDED_BYTES);
    new DataView(good.buffer).setUint32(4, 5, false);
    good.set(utf8('hello'), 8);
    expect(fromUtf8(new Uint8Array(await bytesOf(await open(makeFile(good), key)))).length).toBe(5);

    const dirty = good.slice();
    dirty[500] = 1; // padding byte not zero
    await expectCode(open(makeFile(dirty), key), 'MEDIA_CORRUPT');

    const lie = good.slice();
    new DataView(lie.buffer).setUint32(4, 100000, false); // says 100000 bytes, only 1016 fit
    await expectCode(open(makeFile(lie), key), 'MEDIA_CORRUPT');

    const wrongClass = new Uint8Array(MIN_PADDED_BYTES + 100); // not the size class its length leads to
    new DataView(wrongClass.buffer).setUint32(4, 5, false);
    wrongClass.set(utf8('hello'), 8);
    await expectCode(open(makeFile(wrongClass), key), 'MEDIA_CORRUPT');
  });

  it('bad inputs from our own code are refused', async () => {
    await expectCode(lockFile(blobOf(utf8('x')), new Uint8Array(5), { chatId: CHAT }), 'BAD_INPUT');
    await expectCode(lockFile(blobOf(utf8('x')), newFileKey(), { chatId: CHAT, fileId: new Uint8Array(3) }), 'BAD_INPUT');
    await expectCode(unlockFile(blobOf(utf8('x')), new Uint8Array(5), { chatId: CHAT }), 'BAD_INPUT');
  });
});

describe('Media v1 stays readable forever', () => {
  const KEY = fromHex('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
  const FILE_ID = fromHex('a1a2a3a4a5a6a7a8a9aaabacadaeafb0');

  it('a small locked file made today opens with every future version', async () => {
    const out = await unlockFile(blobOf(fromHex(MEDIA_V1.small)), KEY, { chatId: 'chat-1' });
    expect(fromUtf8(await bytesOf(out))).toBe('Sweet media v1 🍬');
  });

  it('locking is reproducible (exact bytes, hash of a 3-piece file)', async () => {
    const data = pattern(2 * PIECE_BYTES + 123, 42);
    const { blob } = await lockFile(blobOf(data), KEY, { chatId: 'chat-1', fileId: FILE_ID });
    const sha = toHex(sodium().crypto_hash_sha256(await bytesOf(blob)));
    expect(sha).toBe(MEDIA_V1.threePieceSha256);
  });
});
