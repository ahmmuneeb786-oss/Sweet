-- =====================================================================
-- Encryption Phase 3, step 3e-e: "Reset my keys". Safe to re-run.
-- Plan: docs/encryption/PHASE3_PLAN.md §15.6 (owner: 1a 2a 3a + password).
--
--  sweet_accounts.identity_generation  which identity keys are current (1, 2, …)
--  sweet_accounts.last_key_reset       for the 72-hour cooldown
--  e2e_identity_history                the PUBLIC keys of old generations, each
--                                      vouched for by the generation that replaced
--                                      it (phones trust old keys only through that
--                                      chain, starting from the current keys)
--  e2e_device_keys.generation          which generation certified the device key
--  e2e_public_keys()                   now also returns the generation + history
--  sweet_keys_reset()                  the reset itself, ALL OR NOTHING; only the
--                                      sweet-id function can call it
--
-- Nothing secret is stored here: old SECRET keys travel only inside the new
-- identity secrets, locked by the new master key (ARK), which the server can't open.
-- =====================================================================

ALTER TABLE public.sweet_accounts ADD COLUMN IF NOT EXISTS identity_generation int NOT NULL DEFAULT 1;
ALTER TABLE public.sweet_accounts ADD COLUMN IF NOT EXISTS last_key_reset timestamptz;

-- ---- public keys of old generations ------------------------------------------------
CREATE TABLE IF NOT EXISTS public.e2e_identity_history (
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  generation  int  NOT NULL CHECK (generation >= 1),
  sign_pub    text NOT NULL,
  hybrid_pub  text NOT NULL,
  vouch       text NOT NULL CHECK (length(vouch) = 86),   -- 64-byte signature by generation + 1
  retired_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, generation)
);
ALTER TABLE public.e2e_identity_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.e2e_identity_history FROM anon, authenticated; -- read only through e2e_public_keys()

-- ---- device keys remember which generation certified them ------------------------------
ALTER TABLE public.e2e_device_keys ADD COLUMN IF NOT EXISTS generation int NOT NULL DEFAULT 1;

-- The server decides the generation (never the client).
CREATE OR REPLACE FUNCTION public.e2e_device_key_generation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  select identity_generation into new.generation from public.sweet_accounts where user_id = new.user_id;
  new.generation := coalesce(new.generation, 1);
  return new;
end;
$function$;
REVOKE ALL ON FUNCTION public.e2e_device_key_generation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS e2e_device_key_generation ON public.e2e_device_keys;
CREATE TRIGGER e2e_device_key_generation BEFORE INSERT ON public.e2e_device_keys
  FOR EACH ROW EXECUTE FUNCTION public.e2e_device_key_generation();

-- ---- key directory: + generation, + history ---------------------------------------------
DROP FUNCTION IF EXISTS public.e2e_public_keys(uuid[]);
CREATE FUNCTION public.e2e_public_keys(p_user_ids uuid[])
 RETURNS TABLE (user_id uuid, identity_sign_pub text, identity_hybrid_pub text, identity_generation int, history jsonb, devices jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select a.user_id, a.identity_sign_pub, a.identity_hybrid_pub, a.identity_generation,
         coalesce((select jsonb_agg(jsonb_build_object(
                    'generation', h.generation, 'signPub', h.sign_pub, 'hybridPub', h.hybrid_pub,
                    'vouch', h.vouch, 'retiredAt', h.retired_at) order by h.generation desc)
                   from public.e2e_identity_history h where h.user_id = a.user_id), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object(
                    'deviceId', k.device_id, 'signPub', k.sign_pub, 'cert', k.cert, 'generation', k.generation,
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

-- ---- the reset (called only by sweet-id, after it checked fingerprint, PIN,
--      password and the phone chip check) -----------------------------------------------
CREATE OR REPLACE FUNCTION public.sweet_keys_reset(
  p_user uuid,
  p_old_device uuid,
  p_session uuid,
  p_sign_pub text,
  p_hybrid_pub text,
  p_secrets text,
  p_vouch text,
  p_candy_params text,
  p_candy_lock text,
  p_candy_verifier text,
  p_label text
)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_acct   public.sweet_accounts%rowtype;
  v_old    public.sweet_devices%rowtype;
  v_new    uuid;
  v_dev    record;
begin
  select * into v_acct from public.sweet_accounts where user_id = p_user for update;
  if not found or v_acct.activated_at is null then raise exception 'not_activated'; end if;
  if v_acct.last_key_reset is not null and v_acct.last_key_reset > now() - interval '72 hours' then
    raise exception 'reset_cooldown';
  end if;

  select * into v_old from public.sweet_devices where id = p_old_device and user_id = p_user and kind = 'phone';
  if not found then raise exception 'not_a_phone'; end if;

  -- 1. the retiring generation's public keys become history (vouched by the new keys)
  insert into public.e2e_identity_history (user_id, generation, sign_pub, hybrid_pub, vouch)
  values (p_user, v_acct.identity_generation, v_acct.identity_sign_pub, v_acct.identity_hybrid_pub, p_vouch);

  -- 2. new identity keys + new Candy Key (the server only ever sees locked secrets)
  update public.sweet_accounts set
    identity_generation = v_acct.identity_generation + 1,
    identity_sign_pub   = p_sign_pub,
    identity_hybrid_pub = p_hybrid_pub,
    identity_secrets    = p_secrets,
    candy_key_params    = p_candy_params,
    candy_key_lock      = p_candy_lock,
    candy_key_verifier  = p_candy_verifier,
    last_key_reset      = now()
  where user_id = p_user;

  -- 3. anything started with the old keys / old Candy Key stops here
  update public.sweet_recoveries set status = 'cancelled' where user_id = p_user and status = 'waiting';
  update public.sweet_pending_logins set status = 'denied' where user_id = p_user and status in ('waiting', 'asking', 'matching');
  update public.sweet_approvals set status = 'denied' where user_id = p_user and status = 'asking';

  -- 4. this phone continues as a NEW device (so its new device key is a fresh row)
  insert into public.sweet_devices (user_id, kind, biometric_pub, sealing_pub, label, status, session_id)
  values (p_user, 'phone', v_old.biometric_pub, v_old.sealing_pub, p_label, 'active', p_session)
  returning id into v_new;

  -- 5. every other device is signed out and removed (owner 2a). Removing a device
  --    revokes its message-signing key (trigger e2e_revoke_device_key), so nothing
  --    signed by an old device after this moment is accepted by any phone.
  for v_dev in select id, session_id from public.sweet_devices where user_id = p_user and id <> v_new loop
    if v_dev.id <> p_old_device and v_dev.session_id is not null then
      perform public.sweet_revoke_session(v_dev.session_id);
    end if;
    delete from public.sweet_devices where id = v_dev.id;
  end loop;

  return v_new;
end;
$function$;
REVOKE ALL ON FUNCTION public.sweet_keys_reset(uuid, uuid, uuid, text, text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
