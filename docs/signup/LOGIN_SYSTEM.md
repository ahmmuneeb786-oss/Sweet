# Login system: the full picture (read this instead of the code)

Written 2026-12-16 from a full read of `logic.ts`, `index.ts` (`login-start`, `login-finish`, `register-phone`, `activate`, `status`, Candy Match claim), `client.ts`, `Auth.tsx`, `ActivationFlow.tsx`, `ActivationReminder.tsx`, `device.ts`, `candyMatch.ts`, `finishLogin.ts`, `biometric.ts`, `platform.ts`.
Companion files: [SIGNUP_FLOW.md](SIGNUP_FLOW.md) · [LOGIN_AND_ACTIVATION.md](LOGIN_AND_ACTIVATION.md) · [FILES_AND_DATA.md](FILES_AND_DATA.md) · [README.md](README.md)

## 1. Who is who (device types)

| Where Sweet runs | `biometricSupported()` | Login "kind" | Can hold a fingerprint key | Can activate |
|---|---|---|---|---|
| Android app (Capacitor) | true | `phone` | yes (phone chip) | **yes** |
| iPhone app | none exists yet | - | - | - |
| Any browser, **including phone browsers (Android Chrome, iPhone Safari)** | false | `computer` | no | **no** (web activation = option D, not built) |
| Tauri desktop app | false | `computer` | no | no |

`biometricSupported()` (`src/lib/native/biometric.ts`) = native Android app only. A phone *browser* is treated exactly like a PC browser.

## 2. The three account states

| State | How it looks on the server | Login needs |
|---|---|---|
| **Unactivated** | `sweet_accounts.activated_at` is null (a phone row may or may not exist) | **password only** (fixed 2026-12-16, see section 4) |
| **Activated, fingerprint/screen-lock mode** | `activated_at` set, `mode` = `biometric`/`screen_lock` | password **+ fingerprint signature** from a registered phone. A device that lacks it gets `needs_device` and starts Candy Match (approved from a phone). |
| **Activated, Candy Key mode** | `activated_at` set, `mode = candy_key` | password **+ the 12 words**. If a phone is also registered, the fingerprint is required too. |

The rule lives in ONE place: `decideLogin` + `phoneRequiredForLogin` in `supabase/functions/sweet-id/logic.ts` (unit-tested in `logic.test.ts`).

## 3. Login step by step

1. App `logIn()` (`client.ts`) calls `login-start` with the username. Server returns the account's Argon2 settings (fake but stable ones for unknown names) + a one-time challenge (120 s).
2. App derives `loginKey` + `lockKey` from the password (Argon2id, on the phone/browser). If this install has a saved device record **and** its chip key exists (`loginDeviceFor`, Android app only), it signs the challenge with a fingerprint prompt. Otherwise no signature is sent.
3. App calls `login-finish` (username, loginKey, challengeId, deviceId, signature, deviceKind, candyKey).
4. Server (`loginFinish` in `index.ts`):
   1. rate limit 30 tries / 10 min / network;
   2. checks the password verifier (same timing for unknown names);
   3. looks up registered phones (rows of kind `phone` with a chip key, active or logged out) and checks the signature against the one the app named;
   4. activated Candy Key account -> asks for the 12 words (`needs_candy_key`), checks them;
   5. `decideLogin` -> `ok` / `invalid` / `locked` / `needs_device`;
   6. `invalid` counts a failure (10 failures -> locked 15 min); `needs_device` creates a Candy Match request in the user's "Sweet" official chat (reasons: `not_activated` = no keys yet, `no_devices` = no phone left to approve);
   7. `ok` -> clears failures, mints a Supabase session (magic link redeemed on the server), marks the signing device row active with its `session_id`.
5. App on `ok`: `supabase.auth.setSession(...)`. Then `ActivationReminder` asks `status` and shows the "Activate your account" popup if `activated` is false.

**Session minting:** every Sweet ID account has a hidden random email + random Supabase password nobody knows. The only way to get a session is the server minting one after the checks pass.

## 4. Rule changed 2026-12-16: unactivated accounts are always password-only (fixes OPEN_PROBLEMS #52)

- **Before:** a phone row (even one left by an abandoned activation) made the fingerprint mandatory. Activation registers the phone BEFORE the Candy Key step, so a user who quit midway, reinstalled, cleared data or tried another device got `needs_device` / `not_activated` with nobody able to approve (no keys exist to hand over). Only a new sign-up helped.
- **Now:** `phoneRequiredForLogin({ activated, mode, hasPhone })` returns false while `activated_at` is null. If a valid signature is sent anyway, login still works and still marks that device active.
- **Why this is safe:** an unactivated account has no keys and no encrypted data; the fingerprint protected nothing. It is already limited to 1 friend, 10 messages/day, 50 characters, no media, and deleted after 7 days.
- **Slot clean-up:** `register-phone` now deletes an unactivated account's old phone rows first (they guard nothing), so leftovers can't fill the 2 phone slots (`slots_full`).
- **Activated accounts are unchanged.** They never fall back to password-only (except Candy Key mode with no phone).

