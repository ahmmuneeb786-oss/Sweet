// Encrypted ticks (3d): talking to the server. One locked "read up to here"
// row per person per chat (table chat_receipts). See receiptCodec.ts.
//
// - My marker is saved on this device at once (LocalChat.read_up_to_*), so
//   unread counts are local and work offline.
// - The server copy is written at most once every 3 s while reading, plus once
//   when leaving the chat; made offline, it's sent when the connection returns.
// - Direct chats only (groups don't exist yet). No marker in the official chat,
//   Saved Messages, or chats without keys (unactivated / waiting).
import { supabase } from '../supabase';
import { localDB } from '../../db';
import { fromBase64Url, initCrypto, toBase64Url, wipe } from '../crypto';
import { isSelfChatId } from '../selfChat';
import { chatE2eState, lockWithNextStep, OFFICIAL_CHAT_PREFIX, senderDeviceKey, stepKey } from './messages';
import { furthest, isAhead, lockReceipt, signReceipt, unlockReceipt, verifyReceipt, type ReadMarker } from './receiptCodec';

export interface ReceiptRow {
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
const WRITE_EVERY_MS = 3000;

function lsGet<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
function lsSet(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage blocked: fine */
  }
}

// Highest version accepted per (chat, person): an older row replayed by the
// server is ignored.
const seenKey = (me: string) => `sweet.e2e.cv.${me}`;
function rememberVersion(me: string, id: string, v: number) {
  const s = lsGet<Record<string, number>>(seenKey(me), {});
  if ((s[id] ?? 0) >= v) return;
  s[id] = v;
  lsSet(seenKey(me), s);
}

/** Unlocks one person's marker. null = can't be trusted (bad signature,
 * removed device, older version than one already seen). Never throws. */
export async function openReceiptRow(me: string, row: ReceiptRow): Promise<ReadMarker | null> {
  try {
    await initCrypto();
    const id = `${row.chat_id}|${row.user_id}`;
    if (row.version < (lsGet<Record<string, number>>(seenKey(me), {})[id] ?? 0)) return null;
    const enc = fromBase64Url(row.enc);
    const pub = await senderDeviceKey(me, row.user_id, row.key_device, Date.parse(row.updated_at));
    if (!pub) return null;
    const ok = verifyReceipt(pub, {
      chatId: row.chat_id, userId: row.user_id, deviceId: row.key_device,
      epoch: row.key_epoch, n: row.key_n, version: row.version, enc,
    }, fromBase64Url(row.sig));
    if (!ok) return null;
    const key = await stepKey(me, row.chat_id, row.key_epoch, row.key_device, row.key_n);
    try {
      const marker = unlockReceipt(key, row.chat_id, row.user_id, enc);
      rememberVersion(me, id, row.version);
      return marker;
    } finally {
      wipe(key);
    }
  } catch {
    return null;
  }
}

/** Chats that can hold a marker at all (cheap check, no network). */
export function canHaveReceipts(chatId: string | null | undefined): boolean {
  return !!chatId && !chatId.startsWith(OFFICIAL_CHAT_PREFIX) && !isSelfChatId(chatId);
}

/** The other people's markers in a chat (one small request). */
export async function loadOthersReceipts(me: string, chatId: string): Promise<Map<string, ReadMarker>> {
  const out = new Map<string, ReadMarker>();
  if (!canHaveReceipts(chatId) || !navigator.onLine) return out;
  const { data, error } = await supabase.from('chat_receipts').select(COLS).eq('chat_id', chatId).neq('user_id', me);
  if (error || !data) return out;
  for (const row of data as ReceiptRow[]) {
    const m = await openReceiptRow(me, row);
    if (m) out.set(row.user_id, m);
  }
  return out;
}

/** My own markers for some chats (to sync unread counts between my devices). */
export async function loadMyReceipts(me: string, chatIds: string[]): Promise<Map<string, ReadMarker>> {
  const out = new Map<string, ReadMarker>();
  const ids = chatIds.filter(canHaveReceipts);
  if (!ids.length || !navigator.onLine) return out;
  const { data, error } = await supabase.from('chat_receipts').select(COLS).eq('user_id', me).in('chat_id', ids);
  if (error || !data) return out;
  for (const row of data as ReceiptRow[]) {
    const m = await openReceiptRow(me, row);
    if (m) out.set(row.chat_id, m);
  }
  return out;
}

// ---- the other person's marker on this device ------------------------------------
// Saved so ticks show instantly when a chat opens (no "one tick" flash while
// the server copy is fetched and unlocked). Plain, like the rest of the local
// cache (Q5). chatId -> marker.
const othersKey = (me: string) => `sweet.e2e.or.${me}`;

export function cachedOthersRead(me: string, chatId: string): ReadMarker | null {
  return lsGet<Record<string, ReadMarker>>(othersKey(me), {})[chatId] ?? null;
}

/** Keeps the furthest marker seen for this chat. */
export function saveOthersRead(me: string, chatId: string, marker: ReadMarker): void {
  const all = lsGet<Record<string, ReadMarker>>(othersKey(me), {});
  if (!isAhead(marker, all[chatId])) return;
  all[chatId] = marker;
  lsSet(othersKey(me), all);
}

// ---- my marker on this device ----------------------------------------------------

export async function localMarker(chatId: string): Promise<ReadMarker | null> {
  try {
    const c = await localDB.chats.get(chatId);
    return c?.read_up_to_at && c.read_up_to_id ? { at: c.read_up_to_at, id: c.read_up_to_id } : null;
  } catch {
    return null;
  }
}

