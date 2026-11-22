-- =====================================================================
-- Encryption Phase 3b: encrypted messages. Safe to re-run.
--
--  messages gets the encrypted columns:
--    enc         the locked message (text, type, reply link, file name)
--    key_epoch   which chat key
--    key_device  which sending device's chain (and whose key signed it)
--    key_n       which step of that chain
--    sig         the sending device's signature
--  For encrypted rows: content is NULL and type is 'e2e' (the real type is
--  inside the locked part).
--
--  The database REFUSES plaintext messages from activated accounts. Allowed
--  in plaintext (owner's decisions):
--    - the official Sweet account (security notices, written by the server)
--    - 'theme_change' notes (chat themes stay readable until Phase 5)
--    - unactivated accounts ("trash" accounts, deleted after 7 days), with a
--      50-character limit per message; their data is encrypted at activation
--  "Delete for everyone" now ERASES the locked bytes (and any plain text).
--  Unactivated accounts can't react to messages.
-- =====================================================================

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS enc        text;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS key_epoch  int;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS key_device uuid;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS key_n      int;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS sig        text;

ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_enc_size;
ALTER TABLE public.messages ADD CONSTRAINT messages_enc_size CHECK (enc IS NULL OR length(enc) <= 90000);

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
DROP TRIGGER IF EXISTS e2e_message_rules ON public.messages;
CREATE TRIGGER e2e_message_rules BEFORE INSERT OR UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.e2e_message_rules();

-- Unactivated accounts can't react.
CREATE OR REPLACE FUNCTION public.sweet_limit_reactions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if sweet_is_unactivated(new.user_id) then
    raise exception 'SWEET_LIMIT_REACTIONS: activate your account to react';
  end if;
  return new;
end;
$function$;
REVOKE ALL ON FUNCTION public.sweet_limit_reactions() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sweet_limit_reactions ON public.message_reactions;
CREATE TRIGGER sweet_limit_reactions BEFORE INSERT ON public.message_reactions
  FOR EACH ROW EXECUTE FUNCTION public.sweet_limit_reactions();

-- Is my account activated? (for the app: 50-char limit, calls, reactions)
CREATE OR REPLACE FUNCTION public.sweet_am_activated()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select not public.sweet_is_unactivated(auth.uid());
$function$;
REVOKE ALL ON FUNCTION public.sweet_am_activated() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sweet_am_activated() TO authenticated;
