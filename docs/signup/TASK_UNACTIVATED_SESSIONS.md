# Task: unactivated accounts get 1 web + 1 app session

Status: **BUILT 2026-12-16 (replace policy, owner's choice); migration not pasted, nothing deployed or tested yet.** See LOGIN_SYSTEM.md section 7.
Related: [TASK_WEB_ACTIVATION.md](TASK_WEB_ACTIVATION.md) · [LOGIN_AND_ACTIVATION.md](LOGIN_AND_ACTIVATION.md) · [FILES_AND_DATA.md](FILES_AND_DATA.md)

## The rule (owner, 2026-12-15)

1. An **unactivated** account may have at most **one web** session and **one mobile app** session at a time.
2. Unactivated accounts log in with the **password only**. **Already built** (confirmed in the code and by the owner's test, 2026-12-15): `decideLogin` in `logic.ts` asks for the fingerprint signature only when a phone is registered. Exception: OPEN_PROBLEMS #52 (phone registered but never activated).

Activated accounts keep today's rules: max 2 phones + 2 computers, a logged-out device keeps its slot, new devices join with Candy Match, removing a device needs another phone's fingerprint.

## What exists today (read 2026-12-15/16)

- Unactivated limits already in the database (migration `sweet_id_limits_pin`): 10 messages/24 h, 1 friend request ever, 1 friend, 50 characters, no media. **Nothing limits sessions.**
- An unactivated login (`login-finish`, `signup`) mints a session but creates **no** `sweet_devices` row, so nothing tracks it.
- `sweet_devices` rows (kind `phone`/`computer`, optional `biometric_pub`, `session_id`) are for activated accounts. Slot checks (`deviceSlots`, `register-phone`) count **every** row of a kind, even rows with no chip key.
- `sweet_revoke_session` (used by `removeDevice`) already signs one session out.

## Why a new table and not `sweet_devices`

- A leftover "unactivated app" row would use up one of the two phone slots after activation (slot checks count all rows of a kind).
- Recovery treats "no devices at all" as a special case (no wait, no alert); `status`, the Devices tab, `keys-reset` and the PIN rules all read device rows. Unactivated rows would change them.
- The unactivated limits must vanish at activation: with a separate table that is one delete.
- Only `sweet_revoke_session` is worth reusing.

## Design

Platform: `web` = any browser, also the Tauri desktop app. `app` = the native phone app (`isNativeApp()`; Android now, iPhone later). The app sends it; a modified client could lie, which is accepted for temporary, tightly limited accounts. Missing or unknown value = `web`.

1. **Migration** (safe to run twice, RLS on, no policies, like the other Sweet ID tables): table `sweet_unactivated_sessions` with `user_id` (FK to `auth.users`, cascade), `platform` (`web`/`app`), `session_id`, `created_at`, primary key `(user_id, platform)`. The 7-day deletion of unactivated accounts clears it by cascade. (Check the type of `sweet_devices.session_id` first and use the same.)
2. **SQL function** `sweet_unactivated_claim(user, platform, session)` (SECURITY DEFINER, server only): saves the new session for that platform and returns the previous session id (or null), in one atomic statement, so parallel logins cannot both keep a slot.
3. **`sweet-id` patch**: in `signup` and `login-finish` (outcome ok, account not activated): claim the slot. **Replace policy (recommended):** sign the previous session out with `sweet_revoke_session`. **Refuse policy:** return a new error code (for example `session_limit`) and do not mint a session. In `activate`: delete the account's rows. The owner deploys `sweet-id` and pastes the migration.
4. **App patch**: `client.ts` sends `platform` with `signup` and `login-finish`. `Auth.tsx` shows a message for the refuse case, or the login screen shows a short note after a replaced session if `AuthContext.tsx` lets the app tell it apart from a normal expiry.
5. **Tests**: pure function in `logic.ts` (platform parsing, safe default) with unit tests, using real-shaped input. Manual test list below goes into `docs/TESTING.md`.

## Open decision (owner)

**Second login on a platform that already has a session:**
- **Replace** (recommended): the old session is signed out; no lockout. The old device sees a normal login screen.
- **Refuse**: the new login is rejected; strict, but a lost or cleared browser blocks the account until it is deleted after 7 days.

Not decided yet. Do not build until the owner chooses.

## Manual tests (to copy into TESTING.md after building)

1. Sign up on the web: session saved as `web`. Log in again on another browser: old browser is signed out (replace) or the second login is refused (refuse).
2. Log in on the Android app (password only): saved as `app`; the web session stays valid (different platform).
3. Log in on a second phone browser while a desktop browser is logged in: both count as `web`.
4. Activate in the app: the rows disappear; the normal 2 + 2 device rules apply; a second computer can then join with Candy Match.
5. Parallel logins on the same platform (two tabs at once): exactly one session survives.
6. Unactivated account deleted by the 7-day job: no row left behind.
7. An activated account is never touched by this code (log in on web and app, nothing is revoked).
8. Unactivated account with a registered phone (OPEN_PROBLEMS #52): the fingerprint login still works and counts as `app`.
Unactivated-account tests need a phone to approve in some cases: never log the PC out of an account you cannot log back into (PROJECT_RULES section 5).

## Files still needed before building

- ~~The migration that added `sweet_devices.session_id` and `sweet_revoke_session`~~ Read 2026-12-16 (`20261117140000_sweet_id_candy_match.sql`): `session_id` is **uuid**, function is `sweet_revoke_session(p_session uuid)`, server-only. Use `uuid` for the new table.
- Note: since 2026-12-16 `register-phone` deletes an unactivated account's old phone rows (see [LOGIN_SYSTEM.md](LOGIN_SYSTEM.md) section 4); this task's own table is separate and unaffected.
- `src/contexts/AuthContext.tsx` (how a revoked session is handled).
- One existing test file (style).

## Docs to update at the end of the build

`FEATURES.md` (unactivated limits row), `docs/TESTING.md`, `docs/SESSION_LOG.md`, this folder's README, and `docs/OPEN_PROBLEMS.md` if anything is left open.

## Update 2026-12-16: the rule is already shown to users
The activation reminder popup (`ActivationReminder.tsx`, "Until you activate" list) already says "1 website session and 1 app session at a time". **The server does not enforce it yet**, so until this task is built the popup promises something that isn't true. Build this task soon, or reword that line.