/** Moves my marker on this device forward (never back). true = it moved. */
export async function saveLocalMarker(chatId: string, marker: ReadMarker): Promise<boolean> {
  try {
    const cur = await localMarker(chatId);
    if (!isAhead(marker, cur)) return false;
    await localDB.chats.update(chatId, { read_up_to_at: marker.at, read_up_to_id: marker.id });
    return true;
  } catch {
    return false;
  }
}

// ---- writing my marker to the server ---------------------------------------------

// Markers not on the server yet (chatId -> marker). Survives restarts, so a
// chat read offline is synced once the connection returns.
const queueKey = (me: string) => `sweet.e2e.rcq.${me}`;
const readQueue = (me: string) => lsGet<Record<string, ReadMarker>>(queueKey(me), {});

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const lastWrite = new Map<string, number>();

/**
 * I've read up to `marker` in this chat. Saved on this device right away; the
 * server copy follows (at most once every 3 s per chat).
 */
export async function markRead(me: string, chatId: string, marker: ReadMarker): Promise<void> {
  await saveLocalMarker(chatId, marker);
  if (!canHaveReceipts(chatId)) return;
  const q = readQueue(me);
  if (!isAhead(marker, q[chatId])) return;
  q[chatId] = marker;
  lsSet(queueKey(me), q);
  if (timers.has(chatId)) return;
  const wait = Math.max(0, WRITE_EVERY_MS - (Date.now() - (lastWrite.get(chatId) ?? 0)));
  timers.set(chatId, setTimeout(() => {
    timers.delete(chatId);
    void sendQueued(me, chatId);
  }, wait));
}

/** Leaving the chat: send what's waiting now instead of after the timer. */
export function flushReceiptNow(me: string, chatId: string): void {
  const t = timers.get(chatId);
  if (t) {
    clearTimeout(t);
    timers.delete(chatId);
  }
  if (readQueue(me)[chatId]) void sendQueued(me, chatId);
}

const sending = new Set<string>();

async function sendQueued(me: string, chatId: string): Promise<void> {
  if (!navigator.onLine || sending.has(chatId)) return;
  const marker = readQueue(me)[chatId];
  if (!marker) return;
  sending.add(chatId);
  lastWrite.set(chatId, Date.now());
  const done = () => {
    // Remove it unless a newer one was queued meanwhile.
    const q = readQueue(me);
    if (q[chatId] && !isAhead(q[chatId], marker)) {
      delete q[chatId];
      lsSet(queueKey(me), q);
    }
  };
  try {
    const state = await chatE2eState(me, chatId);
    // No chat key here (unactivated / waiting / official): nothing to send.
    // Unread counts still work, they're local.
    if (state.kind !== 'ready') {
      done();
      return;
    }
    await writeMyReceipt(me, chatId, marker);
    done();
  } catch (e) {
    const msg = String((e as Error)?.message ?? '');
    // Refused for good: drop. A network problem: keep it for later.
    if (/SWEET_|member_not_ready/.test(msg)) done();
    else console.warn('Read marker not sent yet:', msg);
  } finally {
    sending.delete(chatId);
  }
}

async function writeMyReceipt(me: string, chatId: string, marker: ReadMarker): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: cur, error: e1 } = await supabase.from('chat_receipts').select(COLS).eq('chat_id', chatId).eq('user_id', me).maybeSingle();
    if (e1) throw e1;
    const row = cur as ReceiptRow | null;
    const current = row ? await openReceiptRow(me, row) : null;
    // Another of my devices is already further: keep theirs (never go back).
    if (current && !isAhead(marker, current)) {
      await saveLocalMarker(chatId, current);
      return;
    }
    const version = (row?.version ?? 0) + 1;
    const fields = await lockWithNextStep(
      me,
      chatId,
      (key) => lockReceipt(key, chatId, me, marker),
      (seed, at) => signReceipt(seed, { chatId, userId: me, ...at, version }),
      (at) => ({ version, enc: toBase64Url(at.enc), key_epoch: at.epoch, key_device: at.deviceId, key_n: at.n, sig: toBase64Url(at.sig) }),
    );
    const res = row
      ? await supabase.from('chat_receipts').update(fields).eq('chat_id', chatId).eq('user_id', me).eq('version', row.version).select('version')
      : await supabase.from('chat_receipts').insert({ chat_id: chatId, user_id: me, ...fields }).select('version');
    if (!res.error && res.data && res.data.length === 1) {
      rememberVersion(me, `${chatId}|${me}`, version);
      return;
    }
    // Another of my devices wrote at the same moment: read again and retry.
    const msg = res.error?.message ?? '';
    if (res.error && !/receipt_conflict|duplicate key|23505/.test(msg + (res.error.code ?? ''))) throw res.error;
  }
  throw new Error('receipt_conflict');
}

let flushing = false;

/** Sends every marker made offline. Called when the connection returns. */
export async function flushReceiptQueue(me: string): Promise<void> {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    for (const chatId of Object.keys(readQueue(me))) await sendQueued(me, chatId);
  } finally {
    flushing = false;
  }
}

/** My marker changed on another of my devices (live). */
export function subscribeMyReceipts(me: string, onChange: (chatId: string, marker: ReadMarker) => void): () => void {
  const channel = supabase
    .channel(`my-receipts:${me}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'chat_receipts', filter: `user_id=eq.${me}` },
      async (payload) => {
        if (payload.eventType === 'DELETE') return;
        const row = payload.new as ReceiptRow;
        const m = await openReceiptRow(me, row);
        if (!m) return;
        const cur = await localMarker(row.chat_id);
        const best = furthest(cur, m);
        if (best && best !== cur) {
          await saveLocalMarker(row.chat_id, best);
          onChange(row.chat_id, best);
        }
      },
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
