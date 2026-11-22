// Encrypted reactions (3c-a): the pure part. Each person has ONE locked row
// per chat holding all their reactions there: { messageId: emoji }. The server
// can't see which message, which emoji, or how many.
import { ctx, sealData, openData, sign, verify, fromUtf8, utf8 } from '../crypto';
import { CryptoError } from '../crypto/errors';
import { encodeParts, u32be } from '../crypto/bytes';

/** messageId -> emoji (one reaction per person per message, as in the app). */
export type ReactionMap = Record<string, string>;

/** Most reactions one person keeps in one chat; the oldest go first. */
export const MAX_REACTIONS_PER_CHAT = 3000;
const MAX_EMOJI_CHARS = 16;

export function encodeReactions(map: ReactionMap): Uint8Array {
  return utf8(JSON.stringify({ v: 1, r: map }));
}

export function decodeReactions(bytes: Uint8Array): ReactionMap {
  let o: { v?: unknown; r?: unknown };
  try {
    o = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new CryptoError('BAD_FORMAT', 'Bad reactions');
  }
  if (!o || o.v !== 1 || !o.r || typeof o.r !== 'object' || Array.isArray(o.r)) throw new CryptoError('UNSUPPORTED_VERSION', 'Unknown reactions');
  const out: ReactionMap = {};
  for (const [id, e] of Object.entries(o.r as Record<string, unknown>)) {
    if (typeof e === 'string' && e.length > 0 && e.length <= MAX_EMOJI_CHARS && id.length <= 128) out[id] = e;
  }
  return out;
}

/** My reaction on one message set (emoji) or removed (null). The newest entry
 * goes last, so trimming drops the oldest. */
export function applyReaction(map: ReactionMap, messageId: string, emoji: string | null): ReactionMap {
  const next: ReactionMap = {};
  for (const [id, e] of Object.entries(map)) if (id !== messageId) next[id] = e;
  if (emoji) {
    if (emoji.length > MAX_EMOJI_CHARS) throw new CryptoError('BAD_INPUT', 'Bad emoji');
    next[messageId] = emoji;
  }
  const ids = Object.keys(next);
  for (let i = 0; i < ids.length - MAX_REACTIONS_PER_CHAT; i++) delete next[ids[i]];
  return next;
}

export function lockReactions(key: Uint8Array, chatId: string, userId: string, map: ReactionMap): Uint8Array {
  return sealData(key, encodeReactions(map), ctx('react.body', chatId, userId));
}

export function unlockReactions(key: Uint8Array, chatId: string, userId: string, enc: Uint8Array): ReactionMap {
  return decodeReactions(openData(key, enc, ctx('react.body', chatId, userId)));
}

export interface ReactionSigInput {
  chatId: string;
  userId: string;
  deviceId: string;
  epoch: number;
  n: number;
  version: number;
  enc: Uint8Array;
}

function sigBytes(m: ReactionSigInput): Uint8Array {
  return encodeParts(utf8(m.userId), utf8(m.deviceId), u32be(m.epoch), u32be(m.n), u32be(m.version), m.enc);
}

/** The version is signed too, so the server can't replay an older row as new. */
export function signReactions(deviceSeed: Uint8Array, m: ReactionSigInput): Uint8Array {
  return sign(deviceSeed, ctx('react.sig', m.chatId, m.userId), sigBytes(m));
}

export function verifyReactions(devicePub: Uint8Array, m: ReactionSigInput, sig: Uint8Array): boolean {
  try {
    return verify(devicePub, ctx('react.sig', m.chatId, m.userId), sigBytes(m), sig);
  } catch {
    return false;
  }
}

export interface ReactionCount {
  reaction: string;
  user_id: string;
  count: number;
}

/** Everyone's maps -> per message: counts per emoji + which emoji is mine
 * (the shape the chat screen already uses). */
export function summarise(byUser: Map<string, ReactionMap>, me: string): Record<string, { reactions: ReactionCount[]; userMap: Record<string, string> }> {
  const out: Record<string, { reactions: ReactionCount[]; userMap: Record<string, string> }> = {};
  for (const [userId, map] of byUser) {
    for (const [messageId, emoji] of Object.entries(map)) {
      const s = (out[messageId] ??= { reactions: [], userMap: {} });
      const hit = s.reactions.find((r) => r.reaction === emoji);
      if (hit) hit.count++;
      else s.reactions.push({ reaction: emoji, user_id: userId, count: 1 });
      if (userId === me) s.userMap[emoji] = me;
    }
  }
  return out;
}
