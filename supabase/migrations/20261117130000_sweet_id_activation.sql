-- ============================================================================
-- Sweet ID, encryption Phase 2 step 2c (2026-11-17): activation.
-- Adds two columns to sweet_accounts. Safe to run more than once.
-- ============================================================================

-- Keyed hash of the Candy Key's login key (the words themselves are never
-- sent anywhere). Lets the server check a Candy Key login / recovery (2e).
ALTER TABLE public.sweet_accounts ADD COLUMN IF NOT EXISTS candy_key_verifier text;

-- How this account proves "it's you" at login:
--   biometric  = a registered phone's chip key (fingerprint)
--   candy_key  = phone has no strong fingerprint: password + Candy Key
--   screen_lock = the user chose the phone's own PIN/pattern for the chip key
ALTER TABLE public.sweet_accounts ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'biometric';
DO $$
BEGIN
  ALTER TABLE public.sweet_accounts ADD CONSTRAINT sweet_accounts_mode_check
    CHECK (mode IN ('biometric', 'candy_key', 'screen_lock'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
