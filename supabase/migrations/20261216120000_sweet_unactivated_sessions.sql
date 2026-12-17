-- ============================================================================
-- Sweet ID (2026-12-16): unactivated accounts get ONE web session and ONE app
-- session at a time (owner's rule). A new login on a platform that already has
-- a session signs the old one out ("replace" policy, owner's choice).
--
-- Why a table of its own and not sweet_devices: a left-over "unactivated app"
-- row would use up a phone slot after activation, and recovery / Devices tab /
-- keys-reset all read device rows. The server deletes these rows at activation.
--
-- Only the sweet-id function (service role) touches this: RLS on, no policies.
-- Safe to run more than once.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.sweet_unactivated_sessions (
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform    text NOT NULL CHECK (platform IN ('web', 'app')),
  session_id  uuid NOT NULL,   -- same type as sweet_devices.session_id (auth.sessions.id)
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, platform)
);
ALTER TABLE public.sweet_unactivated_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweet_unactivated_sessions FROM anon, authenticated;

-- Saves the new session for that platform, signs the previous one out, and
-- returns the previous session id (null if there was none). One advisory lock
-- per (user, platform), so two parallel logins cannot both keep a slot.
CREATE OR REPLACE FUNCTION public.sweet_unactivated_claim(p_user uuid, p_platform text, p_session uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_old uuid;
begin
  if p_platform not in ('web', 'app') then
    raise exception 'bad platform';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_platform, 0));
  select session_id into v_old from public.sweet_unactivated_sessions
   where user_id = p_user and platform = p_platform;
  insert into public.sweet_unactivated_sessions (user_id, platform, session_id)
  values (p_user, p_platform, p_session)
  on conflict (user_id, platform) do update set session_id = excluded.session_id, created_at = now();
  if v_old is not null and v_old <> p_session then
    perform public.sweet_revoke_session(v_old);
  end if;
  return v_old;
end;
$function$;
REVOKE ALL ON FUNCTION public.sweet_unactivated_claim(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
