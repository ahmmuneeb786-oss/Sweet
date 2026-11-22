-- ============================================================================
-- Sweet ID, encryption Phase 2 step 2e-2 (2026-11-18)
--
--  1. Unactivated accounts (owner's rules), enforced by the DATABASE:
--       - 10 messages per rolling 24 hours
--       - exactly ONE friend request ever (accepted or not, never a second)
--       - at most 1 friend
--       - deleted after 7 days
--  2. Shared phone PIN: lockout counters already exist on sweet_accounts.
--  3. Approvals: a password change approved from another device.
--
-- Errors start with SWEET_LIMIT so the app can show a friendly message
-- (and never queue a refused message for retry).
-- Safe to run more than once.
-- ============================================================================

ALTER TABLE public.sweet_accounts ADD COLUMN IF NOT EXISTS friend_requests_sent int NOT NULL DEFAULT 0;

-- true if this user is a Sweet ID account that isn't activated yet.
CREATE OR REPLACE FUNCTION public.sweet_is_unactivated(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from sweet_accounts where user_id = p_user and activated_at is null);
$function$;
REVOKE ALL ON FUNCTION public.sweet_is_unactivated(uuid) FROM PUBLIC, anon, authenticated;

-- ---- 10 messages per rolling 24 hours --------------------------------------
CREATE OR REPLACE FUNCTION public.sweet_limit_messages()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count int;
begin
  if new.sender_id is null or not sweet_is_unactivated(new.sender_id) then
    return new;
  end if;
  select count(*) into v_count from messages
   where sender_id = new.sender_id and created_at > now() - interval '24 hours';
  if v_count >= 10 then
    raise exception 'SWEET_LIMIT_MESSAGES: unactivated accounts can send 10 messages a day';
  end if;
  return new;
end;
$function$;
DROP TRIGGER IF EXISTS sweet_limit_messages ON public.messages;
CREATE TRIGGER sweet_limit_messages BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.sweet_limit_messages();

-- ---- Exactly one friend request ever ----------------------------------------
CREATE OR REPLACE FUNCTION public.sweet_limit_friend_requests()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sent int;
begin
  if not sweet_is_unactivated(new.sender_id) then
    return new;
  end if;
  -- Counter (not a row count): rejected/deleted requests still count.
  update sweet_accounts set friend_requests_sent = friend_requests_sent + 1
   where user_id = new.sender_id
   returning friend_requests_sent into v_sent;
  if v_sent > 1 then
    raise exception 'SWEET_LIMIT_FRIEND_REQUEST: unactivated accounts can send one friend request';
  end if;
  return new;
end;
$function$;
DROP TRIGGER IF EXISTS sweet_limit_friend_requests ON public.friend_requests;
CREATE TRIGGER sweet_limit_friend_requests BEFORE INSERT ON public.friend_requests
  FOR EACH ROW EXECUTE FUNCTION public.sweet_limit_friend_requests();

-- ---- At most 1 friend ---------------------------------------------------------
-- A friendship is stored as rows in "friends"; block a new one if either side
-- is unactivated and already has a friend.
CREATE OR REPLACE FUNCTION public.sweet_limit_friends()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid;
begin
  foreach v_user in array array[new.user_id, new.friend_id] loop
    if sweet_is_unactivated(v_user) and exists (
      select 1 from friends
       where (user_id = v_user or friend_id = v_user)
         and not (least(user_id, friend_id) = least(new.user_id, new.friend_id)
              and greatest(user_id, friend_id) = greatest(new.user_id, new.friend_id))
    ) then
      raise exception 'SWEET_LIMIT_FRIENDS: unactivated accounts can have one friend';
    end if;
  end loop;
  return new;
end;
$function$;
DROP TRIGGER IF EXISTS sweet_limit_friends ON public.friends;
CREATE TRIGGER sweet_limit_friends BEFORE INSERT ON public.friends
  FOR EACH ROW EXECUTE FUNCTION public.sweet_limit_friends();

-- ---- Delete accounts not activated within 7 days ---------------------------------
-- Removes the account's existence (profile -> its messages, friends, chats
-- membership via cascades) and the login itself.
CREATE OR REPLACE FUNCTION public.sweet_delete_unactivated()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'auth', 'public'
AS $function$
declare
  v_user uuid;
begin
  for v_user in
    select user_id from public.sweet_accounts
     where activated_at is null and created_at < now() - interval '7 days'
  loop
    delete from public.profiles where id = v_user;
    delete from auth.users where id = v_user; -- cascades sweet_accounts, devices, etc.
  end loop;
end;
$function$;
REVOKE ALL ON FUNCTION public.sweet_delete_unactivated() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('sweet-delete-unactivated');
EXCEPTION WHEN others THEN NULL;
END $$;
SELECT cron.schedule('sweet-delete-unactivated', '23 3 * * *', 'select public.sweet_delete_unactivated()');

-- ---- Approvals from another device (password change) ---------------------------
CREATE TABLE IF NOT EXISTS public.sweet_approvals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose      text NOT NULL CHECK (purpose IN ('password_change')),
  requester_session uuid,           -- only the asking device may collect the result
  requester_label   text,           -- device name, encrypted by the account
  staged_verifier   text,           -- the NEW password's verifier, applied on approval
  staged_params     text,
  status       text NOT NULL DEFAULT 'asking' CHECK (status IN ('asking', 'approved', 'denied')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '3 hours'
);
CREATE INDEX IF NOT EXISTS sweet_approvals_user_idx ON public.sweet_approvals(user_id);
ALTER TABLE public.sweet_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweet_approvals FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.sweet_id_cleanup()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  delete from sweet_challenges where expires_at < now();
  delete from sweet_throttle where window_start < now() - interval '2 days';
  delete from sweet_pending_logins where expires_at < now() - interval '1 day';
  delete from sweet_recoveries where expires_at < now() - interval '1 day';
  delete from sweet_approvals where expires_at < now() - interval '1 day';
$function$;
REVOKE ALL ON FUNCTION public.sweet_id_cleanup() FROM PUBLIC, anon, authenticated;
