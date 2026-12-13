# Sign-up system (Sweet ID)

How accounts are created and entered in Sweet. Written from a code read on 2026-12-12.

Project-level docs: [../../README.md](../../README.md) · [../../PROJECT_RULES.md](../../PROJECT_RULES.md) · [../../BUILD_SUMMARY.md](../../BUILD_SUMMARY.md) · [../DEV_SETUP.md](../DEV_SETUP.md) · [../OPEN_PROBLEMS.md](../OPEN_PROBLEMS.md)

| File | What it covers |
|---|---|
| [SIGNUP_FLOW.md](SIGNUP_FLOW.md) | The sign-up form, what the phone does, what the server does |
| [LOGIN_AND_ACTIVATION.md](LOGIN_AND_ACTIVATION.md) | What happens right after sign-up (activation) and how login works |
| [FILES_AND_DATA.md](FILES_AND_DATA.md) | Where the code lives, which database tables and actions are involved |
| [TASK_WEB_ACTIVATION.md](TASK_WEB_ACTIVATION.md) | **Current task (planned, not built):** web sign-up vs app-only activation, options 1 + 2 |

## In one paragraph

Sweet ID is the only way in: **username + password + fingerprint**. The old email login was removed at
switch-over (encryption step 2f). The password never leaves the phone: Argon2id turns it into a
*login key* (sent to the server) and a *lock key* (never sent). The server stores usernames only as an
HMAC and gives every account a hidden random email and a random Supabase password nobody knows, so the
only way to get a session is the server minting one after the checks pass.

## Project conventions

- **"Mobile" means Android AND iOS.** Plans must cover iPhone too. Today the code is Android-only:
  `biometricSupported()` in `src/lib/native/biometric.ts` returns true only for the native Android app,
  so there is no iOS activation path yet.

## Current task: sign-up on mobile web vs activation

Sign-up works on mobile web, but activation needs the native app (phone chip fingerprint). A web
sign-up lands on "Open Sweet on your phone to activate" with the 7-day delete countdown running.
Agreed to do:

1. Make the "Open the app" screen useful: app download button (Android + iOS path), the account is
   saved, finish activating in the app within the 7 days, log-out option.
2. Tell users on the web Sign Up tab, before they sign up, that they finish setup in the Sweet app.

Open: what iPhone users get while there is no iOS app (to be planned; plan first, then wait for go).

## iOS status (decided 2026-12-12)

- The owner wants the **same sign-up system on iOS**, but **no iOS app is planned yet**.
- The repo has no `ios/` folder. The app-download docs say "Platform: Android only" for now.
- Android-only parts of Sweet ID: `biometricSupported()` (native Android only), the chip-key code in
  `src/lib/native/biometric.ts`, and phone-check attestation (`attestation.ts`, package `com.sweet.app`).
- An iOS version would need its own plan: a Capacitor iOS build, a Face ID / Touch ID key plugin, and an
  iOS equivalent of the phone check. Not designed yet.

## Not covered (not read yet)

- Lines 975-1360 of `supabase/functions/sweet-id/index.ts`: PIN, password change, phone check
  (attestation), keys reset.
- `src/contexts/AuthContext.tsx` and how the app routes to activation after sign-up.
- The numeric constants in `supabase/functions/sweet-id/logic.ts` (failure limit, activation days, etc.).
