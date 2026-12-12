import Dexie, { type Table } from 'dexie';
import type { MediaRef } from './lib/e2e/codec';

// Structure of a chat saved locally
export interface LocalChat {
  id: string;              
  type: 'direct' | 'group'; 
  name: string | null;      
  avatar_url: string | null;
  last_message_content?: string | null;
  last_message_time?: string;
  // Carried so the chat-list preview can label by kind (Photo/GIF/Voice/…)
  // and show "Deleted message" — not just dump the raw content string.
  last_message_type?: string | null;
  last_message_is_deleted?: boolean;
  last_message_id?: string;
  // Count of unread (received, not-yet-read) messages — the chat-list badge.
  unread_count?: number;
  // My "read up to here" marker (encryption 3d): the newest message I've read
  // in this chat. Unread counts come from it, on the phone.
  read_up_to_at?: string;
  read_up_to_id?: string;

  other_user_id?: string;
  other_user_name?: string;
  other_user_avatar?: string | null;
  other_user_last_seen?: string | null;

  // true = lives in the Locked Chats vault, never in the main list. Every
  // write must carry it over (use localDB.upsertChat) or a locked chat
  // leaks back onto the main feed.
  is_locked?: boolean;
}

// Structure for caching user profiles locally
export interface LocalProfile {
  id: string; // The user's account ID (primary key)
  username: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  created_at: string | null;
  cached_at: string; // Timestamp to trace database freshness
  pending_sync?: boolean; // true = this copy has edits Supabase doesn't have yet
  face_descriptor?: number[] | null; // cached locally for instant, offline-capable face-lock scans
  face_lock_enabled?: boolean; // cached alongside it so the lock itself works offline, not just the scan speed
}

// A message as cached locally — mirrors MessageType in ChatWindow/Message.
// delivery_status is local only (the server column was dropped in 3d):
// 'sending' / 'pending' (saved offline, waiting to send) / 'failed', or 'sent'.
// "Read" is never stored here: it comes from the other person's locked marker.
export interface LocalMessage {
  id: string;
  chat_id: string;
  sender_id: string;
  content: string | null;
  type: string;
  media_url: string | null;
  /** A locked photo's reference (Phase 4 4b). Kept here beside the local copy of the message (owner Q4B-1). */
  media_ref?: MediaRef | null;
  reply_to_id: string | null;
  is_edited: boolean;
  is_deleted: boolean;
  created_at: string;
  delivery_status?: 'sending' | 'sent' | 'pending' | 'failed';
  profiles: {
    display_name: string;
    avatar_url: string | null;
    username: string;
  };
}

// A message queued in the outbox — created the moment a send fails (whether
// because we're offline, or the request genuinely errored). `media_blob`
// carries the actual file/audio-blob so media can still be uploaded once
// we're back online, since a blob URL alone means nothing to the server.
export interface PendingMessage {
  id: string; // same id as the optimistic LocalMessage — keeps them in sync
  chat_id: string;
  sender_id: string;
  content: string | null;
  message_type: string; // 'text' | 'image' | 'voice' | 'file' | 'video' | 'gif'
  media_blob?: Blob;
  media_file_name?: string;
  // Already-hosted media (e.g. a picked GIF) that needs no upload at all —
  // just re-insert with this URL once we're back online.
  media_url?: string | null;
  // A locked photo: its id, key and details were made when it was queued, so a retry
  // locks the identical file (Phase 4 4b). The plain photo stays in media_blob.
  media_ref?: MediaRef;
  // The message this one replies to, if any — re-inserted once back online.
  reply_to_id?: string | null;
  created_at: string;
  attempts: number;
  last_error?: string | null;
}

