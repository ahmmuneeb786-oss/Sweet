// Encrypted messages, step 3b: what goes inside a locked message, and what the
// sending device signs. Pure (no network), tested in codec.test.ts.
import { ctx, sealData, openData, sign, verify, fromUtf8, utf8 } from '../crypto';
import { CryptoError } from '../crypto/errors';
import { encodeParts, u32be } from '../crypto/bytes';

/** Everything secret about a message. The server only sees the locked bytes. */
export interface MessagePayload {
  type: string; // 'text' | 'image' | 'voice' | 'file' | 'video' | 'gif' | ...
  content: string | null;
  replyToId: string | null;
  fileName?: string | null;
  /** A link that must not be visible to the server: the GIF link (3c-c).
   * Uploaded files keep their storage link outside until Phase 4. */
  mediaUrl?: string | null;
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
  return { type: o.t, content: str(o.c), replyToId: str(o.r), fileName: str(o.f), mediaUrl: u && u.startsWith('https://') && u.length <= 2048 ? u : null };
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
