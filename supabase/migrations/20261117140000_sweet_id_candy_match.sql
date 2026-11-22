-- ============================================================================
-- Sweet ID, encryption Phase 2 step 2d (2026-11-17): Candy Match + Devices.
--
--  - sweet_pending_logins: a new device waiting for approval (3 hours max)
--  - the official "Sweet" account and its per-user chat (security messages):
--    verified, can't be replied to, deleted or befriended; CAN be muted
--  - sweet_devices.session_id: so removing a device signs that device out
--
-- Safe to run more than once.
-- ============================================================================

-- ---- Pending sign-ins (Candy Match) ----------------------------------------
-- The new device has no session yet: it proves itself with a random secret
-- (only its hash is stored). Everything about the device (its name, its key)
-- is sealed to the account's identity key, so the server can't read it.
CREATE TABLE IF NOT EXISTS public.sweet_pending_logins (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  secret_hash    text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('phone', 'computer')),
  -- waiting   -> new device has to send its hello (commit + sealed info)
  -- asking    -> request is in the user's Sweet chat
  -- matching  -> phone sent its nonce; device reveals, both show candies
  -- approved / denied / claimed
  status         text NOT NULL DEFAULT 'waiting'
                 CHECK (status IN ('waiting', 'asking', 'matching', 'approved', 'denied', 'claimed')),
  commit_hash    text,      -- H(device key || device nonce), sent BEFORE the phone's nonce
  sealed_info    text,      -- device name etc., sealed to the identity key
  phone_nonce    text,      -- the approving phone's random nonce
  device_pub     text,      -- revealed after phone_nonce (checked against commit_hash)
  device_nonce   text,
  sealed_ark     text,      -- master key sealed to device_pub by the approving phone
  device_label   text,      -- device name encrypted by the account (set by the approver)
  remove_device  uuid,      -- slot freed by the approver when slots were full
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL DEFAULT now() + interval '3 hours'
);
CREATE INDEX IF NOT EXISTS sweet_pending_user_idx ON public.sweet_pending_logins(user_id);
ALTER TABLE public.sweet_pending_logins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweet_pending_logins FROM anon, authenticated;

-- ---- Device sessions (removing a device signs it out) ----------------------
ALTER TABLE public.sweet_devices ADD COLUMN IF NOT EXISTS session_id uuid;

CREATE OR REPLACE FUNCTION public.sweet_revoke_session(p_session uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'auth', 'public'
AS $function$
  delete from auth.sessions where id = p_session;
$function$;
REVOKE ALL ON FUNCTION public.sweet_revoke_session(uuid) FROM PUBLIC, anon, authenticated;

-- ---- The official Sweet account -------------------------------------------
-- A profile only (no login exists for it). Its username has a dot, which
-- normal usernames can't contain, so nobody can register a look-alike.
INSERT INTO public.profiles (id, username, display_name, bio, is_online)
VALUES ('00000000-0000-4000-8000-00000000c0de', 'sweet.official', 'Sweet', 'Official Sweet account. Security messages only.', false)
ON CONFLICT (id) DO NOTHING;

-- Nobody writes into an official chat except the official account
-- (inserted by the sweet-id function with the server key).
CREATE OR REPLACE FUNCTION public.guard_official_chat_messages()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.chat_id like 'sweet-official-%' and new.sender_id is distinct from '00000000-0000-4000-8000-00000000c0de'::uuid then
    raise exception 'The Sweet chat is read-only';
  end if;
  return new;
end;
$function$;
DROP TRIGGER IF EXISTS guard_official_chat_messages ON public.messages;
CREATE TRIGGER guard_official_chat_messages BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_official_chat_messages();

-- The official chat can't be left or deleted (only muted). Server-side
-- maintenance (no signed-in user) is still allowed.
CREATE OR REPLACE FUNCTION public.guard_official_chat_membership()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' and old.chat_id like 'sweet-official-%' then
    raise exception 'The Sweet chat can''t be deleted';
  end if;
  if tg_op = 'UPDATE' and new.chat_id like 'sweet-official-%' and new.left_at is distinct from old.left_at then
    raise exception 'The Sweet chat can''t be left';
  end if;
  return coalesce(new, old);
end;
$function$;
DROP TRIGGER IF EXISTS guard_official_chat_membership ON public.chat_participants;
CREATE TRIGGER guard_official_chat_membership BEFORE UPDATE OR DELETE ON public.chat_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_official_chat_membership();

-- No friend requests to (or from) the official account.
CREATE OR REPLACE FUNCTION public.guard_official_friend_requests()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.receiver_id = '00000000-0000-4000-8000-00000000c0de'::uuid
     or new.sender_id = '00000000-0000-4000-8000-00000000c0de'::uuid then
    raise exception 'The Sweet account can''t be added as a friend';
  end if;
  return new;
end;
$function$;
DROP TRIGGER IF EXISTS guard_official_friend_requests ON public.friend_requests;
CREATE TRIGGER guard_official_friend_requests BEFORE INSERT ON public.friend_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_official_friend_requests();

-- Expired sign-in requests are tidied up with the hourly job.
CREATE OR REPLACE FUNCTION public.sweet_id_cleanup()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  delete from sweet_challenges where expires_at < now();
  delete from sweet_throttle where window_start < now() - interval '2 days';
  delete from sweet_pending_logins where expires_at < now() - interval '1 day';
$function$;
REVOKE ALL ON FUNCTION public.sweet_id_cleanup() FROM PUBLIC, anon, authenticated;
