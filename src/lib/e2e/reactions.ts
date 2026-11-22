// Encrypted reactions (3c-a): talking to the server. One locked row per person
// per chat (table chat_reactions). See reactionCodec.ts for what's inside.
//
// Offline: a reaction made without internet is queued on this device and sent
// when the connection returns (owner, 2026-11-21).
import { supabase } from '../supabase';
import { localDB } from '../../db';
import { fromBase64Url, initCrypto, toBase64Url, wipe } from '../crypto';
import { lockWithNextStep, requireReadyChat, senderDeviceKey, stepKey } from './messages';
import {
  applyReaction,
  lockReactions,
  signReactions,
  unlockReactions,
  verifyReactions,
  type ReactionMap,
} from './reactionCodec';

interface ReactionRow {
  chat_id: string;
  user_id: string;
  version: number;
  enc: string;
  key_epoch: number;
  key_device: string;
  key_n: number;
  sig: string;
  updated_at: string;
}

const COLS = 'chat_id, user_id, version, enc, key_epoch, key_device, key_n, sig, updated_at';

// Highest version accepted per (chat, person): an older row replayed by the
// server is ignored.
const seenKey = (me: string) => `sweet.e2e.rv.${me}`;
function seenVersions(me: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(seenKey(me)) ?? '{}') || {};
  } catch {
    return {};
  }
}
function rememberVersion(me: string, id: string, v: number) {
  const s = seenVersions(me);
  if ((s[id] ?? 0) >= v) return;
  s[id] = v;
  try {
    localStorage.setItem(seenKey(me), JSON.stringify(s));
  } catch {
    /* fine */
  }
}

/** Unlocks one person's row. null = can't be trusted (bad signature, removed
 * device, or an older version than one already seen). Never throws. */
export async function openReactionRow(me: string, row: ReactionRow): Promise<ReactionMap | null> {
  try {
    await initCrypto();
    const id = `${row.chat_id}|${row.user_id}`;
    if (row.version < (seenVersions(me)[id] ?? 0)) return null;
    const enc = fromBase64Url(row.enc);
    const pub = await senderDeviceKey(me, row.user_id, row.key_device, Date.parse(row.updated_at));
    if (!pub) return null;
    const ok = verifyReactions(pub, {
      chatId: row.chat_id, userId: row.user_id, deviceId: row.key_device,
      epoch: row.key_epoch, n: row.key_n, version: row.version, enc,
    }, fromBase64Url(row.sig));
    if (!ok) return null;
    const key = await stepKey(me, row.chat_id, row.key_epoch, row.key_device, row.key_n);
    try {
      const map = unlockReactions(key, row.chat_id, row.user_id, enc);
      rememberVersion(me, id, row.version);
      return map;
    } finally {
      wipe(key);
    }
  } catch {
    return null;
  }
}

/** Everyone's reactions in a chat (one small request: one row per person). */
export async function loadChatReactions(me: string, chatId: string): Promise<Map<string, ReactionMap>> {
  const out = new Map<string, ReactionMap>();
  const { data, error } = await supabase.from('chat_reactions').select(COLS).eq('chat_id', chatId);
  if (error || !data) return out;
  for (const row of data as ReactionRow[]) {
    const map = await openReactionRow(me, row);
    if (map) out.set(row.user_id, map);
  }
  return out;
}

