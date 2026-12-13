# Files, tables and actions

## Code

| File | Role |
|---|---|
| `src/pages/Auth.tsx` | Login / Sign Up screen, validation, hints, error messages |
| `src/lib/sweetId/client.ts` | App side: `signUp`, `logIn`, `checkUsername`, key derivation, device + recovery calls |
| `src/lib/sweetId/finishLogin.ts` | Last steps for a device joining via approval/recovery (chip key, device record, session) |
| `src/lib/sweetId/device.ts`, `candyMatch.ts`, `recovery.ts` | Device records, new-device approval, recovery state |
| `src/components/sweetId/ActivationFlow.tsx` | Activation screens |
| `supabase/functions/sweet-id/index.ts` | The edge function: all actions, all I/O |
| `supabase/functions/sweet-id/logic.ts` | Pure rules: `normalizeUsername`, `decideLogin`, verifiers, constants (also imported by the app) |
| `supabase/functions/sweet-id/attestation.ts` | Phone check (not covered here) |

Deploy: `npx supabase functions deploy sweet-id --no-verify-jwt` (sign-up/login happen before a session
exists; signed-in actions check the token themselves). Needs secret `SWEET_ID_PEPPER`.

## Tables written at sign-up

| Table | Content |
|---|---|
| `auth.users` | Hidden random email, random unknown password, `app_metadata.sweet_id = true` |
| `sweet_accounts` | `user_id`, `login_lookup` (HMAC of username), `login_verifier`, `password_params` |
| `profiles` | `id`, plain `username`, `display_name` (plain usernames stay until Phase 5) |
| `vault_settings` | `user_id` |
| `privacy_settings` | `user_id` |

Filled later at activation (`sweet_accounts`): `mode`, `candy_key_*`, `identity_*`, `activated_at`.

Other tables used by login/devices: `sweet_challenges` (one-time challenges), `sweet_devices`,
`sweet_pending_logins`, `sweet_recoveries`, and the `sweet_throttle_hit` rate-limit function.

## Edge function actions seen at sign-up/login

`check-username`, `signup`, `login-start`, `login-finish`, `device-challenge`, `register-phone`,
`status`, `activate`, plus Candy Match (`pending-*`), devices (`devices-list`, `device-*`), recovery
(`recover-*`, `password-reset`).
