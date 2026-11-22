-- =====================================================================
-- Encryption step 2f: switch-over. Sweet ID becomes the ONLY way in.
-- Safe to re-run.
--
--  1. The "Before User Created" hook now refuses every sign-up except the
--     hidden Sweet ID accounts that only the sweet-id function can create
--     (app_metadata.sweet_id = true, which normal sign-ups cannot set).
--     So even an old app build or a direct API call can't make an email
--     account any more.
--  2. The old email sign-up pieces are dropped:
--       - is_email_registered()   (anyone could ask "does this email exist?")
--       - is_username_available() (old sign-up form; sweet-id has its own
--                                  throttled check-username)
--       - signup_email_domains, signup_block_attempts (email allowlist + log)
--
-- Dashboard: nothing to change. The hook stays where it is
-- (Authentication > Hooks > Before User Created -> public.hook_restrict_signup).
-- Keep the Email provider ON: the sweet-id function uses it internally to make
-- login sessions (it never sends an email, and no account has a known
-- Supabase password).
-- =====================================================================

CREATE OR REPLACE FUNCTION public.hook_restrict_signup(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_email text := lower(coalesce(event->'user'->>'email', ''));
begin
  if split_part(v_email, '@', 2) = 'sweet-id.invalid'
     and coalesce(event->'user'->'app_metadata'->>'sweet_id', '') = 'true' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'message', 'Sign-up is only possible in the Sweet app.',
    'http_code', 403
  ));
end;
$function$;

REVOKE ALL ON FUNCTION public.hook_restrict_signup(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_restrict_signup(jsonb) TO service_role, supabase_auth_admin;

DROP FUNCTION IF EXISTS public.is_email_registered(text);
DROP FUNCTION IF EXISTS public.is_username_available(text);
DROP TABLE IF EXISTS public.signup_block_attempts;
DROP TABLE IF EXISTS public.signup_email_domains;
