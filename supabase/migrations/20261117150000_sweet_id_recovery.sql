-- ============================================================================
-- Sweet ID, encryption Phase 2 step 2e-1 (2026-11-17): Candy Key recovery.
--
--  - sweet_recoveries: "I lost my devices": Candy Key alone, after a 24-hour
--    safety wait during which every device on the account can cancel it
--    (no devices left -> no wait)
--  - sweet_pending_logins.purpose: a Candy Match request can also be a
--    "forgot password" (the new device sets a new password once approved)
--
-- Safe to run more than once.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.sweet_recoveries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  secret_hash  text NOT NULL,           -- the recovering device proves itself with this
  kind         text NOT NULL CHECK (kind IN ('phone', 'computer')),
  forgot_password boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'cancelled', 'claimed')),
  ready_at     timestamptz NOT NULL,    -- now + 24 h (or now, if the account had no devices)
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL     -- ready_at + 3 days: claim it or start again
);
CREATE INDEX IF NOT EXISTS sweet_recoveries_user_idx ON public.sweet_recoveries(user_id);
ALTER TABLE public.sweet_recoveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweet_recoveries FROM anon, authenticated;

ALTER TABLE public.sweet_pending_logins ADD COLUMN IF NOT EXISTS forgot_password boolean NOT NULL DEFAULT false;
-- One-time permission to set a new password, given to the device once the
-- "forgot password" request is approved (hash only).
ALTER TABLE public.sweet_pending_logins ADD COLUMN IF NOT EXISTS reset_hash text;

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
$function$;
REVOKE ALL ON FUNCTION public.sweet_id_cleanup() FROM PUBLIC, anon, authenticated;
