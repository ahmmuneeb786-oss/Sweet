import { useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { localDB, type PendingMessage } from '../db';
import { saveMediaBlob } from '../lib/mediaCache';
import { messageFields, writeWithFreshKey } from '../lib/e2e/messages';
import { lockAndUpload, makeMediaRef, newFileIds, yieldEveryFor } from '../lib/e2e/mediaFiles';
import type { MediaRef } from '../lib/e2e/codec';
import { lockedSrc, registerMediaRef } from '../lib/e2e/lockedSrc';
import { E2eError } from '../lib/e2e/keyring';
import { flushReactionQueue } from '../lib/e2e/reactions';
import { flushReceiptQueue } from '../lib/e2e/receipts';

/**
 * The offline send queue.
 *
 * When a message fails to send — because the device is offline, or the
 * request genuinely errors — it gets written to `localDB.pendingMessages`
 * instead of being discarded. This module is the thing that later turns
 * a queued message back into a real one:
 *
 *   1. Upload the attached file/blob (if any) to the right storage bucket.
 *   2. Insert the message row in Supabase.
 *   3. Update the local cache (`localDB.messages`, `localDB.chats`) to reflect
 *      the real result, and remove the item from the outbox.
 *   4. Tell any currently-open ChatWindow so it can update the message bubble
 *      live, without needing a full reload.
 *
 * Mount `useOfflineSync()` ONCE at your app root (same place you mount
 * usePresence) so queued messages keep syncing even if the user has
 * navigated away from that specific chat.
 */

type SyncResult =
  | { status: 'sent'; id: string; media_url: string | null }
  | { status: 'failed'; id: string; error: string; permanent: boolean };

const listeners = new Map<string, Set<(result: SyncResult) => void>>();

function notify(chatId: string, result: SyncResult) {
  listeners.get(chatId)?.forEach((cb) => cb(result));
}

/** Let a ChatWindow react live when one of ITS chat's queued messages resolves. */
export function subscribeToSyncEvents(chatId: string, callback: (result: SyncResult) => void) {
  if (!listeners.has(chatId)) listeners.set(chatId, new Set());
  listeners.get(chatId)!.add(callback);
  return () => {
    listeners.get(chatId)?.delete(callback);
  };
}

/**
 * Every file in the outbox goes out LOCKED. A message queued by an older version of the app has no reference yet:
 * make one now and keep it with the queued message, so a retry locks the identical file (same id, same key, same bytes).
 */
async function ensureMediaRef(pending: PendingMessage): Promise<MediaRef | null> {
  if (pending.media_ref) return pending.media_ref;
  if (!pending.media_blob) return null;
  const ref = makeMediaRef({ chatId: pending.chat_id, ids: newFileIds(), size: pending.media_blob.size, mime: pending.media_blob.type });
  await localDB.pendingMessages.update(pending.id, { media_ref: ref });
  return ref;
}

async function uploadPendingMedia(pending: PendingMessage, ref: MediaRef | null): Promise<string | null> {
  // Lock the plain file with the id + key made when it was queued and upload the locked bytes. The same
  // bytes + id + key always give the identical file, so a retry is safe (Phase 4 4b-4d).
  if (ref && pending.media_blob) {
    await lockAndUpload(pending.media_blob, { fileIdHex: ref.path.split('/')[1], key: ref.key }, {
      chatId: pending.chat_id, mime: ref.mime, width: ref.width, height: ref.height, preview: ref.preview, yieldEvery: yieldEveryFor('reduced'),
    });
    const src = lockedSrc(ref.path); // a LOCAL name only; nothing about it goes into the message row
    registerMediaRef(src, ref);
    if (pending.message_type === 'image') void saveMediaBlob(src, pending.media_blob, pending.chat_id); // photos only
    return src;
  }
  // An old GIF link (GIFs are switched off) needs no upload.
  if (pending.media_url) return pending.media_url;
  return null;
}

/** Queue a message that failed to send. Call this from the send catch block. */
export async function queuePendingMessage(pending: PendingMessage) {
  await localDB.pendingMessages.put(pending);
  await localDB.messages.update(pending.id, { delivery_status: 'pending' });
}

/** Attempt to actually send one queued message. Used by both auto-sync and manual "tap to retry". */
export async function sendPendingMessage(pending: PendingMessage): Promise<SyncResult> {
  try {
    const mediaRef = await ensureMediaRef(pending);
    const mediaUrl = await uploadPendingMedia(pending, mediaRef);

    // Locked right before it leaves (encryption step 3b); the queued copy on
    // this device stays readable, like the rest of the local cache (Q5).
    const { error } = await writeWithFreshKey(
      () => messageFields(pending.sender_id, pending.chat_id, pending.id, {
        type: pending.message_type,
        content: pending.content,
        replyToId: pending.reply_to_id ?? null,
        fileName: pending.media_file_name ?? null,
        mediaUrl: pending.message_type === 'gif' ? mediaUrl : null, // locked (3c-c)
        media: mediaRef, // a locked file (photo, voice note, document, video)
      }),
      (fields) => supabase.from('messages').insert({
        id: pending.id,
        chat_id: pending.chat_id,
        sender_id: pending.sender_id,
        ...fields,
      }),
      pending.chat_id,
    );
    if (error) throw error;

    await localDB.messages.update(pending.id, { delivery_status: 'sent', media_url: mediaUrl });
    await localDB.chats.update(pending.chat_id, {
      last_message_content: pending.content || pending.media_file_name || null,
      last_message_time: new Date().toISOString(),
      last_message_type: pending.message_type,
      last_message_is_deleted: false,
      last_message_id: pending.id,
    });
    await localDB.pendingMessages.delete(pending.id);

    const result: SyncResult = { status: 'sent', id: pending.id, media_url: mediaUrl };
    notify(pending.chat_id, result);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    await localDB.pendingMessages.update(pending.id, {
      attempts: (pending.attempts || 0) + 1,
      last_error: message,
    });

    // After a few failed attempts that aren't just "we're offline", stop
    // auto-retrying and let the user tap to retry manually instead.
    const attempts = (pending.attempts || 0) + 1;
    // Never going to work by retrying: the other person hasn't activated, or
    // an unactivated account's message is too long / over its daily limit.
    const refused = (err instanceof E2eError && err.code === 'member_not_ready') || /SWEET_LIMIT/.test(message);
    const permanent = refused || (attempts >= 5 && navigator.onLine);
    if (permanent) {
      await localDB.messages.update(pending.id, { delivery_status: 'failed' });
    }

    const result: SyncResult = { status: 'failed', id: pending.id, error: message, permanent };
    notify(pending.chat_id, result);
    return result;
  }
}

/**
 * Offline PROFILE sync — this is the piece OfflineSyncEngine.tsx was meant to
 * be, folded in here so there's one sync system instead of two. Key
 * difference from that draft: it only pushes to Supabase when the cached
 * profile is actually marked `pending_sync` (a real unsynced local edit).
 * The old version pushed the local cache on every single reconnect
 * unconditionally, which risked overwriting newer server-side data (e.g.
 * from another device) with a stale local mirror.
 */

type ProfileSyncResult = { status: 'synced' } | { status: 'failed'; error: string };

const profileListeners = new Set<(result: ProfileSyncResult) => void>();

function notifyProfile(result: ProfileSyncResult) {
  profileListeners.forEach((cb) => cb(result));
}

/** Let ProfileSidebar (or any component) react live when the offline profile edit finishes syncing. */
export function subscribeToProfileSyncEvents(callback: (result: ProfileSyncResult) => void) {
  profileListeners.add(callback);
  return () => {
    profileListeners.delete(callback);
  };
}

function base64ToBlob(base64: string): { blob: Blob; contentType: string } {
  const [header, data] = base64.split(',');
  const contentType = header.match(/data:(.*);base64/)?.[1] || 'image/jpeg';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { blob: new Blob([bytes], { type: contentType }), contentType };
}

async function flushProfile() {
  const { data: { user: authUser } } = await supabase.auth.getUser();
  if (!authUser) return;

  const cached = await localDB.getUserProfile(authUser.id);
  if (!cached || !cached.pending_sync) return; // nothing unsynced — don't touch the server at all

  try {
    let avatarUrl = cached.avatar_url;

    // An offline avatar change is stored as base64 (there's no server URL for
    // it yet). Upload it to storage now so we push a real URL, not a giant
    // base64 string, into the profiles table.
    if (avatarUrl && avatarUrl.startsWith('data:')) {
      const { blob, contentType } = base64ToBlob(avatarUrl);
      const ext = contentType.split('/')[1] || 'jpg';
      const filePath = `${authUser.id}/${Date.now()}.${ext}`;

      const { error: uploadError } = await supabase.storage.from('avatars').upload(filePath, blob);
      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);
      avatarUrl = data.publicUrl;
    }

    const { error } = await supabase
      .from('profiles')
      .update({
        display_name: cached.display_name,
        bio: cached.bio,
        avatar_url: avatarUrl,
        username: cached.username,
      })
      .eq('id', authUser.id);
    if (error) throw error;

    await localDB.saveUserProfile(authUser.id, { ...cached, avatar_url: avatarUrl }, { pendingSync: false });
    notifyProfile({ status: 'synced' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('Profile sync failed, will retry next reconnect:', message);
    notifyProfile({ status: 'failed', error: message });
  }
}

let flushing = false;

async function flushAll() {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    const queued = await localDB.pendingMessages.orderBy('created_at').toArray();
    for (const pending of queued) {
      // Re-check between iterations — connection may drop mid-flush.
      if (!navigator.onLine) break;
      await sendPendingMessage(pending);
    }
    if (navigator.onLine) {
      await flushProfile();
      await flushDeleteQueue(); // deletes made offline (3c-b)
      // Reactions made offline (3c-a).
      const me = (await supabase.auth.getSession()).data.session?.user?.id;
      if (me) await flushReactionQueue(me);
      // Read markers made offline (3d).
      if (me) await flushReceiptQueue(me);
    }
  } finally {
    flushing = false;
  }
}

let rootMounted = false;

/** Mount once at the app root. Drains the message outbox AND any pending profile edit, on load and whenever the connection returns. */
export function useOfflineSync() {
  useEffect(() => {
    if (rootMounted) return;
    rootMounted = true;

    flushAll();
    window.addEventListener('online', flushAll);

    return () => {
      window.removeEventListener('online', flushAll);
      rootMounted = false;
    };
  }, []);
}

/** Manual "tap to retry" — reuses the exact same send path as auto-sync. */
export async function retryPendingMessage(id: string): Promise<SyncResult> {
  const pending = await localDB.pendingMessages.get(id);
  if (!pending) {
    return { status: 'failed', id, error: 'Nothing queued for this message anymore.', permanent: true };
  }
  return sendPendingMessage(pending);
}
// ---- "Delete for everyone" made offline (3c-b) --------------------------------
// Before, a delete made without internet only changed this screen and was never
// sent. Now it's queued here and sent when the connection returns.

const DELETE_QUEUE = 'sweet.delq';

function readDeleteQueue(): string[] {
  try {
    const q = JSON.parse(localStorage.getItem(DELETE_QUEUE) ?? '[]');
    return Array.isArray(q) ? q.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function queueDeleteForEveryone(messageId: string) {
  const q = readDeleteQueue();
  if (!q.includes(messageId)) q.push(messageId);
  try {
    localStorage.setItem(DELETE_QUEUE, JSON.stringify(q.slice(-1000)));
  } catch {
    /* storage blocked */
  }
}

export async function flushDeleteQueue(): Promise<void> {
  const q = readDeleteQueue();
  if (!q.length || !navigator.onLine) return;
  const { error } = await supabase.from('messages').update({ is_deleted: true }).in('id', q);
  if (error) {
    console.warn('Queued deletes not sent yet:', error.message);
    return;
  }
  try {
    localStorage.setItem(DELETE_QUEUE, JSON.stringify(readDeleteQueue().filter((id) => !q.includes(id))));
  } catch {
    /* fine */
  }
}
