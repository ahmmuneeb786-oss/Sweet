-- =====================================================================
-- Encryption Phase 3c-a: encrypted reactions. Safe to re-run.
--
-- Owner (2026-11-21): EVERYTHING is encrypted, including which message was
-- reacted to. So reactions are no longer one row per reaction. Each person
-- has ONE locked row per chat (chat_reactions) holding all their reactions in
-- that chat: { messageId: emoji, ... }. The server only sees "X changed their
-- reactions in chat C at time T" (like it sees that X sent a message); not
-- which message, not which emoji, not how many.
--
-- The old plain-text table message_reactions is DROPPED (its test reactions
-- are deleted; owner OK'd this, C5).
--
-- version: goes up by exactly 1 on every change (two devices changing at the
-- same moment can't overwrite each other: the second one retries). It is also
-- inside the signature, so the server can't replay an older row as new.
-- =====================================================================

DROP TABLE IF EXISTS public.message_reactions;

CREATE TABLE IF NOT EXISTS public.chat_reactions (
  chat_id    text NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  version    int  NOT NULL CHECK (version >= 1),
  enc        text NOT NULL CHECK (length(enc) <= 300000),
  key_epoch  int  NOT NULL,
  key_device uuid NOT NULL,
  key_n      int  NOT NULL,
  sig        text NOT NULL CHECK (length(sig) = 86),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id)
);
ALTER TABLE public.chat_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS chat_reactions_member_read ON public.chat_reactions;
CREATE POLICY chat_reactions_member_read ON public.chat_reactions
  FOR SELECT TO authenticated USING (public.is_chat_member(chat_id));

DROP POLICY IF EXISTS chat_reactions_own_insert ON public.chat_reactions;
CREATE POLICY chat_reactions_own_insert ON public.chat_reactions
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND public.is_chat_member(chat_id));

DROP POLICY IF EXISTS chat_reactions_own_update ON public.chat_reactions;
CREATE POLICY chat_reactions_own_update ON public.chat_reactions
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid() AND public.is_chat_member(chat_id));

DROP POLICY IF EXISTS chat_reactions_own_delete ON public.chat_reactions;
CREATE POLICY chat_reactions_own_delete ON public.chat_reactions
  FOR DELETE TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.chat_reaction_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if sweet_is_unactivated(new.user_id) then
    raise exception 'SWEET_LIMIT_REACTIONS: activate your account to react';
  end if;
  if tg_op = 'INSERT' and new.version <> 1 then
    raise exception 'reaction_conflict';
  end if;
  if tg_op = 'UPDATE' then
    if new.chat_id is distinct from old.chat_id or new.user_id is distinct from old.user_id then
      raise exception 'reaction_conflict';
    end if;
    if new.version <> old.version + 1 then
      raise exception 'reaction_conflict';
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
REVOKE ALL ON FUNCTION public.chat_reaction_rules() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_reaction_rules ON public.chat_reactions;
CREATE TRIGGER chat_reaction_rules BEFORE INSERT OR UPDATE ON public.chat_reactions
  FOR EACH ROW EXECUTE FUNCTION public.chat_reaction_rules();

-- Live updates (filtered by chat in the app).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                  WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_reactions') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_reactions;
  END IF;
END $$;
