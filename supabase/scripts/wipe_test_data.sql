-- =====================================================================
-- TEST DATA WIPE (first used in step 2f; updated 2026-11-26 for Phase 3).
-- ⚠️ NOT a migration. Run it by hand ONLY after the owner confirms again.
--
-- Deletes every account and everything they made:
--   all logins (auth.users), profiles, chats, messages, encrypted reactions,
--   read markers, chat keys (epochs, sealed copies, key bundles), device
--   signing keys, friends, friend requests, photos list, themes,
--   notification jars/prefs, push devices, vault + privacy settings, and
--   every Sweet ID table.
--
-- Keeps: the database structure, functions, cron jobs, storage buckets,
--   secrets (SWEET_ID_PEPPER etc.), the official "Sweet" account profile,
--   and the visits / visit_events statistics (owner's rule: removing
--   accounts must not touch visits; their user link simply becomes empty).
--
-- Files in storage (avatars, media, voice notes) are NOT removed by SQL:
-- empty each bucket in the dashboard (see docs/DEV_SETUP.md).
--
-- All or nothing: if any line fails, nothing is deleted.
-- =====================================================================
BEGIN;

-- TRUNCATE skips row triggers, so the official-chat guards don't block it.
TRUNCATE
  -- encrypted chats (Phase 3)
  public.e2e_identity_history,
  public.chat_key_bundles,
  public.chat_receipts,
  public.chat_reactions,
  public.chat_key_copies,
  public.chat_key_epochs,
  public.e2e_device_keys,
  -- chats + messages
  public.messages,
  public.chat_participants,
  public.chat_theme_overrides,
  public.chats,
  -- people
  public.friend_requests,
  public.friends,
  public.profile_photos,
  -- personal settings
  public.notification_jar_items,
  public.notification_jars,
  public.notification_prefs,
  public.push_subscriptions,
  public.user_theme_settings,
  public.user_themes,
  public.vault_settings,
  public.privacy_settings,
  -- Sweet ID
  public.sweet_approvals,
  public.sweet_recoveries,
  public.sweet_pending_logins,
  public.sweet_challenges,
  public.sweet_devices,
  public.sweet_throttle,
  public.sweet_accounts;

-- Every profile except the official Sweet account.
DELETE FROM public.profiles WHERE id <> '00000000-0000-4000-8000-00000000c0de';

-- Every login (also removes their sessions and refresh tokens).
DELETE FROM auth.users;

COMMIT;

-- What's left (should be: 0 logins, 1 profile = Sweet, 0 messages, 0 chat keys).
SELECT
  (SELECT count(*) FROM auth.users)             AS logins_left,
  (SELECT count(*) FROM public.profiles)        AS profiles_left,
  (SELECT count(*) FROM public.messages)        AS messages_left,
  (SELECT count(*) FROM public.chat_key_epochs) AS chat_keys_left;