Known side effect (rare, accepted): if a user starts activating on phone A, then registers phone B, A's row is cleared. A's saved record then points at a removed row; on its next open `ActivationReminder` sees `deviceStatus: 'removed'`, wipes that phone's local Sweet data and signs it out (nothing to lose: unactivated). The user logs in again with the password and activates on one phone.

## 5. What a phone-browser user can and cannot do today (2026-12-16)

| Situation | Result |
|---|---|
| Signs up in a phone browser | Account exists, limited chat works. Activation screen only says "Open Sweet on your phone". No download button. 7-day countdown runs. **Not solved:** planned in [TASK_WEB_ACTIVATION.md](TASK_WEB_ACTIVATION.md) (options 1, 2, D). iPhone users can never activate (no iOS app). |
| Unactivated account logs in on a browser or the app | Password only. Works (also after step 1 fix when a phone row is left over). |
| Activated (fingerprint mode) account logs in on a phone browser | `needs_device` -> Candy Match as a `computer` (max 2 computers), approved from the user's Android phone. Needs that phone. |
| Activated Candy Key account logs in on a new browser | Password + 12 words -> session, but **no master key** (OPEN_PROBLEMS #51): chats can't be read or sent. No screen tells the user. Not solved. |

## 6. Where things are

| What | File |
|---|---|
| Login decision rules + tests | `supabase/functions/sweet-id/logic.ts`, `logic.test.ts` |
| All server actions | `supabase/functions/sweet-id/index.ts` (`loginFinish`, `registerPhone`, `activate`, `status`, `pendingClaim`) |
| App-side calls | `src/lib/sweetId/client.ts` |
| Login screen + messages | `src/pages/Auth.tsx` |
| This phone's device record / chip key | `src/lib/sweetId/device.ts` (localStorage `sweet_id_devices_v1`) |
| Activation screens | `src/components/sweetId/ActivationFlow.tsx`, popup `ActivationReminder.tsx` |
| New-device approval (Candy Match) | `src/lib/sweetId/candyMatch.ts`, `finishLogin.ts` |

Deploy after any change in `supabase/functions/sweet-id/`: `npx supabase functions deploy sweet-id --no-verify-jwt` (the owner runs it).

## 7. Unactivated session limit: 1 web + 1 app (built 2026-12-16, owner chose "replace")

- **Rule:** an unactivated account has at most one **web** session and one **app** session. "app" = the native phone app (`isNativeApp()`); "web" = any browser, also the Tauri desktop app. The client sends `platform` with `signup` and `login-finish`; missing/unknown = web (`sessionPlatform` in `logic.ts`). A modified client could lie: accepted for temporary, tightly limited accounts.
- **Replace policy:** a new login on a platform that already has a session signs the old one out. Nobody is locked out.
- **How:** table `sweet_unactivated_sessions` (user, platform, session id uuid) + SQL function `sweet_unactivated_claim` (advisory lock per user+platform, so two parallel logins can't both keep a slot; it calls `sweet_revoke_session` on the old one). The server calls it in `signup` and in `login-finish` (only when the account is not activated) through `claimUnactivatedSlot` in `index.ts`.
- **Ends at activation:** `activate` deletes the account's rows; then the normal rules apply (2 phones + 2 computers, Candy Match). The 7-day deletion of unactivated accounts clears the table by cascade.
- **If the database call fails** the login still succeeds (logged only): the account is temporary and tightly limited, and a login bug must never lock someone out.
- **What the old device sees:** its session is deleted on the server. Its access token keeps working until it expires (up to ~1 hour), then the refresh fails and it lands on the login screen with no explanation. Same behaviour as removing a device.
- **Not covered (by design):** sessions made by Candy Match claim / recovery claim (those only exist for activated accounts).
- **Migration** `supabase/migrations/20261216120000_sweet_unactivated_sessions.sql` must be pasted by the owner BEFORE deploying `sweet-id` (the function calls it; until then the call just logs an error and logins still work, but nothing is limited).

## 8. What a user sees where activation is impossible (built 2026-12-16)

`activationHint.ts` (`pickActivationPlace`, tested) decides the place: `app` / `installed_other` / `android_browser` / `iphone_browser` / `desktop_browser`.

| Place | "Activate" popup button | Screen after tapping it (`FinishInApp.tsx`) |
|---|---|---|
| Android app | Activate now | the normal activation steps |
| Android browser | How to activate | 3 steps + Download button (shared with Settings, `AndroidDownload.tsx`; disabled with a reason until an APK is published) |
| iPhone browser | How to activate | "Sweet for iPhone isn't ready yet": honest, no date, deleted after 7 days |
| Computer browser / desktop app | How to activate | "Activate on your Android phone first, then link this computer" + Copy page address |

Every variant has only a **Not now** button (no Log out on this screen: owner's decision, 2026-12-16). The "N days left" line sits above the action button (Download / Copy page address), and Not now is in its own block under a divider. The Sign Up tab shows a note in browsers only (never inside an installed app): a soft one on Android/desktop, a red stronger one on iPhone; the number of days comes from `ACTIVATION_DAYS`.
