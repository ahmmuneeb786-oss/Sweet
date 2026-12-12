// Encrypted messages, step 3b: locking messages on the way out and unlocking
// them on the way in. Every place that talks to the `messages` table goes
// through encryptMessage() / decryptMessages(); everything after that (the
// screens, the local cache, the outbox) works on readable messages, as the
// owner decided for the device cache (Q5).
//
// Memory: unlocked chat keys are cached for at most 60 s (scrolling would
// otherwise re-open the same key for every message) and wiped by
// wipeAllKeys() on background / App Lock / log out.
import { supabase } from '../supabase';
import { isSelfChatId } from '../selfChat';
import { fromBase64Url, initCrypto, toBase64Url, wipe } from '../crypto';
import { CHAIN_LIMIT, SendChain, chainMessageKey, chainStart, chainStep, epochNeeded, messageKeyAt } from './keys';
import { E2eError, createEpoch, deviceSigningKey, latestEpoch, onWipeKeys, openEpochKey, publicKeys, trackChain, type PublicKeys } from './keyring';
import { lockMessage, signMessage, unlockMessage, verifyMessage, type MediaRef, type MessagePayload } from './codec';
import { lockedSrc, registerMediaRef } from './lockedSrc';
import { PROTECTIVE_CHAIN_IDLE_MS, keyTtl, onProtectiveChange, protectiveMode } from './protective';

export const OFFICIAL_CHAT_PREFIX = 'sweet-official-';

// ---- is my account activated? ----------------------------------------------------

let activated: { userId: string; value: boolean; at: number } | null = null;

/** true / false, or null when it can't be checked (offline). Activation never
 * goes back, so "true" is remembered for good. */
export async function amIActivated(userId: string): Promise<boolean | null> {
  if (activated?.userId === userId && (activated.value || Date.now() - activated.at < 60_000)) return activated.value;
  try {
    const flag = `sweet.e2e.activated.${userId}`;
    if (localStorage.getItem(flag) === '1') {
      activated = { userId, value: true, at: Date.now() };
      return true;
    }
    const { data, error } = await supabase.rpc('sweet_am_activated');
    if (error || typeof data !== 'boolean') return null;
    activated = { userId, value: data, at: Date.now() };
    if (data) localStorage.setItem(flag, '1');
    return data;
  } catch {
    return null;
  }
}

// ---- chat members + public keys (short caches; public data only) ----------------------

const membersCache = new Map<string, { ids: string[]; at: number }>();

export async function chatMembers(chatId: string, fresh = false): Promise<string[]> {
  const c = membersCache.get(chatId);
  if (!fresh && c && Date.now() - c.at < 60_000) return c.ids;
  const { data, error } = await supabase.from('chat_participants').select('user_id').eq('chat_id', chatId).is('left_at', null);
  if (error) throw new E2eError('server', error.message);
  const ids = [...new Set((data ?? []).map((r: { user_id: string }) => r.user_id))].sort();
  // Never remember an incomplete list (e.g. asked while the chat was still
  // being made): it would make a chat key the other person can't open (2026-11-28).
  if (membersLookComplete(chatId, ids)) membersCache.set(chatId, { ids, at: Date.now() });
  return ids;
}

/** Saved Messages has 1 member; every other chat at least 2. */
function membersLookComplete(chatId: string, ids: string[]): boolean {
  return isSelfChatId(chatId) ? ids.length >= 1 : ids.length >= 2;
}

const dirCache = new Map<string, { keys: PublicKeys | null; at: number }>();
const lastForced = new Map<string, number>(); // last fresh lookup per "person|device" (decryptMessages)
const DIR_TTL = 5 * 60_000;

