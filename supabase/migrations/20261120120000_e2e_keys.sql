-- =====================================================================
-- Encryption Phase 3a: chat keys. Safe to re-run.
--
--  e2e_device_keys   each device's own signing key (Ed25519), certified by
--                    the account identity key. Revoked automatically when the
--                    device is removed.
--  chat_key_epochs   one row per chat key ("epoch"): who made it, why, which
--                    members got it, a one-way commit of the key, and the
--                    creating device's signature. The key itself is never here.
--  chat_key_copies   the epoch key sealed to ONE member's identity key
--                    (quantum-safe). Each member can only read their own copy.
--  e2e_public_keys() public keys of people you share a chat with / friends.
--  e2e_my_identity() your own identity secrets, still locked by your ARK.
--
-- The server can't read any key. These rules only stop abuse (spam, fake
-- members, skipping cooldowns); the real protection is the signatures and
-- commits checked on every phone.
-- =====================================================================

-- ---- device signing keys -------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.e2e_device_keys (
  device_id  uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sign_pub   text NOT NULL CHECK (length(sign_pub) = 43),   -- 32 bytes, base64url
  cert       text NOT NULL CHECK (length(cert) = 86),       -- 64-byte signature
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS e2e_device_keys_user ON public.e2e_device_keys (user_id);
ALTER TABLE public.e2e_device_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS e2e_device_keys_own_read ON public.e2e_device_keys;
CREATE POLICY e2e_device_keys_own_read ON public.e2e_device_keys
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Only for your own, active device, and only once the account is activated.
DROP POLICY IF EXISTS e2e_device_keys_own_insert ON public.e2e_device_keys;
CREATE POLICY e2e_device_keys_own_insert ON public.e2e_device_keys
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM public.sweet_devices d WHERE d.id = device_id AND d.user_id = auth.uid() AND d.status = 'active')
    AND EXISTS (SELECT 1 FROM public.sweet_accounts a WHERE a.user_id = auth.uid() AND a.activated_at IS NOT NULL)
  );
-- No UPDATE / DELETE for clients: a device key is never changed, only revoked.

-- Removing a device revokes its key (old messages it signed stay verifiable:
-- anything signed after revoked_at is refused by the phones).
CREATE OR REPLACE FUNCTION public.e2e_revoke_device_key()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  update public.e2e_device_keys set revoked_at = now() where device_id = old.id and revoked_at is null;
  return old;
end;
$function$;
REVOKE ALL ON FUNCTION public.e2e_revoke_device_key() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS e2e_revoke_device_key ON public.sweet_devices;
CREATE TRIGGER e2e_revoke_device_key AFTER DELETE ON public.sweet_devices
  FOR EACH ROW EXECUTE FUNCTION public.e2e_revoke_device_key();

-- ---- chat key epochs -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_key_epochs (
  chat_id    text NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  epoch      int  NOT NULL CHECK (epoch >= 1),
  reason     text NOT NULL CHECK (reason IN ('first', 'time', 'member', 'refresh', 'protective', 'reset')),
  created_by uuid NOT NULL,
  device_id  uuid NOT NULL,
  key_commit text NOT NULL CHECK (length(key_commit) = 43),
  members    uuid[] NOT NULL CHECK (cardinality(members) BETWEEN 1 AND 256),
  sig        text NOT NULL CHECK (length(sig) = 86),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, epoch)
);
ALTER TABLE public.chat_key_epochs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS chat_key_epochs_member_read ON public.chat_key_epochs;
CREATE POLICY chat_key_epochs_member_read ON public.chat_key_epochs
  FOR SELECT TO authenticated USING (public.is_chat_member(chat_id));

DROP POLICY IF EXISTS chat_key_epochs_member_insert ON public.chat_key_epochs;
CREATE POLICY chat_key_epochs_member_insert ON public.chat_key_epochs
  FOR INSERT TO authenticated WITH CHECK (
    created_by = auth.uid()
    AND public.is_chat_member(chat_id)
    AND EXISTS (SELECT 1 FROM public.e2e_device_keys k
                WHERE k.device_id = chat_key_epochs.device_id AND k.user_id = auth.uid() AND k.revoked_at IS NULL)
  );
-- No UPDATE / DELETE: epochs are history.