async function writeMyReactions(me: string, chatId: string, change: (m: ReactionMap) => ReactionMap): Promise<ReactionMap> {
  await requireReadyChat(me, chatId);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: cur, error: e1 } = await supabase.from('chat_reactions').select(COLS).eq('chat_id', chatId).eq('user_id', me).maybeSingle();
    if (e1) throw e1;
    const row = cur as ReactionRow | null;
    const current = row ? (await openReactionRow(me, row)) ?? {} : {};
    const next = change(current);
    // Drop my reactions on messages that were deleted (3c-b). The server can't
    // do it (it can't read the row), so the owner's next change does.
    try {
      const ids = Object.keys(next);
      const cached = await localDB.messages.bulkGet(ids);
      cached.forEach((m, i) => {
        if (m?.is_deleted) delete next[ids[i]];
      });
    } catch {
      /* cache unavailable: keep them, harmless (deleted bubbles don't show reactions) */
    }
    const version = (row?.version ?? 0) + 1;
    const fields = await lockWithNextStep(
      me,
      chatId,
      (key) => lockReactions(key, chatId, me, next),
      (seed, at) => signReactions(seed, { chatId, userId: me, ...at, version }),
      (at) => ({ version, enc: toBase64Url(at.enc), key_epoch: at.epoch, key_device: at.deviceId, key_n: at.n, sig: toBase64Url(at.sig) }),
    );
    const res = row
      ? await supabase.from('chat_reactions').update(fields).eq('chat_id', chatId).eq('user_id', me).eq('version', row.version).select('version')
      : await supabase.from('chat_reactions').insert({ chat_id: chatId, user_id: me, ...fields }).select('version');
    if (!res.error && res.data && res.data.length === 1) {
      rememberVersion(me, `${chatId}|${me}`, version);
      return next;
    }
    // Another of my devices changed it at the same moment: read again and retry.
    const msg = res.error?.message ?? '';
    if (res.error && !/reaction_conflict|duplicate key|23505/.test(msg + (res.error.code ?? ''))) throw res.error;
  }
  throw new Error('reaction_conflict');
}

/** Sets (emoji) or removes (null) my reaction on a message. Offline: queued.
 * Returns 'sent' or 'queued'. */
export async function setMyReaction(me: string, chatId: string, messageId: string, emoji: string | null): Promise<'sent' | 'queued'> {
  if (!navigator.onLine) {
    queueReaction(me, { chatId, messageId, emoji });
    return 'queued';
  }
  try {
    await writeMyReactions(me, chatId, (m) => applyReaction(m, messageId, emoji));
    return 'sent';
  } catch (e) {
    // Lost the connection on the way: keep it for later. Real refusals are thrown.
    if (!navigator.onLine || /Failed to fetch|NetworkError|network/i.test(String((e as Error)?.message))) {
      queueReaction(me, { chatId, messageId, emoji });
      return 'queued';
    }
    throw e;
  }
}

// ---- offline queue ---------------------------------------------------------------

interface QueuedReaction {
  chatId: string;
  messageId: string;
  emoji: string | null;
}

const queueKey = (me: string) => `sweet.e2e.rq.${me}`;

function readQueue(me: string): QueuedReaction[] {
  try {
    const q = JSON.parse(localStorage.getItem(queueKey(me)) ?? '[]');
    return Array.isArray(q) ? q : [];
  } catch {
    return [];
  }
}

function queueReaction(me: string, r: QueuedReaction) {
  // Only the latest choice per message matters.
  const q = readQueue(me).filter((x) => !(x.chatId === r.chatId && x.messageId === r.messageId));
  q.push(r);
  try {
    localStorage.setItem(queueKey(me), JSON.stringify(q.slice(-500)));
  } catch {
    /* fine */
  }
}

/** My queued reactions for a chat (so the screen keeps showing them offline). */
export function queuedReactions(me: string, chatId: string): QueuedReaction[] {
  return readQueue(me).filter((r) => r.chatId === chatId);
}

let flushing = false;

/** Sends queued reactions, one write per chat. Called when the connection returns. */
export async function flushReactionQueue(me: string): Promise<void> {
  if (flushing || !navigator.onLine) return;
  const q = readQueue(me);
  if (!q.length) return;
  flushing = true;
  try {
    const left: QueuedReaction[] = [];
    for (const chatId of [...new Set(q.map((r) => r.chatId))]) {
      const ops = q.filter((r) => r.chatId === chatId);
      try {
        await writeMyReactions(me, chatId, (m) => ops.reduce((acc, r) => applyReaction(acc, r.messageId, r.emoji), m));
      } catch (e) {
        // Refused for good (not activated, chat waiting, read-only): drop. Otherwise keep.
        if (!/SWEET_|member_not_ready|SWEET_OFFICIAL/.test(String((e as Error)?.message ?? (e as { code?: string })?.code))) left.push(...ops);
      }
    }
    try {
      localStorage.setItem(queueKey(me), JSON.stringify(left));
    } catch {
      /* fine */
    }
  } finally {
    flushing = false;
  }
}
