// Encrypted ticks (3d): the pure part. Each person has ONE locked row per chat
// saying "I have read up to message <id>, sent at <at>". The server can't see
// which message; it only sees that the marker changed.
import { ctx, sealData, openData, sign, verify, fromUtf8, utf8 } from '../crypto';
import { CryptoError } from '../crypto/errors';
import { encodeParts, u32be } from '../crypto/bytes';

/** "Read up to here": the newest message I've seen (its id and created_at). */
export interface ReadMarker {
  at: string;
  id: string;
}

export function encodeReceipt(read: ReadMarker): Uint8Array {
  return utf8(JSON.stringify({ v: 1, read: { at: read.at, id: read.id } }));
}

export function decodeReceipt(bytes: Uint8Array): ReadMarker {
  let o: { v?: unknown; read?: { at?: unknown; id?: unknown } };
  try {
    o = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new CryptoError('BAD_FORMAT', 'Bad receipt');
  }
  if (!o || o.v !== 1) throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown receipt');
  const at = o.read?.at;
  const id = o.read?.id;
  if (typeof at !== 'string' || typeof id !== 'string' || id.length === 0 || id.length > 128 || !Number.isFinite(Date.parse(at))) {
    throw new CryptoError('BAD_FORMAT', 'Bad receipt');
  }
  return { at, id };
}

export function lockReceipt(key: Uint8Array, chatId: string, userId: string, read: ReadMarker): Uint8Array {
  return sealData(key, encodeReceipt(read), ctx('rcpt.body', chatId, userId));
}

export function unlockReceipt(key: Uint8Array, chatId: string, userId: string, enc: Uint8Array): ReadMarker {
  return decodeReceipt(openData(key, enc, ctx('rcpt.body', chatId, userId)));
}

export interface ReceiptSigInput {
  chatId: string;
  userId: string;
  deviceId: string;
  epoch: number;
  n: number;
  version: number;
  enc: Uint8Array;
}

function sigBytes(m: ReceiptSigInput): Uint8Array {
  return encodeParts(utf8(m.userId), utf8(m.deviceId), u32be(m.epoch), u32be(m.n), u32be(m.version), m.enc);
}

/** The version is signed too, so the server can't replay an older row as new. */
export function signReceipt(deviceSeed: Uint8Array, m: ReceiptSigInput): Uint8Array {
  return sign(deviceSeed, ctx('rcpt.sig', m.chatId, m.userId), sigBytes(m));
}

export function verifyReceipt(devicePub: Uint8Array, m: ReceiptSigInput, sig: Uint8Array): boolean {
  try {
    return verify(devicePub, ctx('rcpt.sig', m.chatId, m.userId), sigBytes(m), sig);
  } catch {
    return false;
  }
}

const ms = (t: string | null | undefined) => (t ? Date.parse(t) : NaN);

/** Is `next` further along than `cur`? Markers only ever move forwards. */
export function isAhead(next: ReadMarker, cur: ReadMarker | null | undefined): boolean {
  if (!cur) return true;
  const a = ms(next.at);
  const b = ms(cur.at);
  if (!Number.isFinite(b)) return true;
  return a > b;
}

/** The furthest of two markers (either may be missing). */
export function furthest(a: ReadMarker | null | undefined, b: ReadMarker | null | undefined): ReadMarker | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return isAhead(b, a) ? b : a;
}

/**
 * Which messages does the marker cover? Given the chat in display order: when
 * the marker's message is loaded, everything up to and including it (by
 * position, so a phone whose clock is off can't fake a "read"); otherwise
 * everything sent at or before the marker's time. Returns their ids.
 */
export function readIds(
  messages: { id: string; created_at: string }[],
  marker: ReadMarker | null | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!marker) return out;
  const idx = messages.findIndex((m) => m.id === marker.id);
  const limit = ms(marker.at);
  messages.forEach((m, i) => {
    if (idx !== -1 ? i <= idx : ms(m.created_at) <= limit) out.add(m.id);
  });
  return out;
}

/** Unread = messages from someone else, newer than my marker. */
export function countUnread(
  messages: { id: string; sender_id: string; created_at: string }[],
  me: string,
  marker: ReadMarker | null | undefined,
  hidden?: Set<string>,
): number {
  const limit = marker ? ms(marker.at) : -Infinity;
  let n = 0;
  for (const m of messages) {
    if (m.sender_id === me || hidden?.has(m.id) || (marker && m.id === marker.id)) continue;
    if (ms(m.created_at) > limit) n++;
  }
  return n;
}
