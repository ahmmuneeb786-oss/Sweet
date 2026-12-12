-- =====================================================================
-- DRAFT, NOT PASTED, NOT IN supabase/migrations ON PURPOSE (2026-12-06).
-- Phase 4 step 4f: drop messages.media_url and close the old plain-file path.
--
-- DO NOT PASTE until ALL of these are true:
--   1. The owner's 4b-4d tests passed (locked photo/voice/document/video send, open, offline).
--   2. The owner ran the two counts in PHASE4_PLAN section 7 and agreed what to do with old rows/files.
--   3. The owner said yes to the wipe (asked again right before, as always).
--   4. The app code no longer reads/writes the server column (PHASE4_PLAN section 7, items C1-C4)
--      and is installed on every device (phone + PC), because an old app would fail on a missing column.
--
-- WARNING: deleting rows from storage.objects with SQL does NOT delete the stored bytes.
-- The old files must be removed through the Storage API / Dashboard > Storage (empty each bucket),
-- BEFORE this migration drops the buckets. Step 0 below is a reminder, not code.
-- =====================================================================

-- 0. (by hand, Dashboard > Storage) empty the buckets chat-media, chat-docs, voice-notes, message-media.

-- 1. Message rule: same as migration 15 minus the media_url check.
--    (Paste the CURRENT e2e_message_rules from 20261205120000_e2e_locked_media.sql with this one line changed:)
--      if new.type in ('image','voice','file','video','gif','location') then
--    Written out in full when this migration is finalised, so it can't drift from migration 15.

-- 2. Old storage rules mention the old buckets and can_read_chat_file. 'avatars' must KEEP working
--    (profile photos, Phase 5), so those rules are re-made for avatars only instead of dropped.
DROP POLICY IF EXISTS "sweet: chat members read chat files" ON storage.objects;

DROP POLICY IF EXISTS "sweet: upload to app buckets" ON storage.objects;
CREATE POLICY "sweet: upload to app buckets" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'avatars');

DROP POLICY IF EXISTS "sweet: read own uploads" ON storage.objects;
CREATE POLICY "sweet: read own uploads" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND owner_id = (auth.uid())::text);

DROP POLICY IF EXISTS "sweet: update own uploads" ON storage.objects;
CREATE POLICY "sweet: update own uploads" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND owner_id = (auth.uid())::text)
  WITH CHECK (owner_id = (auth.uid())::text);

DROP POLICY IF EXISTS "sweet: delete own uploads" ON storage.objects;
CREATE POLICY "sweet: delete own uploads" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND owner_id = (auth.uid())::text);

-- 3. The old read function (only the old policy above used it).
DROP FUNCTION IF EXISTS public.can_read_chat_file(text, text);

-- 4. The column (its index messages_media_url_idx goes with it).
ALTER TABLE public.messages DROP COLUMN IF EXISTS media_url;

-- 5. The old, now empty buckets (only after step 0).
DELETE FROM storage.buckets WHERE id IN ('chat-media', 'chat-docs', 'voice-notes', 'message-media');
