-- =====================================================================
-- Encryption Phase 4 Part B, step 4b-1: locked photos (and later all media).
-- Safe to re-run. Paste in Dashboard > SQL Editor BEFORE using the app version
-- that sends locked photos.
--
--  1. New PRIVATE bucket `locked-media`. Files in it are locked on the phone
--     (Media v1, FORMATS.md); the server only ever holds locked bytes under the
--     name  <chat id>/<random file id>  (no user, no real name, no extension).
--  2. Who may do what:
--       upload : an ACTIVATED member of the chat in the first folder of the path
--       read   : members of that chat (left members lose access)
--       delete : the uploader (real delete of message files comes in step 4e)
--     No update policy: a locked file is never changed. (A retry of an
--     interrupted upload sends the identical bytes; "already exists" is fine.)
--  3. Unactivated accounts can't send media or locations (owner, Q4-5 = a and
--     Q4B-2): the message rule now refuses those types from them.
-- Old buckets (chat-media, chat-docs, voice-notes) and can_read_chat_file stay
-- until the old plain files are wiped at the end of Phase 4 (Q4-4).
-- =====================================================================

-- 1. The bucket. Supabase's free plan refuses objects over 50 MB, so the app
--    limit is 44 MB of real file (a locked file is slightly bigger, see 4a).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('locked-media', 'locked-media', false, 52428800, ARRAY['application/octet-stream'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 52428800,
      allowed_mime_types = ARRAY['application/octet-stream'];

-- 2. Policies (only for this bucket; the old ones don't mention it).
DROP POLICY IF EXISTS "sweet: locked media upload" ON storage.objects;
CREATE POLICY "sweet: locked media upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'locked-media'
    AND array_length(storage.foldername(name), 1) = 1
    AND public.sweet_am_activated()
    AND public.is_chat_member((storage.foldername(name))[1])
  );

DROP POLICY IF EXISTS "sweet: locked media read" ON storage.objects;
CREATE POLICY "sweet: locked media read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'locked-media'
    AND public.is_chat_member((storage.foldername(name))[1])
  );

DROP POLICY IF EXISTS "sweet: locked media delete own" ON storage.objects;
CREATE POLICY "sweet: locked media delete own" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'locked-media' AND owner_id = (auth.uid())::text);

-- 3. Message rule: same as before (20261120130000_e2e_messages.sql) plus one
--    refusal for unactivated senders.
CREATE OR REPLACE FUNCTION public.e2e_message_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Delete for everyone: erase what was said, keep only the tombstone.
  if new.is_deleted then
    new.content := null;
    new.enc := null;
    new.sig := null;
    return new;
  end if;

  -- Updates that don't touch what was said (ticks, flags) pass untouched.
  if tg_op = 'UPDATE'
     and new.content is not distinct from old.content
     and new.enc is not distinct from old.enc
     and new.type is not distinct from old.type then
    return new;
  end if;

  if new.sender_id = '00000000-0000-4000-8000-00000000c0de'::uuid or new.type = 'theme_change' then
    return new;
  end if;

  if sweet_is_unactivated(new.sender_id) then
    if new.enc is not null then
      raise exception 'SWEET_E2E_NOT_ACTIVATED: activate your account to send encrypted messages';
    end if;
    -- Owner: unactivated accounts send text only (their messages are plain on the server).
    if new.type in ('image', 'voice', 'file', 'video', 'gif', 'location') or new.media_url is not null then
      raise exception 'SWEET_NO_MEDIA: activate your account to send photos, files, voice, video or locations';
    end if;
    if char_length(coalesce(new.content, '')) > 50 then
      raise exception 'SWEET_LIMIT_LENGTH: unactivated accounts can send up to 50 characters';
    end if;
    return new;
  end if;

  -- Activated account: encrypted only.
  if new.content is not null then
    raise exception 'SWEET_E2E_PLAINTEXT: messages must be encrypted';
  end if;
  if new.type <> 'e2e' or new.enc is null or new.key_epoch is null or new.key_device is null
     or new.key_n is null or new.sig is null then
    raise exception 'SWEET_E2E_MISSING: encrypted message is incomplete';
  end if;
  if not exists (select 1 from e2e_device_keys k
                  where k.device_id = new.key_device and k.user_id = new.sender_id and k.revoked_at is null) then
    raise exception 'SWEET_E2E_DEVICE: unknown or removed device';
  end if;
  if not exists (select 1 from chat_key_epochs e where e.chat_id = new.chat_id and e.epoch = new.key_epoch) then
    raise exception 'SWEET_E2E_EPOCH: unknown chat key';
  end if;
  return new;
end;
$function$;
REVOKE ALL ON FUNCTION public.e2e_message_rules() FROM PUBLIC, anon, authenticated;
