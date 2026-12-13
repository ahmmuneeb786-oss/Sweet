# Sign-up flow

## 1. The screen

`src/pages/Auth.tsx` has a Login / Sign Up toggle. Sign Up asks for:

- **Display name** (required, trimmed)
- **Username**: only `a-z 0-9 - _`, 3 to 24 characters (`normalizeUsername`).
  - After 500 ms of no typing the app asks the server if it is free (`check-username`).
  - Field is red with an alert icon if bad/taken, green with a tick if available.
  - Signed-out visitors can't read profiles, which is why the server answers yes/no.
- **Password** with a strength bar. Score = lowercase, uppercase, number, special character, length >= 8.
  1-2 = weak, 3-4 = medium, 5 = strong. **Weak blocks the button.**
- **Confirm password** (red border + message if different)

The **Create Account** button is disabled until all of that is valid. `whyDisabled()` prints the reason
under the button (e.g. "Choose an available username.", "Make the password stronger.").

Always the Sweet theme: `App` renders `ForcePresetTheme id="sweet"` next to this screen.

## 2. What the phone does (`signUp` in `src/lib/sweetId/client.ts`)

1. `newArgon2Params('standard')` makes fresh Argon2id settings.
2. `passwordKeys` stretches the password into a 32-byte master key, then derives
   `deriveKey(master, 'login-key')` and `deriveKey(master, 'lock-key')`. The master key is wiped.
3. Calls the edge function action `signup` with `{ username, displayName, loginKey, passwordParams }`.
4. Wipes the login key. Auth.tsx wipes the lock key right after (it is not used at sign-up time).
5. `supabase.auth.setSession(...)` with the returned session, then shows
   "Welcome to Sweet! Next, let's activate your account."

**The server never receives the password.**

## 3. What the server does (`signup` in `supabase/functions/sweet-id/index.ts`)

1. Validates: username, display name, login key length, Argon2 params. Bad input -> `bad_input`.
2. **Rate limit:** 5 sign-ups per network per 24 hours (`sweet_throttle_hit`). Fails closed: a database
   error blocks instead of allowing. Over the limit -> `rate_limited` (429).
3. **Username taken?** Checks `sweet_accounts` (by HMAC lookup) and old `profiles` rows
   (plain usernames, until Phase 5). A database error counts as taken (safe side) -> `taken`.
4. Creates the Supabase auth user: random hidden email at `HIDDEN_EMAIL_DOMAIN`, random 48-byte
   password, `email_confirm: true`, `app_metadata: { sweet_id: true }`.
5. Inserts the rows (see [FILES_AND_DATA.md](FILES_AND_DATA.md)): `sweet_accounts`, `profiles`,
   `vault_settings`, `privacy_settings`.
6. **If any insert fails:** deletes the profile and the auth user (cascades the rest), returns
   `signup_failed`. No half-made accounts.
7. `mintSession`: generates a magic link for the hidden email and redeems it immediately on the server
   (never emailed). Returns `{ access_token, refresh_token, expires_in, expires_at, token_type }`.

## 4. Error messages the user sees (`sweetIdMessage` in Auth.tsx)

| Code | Message |
|---|---|
| `taken` | That username was just taken. Try another. |
| `rate_limited` | Too many tries from this network. Please wait a little. |
| `network` | No connection. Check your internet and try again. |
| anything else | Something went wrong. Please try again. |
