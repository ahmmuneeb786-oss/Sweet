// "Media v1": lock and unlock a whole file (photo, voice note, video, document)
// on the device, so the server only ever stores locked bytes. See FORMATS.md.
//
// - The file gets its OWN random 32-byte key (kept inside the locked message).
// - It is cut into 64 KiB pieces; each piece is locked with XChaCha20-Poly1305.
//   A piece's checked data = header + its number + "is this the last piece" +
//   where it belongs (chat id, file id). So pieces can't be swapped, reordered,
//   cut off, added, or moved into another file or chat, and each piece opens
//   on its own (a video can later jump into the middle).
// - Inside the lock: [u64 real length][file bytes][zero padding]. The padding
//   brings the total to a Padmé size class (padme.ts): the server never learns
//   the exact size.
// Work is done piece by piece and hands control back to the screen every few
// pieces, so low-end phones never freeze.
import { CryptoError } from './errors';
import { concatBytes, encodeParts, readU32be, requireLength, toHex, u32be, wipe } from './bytes';
import { ctx } from './context';
import { KEY_BYTES, TAG_BYTES, generateKey } from './aead';
import { randomBytes, sodium } from './sodium';
import { paddedPlainSize } from './padme';

export const MEDIA_SUITE = 0x20;
export const PIECE_BYTES = 65536;
export const MEDIA_HEADER_BYTES = 24; // 3 common + 16 file id + 4 piece size + 1 flags
const LENGTH_FIELD = 8;
const FILE_ID_BYTES = 16;
const NONCE_BYTES = 24;
/** Hard ceiling inside the core. The app sets its own, smaller limit (50 MB). */
export const MAX_MEDIA_BYTES = 2 ** 32;
const CIPHER_PIECE = PIECE_BYTES + TAG_BYTES;

export interface MediaOptions {
  chatId: string;
  /** Hand control back to the screen every N pieces (full 16, reduced 8, minimal 2). Default 16. */
  yieldEvery?: number;
  /** TESTS ONLY: fix the file id so output is reproducible. Never pass this in the app. */
  fileId?: Uint8Array;
}

export interface LockedMedia {
  blob: Blob;
  fileId: Uint8Array;
  realSize: number;
  /** Size of the locked file as the server will see it. */
  storedSize: number;
}

/** A new random key for ONE file. Never reuse it for another file. */
export function newFileKey(): Uint8Array {
  return generateKey();
}

function corrupt(): never {
  // Same error for every reason, on purpose (like the rest of the crypto core).
  throw new CryptoError('MEDIA_CORRUPT', "This file was changed and can't be opened");
}

function header(fileId: Uint8Array): Uint8Array {
  return concatBytes(new Uint8Array([0x53, 0x01, MEDIA_SUITE]), fileId, u32be(PIECE_BYTES), new Uint8Array([0x00]));
}

function nonceFor(index: number): Uint8Array {
  const n = new Uint8Array(NONCE_BYTES);
  new DataView(n.buffer).setUint32(NONCE_BYTES - 4, index, false);
  return n;
}

function pieceAd(head: Uint8Array, index: number, last: boolean, where: Uint8Array): Uint8Array {
  return encodeParts(head, u32be(index), new Uint8Array([last ? 1 : 0]), where);
}

function whereOf(chatId: string, fileId: Uint8Array): Uint8Array {
  return ctx('media.file', chatId, toHex(fileId));
}