async function directory(me: string, ids: string[], fresh = false): Promise<Map<string, PublicKeys>> {
  const now = Date.now();
  const need = ids.filter((id) => fresh || !dirCache.has(id) || now - dirCache.get(id)!.at > DIR_TTL);
  if (need.length) {
    const got = await publicKeys(me, need);
    for (const id of need) dirCache.set(id, { keys: got.get(id) ?? null, at: now });
  }
  const out = new Map<string, PublicKeys>();
  for (const id of ids) {
    const k = dirCache.get(id)?.keys;
    if (k) out.set(id, k);
  }
  return out;
}

/** Forget cached answers that change at activation ("not activated", "no keys
 * for this person", chat members). Called right after activating. */
export function resetE2eCaches(): void {
  activated = null;
  dirCache.clear();
  membersCache.clear();
}

export type ChatE2eState =
  | { kind: 'ready' }
  | { kind: 'plain' } // the official Sweet chat (server notices, no private content)
  | { kind: 'me_unactivated' } // my messages go unencrypted, 50 characters max
  | { kind: 'waiting'; userIds: string[] }; // someone hasn't activated yet: can't send

// The last answer per chat, kept on the device (owner's offline-first rule,
// 2026-11-22): the chat shows it at once, also offline, then checks again.
const stateKey = (me: string) => `sweet.e2e.state.${me}`;

/** The last known state of this chat, or null if it was never checked here. */
export function cachedChatE2eState(me: string, chatId: string): ChatE2eState | null {
  if (chatId.startsWith(OFFICIAL_CHAT_PREFIX)) return { kind: 'plain' };
  try {
    const all = JSON.parse(localStorage.getItem(stateKey(me)) ?? '{}');
    return all?.[chatId] ?? null;
  } catch {
    return null;
  }
}

function rememberChatE2eState(me: string, chatId: string, st: ChatE2eState): ChatE2eState {
  try {
    const all = JSON.parse(localStorage.getItem(stateKey(me)) ?? '{}') || {};
    all[chatId] = st;
    localStorage.setItem(stateKey(me), JSON.stringify(all));
  } catch {
    /* storage blocked: just not remembered */
  }
  return st;
}

/** Can I send encrypted messages in this chat right now? (Network; the answer
 * is also saved for cachedChatE2eState.) */
export async function chatE2eState(me: string, chatId: string): Promise<ChatE2eState> {
  return rememberChatE2eState(me, chatId, await askChatE2eState(me, chatId));
}

async function askChatE2eState(me: string, chatId: string): Promise<ChatE2eState> {
  if (chatId.startsWith(OFFICIAL_CHAT_PREFIX)) return { kind: 'plain' };
  const act = await amIActivated(me);
  if (act === false) return { kind: 'me_unactivated' };
  const members = await chatMembers(chatId);
  const keys = await directory(me, members);
  const missing = members.filter((m) => m !== me && !keys.has(m));
  if (missing.length) {
    // maybe they activated a moment ago: look once more before saying "waiting"
    const again = await directory(me, missing, true);
    const still = missing.filter((m) => !again.has(m));
    if (still.length) return { kind: 'waiting', userIds: still };
  }
  return { kind: 'ready' };
}

// ---- unlocked chat keys (60 s) -------------------------------------------------------

const epochKeys = new Map<string, { key: Uint8Array; at: number }>();
const EPOCH_KEY_TTL = 60_000;

function sweepEpochKeys(): void {
  const now = Date.now();
  const ttl = keyTtl(EPOCH_KEY_TTL); // 10 s in protective mode (rooted phone)
  for (const [k, v] of epochKeys) {
    if (now - v.at > ttl) {
      wipe(v.key);
      epochKeys.delete(k);
    }
  }
}

// Protective mode: don't wait for the next use to wipe; a timer does it.
let sweepTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleProtectiveSweep(): void {
  if (!protectiveMode() || sweepTimer) return;
  sweepTimer = setTimeout(() => {
    sweepTimer = null;
    sweepEpochKeys();
    if (epochKeys.size) scheduleProtectiveSweep();
  }, keyTtl(EPOCH_KEY_TTL) + 100);
}

