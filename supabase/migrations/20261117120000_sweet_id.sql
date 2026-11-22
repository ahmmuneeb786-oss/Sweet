-- ============================================================================
-- Sweet ID, encryption Phase 2 step 2b (2026-11-17)
--
-- New username + password + fingerprint accounts. Runs ALONGSIDE today's
-- email login: nothing existing is removed here (that happens at switch-over,
-- step 2f, after the owner confirms again).
--
-- Every new table has RLS on and NO policies: apps can't read or write them
-- at all. Only the sweet-id edge function (server key) touches them.
--
-- Safe to run more than once (paste into the Supabase SQL editor).
-- ============================================================================

-- ---- Accounts --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sweet_accounts (
  user_id          uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- HMAC(secret pepper, username): finds the account without storing the name
  login_lookup     text NOT NULL UNIQUE,
  -- HMAC(secret pepper, login key): the phone's password-derived login key,
  -- never the password itself
  login_verifier   text NOT NULL,
  -- Argon2id settings + salt for the password (25 bytes, base64url)
  password_params  text NOT NULL,
  login_failures   int  NOT NULL DEFAULT 0,
  login_locked_until timestamptz,
  -- set when a phone is registered AND the Candy Key is confirmed (step 2c)
  activated_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  -- filled in by later steps (2c-2e); all are encrypted / public-key blobs
  candy_key_params text,
  candy_key_lock   text,
  password_lock    text,
  pin_params       text,
  pin_verifier     text,
  pin_failures     int NOT NULL DEFAULT 0,
  pin_locked_until timestamptz,
  identity_sign_pub   text,
  identity_hybrid_pub text,
  identity_secrets    text,
  device_list         text,
  device_list_sig     text
);
ALTER TABLE public.sweet_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweet_accounts FROM anon, authenticated;

-- ---- Devices (max 2 phones + 2 computers, enforced by sweet-id) ------------
CREATE TABLE IF NOT EXISTS public.sweet_devices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('phone', 'computer')),
  -- phones: public half of the chip key (EC P-256, SPKI, base64url)
  biometric_pub  text,
  -- quantum-safe sealing key for Candy Match (step 2d)
  sealing_pub    text,
  -- device name, encrypted by the account (step 2d)
  label          text,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'logged_out')),
  added_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sweet_devices_user_idx ON public.sweet_devices(user_id);
ALTER TABLE public.sweet_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweet_devices FROM anon, authenticated;

-- ---- One-time challenges (expire after 2 minutes, used once) ---------------
CREATE TABLE IF NOT EXISTS public.sweet_challenges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose      text NOT NULL,
  -- login challenges: the blind-index lookup (even for unknown usernames,
  -- so the answer looks the same); device challenges: the user id
  login_lookup text,
  user_id      uuid,
  challenge    text NOT NULL,
  expires_at   timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sweet_challenges_expiry_idx ON public.sweet_challenges(expires_at);
ALTER TABLE public.sweet_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweet_challenges FROM anon, authenticated;

-- ---- Rate limits (network address stored only as a daily-rotating hash) ----
CREATE TABLE IF NOT EXISTS public.sweet_throttle (
  bucket       text PRIMARY KEY,
  hits         int NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sweet_throttle ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweet_throttle FROM anon, authenticated;

-- true = allowed; false = over the limit. Atomic, so parallel requests can't
-- slip past the limit.
CREATE OR REPLACE FUNCTION public.sweet_throttle_hit(p_bucket text, p_limit int, p_window_seconds int)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_hits int;
begin
  insert into sweet_throttle as t (bucket, hits, window_start)
  values (p_bucket, 1, now())
  on conflict (bucket) do update
    set hits = case when t.window_start < now() - make_interval(secs => p_window_seconds) then 1 else t.hits + 1 end,
        window_start = case when t.window_start < now() - make_interval(secs => p_window_seconds) then now() else t.window_start end
  returning hits into v_hits;
  return v_hits <= p_limit;
end;
$function$;
REVOKE ALL ON FUNCTION public.sweet_throttle_hit(text, int, int) FROM PUBLIC, anon, authenticated;

-- Hourly tidy-up: expired challenges and old rate-limit rows.
CREATE OR REPLACE FUNCTION public.sweet_id_cleanup()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  delete from sweet_challenges where expires_at < now();
  delete from sweet_throttle where window_start < now() - interval '2 days';
$function$;
REVOKE ALL ON FUNCTION public.sweet_id_cleanup() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('sweet-id-cleanup');
EXCEPTION WHEN others THEN NULL;
END $$;
SELECT cron.schedule('sweet-id-cleanup', '17 * * * *', 'select public.sweet_id_cleanup()');

-- ---- Sign-up hook: let sweet-id create its hidden-address accounts ----------
-- Sweet ID accounts have a hidden internal address (random@sweet-id.invalid;
-- ".invalid" is reserved, so no email can ever be delivered there). Only the
-- sweet-id function can create them: it sets app_metadata.sweet_id, which
-- normal sign-ups cannot set. Everything else keeps today's rules.
CREATE OR REPLACE FUNCTION public.hook_restrict_signup(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_email text;
  v_domain text;
  v_ip text;
  v_is_allowed int;
  v_recent_blocks int;
begin
  v_email := lower(event->'user'->>'email');
  v_domain := split_part(v_email, '@', 2);
  v_ip := event->'metadata'->>'ip_address';

  if v_domain = 'sweet-id.invalid' then
    if coalesce(event->'user'->'app_metadata'->>'sweet_id', '') = 'true' then
      return '{}'::jsonb;
    end if;
    return jsonb_build_object('error', jsonb_build_object('message', 'Not allowed', 'http_code', 400));
  end if;

  -- Already locked out from too many recent bad attempts?
  select count(*) into v_recent_blocks
  from public.signup_block_attempts
  where ip_address = v_ip
    and created_at > now() - interval '24 hours';

  if v_recent_blocks >= 3 then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'message', 'Too many signup attempts from this device. Please try again in 24 hours.',
        'http_code', 429
      )
    );
  end if;

  -- Is the domain on the trusted allowlist?
  select count(*) into v_is_allowed
  from public.signup_email_domains
  where type = 'allow' and lower(domain) = v_domain;

  if v_is_allowed > 0 then
    return '{}'::jsonb; -- allowed, proceed
  end if;

  -- Untrusted domain: log it (counts toward this IP's 24h lockout) and reject
  insert into public.signup_block_attempts (ip_address, email) values (v_ip, v_email);

  return jsonb_build_object(
    'error', jsonb_build_object(
      'message', 'Dear user, please enter a valid and trusted email',
      'http_code', 400
    )
  );
end;
$function$;