function pause(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

function yieldEveryOf(o: MediaOptions): number {
  const n = o.yieldEvery ?? 16;
  return Number.isInteger(n) && n >= 1 ? n : 16;
}

function writeU64(view: DataView, off: number, n: number) {
  view.setUint32(off, Math.floor(n / 2 ** 32), false);
  view.setUint32(off + 4, n % 2 ** 32, false);
}

function readU64(view: DataView, off: number): number {
  const n = view.getUint32(off, false) * 2 ** 32 + view.getUint32(off + 4, false);
  if (!Number.isSafeInteger(n)) corrupt();
  return n;
}

/** Lock a file. The result is what gets uploaded. */
export async function lockFile(file: Blob, key: Uint8Array, opts: MediaOptions): Promise<LockedMedia> {
  requireLength(key, KEY_BYTES, 'File key');
  const realSize = file.size;
  if (realSize > MAX_MEDIA_BYTES) throw new CryptoError('BAD_INPUT', 'File too big');
  const fileId = opts.fileId ?? randomBytes(FILE_ID_BYTES);
  requireLength(fileId, FILE_ID_BYTES, 'File id');
  const where = whereOf(opts.chatId, fileId);
  const head = header(fileId);
  const plainTotal = paddedPlainSize(LENGTH_FIELD + realSize);
  const pieces = Math.ceil(plainTotal / PIECE_BYTES);
  const every = yieldEveryOf(opts);
  const sod = sodium();

  const parts: Blob[] = [new Blob([head as BlobPart])];
  for (let i = 0; i < pieces; i++) {
    const start = i * PIECE_BYTES;
    const len = Math.min(PIECE_BYTES, plainTotal - start);
    const plain = new Uint8Array(len); // zero-filled: the padding is already in place
    if (start < LENGTH_FIELD) writeU64(new DataView(plain.buffer), start, realSize);
    // file bytes that fall in this piece: plaintext offsets [8, 8 + realSize)
    const dataFrom = Math.max(start, LENGTH_FIELD) - LENGTH_FIELD;
    const dataTo = Math.min(start + len, LENGTH_FIELD + realSize) - LENGTH_FIELD;
    if (dataTo > dataFrom) {
      const chunk = new Uint8Array(await file.slice(dataFrom, dataTo).arrayBuffer());
      plain.set(chunk, dataFrom + LENGTH_FIELD - start);
      wipe(chunk);
    }
    const ct = sod.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, pieceAd(head, i, i === pieces - 1, where), null, nonceFor(i), key);
    wipe(plain);
    parts.push(new Blob([ct as BlobPart]));
    if ((i + 1) % every === 0) await pause();
  }
  const blob = new Blob(parts);
  return { blob, fileId, realSize, storedSize: blob.size };
}

/** Open a locked file. Throws MEDIA_CORRUPT (never returns garbage) or UNSUPPORTED_VERSION. */
export async function unlockFile(locked: Blob, key: Uint8Array, opts: MediaOptions): Promise<Blob> {
  requireLength(key, KEY_BYTES, 'File key');
  if (locked.size < MEDIA_HEADER_BYTES + TAG_BYTES + 1) corrupt();
  const head = new Uint8Array(await locked.slice(0, MEDIA_HEADER_BYTES).arrayBuffer());
  if (head[0] !== 0x53 || head[2] !== MEDIA_SUITE) corrupt();
  if (head[1] !== 0x01) throw new CryptoError('UNSUPPORTED_VERSION', 'Newer file format');
  if (readU32be(head, 19) !== PIECE_BYTES || head[23] !== 0x00) corrupt();
  const fileId = head.slice(3, 3 + FILE_ID_BYTES);
  const where = whereOf(opts.chatId, fileId);
  const body = locked.size - MEDIA_HEADER_BYTES;
  const pieces = Math.ceil(body / CIPHER_PIECE);
  const lastCipher = body - (pieces - 1) * CIPHER_PIECE;
  if (lastCipher < TAG_BYTES + 1) corrupt();
  const plainTotal = body - pieces * TAG_BYTES;
  const every = yieldEveryOf(opts);
  const sod = sodium();

  const out: Blob[] = [];
  let dataLeft = 0;
  for (let i = 0; i < pieces; i++) {
    const from = MEDIA_HEADER_BYTES + i * CIPHER_PIECE;
    const to = Math.min(locked.size, from + CIPHER_PIECE);
    const ct = new Uint8Array(await locked.slice(from, to).arrayBuffer());
    let plain: Uint8Array;
    try {
      plain = sod.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ct, pieceAd(head, i, i === pieces - 1, where), nonceFor(i), key);
    } catch {
      corrupt();
    }
    let offset = 0;
    if (i === 0) {
      if (plain.length < LENGTH_FIELD) corrupt();
      const realSize = readU64(new DataView(plain.buffer, plain.byteOffset, plain.length), 0);
      // The size class must be exactly the one the real length leads to.
      if (plainTotal !== paddedPlainSize(LENGTH_FIELD + realSize)) corrupt();
      dataLeft = realSize;
      offset = LENGTH_FIELD;
    }
    const take = Math.min(dataLeft, plain.length - offset);
    if (take > 0) out.push(new Blob([plain.slice(offset, offset + take) as BlobPart]));
    dataLeft -= take;
    // everything after the real bytes must be zero padding
    for (let j = offset + take; j < plain.length; j++) if (plain[j] !== 0) corrupt();
    wipe(plain);
    if ((i + 1) % every === 0) await pause();
  }
  if (dataLeft !== 0) corrupt();
  return new Blob(out);
}