/** The chat key (do NOT wipe it: the cache owns it). */
async function epochKey(me: string, chatId: string, epoch: number): Promise<Uint8Array> {
  sweepEpochKeys();
  const id = `${chatId}\u0000${epoch}`;
  const hit = epochKeys.get(id);
  if (hit) return hit.key;
  const key = await openEpochKey(me, chatId, epoch);
  epochKeys.set(id, { key, at: Date.now() });
  scheduleProtectiveSweep();
  return key;
}

// ---- sending ----------------------------------------------------------------------------

interface SendState {
  epoch: number;
  createdAt: number;
  members: string[];
  deviceId: string;
  chain: SendChain;
}

const sendStates = new Map<string, SendState>();
const nKey = (chatId: string, epoch: number, deviceId: string) => `sweet.e2e.n.${chatId}.${epoch}.${deviceId}`;

onWipeKeys(() => {
  for (const v of epochKeys.values()) wipe(v.key);
  epochKeys.clear();
  sendStates.clear(); // their chains are destroyed by wipeAllKeys itself
  for (const t of chainTimers.values()) clearTimeout(t);
  chainTimers.clear();
});

/** Forget the cached sending key of a chat (members changed, server refused it). */
export function resetSendState(chatId: string): void {
  sendStates.get(chatId)?.chain.destroy();
  sendStates.delete(chatId);
  membersCache.delete(chatId);
}

// Protective mode: a chat's send chain is wiped ~30 s after its last use. The
// next send picks it up again from the saved step number (it only goes forward).
const chainTimers = new Map<string, ReturnType<typeof setTimeout>>();
function scheduleChainWipe(chatId: string): void {
  const old = chainTimers.get(chatId);
  if (old) clearTimeout(old);
  if (!protectiveMode()) {
    chainTimers.delete(chatId);
    return;
  }
  chainTimers.set(chatId, setTimeout(() => {
    chainTimers.delete(chatId);
    sendStates.get(chatId)?.chain.destroy();
    sendStates.delete(chatId);
  }, PROTECTIVE_CHAIN_IDLE_MS));
}

// Turning protective mode ON: drop the long-lived send chains and 60 s keys at
// once, so the hourly rule and the short timers apply from now on.
onProtectiveChange((on) => {
  if (!on) return;
  for (const s of sendStates.values()) s.chain.destroy();
  sendStates.clear();
  sweepEpochKeys();
  scheduleProtectiveSweep();
});

