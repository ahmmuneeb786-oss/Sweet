-- =====================================================================
-- Fix for 3a (2026-11-20): registering a device's signing key failed with
-- "permission denied for table sweet_devices". The insert rule looked at
-- sweet_devices / sweet_accounts directly, but signed-in users can't read
-- those tables (server-only, on purpose). The same check now runs inside a
-- SECURITY DEFINER function that answers only yes/no for YOUR OWN device.
-- Safe to re-run.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.e2e_can_register_device(p_device uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from sweet_devices d
                  where d.id = p_device and d.user_id = auth.uid() and d.status = 'active')
     and exists (select 1 from sweet_accounts a
                  where a.user_id = auth.uid() and a.activated_at is not null);
$function$;
REVOKE ALL ON FUNCTION public.e2e_can_register_device(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.e2e_can_register_device(uuid) TO authenticated;

DROP POLICY IF EXISTS e2e_device_keys_own_insert ON public.e2e_device_keys;
CREATE POLICY e2e_device_keys_own_insert ON public.e2e_device_keys
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND revoked_at IS NULL
    AND public.e2e_can_register_device(device_id)
  );
