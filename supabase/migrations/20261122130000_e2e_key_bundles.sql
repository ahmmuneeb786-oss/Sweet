-- =====================================================================
-- Encryption Phase 3e-c: key archive packing. Safe to re-run.
--
-- Every chat key ("epoch") has one sealed copy per member (~1.2 KB each,
-- almost all of it the quantum-safe lock; the key itself is 32 bytes). Each
-- member's own phone packs its copies older than 7 days into ONE sealed
-- bundle per chat and deletes those single copies (owner, §12.4 A):
-- ~9 MB -> ~1 MB per user per year.
--
-- The bundle is sealed to the owner's account identity key, so every one of
-- their devices (and a new device joined with Candy Match) can open it. The
-- server can't. Each key inside is still checked against its signed commit
-- in chat_key_epochs when opened, exactly like a single copy.
-- Deleting single copies is already allowed (policy chat_key_copies_own_delete, 3a).
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.chat_key_bundles (
  chat_id    text NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  from_epoch int  NOT NULL CHECK (from_epoch >= 1),
  to_epoch   int  NOT NULL,
  sealed     text NOT NULL CHECK (length(sealed) BETWEEN 100 AND 400000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id, from_epoch, to_epoch),
  CHECK (to_epoch >= from_epoch)
);
CREATE INDEX IF NOT EXISTS chat_key_bundles_lookup ON public.chat_key_bundles (user_id, chat_id, from_epoch, to_epoch);
ALTER TABLE public.chat_key_bundles ENABLE ROW LEVEL SECURITY;

-- Only your own bundles: read, add (only in chats you're in), remove.
DROP POLICY IF EXISTS chat_key_bundles_own_read ON public.chat_key_bundles;
CREATE POLICY chat_key_bundles_own_read ON public.chat_key_bundles
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS chat_key_bundles_own_insert ON public.chat_key_bundles;
CREATE POLICY chat_key_bundles_own_insert ON public.chat_key_bundles
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND public.is_chat_member(chat_id));

DROP POLICY IF EXISTS chat_key_bundles_own_delete ON public.chat_key_bundles;
CREATE POLICY chat_key_bundles_own_delete ON public.chat_key_bundles
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- No updates: a bundle is written once (a new pack makes a new bundle).