/** When this account last did "Reset my keys" on this device (3e-e), or null. */
export function myResetAt(me: string): number | null {
  try {
    const v = Number(localStorage.getItem(`sweet.e2e.resetAt.${me}`));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Thrown by a read-only warm-up when a send would have needed a NEW chat key (never made just for warming up). */
class WarmUpSkip extends Error {}

const lastWarmUp = new Map<string, number>();

/**
 * Gets everything a send needs ready BEFORE the user presses send (#40: the first message after a pause or after the
 * tab was in the background took 0.5 s+ because the members, key directory, newest chat key and its sealed copy were
 * all fetched one after another at send time). Call it when the user starts typing.
 *  - READ-ONLY: it never makes a new chat key (idle chats cost nothing, decision 1); if a send would need one it stops.
 *  - Not in protective mode (rooted phone): there keys are kept short on purpose, so nothing is prepared early.
 *  - Never throws, never shows anything; at most once per 20 s per chat.
 */
export async function warmUpSending(me: string, chatId: string): Promise<void> {
  try {
    if (protectiveMode() || chatId.startsWith(OFFICIAL_CHAT_PREFIX) || !navigator.onLine) return;
    const last = lastWarmUp.get(chatId);
    if (last && Date.now() - last < 20_000) return;
    lastWarmUp.set(chatId, Date.now());
    const state = await chatE2eState(me, chatId); // activation, members, key directory (all cached afterwards)
    if (state.kind !== 'ready') return;
    await sendStateFor(me, chatId, { noCreate: true });
  } catch {
    /* a warm-up that fails changes nothing: the real send does the work itself */
  }
}

async function sendStateFor(me: string, chatId: string, opts: { protective?: boolean; noCreate?: boolean } = {}): Promise<SendState> {
  let members = await chatMembers(chatId);
  if (!members.includes(me) || !membersLookComplete(chatId, members)) members = await chatMembers(chatId, true);
  // Safety: never lock a message for a chat whose members aren't all there yet
  // (the other person couldn't open it, ever). The send fails cleanly instead.
  if (!members.includes(me) || !membersLookComplete(chatId, members)) {
    throw new E2eError('server', 'This chat is still being set up. Try again in a moment.');
  }
  const now = Date.now();
  const resetAt = myResetAt(me);
  const cur = sendStates.get(chatId);
  if (cur && !epochNeeded(cur, members, now, { protective: opts.protective, resetAt, chainUsedUp: cur.chain.exhausted })) return cur;
  cur?.chain.destroy();
  sendStates.delete(chatId);

  const { deviceId, seed } = await deviceSigningKey(me); // registers this device's key the first time
  wipe(seed);

  for (let attempt = 0; attempt < 3; attempt++) {
    const last = await latestEpoch(chatId);
    let from = last ? Number(localStorage.getItem(nKey(chatId, last.epoch, deviceId)) ?? '0') || 0 : 0;
    const reason = epochNeeded(last, members, now, { protective: opts.protective, resetAt, chainUsedUp: from >= CHAIN_LIMIT });
    if (opts.noCreate && (reason || !last)) throw new WarmUpSkip();
    let epoch: number;
    let createdAt: number;
    let key: Uint8Array;
    if (!reason && last) {
      epoch = last.epoch;
      createdAt = last.createdAt;
      key = await epochKey(me, chatId, epoch);
    } else {
      try {
        const made = await createEpoch(me, chatId, members, reason ?? 'time');
        epoch = made.epoch;
        createdAt = Date.now();
        key = made.key;
        epochKeys.set(`${chatId}\u0000${epoch}`, { key, at: Date.now() });
        from = 0;
      } catch (e) {
        if (e instanceof E2eError && e.code === 'race') continue; // someone else made it: use theirs
        if (e instanceof E2eError && e.code === 'cooldown' && last) {
          // the server says it's too early for a new key: keep using the current one
          epoch = last.epoch;
          createdAt = last.createdAt;
          key = await epochKey(me, chatId, epoch);
        } else {
          throw e;
        }
      }
    }
    if (from >= CHAIN_LIMIT) continue;
    const state: SendState = { epoch, createdAt, members, deviceId, chain: trackChain(new SendChain(key, chatId, epoch, deviceId, from)) };
    sendStates.set(chatId, state);
    return state;
  }
  throw new E2eError('race', 'could not settle on a chat key');
}

export interface EncryptedFields {
  content: null;
  type: 'e2e';
  enc: string;
  key_epoch: number;
  key_device: string;
  key_n: number;
  sig: string;
}

/** Takes the next step of this device's chain in the chat and locks + signs
 * with it. Shared by messages and reactions. The step key is wiped here. */
export async function lockWithNextStep<T>(
  me: string,
  chatId: string,
  lock: (key: Uint8Array) => Uint8Array,
  signIt: (deviceSeed: Uint8Array, at: { epoch: number; deviceId: string; n: number; enc: Uint8Array }) => Uint8Array,
  done: (at: { epoch: number; deviceId: string; n: number; enc: Uint8Array; sig: Uint8Array }) => T,
): Promise<T> {
  await initCrypto();
  const st = await sendStateFor(me, chatId, { protective: protectiveMode() });
  scheduleChainWipe(chatId);
  const { n, key } = st.chain.next();
  // Remember the next index BEFORE anything leaves, so a crash never reuses one.
  try {
    localStorage.setItem(nKey(chatId, st.epoch, st.deviceId), String(n + 1));
  } catch {
    /* storage blocked: the chain still moves forward in memory */
  }
  let enc: Uint8Array;
  try {
    enc = lock(key);
  } finally {
    wipe(key);
  }
  const dev = await deviceSigningKey(me);
  try {
    const at = { epoch: st.epoch, deviceId: st.deviceId, n, enc };
    return done({ ...at, sig: signIt(dev.seed, at) });
  } finally {
    wipe(dev.seed);
  }
}

/** Locks one message (new, or an edit: same id, new lock). */
export async function encryptMessage(me: string, chatId: string, messageId: string, payload: MessagePayload): Promise<EncryptedFields> {
  return lockWithNextStep(
    me,
    chatId,
    (key) => lockMessage(key, chatId, messageId, payload),
    (seed, at) => signMessage(seed, { chatId, messageId, senderId: me, ...at }),
    (at) => ({ content: null, type: 'e2e', enc: toBase64Url(at.enc), key_epoch: at.epoch, key_device: at.deviceId, key_n: at.n, sig: toBase64Url(at.sig) }),
  );
}

/** A sender's device key as of a moment (null = unknown, or removed before then).
 * An unknown device triggers one fresh lookup (limited like decryptMessages). */
export async function senderDeviceKey(me: string, senderId: string, deviceId: string, at: number): Promise<Uint8Array | null> {
  let dev = (await directory(me, [senderId])).get(senderId)?.devices.find((d) => d.deviceId === deviceId);
  const pair = `${senderId}|${deviceId}`;
  if (!dev && Date.now() - (lastForced.get(pair) ?? 0) > 15_000) {
    lastForced.set(pair, Date.now());
    dev = (await directory(me, [senderId], true)).get(senderId)?.devices.find((d) => d.deviceId === deviceId);
  }
  if (!dev || (dev.revokedAt !== null && dev.revokedAt <= at)) return null;
  return dev.signPub;
}

/** The key for step n of a device's chain (the CALLER wipes it). */
export async function stepKey(me: string, chatId: string, epoch: number, deviceId: string, n: number): Promise<Uint8Array> {
  return messageKeyAt(await epochKey(me, chatId, epoch), chatId, epoch, deviceId, n);
}

/** Can I react / send in this chat right now? Throws the same errors as sending. */
export async function requireReadyChat(me: string, chatId: string): Promise<void> {
  const s = await chatE2eState(me, chatId);
  if (s.kind === 'me_unactivated') throw new Error('SWEET_LIMIT_REACTIONS: activate your account to react');
  if (s.kind === 'waiting') throw new E2eError('member_not_ready');
  if (s.kind === 'plain') throw new Error('SWEET_OFFICIAL: read-only chat');
}

/** true if the server refused a message because our chat key is out of date. */
export function isStaleKeyError(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? '');
  return m.includes('SWEET_E2E_EPOCH') || m.includes('members_mismatch');
}

// ---- reading ----------------------------------------------------------------------------

export type E2eStatus = 'ok' | 'unverified' | 'locked';

interface Row {
  id: string;
  chat_id: string;
  sender_id: string;
  content: string | null;
  type: string;
  created_at: string;
  reply_to_id?: string | null;
  is_deleted?: boolean | null;
  enc?: string | null;
  key_epoch?: number | null;
  key_device?: string | null;
  key_n?: number | null;
  sig?: string | null;
  file_name?: string | null;
  media_url?: string | null;
}

export const UNREADABLE_TEXT = '🔒 This message couldn’t be opened on this device.';
export const UNVERIFIED_TEXT = '⚠️ This message couldn’t be verified, so it isn’t shown.';

/** A locked file reference becomes a stable local id (media_url) + the reference itself
 * (media_ref). A reference pointing into ANOTHER chat's folder is ignored: a sender can't
 * make this chat show a file from somewhere else. */
export function lockedMediaFields(chatId: string, media: MediaRef | null | undefined): { media_url?: string; media_ref?: MediaRef } {
  if (!media || media.path.split('/')[0] !== chatId) return {};
  const src = lockedSrc(media.path);
  registerMediaRef(src, media);
  return { media_url: src, media_ref: media };
}

/** Unlocks every encrypted row (others pass through unchanged). Messages that
 * fail their signature are NOT shown. Never throws. */
export async function decryptMessages<T extends Row>(me: string, rows: T[]): Promise<(T & { e2e?: E2eStatus })[]> {
  if (!rows.some((r) => r.type === 'e2e')) return rows;
  await initCrypto();

  const out: (T & { e2e?: E2eStatus })[] = rows.slice();
  const todo: number[] = [];
  rows.forEach((r, i) => {
    if (r.type !== 'e2e') return;
    if (r.is_deleted || !r.enc) out[i] = { ...r, type: 'text', content: null, e2e: 'ok' }; // erased tombstone
    else todo.push(i);
  });
  if (!todo.length) return out;

  let dir: Map<string, PublicKeys>;
  try {
    dir = await directory(me, [...new Set(todo.map((i) => rows[i].sender_id))]);
    // A message from a device the cache doesn't know yet (registered after we
    // last looked, e.g. someone's first message): look that person up fresh.
    // At most once per 15 s per (person, device), so a forged device id can't
    // hammer the server, while a genuinely new device is always looked up.
    const unknownPairs = [...new Set(todo
      .filter((i) => !dir.get(rows[i].sender_id)?.devices.some((d) => d.deviceId === rows[i].key_device))
      .map((i) => `${rows[i].sender_id}|${rows[i].key_device}`))]
      .filter((pair) => Date.now() - (lastForced.get(pair) ?? 0) > 15_000);
    const unknown = [...new Set(unknownPairs.map((pair) => pair.split('|')[0]))];
    if (unknown.length) {
      for (const pair of unknownPairs) lastForced.set(pair, Date.now());
      const fresh = await directory(me, unknown, true);
      for (const [id, k] of fresh) dir.set(id, k);
    }
  } catch {
    for (const i of todo) out[i] = { ...rows[i], type: 'text', content: UNREADABLE_TEXT, e2e: 'locked' };
    return out;
  }

  // Walk each chain once per batch (sorted by step), instead of from the start for every message.
  todo.sort((a, b) => {
    const x = rows[a];
    const y = rows[b];
    return x.chat_id.localeCompare(y.chat_id) || (x.key_epoch! - y.key_epoch!) || x.key_device!.localeCompare(y.key_device!) || (x.key_n! - y.key_n!);
  });
  let walk: { id: string; n: number; chain: Uint8Array } | null = null;

  for (const i of todo) {
    const r = rows[i];
    try {
      const enc = fromBase64Url(r.enc!);
      const epoch = r.key_epoch!;
      const device = r.key_device!;
      const n = r.key_n!;
      if (!Number.isInteger(n) || n < 0 || n >= CHAIN_LIMIT) throw new Error('bad step');

      const dev = dir.get(r.sender_id)?.devices.find((d) => d.deviceId === device);
      const sent = Date.parse(r.created_at);
      const sigOk =
        !!dev &&
        (dev.revokedAt === null || dev.revokedAt > sent) &&
        verifyMessage(dev.signPub, { chatId: r.chat_id, messageId: r.id, senderId: r.sender_id, deviceId: device, epoch, n, enc }, fromBase64Url(r.sig ?? ''));
      if (!sigOk) {
        out[i] = { ...r, type: 'text', content: UNVERIFIED_TEXT, e2e: 'unverified' };
        continue;
      }

      const chainId = `${r.chat_id}\u0000${epoch}\u0000${device}`;
      if (!walk || walk.id !== chainId || walk.n > n) {
        if (walk) wipe(walk.chain);
        walk = { id: chainId, n: 0, chain: chainStart(await epochKey(me, r.chat_id, epoch), r.chat_id, epoch, device) };
      }
      while (walk.n < n) {
        const next = chainStep(walk.chain);
        wipe(walk.chain);
        walk.chain = next;
        walk.n++;
      }
      const mk = chainMessageKey(walk.chain);
      let p: MessagePayload;
      try {
        p = unlockMessage(mk, r.chat_id, r.id, enc);
      } finally {
        wipe(mk);
      }
      out[i] = {
        ...r,
        type: p.type,
        content: p.content,
        reply_to_id: p.replyToId,
        file_name: p.fileName ?? r.file_name ?? null,
        ...(p.mediaUrl ? { media_url: p.mediaUrl } : {}),
        ...lockedMediaFields(r.chat_id, p.media),
        e2e: 'ok',
      };
    } catch {
      out[i] = { ...r, type: 'text', content: UNREADABLE_TEXT, e2e: 'locked' };
    }
  }
  if (walk) wipe(walk.chain);
  return out;
}

/** Convenience for one row (realtime events). */
export async function decryptMessage<T extends Row>(me: string, row: T): Promise<T & { e2e?: E2eStatus }> {
  return (await decryptMessages(me, [row]))[0];
}

// ---- one entry point for every send / edit ------------------------------------------------

export const UNACTIVATED_MAX_CHARS = 50;

/** The columns to write for a message, by the owner's rules:
 *  - normal chats: encrypted (content NULL, real type/reply inside the lock)
 *  - my account not activated: plain text, 50 characters max
 *  - someone in the chat not activated: refused ('member_not_ready')
 * Throws E2eError('member_not_ready') or Error('SWEET_LIMIT_LENGTH ...'). */
export async function messageFields(
  me: string,
  chatId: string,
  messageId: string,
  payload: MessagePayload,
): Promise<Record<string, unknown>> {
  const state = await chatE2eState(me, chatId);
  if (state.kind === 'waiting') throw new E2eError('member_not_ready');
  if (state.kind === 'me_unactivated' || state.kind === 'plain') {
    if ((payload.content ?? '').length > UNACTIVATED_MAX_CHARS) throw new Error('SWEET_LIMIT_LENGTH: unactivated accounts can send up to 50 characters');
    const plain: Record<string, unknown> = { content: payload.content, type: payload.type, reply_to_id: payload.replyToId };
    if (payload.media) throw new Error('SWEET_NO_MEDIA: activate your account to send photos, files, voice, video or locations');
    return plain;
  }
  // (No `media_url` is ever written to the server any more: the file reference lives inside the lock, 4f.)
  try {
    return { ...(await encryptMessage(me, chatId, messageId, payload)), reply_to_id: null };
  } catch (e) {
    if (!isStaleKeyError(e)) throw e;
    resetSendState(chatId);
    return { ...(await encryptMessage(me, chatId, messageId, payload)), reply_to_id: null };
  }
}

/** Runs a message insert/update; if the server says our chat key is stale
 * (members changed), makes fresh fields once and tries again. */
export async function writeWithFreshKey<R extends { error: { message?: string } | null }>(
  build: () => Promise<Record<string, unknown>>,
  write: (fields: Record<string, unknown>) => PromiseLike<R>,
  chatId: string,
): Promise<R> {
  // Timing switch for OPEN_PROBLEMS #40 (slow sending): set localStorage `sweet.dev.sendTiming` = 1,
  // then every send prints "lock Xms, server Yms" in the console. Off by default; nothing is sent or stored.
  const timing = (() => { try { return localStorage.getItem('sweet.dev.sendTiming') === '1'; } catch { return false; } })();
  const t0 = performance.now();
  const fields = await build();
  const t1 = performance.now();
  let res = await write(fields);
  const t2 = performance.now();
  if (timing) console.info(`[Sweet send timing] lock ${Math.round(t1 - t0)} ms, server insert ${Math.round(t2 - t1)} ms`);
  if (res.error && isStaleKeyError(res.error)) {
    resetSendState(chatId);
    res = await write(await build());
  }
  return res;
}
