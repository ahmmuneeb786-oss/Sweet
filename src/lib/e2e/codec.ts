// Encrypted messages, step 3b: what goes inside a locked message, and what the
// sending device signs. Pure (no network), tested in codec.test.ts.
import { ctx, sealData, openData, sign, verify, fromUtf8, utf8 } from '../crypto';
import { CryptoError } from '../crypto/errors';
import { encodeParts, u32be } from '../crypto/bytes';

/** A locked file that belongs to a message (Phase 4 Part B, Media v1, see FORMATS.md).
 * Lives INSIDE the locked message: the server never sees any of this. */
export interface MediaRef {
  /** Where the locked file is in the `locked-media` bucket: "<chat id>/<file id hex>". */
  path: string;
  /** The file's own key, base64url (32 bytes). */
  key: string;
  /** Real size of the file in bytes (before padding). */
  size: number;
  /** Real type, e.g. "image/jpeg". */
  mime: string;
  width?: number;
  height?: number;
  /** Tiny blurred preview (JPEG bytes, base64, <= 4000 chars). */
  preview?: string;
  /** Length in seconds (voice notes, later video), so the bubble shows it before the file is downloaded. */
  duration?: number;
}

const MEDIA_PATH_RE = /^[A-Za-z0-9_-]{1,128}\/[0-9a-f]{32}$/; // chat id (a direct chat's id is 73 characters) + file id
const MEDIA_KEY_RE = /^[A-Za-z0-9_-]{43}$/;
// Up to 127 characters after the slash: a Word document is "application/vnd.openxmlformats-officedocument.wordprocessingml.document" (65).
const MEDIA_MIME_RE = /^[a-z]{1,20}\/[a-z0-9][a-z0-9.+-]{0,126}$/;
const PREVIEW_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_PREVIEW_CHARS = 4000;
const MAX_MEDIA_SIZE = 2 ** 32;

function validMediaRef(m: MediaRef): boolean {
  const dim = (n: unknown) => n === undefined || (Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 100000);
  return (
    typeof m.path === 'string' && MEDIA_PATH_RE.test(m.path) &&
    typeof m.key === 'string' && MEDIA_KEY_RE.test(m.key) &&
    Number.isInteger(m.size) && m.size >= 0 && m.size <= MAX_MEDIA_SIZE &&
    typeof m.mime === 'string' && MEDIA_MIME_RE.test(m.mime) &&
    dim(m.width) && dim(m.height) &&
    (m.duration === undefined || (typeof m.duration === 'number' && Number.isFinite(m.duration) && m.duration >= 0 && m.duration <= 86400)) &&
    (m.preview === undefined || (typeof m.preview === 'string' && m.preview.length <= MAX_PREVIEW_CHARS && PREVIEW_RE.test(m.preview)))
  );
}

/** Everything secret about a message. The server only sees the locked bytes. */
export interface MessagePayload {
  type: string; // 'text' | 'image' | 'voice' | 'file' | 'video' | 'gif' | ...
  content: string | null;
  replyToId: string | null;
  fileName?: string | null;
  /** A link that must not be visible to the server: the GIF link (3c-c).
   * Uploaded files keep their storage link outside until Phase 4. */
  mediaUrl?: string | null;
  /** A locked file (photo now; voice, files, video later). */
  media?: MediaRef | null;
}

const MAX_PAYLOAD_BYTES = 64 * 1024;

export function encodePayload(p: MessagePayload): Uint8Array {
  if (typeof p.type !== 'string' || !/^[a-z_]{1,24}$/.test(p.type)) throw new CryptoError('BAD_INPUT', 'Bad message type');
  const obj: Record<string, unknown> = { v: 1, t: p.type, c: p.content ?? null, r: p.replyToId ?? null };
  if (p.fileName) obj.f = p.fileName;
  if (p.mediaUrl) {
    if (!p.mediaUrl.startsWith('https://') || p.mediaUrl.length > 2048) throw new CryptoError('BAD_INPUT', 'Bad media link');
    obj.u = p.mediaUrl;
  }
  if (p.media) {
    if (!validMediaRef(p.media)) throw new CryptoError('BAD_INPUT', 'Bad media reference');
    const m = p.media;
    obj.m = { p: m.path, k: m.key, s: m.size, y: m.mime, ...(m.width ? { w: m.width } : {}), ...(m.height ? { h: m.height } : {}), ...(m.preview ? { pv: m.preview } : {}), ...(m.duration !== undefined ? { d: Math.round(m.duration * 100) / 100 } : {}) };
  }
  const bytes = utf8(JSON.stringify(obj));
  if (bytes.length > MAX_PAYLOAD_BYTES) throw new CryptoError('BAD_INPUT', 'Message too long');
  return bytes;
}

export function decodePayload(bytes: Uint8Array): MessagePayload {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new CryptoError('BAD_FORMAT', 'Bad message payload');
  }
  if (!o || o.v !== 1 || typeof o.t !== 'string' || !/^[a-z_]{1,24}$/.test(o.t)) throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown payload');
  const str = (x: unknown) => (typeof x === 'string' ? x : null);
  const u = str(o.u);
  const out: MessagePayload = { type: o.t, content: str(o.c), replyToId: str(o.r), fileName: str(o.f), mediaUrl: u && u.startsWith('https://') && u.length <= 2048 ? u : null };
  const mm = o.m as Record<string, unknown> | undefined;
  if (mm && typeof mm === 'object') {
    const ref: MediaRef = {
      path: String(mm.p ?? ''), key: String(mm.k ?? ''), size: Number(mm.s), mime: String(mm.y ?? ''),
      ...(mm.w !== undefined ? { width: Number(mm.w) } : {}),
      ...(mm.h !== undefined ? { height: Number(mm.h) } : {}),
      ...(mm.pv !== undefined ? { preview: String(mm.pv) } : {}),
      ...(mm.d !== undefined ? { duration: Number(mm.d) } : {}),
    };
    if (validMediaRef(ref)) out.media = ref; // a bad reference is dropped, never trusted
  }
  return out;
}

/** The locked message. Bound to its chat and message id, so it can't be moved. */
export function lockMessage(msgKey: Uint8Array, chatId: string, messageId: string, p: MessagePayload): Uint8Array {
  return sealData(msgKey, encodePayload(p), ctx('msg.body', chatId, messageId));
}

export function unlockMessage(msgKey: Uint8Array, chatId: string, messageId: string, enc: Uint8Array): MessagePayload {
  return decodePayload(openData(msgKey, enc, ctx('msg.body', chatId, messageId)));
}

export interface MessageSigInput {
  chatId: string;
  messageId: string;
  senderId: string;
  deviceId: string;
  epoch: number;
  n: number;
  enc: Uint8Array;
}

function sigBytes(m: MessageSigInput): Uint8Array {
  return encodeParts(utf8(m.senderId), utf8(m.deviceId), u32be(m.epoch), u32be(m.n), m.enc);
}

/** Signed by the sending device: proves who sent it and that nothing was changed. */
export function signMessage(deviceSeed: Uint8Array, m: MessageSigInput): Uint8Array {
  return sign(deviceSeed, ctx('msg.sig', m.chatId, m.messageId), sigBytes(m));
}

export function verifyMessage(devicePub: Uint8Array, m: MessageSigInput, sig: Uint8Array): boolean {
  try {
    return verify(devicePub, ctx('msg.sig', m.chatId, m.messageId), sigBytes(m), sig);
  } catch {
    return false;
  }
}