// The signed-in user's own vault_settings row, cached so locked chats can
// still be unlocked offline. Only ever this device's own user.
export interface LocalVault {
  user_id: string;
  // The MAIN lock — asked for first. 'none' = locked chats open with a tap.
  chat_security_type: 'none' | 'pin' | 'password' | 'face' | 'fingerprint';
  // Also accept any other saved lock (see getSavedMethods in lib/vault).
  allow_other_methods: boolean;
  pin_hash: string | null;
  pin_salt: string | null;
  password_hash: string | null;
  password_salt: string | null;
  face_descriptor: number[] | null;
  // App Lock (asked when the app opens). face_lock_enabled is the master
  // on/off — named from when the face was its only method. The backup
  // password is required to turn it on, so it can never trap the user.
  face_lock_enabled: boolean;
  app_lock_face: boolean;
  app_lock_fingerprint: boolean;
  app_password_hash: string | null;
  app_password_salt: string | null;
  // WebAuthn credential ids, one per device that registered a fingerprint.
  fingerprint_credential_ids: string[];
  cached_at: string;
}

// One row per chat image saved on this device (lib/mediaCache). The bytes
// themselves live in Cache Storage — this index is what makes sizes, per-chat
// totals, keepsakes and least-recently-viewed cleanup cheap to read.
export interface LocalMediaEntry {
  url: string; // the stable storage URL — same key as in Cache Storage
  // null until we learn which chat it belongs to; '' = looked, couldn't tell
  chat_id: string | null;
  bytes: number;
  saved_at: number; // ms epoch
  last_viewed: number; // ms epoch; equals saved_at until it's actually shown
  // How it got here: the user sent it, it was auto-downloaded in the
  // background, or it was downloaded because it was shown.
  source: 'sent' | 'auto' | 'viewed';
  keepsake: 0 | 1; // 1 = hearted in the Keepsake Box, never cleaned up
}

class OfflineChatDatabase extends Dexie {
  chats!: Table<LocalChat>;
  mediaIndex!: Table<LocalMediaEntry, string>;
  messages!: Table<LocalMessage, string>;
  profiles!: Table<LocalProfile, string>;
  pendingMessages!: Table<PendingMessage, string>;
  vault!: Table<LocalVault, string>;

  constructor() {
    super('WhatsAppOfflineDB');
    this.version(2).stores({ 
      chats: 'id, type',
      messages: 'id, chat_id, created_at',
      profiles: 'id, username' 
    });

    // v3: index other_user_id so we can query/modify a chat's cached row by
    // the other participant's id (used to keep last_seen fresh from realtime
    // profile updates without refetching everything).
    this.version(3).stores({
      chats: 'id, type, other_user_id',
      messages: 'id, chat_id, created_at',
      profiles: 'id, username'
    });

    // v4: add the offline outbox. Messages that fail to send (offline or
    // otherwise) get queued here and replayed automatically on reconnect.
    this.version(4).stores({
      chats: 'id, type, other_user_id',
      messages: 'id, chat_id, created_at',
      profiles: 'id, username',
      pendingMessages: 'id, chat_id, created_at'
    });

    // v5: vault security settings moved out of the publicly readable
    // profiles table into vault_settings — cached here for offline unlock.
    this.version(5).stores({
      chats: 'id, type, other_user_id',
      messages: 'id, chat_id, created_at',
      profiles: 'id, username',
      pendingMessages: 'id, chat_id, created_at',
      vault: 'user_id'
    });

    // v6: index of saved chat images, for the Storage & Media tab.
    this.version(6).stores({
      chats: 'id, type, other_user_id',
      messages: 'id, chat_id, created_at',
      profiles: 'id, username',
      pendingMessages: 'id, chat_id, created_at',
      vault: 'user_id',
      mediaIndex: 'url, chat_id, last_viewed, keepsake'
    });
  }

