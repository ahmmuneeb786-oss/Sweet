# Sign-up system (Sweet ID)

How accounts are created and entered in Sweet. Written from a code read on 2026-12-12; plans updated 2026-12-16 (server code read 2026-12-15).

Project-level docs: [../../README.md](../../README.md) · [../../PROJECT_RULES.md](../../PROJECT_RULES.md) · [../../BUILD_SUMMARY.md](../../BUILD_SUMMARY.md) · [../DEV_SETUP.md](../DEV_SETUP.md) · [../OPEN_PROBLEMS.md](../OPEN_PROBLEMS.md)

| File | What it covers |
|---|---|
| [LOGIN_SYSTEM.md](LOGIN_SYSTEM.md) | **Start here for login.** The whole login system in one file: device types, account states, login steps, the 2026-12-16 rule change, where phone-browser users get stuck |
| [SIGNUP_FLOW.md](SIGNUP_FLOW.md) | The sign-up form, what the phone does, what the server does |
| [LOGIN_AND_ACTIVATION.md](LOGIN_AND_ACTIVATION.md) | What happens right after sign-up (activation) and how login works |
| [FILES_AND_DATA.md](FILES_AND_DATA.md) | Where the code lives, which database tables and actions are involved |
| [TASK_WEB_ACTIVATION.md](TASK_WEB_ACTIVATION.md) | **Task (planned, not built):** web sign-up vs app-only activation: options 1 + 2, and option D (web activation in Candy Key mode) |
| [TASK_UNACTIVATED_SESSIONS.md](TASK_UNACTIVATED_SESSIONS.md) | **Task (planned, not built):** unactivated accounts get 1 web + 1 app session |

## In one paragraph

Sweet ID is the only way in: **username + password + fingerprint**. The old email login was removed at switch-over (encryption step 2f). The password never leaves the phone: Argon2id turns it into a *login key* (sent to the server) and a *lock key* (never sent). The server stores usernames only as an HMAC and gives every account a hidden random email and a random Supabase password nobody knows, so the only way to get a session is the server minting one after the checks pass.

## Facts checked in the code / by test (2026-12-15)

- **An unactivated account logs in with the password only** (`decideLogin`: the fingerprint signature is required only when a phone is registered). The owner tested it: a web-made account logged into the app with the password, was activated there, and both web and app showed "activated". There is **no login loop** for this case.
- The one real dead end was OPEN_PROBLEMS **#52** (an unactivated account that already registered a phone, logging in from another device). **Fixed in code 2026-12-16, not yet deployed or phone-tested**: unactivated accounts are now always password-only. See [LOGIN_SYSTEM.md](LOGIN_SYSTEM.md) section 4.
- Phone *browsers* (Android and iPhone) count as "computers": no fingerprint key, cannot activate. That is the remaining mobile-web problem (tasks below).
- Server `activate` accepts `candy_key` mode with no registered phone; a Candy Key account with no phone logs in with password + 12 words. What that means for web-only accounts: OPEN_PROBLEMS **#50** and **#51**.
- Activated accounts: max 2 phones + 2 computers, a logged-out device keeps its slot, new devices join with Candy Match (approved by a phone fingerprint). Unactivated accounts: no session limit exists yet (see the sessions task).

## Project conventions

- **"Mobile" means Android AND iOS.** Plans must cover iPhone too. Today the code is Android-only: `biometricSupported()` in `src/lib/native/biometric.ts` returns true only for the native Android app, so there is no iOS activation path yet.

## Status (updated 2026-12-16, end of day)

### Done (built, 330 tests pass; NOT yet deployed or tested on a device)
| Step | What | Where it is explained |
|---|---|---|
| 1 | Unactivated accounts log in with the **password only**, even with a leftover phone row (fixes #52); `register-phone` clears an unactivated account's old phone rows | [LOGIN_SYSTEM.md](LOGIN_SYSTEM.md) section 4 |
| 2 | **"Finish in the app" screen** (Android browser / iPhone browser / computer), only a **Not now** button (no Log out), "N days left" above the action button; **Sign Up note** (red on iPhone); popup button says "How to activate" outside the app | section 8 |
| 3 | **Session limit: 1 web + 1 app**, replace policy (owner's choice) | section 7 |
| - | **Activation reminder popup** redesigned with the limits list (friends, messages, media, devices, time) | `ActivationReminder.tsx` |

### Owner must do before any of it is live
1. Paste `supabase/migrations/20261216120000_sweet_unactivated_sessions.sql` in the Supabase SQL editor.
2. THEN deploy: `npx supabase functions deploy sweet-id --no-verify-jwt`.
3. Run [TESTING.md](../TESTING.md) "Sign-up, activation, login" items 6-11 (items 7, 8, 10 need the phone) and look at the new screens at full / reduced / minimal performance on Android, iPhone and desktop user agents.

### Decision 2026-12-16: iPhone users are handled LATER
The owner will look at iPhone users when the iPhone app is built. Until then the iPhone browser only gets the honest messages (sign-up note, "isn't ready yet" screen). Nothing more is built for iPhone now.

### Remaining
1. **Option D: web activation with the Candy Key** ([TASK_WEB_ACTIVATION.md](TASK_WEB_ACTIVATION.md)). NOT started, and **on hold: the owner has to say whether it still goes ahead now that iPhone is postponed** (its main reason was iPhone / anyone without an Android phone). Must include: the **#51 fix** (`login-finish` returns `candy_key_lock` after password + 12 words, the app opens it and saves the master key), a clear **"no master key on this device"** screen (today nothing tells the user), a web branch in `ActivationFlow`, and a sign-up note about what a web-only account cannot do (#50). Also read first: `secureStore.ts`, `PhoneTrust.tsx`, `CandyKeySteps.tsx`.
2. The popup and the sign-up/finish screens say "deleted after 7 days"; that stays true until option D exists, then the wording for web accounts must be revisited.
3. Old device after a session replace sees the login screen with no explanation (can be improved later, see LOGIN_SYSTEM.md section 7).
4. The unactivated-account tests are also listed in [../OPEN_PROBLEMS.md](../OPEN_PROBLEMS.md) #18.

Task files: [TASK_UNACTIVATED_SESSIONS.md](TASK_UNACTIVATED_SESSIONS.md) (built) · [TASK_WEB_ACTIVATION.md](TASK_WEB_ACTIVATION.md) (options 1+2 built, option D open).

## iOS status (decided 2026-12-12)

- The owner wants the **same sign-up system on iOS**, but **no iOS app is planned yet**.
- The repo has no `ios/` folder. The app-download docs say "Platform: Android only" for now.
- Android-only parts of Sweet ID: `biometricSupported()` (native Android only), the chip-key code in `src/lib/native/biometric.ts`, and phone-check attestation (`attestation.ts`, package `com.sweet.app`).
- An iOS version would need its own plan: a Capacitor iOS build, a Face ID / Touch ID key plugin, and an iOS equivalent of the phone check. Not designed yet.

## Not covered (not read yet)

- `src/contexts/AuthContext.tsx` and how the app routes to activation after sign-up and handles a revoked session.
- `secureStore.ts`, `PhoneTrust.tsx`, `CandyKeySteps.tsx`, `ActivationReminder.tsx`.
- The Candy Match claim step in `index.ts` in full, and the migrations after `20261117120000_sweet_id.sql` (where `sweet_devices.session_id` and `sweet_revoke_session` come from).
- Read on 2026-12-15 (no longer open): the `activate`, `login-finish`, `register-phone`, `recover-start`, device actions and the constants in `logic.ts`.