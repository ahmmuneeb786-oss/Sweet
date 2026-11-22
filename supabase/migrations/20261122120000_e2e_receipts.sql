-- =====================================================================
-- Encryption Phase 3d: encrypted ticks ("read up to here"). Safe to re-run.
--
-- Before: messages.delivery_status was readable, and the reader flipped every
-- message to 'read', so the server saw exactly which message was read and when.
--
-- Now: each person has ONE locked row per chat (chat_receipts) saying "I have
-- read up to message <id>, sent at <time>". The server only sees "X's marker
-- in chat C changed at time T": not which message.
-- Ticks: one tick = the message reached the server; two ticks = the other
-- person's marker is at or past it (worked out on the phone). No "delivered"
-- state (owner, 2026-11-22). Direct chats only for now.
--
-- version: goes up by exactly 1 on every change (two devices of the same
-- person can't overwrite each other) and is inside the signature (the server
-- can't replay an older row as new). Same rules as chat_reactions (3c-a).
--
-- Also: messages.delivery_status and messages.status are DROPPED (owner's rule:
-- drop unused columns). The theme-change function and the reader exception in
-- guard_message_update are updated first.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.chat_receipts (
  chat_id    text NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  version    int  NOT NULL CHECK (version >= 1),
  enc        text NOT NULL CHECK (length(enc) <= 2000),
  key_epoch  int  NOT NULL,
  key_device uuid NOT NULL,
  key_n      int  NOT NULL,
  sig        text NOT NULL CHECK (length(sig) = 86),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id)
);
ALTER TABLE public.chat_receipts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS chat_receipts_member_read ON public.chat_receipts;
CREATE POLICY chat_receipts_member_read ON public.chat_receipts
  FOR SELECT TO authenticated USING (public.is_chat_member(chat_id));

DROP POLICY IF EXISTS chat_receipts_own_insert ON public.chat_receipts;
CREATE POLICY chat_receipts_own_insert ON public.chat_receipts
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND public.is_chat_member(chat_id));

DROP POLICY IF EXISTS chat_receipts_own_update ON public.chat_receipts;
CREATE POLICY chat_receipts_own_update ON public.chat_receipts
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid() AND public.is_chat_member(chat_id));

DROP POLICY IF EXISTS chat_receipts_own_delete ON public.chat_receipts;
CREATE POLICY chat_receipts_own_delete ON public.chat_receipts
  FOR DELETE TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.chat_receipt_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if sweet_is_unactivated(new.user_id) then
    raise exception 'SWEET_LIMIT_RECEIPTS: activate your account first';
  end if;
  if tg_op = 'INSERT' and new.version <> 1 then
    raise exception 'receipt_conflict';
  end if;
  if tg_op = 'UPDATE' then
    if new.chat_id is distinct from old.chat_id or new.user_id is distinct from old.user_id then
      raise exception 'receipt_conflict';
    end if;
    if new.version <> old.version + 1 then
      raise exception 'receipt_conflict';
    end if;
  end if;
  if not exists (select 1 from e2e_device_keys k
                  where k.device_id = new.key_device and k.user_id = new.user_id and k.revoked_at is null) then
    raise exception 'SWEET_E2E_DEVICE: unknown or removed device';
  end if;
  if not exists (select 1 from chat_key_epochs e where e.chat_id = new.chat_id and e.epoch = new.key_epoch) then
    raise exception 'SWEET_E2E_EPOCH: unknown chat key';
  end if;
  new.updated_at := now();
  return new;
end;
$function$;
REVOKE ALL ON FUNCTION public.chat_receipt_rules() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_receipt_rules ON public.chat_receipts;
CREATE TRIGGER chat_receipt_rules BEFORE INSERT OR UPDATE ON public.chat_receipts
  FOR EACH ROW EXECUTE FUNCTION public.chat_receipt_rules();

-- Live updates (filtered by chat, or by my own user id for the chat list).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                  WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_receipts') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_receipts;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- Stop writing the old tick columns
-- ---------------------------------------------------------------------

-- Readers could change delivery_status/status on the sender's rows. Now
-- nobody but the sender changes a message (updated_at stays allowed).
CREATE OR REPLACE FUNCTION public.guard_message_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  receipt_cols text[] := ARRAY['updated_at'];
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.chat_id IS DISTINCT FROM OLD.chat_id
     OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'messages: id, chat_id, sender_id and created_at cannot be changed';
  END IF;
  IF auth.uid() IS DISTINCT FROM OLD.sender_id
     AND (to_jsonb(NEW) - receipt_cols) IS DISTINCT FROM (to_jsonb(OLD) - receipt_cols) THEN
    RAISE EXCEPTION 'messages: only the sender can change this message';
  END IF;
  RETURN NEW;
END $function$;

-- Same function as 20261113130000_guard_shared_theme.sql, without the two
-- dropped columns in the theme-note insert.
CREATE OR REPLACE FUNCTION public.set_shared_chat_theme(p_chat_id text, p_theme jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_label text;
  v_msg   text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.is_chat_member(p_chat_id) THEN
    RAISE EXCEPTION 'not a member of this chat' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_theme IS NOT NULL AND NOT public.is_valid_chat_theme(p_theme) THEN
    RAISE EXCEPTION 'invalid chat theme' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM set_config('sweet.shared_theme_rpc', 'on', true);

  UPDATE chats
     SET shared_theme    = p_theme,
         shared_theme_by = v_uid,
         shared_theme_at = now(),
         updated_at      = now()
   WHERE id = p_chat_id;

  PERFORM set_config('sweet.shared_theme_rpc', 'off', true);

  v_label := CASE
    WHEN p_theme IS NULL THEN 'Default'
    WHEN p_theme ->> 'kind' = 'preset' THEN CASE p_theme ->> 'id'
      WHEN 'love'        THEN '💕 Love'
      WHEN 'best_friend' THEN '💖 Best Friend'
      WHEN 'friend'      THEN '🌸 Friend'
    END
    ELSE '🎨 ' || btrim(p_theme ->> 'name')
  END;

  INSERT INTO messages (chat_id, sender_id, type, content)
  VALUES (p_chat_id, v_uid, 'theme_change', v_label)
  RETURNING id INTO v_msg;

  RETURN v_msg;
END $function$;

REVOKE ALL ON FUNCTION public.set_shared_chat_theme(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_shared_chat_theme(text, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- Drop the old tick columns. Safety check first: if any OTHER database
-- function still mentions them (one made in the dashboard, say), stop here
-- and name it, instead of breaking it silently.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(p.proname, ', ') INTO bad
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname NOT IN ('guard_message_update', 'set_shared_chat_theme')
     AND p.prosrc ~ '\m(delivery_status)\M';
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Still uses messages.delivery_status, fix these first: %', bad;
  END IF;
END $$;

DROP INDEX IF EXISTS public.idx_messages_status;
ALTER TABLE public.messages DROP COLUMN IF EXISTS delivery_status;
ALTER TABLE public.messages DROP COLUMN IF EXISTS status;