  // put() replaces the whole row — so a plain put() from a screen that
  // doesn't know about the vault (opening a chat, starting one from a
  // friend) would drop is_locked and put a locked chat back in the main
  // list. This keeps the existing flag unless the caller sets it explicitly.
  async upsertChat(chat: LocalChat) {
    const existing = await this.chats.get(chat.id);
    return await this.chats.put({
      ...chat,
      is_locked: chat.is_locked ?? existing?.is_locked ?? false,
      // Same for my read marker (3d): losing it brought back unread badges.
      read_up_to_at: chat.read_up_to_at ?? existing?.read_up_to_at,
      read_up_to_id: chat.read_up_to_id ?? existing?.read_up_to_id,
    });
  }

  // Pass { pendingSync: true } when saving an edit made offline (or one that
  // failed to reach the server) — that's what tells useOfflineSync there's
  // something here worth pushing up on reconnect. Omit it (or pass false)
  // when just mirroring the server's own data locally.
  async saveUserProfile(userId: string, profileData: any, options?: { pendingSync?: boolean }) {
    // put() REPLACES the entire record — without reading the existing row
    // first, any save that doesn't explicitly pass face_descriptor/
    // face_lock_enabled (which is every caller except the dedicated face
    // helpers below) would silently wipe them back to nothing. This was
    // firing on essentially every app load via ChatList's hydrateMyProfile,
    // which is what caused the face-lock splash timing bug.
    const existing = await this.profiles.get(userId);
    return await this.profiles.put({
      id: userId,
      username: profileData.username || '',
      display_name: profileData.display_name || '',
      avatar_url: profileData.avatar_url || null,
      bio: profileData.bio || null,
      created_at: profileData.created_at || null,
      cached_at: new Date().toISOString(),
      pending_sync: options?.pendingSync ?? false,
      face_descriptor: existing?.face_descriptor ?? null,
      face_lock_enabled: existing?.face_lock_enabled ?? false,
    });
  }

  async getUserProfile(userId: string): Promise<LocalProfile | undefined> {
    return await this.profiles.get(userId);
  }

  // Dedicated helpers for face-lock data specifically — deliberately NOT
  // routed through saveUserProfile/getUserProfile. That method does a full
  // put() (a complete overwrite); if this went through it without every
  // other field also being passed in, it would silently wipe
  // display_name/avatar_url/etc. (or vice versa, wipe face data on an
  // unrelated profile edit). A targeted update() touches only these two
  // fields, no matter what else is being saved/edited elsewhere.
  async saveFaceLockDataLocally(userId: string, descriptor: number[] | null, enabled: boolean) {
    const updated = await this.profiles.update(userId, {
      face_descriptor: descriptor,
      face_lock_enabled: enabled,
    });
    if (!updated) {
      // No cached profile row exists yet for this user at all — create a
      // minimal one rather than silently losing this data.
      await this.profiles.put({
        id: userId,
        username: '',
        display_name: '',
        avatar_url: null,
        bio: null,
        created_at: null,
        cached_at: new Date().toISOString(),
        face_descriptor: descriptor,
        face_lock_enabled: enabled,
      });
    }
  }

  async getFaceLockDataLocally(userId: string): Promise<{ descriptor: number[] | null; enabled: boolean } | null> {
    const profile = await this.profiles.get(userId);
    if (!profile) return null;
    return {
      descriptor: profile.face_descriptor ?? null,
      enabled: !!profile.face_lock_enabled,
    };
  }

  // Wipe every locally-cached table. Call this on logout — the cache isn't
  // scoped per-account (chats/messages/profiles are keyed only by their own
  // id, not by which user is signed in), so without this, logging into a
  // DIFFERENT account on the same device would show the previous account's
  // cached chats and messages, since chat/message loading trusts whatever is
  // already in localDB. Clearing on sign-out means each account always starts
  // from a clean local cache and re-populates from scratch (or from a fresh
  // catch-up sync) on next login.
  async clearAllLocalData() {
    await Promise.all([
      this.chats.clear(),
      this.messages.clear(),
      this.profiles.clear(),
      this.pendingMessages.clear(),
      this.vault.clear(),
    ]);
  }
}

export const localDB = new OfflineChatDatabase();