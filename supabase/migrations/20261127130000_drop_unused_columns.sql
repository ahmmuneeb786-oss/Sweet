-- =====================================================================
-- Encryption Phase 3f: drop columns nothing uses any more. Safe to re-run.
-- (Owner's rule: drop a column once nothing uses it; owner said "remove the
-- column if nothing uses them now", 2026-11-27.)
--
-- Checked before dropping: src/, supabase/functions/, every SQL function,
-- trigger, policy, view and the realtime publication.
--
--   profiles.is_online          The app saved "online / offline" here on every
--                               open and close, but nothing showed it: the green
--                               dot comes from realtime presence (usePresence)
--                               and "last seen" from profiles.last_seen
--                               (useHeartbeat + sign-in / reconnect / log out).
--                               last_seen is KEPT. Privacy bonus: the server no
--                               longer keeps an online/offline record.
--   profiles.push_subscription  Old one-per-user push slot. Notifications use
--                               the push_subscriptions table (one row per
--                               device). Only an old trigger still moved this
--                               column into that table; the trigger goes too.
--   chats.theme                 Old chat theme ('love', ...). Replaced by
--                               chats.shared_theme + chat_theme_overrides in the
--                               custom-themes rework; never shown on screen.
--   chats.last_message          Never read or written. The chat list builds its
--                               preview on the device.
--
-- ORDER (important): 1) deploy the `sweet-id` function (its sign-up no longer
-- writes is_online); 2) install the updated app on EVERY phone; 3) THEN paste
-- this. An older app copy still ASKS for is_online / chats.theme, so after the
-- drop its friend list, friend search, chat header and locked chats would fail
-- to load until it is updated. (The PC website runs from the project folder,
-- so it always has the new code.)
-- Note: older migrations (baseline, notification_center) mention these columns;
-- running all migrations in order on a fresh database still works (this one
-- comes last), but don't re-run the baseline on this database afterwards.
-- =====================================================================

-- push_subscription: the trigger + function that read it go first.
DROP TRIGGER IF EXISTS profiles_move_push_subscription ON public.profiles;
DROP FUNCTION IF EXISTS public.profiles_move_push_subscription();

ALTER TABLE public.profiles DROP COLUMN IF EXISTS push_subscription;
ALTER TABLE public.profiles DROP COLUMN IF EXISTS is_online;
ALTER TABLE public.chats    DROP COLUMN IF EXISTS theme;
ALTER TABLE public.chats    DROP COLUMN IF EXISTS last_message;