-- Server-side rules for a new epoch (abuse limits; owner's cooldowns).
CREATE OR REPLACE FUNCTION public.chat_key_epoch_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_last      public.chat_key_epochs%rowtype;
  v_members   uuid[];
  v_today     int;
  v_refresh   timestamptz;
begin
  new.created_at := now(); -- the server's clock, never the client's

  select * into v_last from public.chat_key_epochs
   where chat_id = new.chat_id order by epoch desc limit 1;

  -- numbering: exactly one after the last (two phones racing: the second fails
  -- and uses the first one's key)
  if new.epoch <> coalesce(v_last.epoch, 0) + 1 then
    raise exception 'epoch_out_of_order' using errcode = '23505';
  end if;
  if v_last.epoch is null and new.reason <> 'first' then
    raise exception 'first_epoch_must_be_first';
  end if;
  if v_last.epoch is not null and new.reason = 'first' then
    raise exception 'chat_already_has_keys';
  end if;

  -- members = exactly the people in the chat right now
  select coalesce(array_agg(user_id order by user_id), '{}') into v_members
    from public.chat_participants where chat_id = new.chat_id and left_at is null;
  if (select array_agg(m order by m) from unnest(new.members) m) is distinct from v_members then
    raise exception 'members_mismatch';
  end if;

  -- "Refresh keys": once per hour per chat
  if new.reason = 'refresh' then
    select max(created_at) into v_refresh from public.chat_key_epochs
     where chat_id = new.chat_id and reason = 'refresh';
    if v_refresh is not null and v_refresh > now() - interval '1 hour' then
      raise exception 'refresh_cooldown';
    end if;
  end if;

  -- time / protective: not more often than ~hourly (protective mode = 1 h)
  if new.reason in ('time', 'protective') and v_last.created_at > now() - interval '55 minutes' then
    raise exception 'too_soon';
  end if;

  -- hard cap against spam
  select count(*) into v_today from public.chat_key_epochs
   where chat_id = new.chat_id and created_at > now() - interval '24 hours';
  if v_today >= 100 then
    raise exception 'too_many_keys_today';
  end if;

  return new;
end;
$function$;
REVOKE ALL ON FUNCTION public.chat_key_epoch_rules() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_key_epoch_rules ON public.chat_key_epochs;
CREATE TRIGGER chat_key_epoch_rules BEFORE INSERT ON public.chat_key_epochs
  FOR EACH ROW EXECUTE FUNCTION public.chat_key_epoch_rules();

-- ---- sealed copies ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_key_copies (
  chat_id  text NOT NULL,
  epoch    int  NOT NULL,
  user_id  uuid NOT NULL,
  sealed   text NOT NULL CHECK (length(sealed) BETWEEN 100 AND 2000),
  PRIMARY KEY (chat_id, epoch, user_id),
  FOREIGN KEY (chat_id, epoch) REFERENCES public.chat_key_epochs(chat_id, epoch) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS chat_key_copies_user ON public.chat_key_copies (user_id, chat_id);
ALTER TABLE public.chat_key_copies ENABLE ROW LEVEL SECURITY;

-- Only your own copies.
DROP POLICY IF EXISTS chat_key_copies_own_read ON public.chat_key_copies;
CREATE POLICY chat_key_copies_own_read ON public.chat_key_copies
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Only the epoch's creator, only for its members, only right after making it.
DROP POLICY IF EXISTS chat_key_copies_creator_insert ON public.chat_key_copies;
CREATE POLICY chat_key_copies_creator_insert ON public.chat_key_copies
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM public.chat_key_epochs e
             WHERE e.chat_id = chat_key_copies.chat_id AND e.epoch = chat_key_copies.epoch
               AND e.created_by = auth.uid()
               AND chat_key_copies.user_id = ANY (e.members)
               AND e.created_at > now() - interval '10 minutes')
  );

-- Your own copies can be removed (key archive packing, later step).
DROP POLICY IF EXISTS chat_key_copies_own_delete ON public.chat_key_copies;
CREATE POLICY chat_key_copies_own_delete ON public.chat_key_copies
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ---- key directory -------------------------------------------------------------------
-- Public keys of yourself, your friends, and people you share a chat with.
CREATE OR REPLACE FUNCTION public.e2e_public_keys(p_user_ids uuid[])
 RETURNS TABLE (user_id uuid, identity_sign_pub text, identity_hybrid_pub text, devices jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select a.user_id, a.identity_sign_pub, a.identity_hybrid_pub,
         coalesce((select jsonb_agg(jsonb_build_object(
                    'deviceId', k.device_id, 'signPub', k.sign_pub, 'cert', k.cert,
                    'createdAt', k.created_at, 'revokedAt', k.revoked_at) order by k.created_at)
                   from public.e2e_device_keys k where k.user_id = a.user_id), '[]'::jsonb)
    from public.sweet_accounts a
   where a.user_id = any (p_user_ids[1:256])
     and a.activated_at is not null
     and (
       a.user_id = auth.uid()
       or exists (select 1 from public.friends f
                   where (f.user_id = auth.uid() and f.friend_id = a.user_id)
                      or (f.friend_id = auth.uid() and f.user_id = a.user_id))
       or exists (select 1 from public.chat_participants me
                    join public.chat_participants them on them.chat_id = me.chat_id
                   where me.user_id = auth.uid() and them.user_id = a.user_id)
     );
$function$;
REVOKE ALL ON FUNCTION public.e2e_public_keys(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.e2e_public_keys(uuid[]) TO authenticated;

-- Your own identity secrets (locked by your ARK; useless without it).
CREATE OR REPLACE FUNCTION public.e2e_my_identity()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select identity_secrets from public.sweet_accounts where user_id = auth.uid();
$function$;
REVOKE ALL ON FUNCTION public.e2e_my_identity() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.e2e_my_identity() TO authenticated;
