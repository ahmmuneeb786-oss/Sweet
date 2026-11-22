// Key archive packing (3e-c): the pure part. Many old chat keys of ONE chat,
// sealed together to my account identity key (one quantum-safe lock instead
// of one per key). Format: [0x01][u32 count] then count x ([u32 epoch][32-byte key]),
// epochs strictly increasing. Each key is still checked against its signed
// commit (keyCommit) by the reader, like a single copy.
import { ctx, openSealed, sealTo, wipe, type HybridPublicKey, type HybridSecretKey } from '../crypto';
import { CryptoError } from '../crypto/errors';
import { u32be } from '../crypto/bytes';

export interface BundleEntry {
  epoch: number;
  key: Uint8Array;
}

/** Most keys in one bundle (a year of daily keys fits easily). */
export const MAX_BUNDLE_KEYS = 1000;
const VERSION = 1;

export function encodeBundle(entries: BundleEntry[]): Uint8Array {
  if (entries.length < 1 || entries.length > MAX_BUNDLE_KEYS) throw new CryptoError('BAD_INPUT', 'Bad bundle size');
  const out = new Uint8Array(5 + entries.length * 36);
  out[0] = VERSION;
  out.set(u32be(entries.length), 1);
  let prev = 0;
  entries.forEach((e, i) => {
    if (!Number.isInteger(e.epoch) || e.epoch <= prev) throw new CryptoError('BAD_INPUT', 'Epochs must go up');
    if (!(e.key instanceof Uint8Array) || e.key.length !== 32) throw new CryptoError('BAD_INPUT', 'Bad key');
    prev = e.epoch;
    out.set(u32be(e.epoch), 5 + i * 36);
    out.set(e.key, 9 + i * 36);
  });
  return out;
}

const readU32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

export function decodeBundle(b: Uint8Array): BundleEntry[] {
  if (!(b instanceof Uint8Array) || b.length < 5) throw new CryptoError('BAD_FORMAT', 'Bad bundle');
  if (b[0] !== VERSION) throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown bundle');
  const n = readU32(b, 1);
  if (n < 1 || n > MAX_BUNDLE_KEYS || b.length !== 5 + n * 36) throw new CryptoError('BAD_FORMAT', 'Bad bundle');
  const out: BundleEntry[] = [];
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const epoch = readU32(b, 5 + i * 36);
    if (epoch <= prev) throw new CryptoError('BAD_FORMAT', 'Bad bundle');
    prev = epoch;
    out.push({ epoch, key: b.slice(9 + i * 36, 41 + i * 36) });
  }
  return out;
}

const bundleCtx = (chatId: string, userId: string, from: number, to: number) => ctx('chat.keybundle', chatId, userId, from, to);

/** Seals a bundle to my own account. from/to = the first and last epoch inside. */
export function sealBundle(myPub: HybridPublicKey, chatId: string, userId: string, entries: BundleEntry[]): { from: number; to: number; sealed: Uint8Array } {
  const raw = encodeBundle(entries);
  try {
    const from = entries[0].epoch;
    const to = entries[entries.length - 1].epoch;
    return { from, to, sealed: sealTo(myPub, raw, bundleCtx(chatId, userId, from, to)) };
  } finally {
    wipe(raw);
  }
}

/** Opens a bundle; the range is part of the lock, so a bundle can't be passed
 * off as covering other epochs. The CALLER must wipe the keys. */
export function openBundle(mySecret: HybridSecretKey, chatId: string, userId: string, from: number, to: number, sealed: Uint8Array): BundleEntry[] {
  const raw = openSealed(mySecret, sealed, bundleCtx(chatId, userId, from, to));
  try {
    const entries = decodeBundle(raw);
    if (entries[0].epoch !== from || entries[entries.length - 1].epoch !== to) {
      for (const e of entries) wipe(e.key);
      throw new CryptoError('BAD_FORMAT', 'Bundle range mismatch');
    }
    return entries;
  } finally {
    wipe(raw);
  }
}
