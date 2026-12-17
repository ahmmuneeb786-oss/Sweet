# Task: sign-up on web vs activation (options 1 + 2, and option D)

Status: **Options 1 + 2 BUILT 2026-12-16 (not yet seen on a screen). Option D NOT started.** See LOGIN_SYSTEM.md section 8.
Rule: explain idea + full plan, wait for go ([plan before editing]). "Mobile" = Android AND iPhone; iOS is a later project (see [README.md](README.md) "iOS status").
Companion task: [TASK_UNACTIVATED_SESSIONS.md](TASK_UNACTIVATED_SESSIONS.md) (1 web + 1 app session for unactivated accounts).

## The problem (corrected 2026-12-15)

- Sign-up works on the web, but **activation only works inside the native Android app** (`biometricSupported()` in `src/lib/native/biometric.ts` is true only for native Android).
- A web sign-up therefore ends on "Open Sweet on your phone to activate. Computers get linked from your phone." (`ActivationFlow.tsx`, the non-biometric branch), with the 7-day delete countdown running.
- Nothing tells the user before sign-up, and the dead-end screen has no download button.
- This is by design (the fingerprint key lives in the phone chip), not a bug.
- **It is NOT a login loop.** Earlier drafts of this task feared that a web-made account could not log into the app. The owner tested it (2026-12-15): an unactivated web-made account logged into the app with the **password only**, showed the activation notice, was activated, and both web and app showed "activated". The server code agrees: `decideLogin` (`logic.ts`) only asks for a fingerprint signature when the account has a registered phone, and an unactivated account with no phone has none.
- (Update 2026-12-16: the dead end below, #52, is now fixed in code; see [LOGIN_SYSTEM.md](LOGIN_SYSTEM.md). Also: phone browsers count as "computers", so mobile-web sign-ups cannot activate; iPhone users never can without option D.)
- The one real dead end was **OPEN_PROBLEMS #52**: an unactivated account that already registered a phone (activation registers the phone before the Candy Key step) and then logs in from another device gets `needs_device` / `not_activated` and cannot continue.
- This task is also the "sign-up fix" that [../app-download/PROGRESS.md](../app-download/PROGRESS.md) waits on before the first APK is published. Do NOT publish an APK before this is done.

## What already exists (read 2026-12-12 and 2026-12-15)

| Piece | Where | Note |
|---|---|---|
| Download card (Android / iPhone / desktop cases) | `src/components/appDownload/AppDownloadCard.tsx` | iPhone text: "Sweet for iPhone isn't available yet." |
| Helpers | `src/lib/appRelease.ts` | `useAndroidRelease`, `isAndroidBrowser`, `isIosBrowser`, `canOfferDownload`, `formatSize` |
| Platform helpers | `src/lib/platform.ts` | `isNativeApp`, `nativePlatform`, `isDesktopApp`, `isInstalledApp` |
| Reminder popup (every open until activated) | `src/components/sweetId/ActivationReminder.tsx` | "Activate now" opens `ActivationFlow`; text says "takes about a minute" |
| Activation screens | `src/components/sweetId/ActivationFlow.tsx` | web branch = the non-`biometricSupported()` line in the `intro` step |
| Sign-up screen | `src/pages/Auth.tsx` | no web/app note today |
| Server: `activate` | `supabase/functions/sweet-id/index.ts` | `candy_key` mode needs no registered phone; the other modes do |
| Server: `login-finish` | same | unactivated + no phone = password only; Candy Key accounts need password + 12 words on every login |

## Option 1: a useful "finish in the app" screen

Replace the plain "Open Sweet on your phone" line (web only) with a screen that shows:

- Header: "Your account is saved. Finish setting up in the Sweet app", with the days left.
- **Android browser:** Download app button (+ "allow installs from this browser" hint), then "Open the app and log in with the same username and password. It will guide you through activation." (**Verified by the owner's test 2026-12-15.**)
- **iPhone browser:** "Sweet for iPhone isn't available yet." Honest: the account can't be activated on iPhone yet and is deleted after the 7 days. No promised date.
- **Desktop browser:** "Activate on your Android phone first. Computers are linked from your phone." + Copy page address button.
- A "Not now" button only. No Log out button (owner decided 2026-12-16).
- Reminder popup wording on web: "Finish in the Sweet app" instead of "It takes about a minute"; button "How to activate" instead of "Activate now".

## Option 2: a heads-up on the Sign Up tab

In `Auth.tsx`, Sign Up tab, **web browsers only** (hidden inside the installed app):

- Android / desktop browser: soft note: "Sweet finishes setting up in the Sweet app. After you sign up, activate within 7 days."
- iPhone browser: stronger note: "Sweet for iPhone isn't available yet. You can create an account, but it can't be activated until the iPhone app arrives, and unactivated accounts are deleted after 7 days."
- The number of days comes from the existing `ACTIVATION_DAYS` constant, not typed in.

## Option D: web activation in Candy Key mode (decided 2026-12-14, NOT started)

Idea: let people without an Android phone activate on the website with the 12-word Candy Key (`candy_key` mode), so a web-only account works.
Status: the owner chose this on 2026-12-14, then on 2026-12-15 asked to do the two session/login items first ([TASK_UNACTIVATED_SESSIONS.md](TASK_UNACTIVATED_SESSIONS.md)). **Owner to confirm whether D stays in scope and in which order.**

Audit 2026-12-15 (server code read; details and workarounds in OPEN_PROBLEMS #50, #51):
- **Works already on the server:** `activate` accepts `candy_key` with no phone; a Candy Key account with no phone logs in with password + 12 words (no fingerprint, no Candy Match).
- **Blocker (#51):** `login-finish` returns a session but NOT the sealed master key (`candy_key_lock`), so a second browser (or one with cleared site data) could log in but not read chats. Needs a small `sweet-id` change (return the lock after password + Candy Key are both correct; the app opens it and saves the key). The owner deploys it.
- **Web-only accounts cannot:** remove a device, make a new Candy Key, "Reset my keys", set a shared-phone PIN, or approve a password change from another device (all need a phone fingerprint); they get no device rows (empty Devices tab, no remote wipe); recovery has no 24-hour wait and no alert; there is no hardware protection. Full list: OPEN_PROBLEMS #50.
- **Client work for D:** web branch in `ActivationFlow.tsx` that offers Candy Key mode (calls `startWords('candy_key')`, which already works without a phone), sign-up note explaining what a web account is, and the master-key restore after a Candy Key login. Still to read: `secureStore.ts`, `AuthContext.tsx`, `PhoneTrust.tsx`, `CandyKeySteps.tsx`, `ActivationReminder.tsx`.

## Build order (options 1 + 2)

1. Pure function that picks the message from: native app / Android browser / iPhone browser / desktop browser. Unit tests.
2. Extract the shared download button + install hint out of `AppDownloadCard.tsx`.
3. Build the web activation screen; wire it into `ActivationFlow` (and adjust the reminder popup text).
4. Add the notes to `Auth.tsx`.
5. Rules: Sweet theme colours (`th-*`), follow performance levels (no animation at reduced/minimal), disabled states with a reason, nothing shown inside the installed app.
6. Verify: screenshots at full / reduced / minimal for Android, iPhone and desktop user agents (see the visual-testing setup notes); check the Download button states (published / not published / offline).
7. Docs: this folder, `../app-download/TESTING.md` + PROGRESS, `../SESSION_LOG.md`, and the unactivated-account test goes to `../OPEN_PROBLEMS.md` #18.

## Not verified yet (check before building)

- ~~`decideLogin` not read~~ **Done 2026-12-15:** read in `logic.ts`; owner also tested password-only login of an unactivated account and activation in the app.
- Still unchecked: the case in OPEN_PROBLEMS #52 (unactivated account with a registered phone, new device).
- The Download button needs a published APK. Until then it shows "Not available yet".
- Options 1 and 2 are built (2026-12-16) but have not been looked at in a browser.

## Open questions for the owner

1. ~~iPhone sign-up warning~~ **Decided 2026-12-16: a note only, no tick box.**
2. ~~Log out button on the web activation screen?~~ **Decided 2026-12-16: no Log out button, only "Not now".**
3. **STILL OPEN:** Option D: still wanted now, or after the session limits? Should the #51 server patch be built together with it?
4. ~~OPEN_PROBLEMS #52~~ **Decided and built 2026-12-16: unactivated accounts are always password-only.**

## Decisions so far

- **2026-12-16: iPhone users are handled later, when the iPhone app is built.** Option D is on hold until the owner says whether it still goes ahead.
- Options 1 and 2 are both part of this task (owner, 2026-12-12).
- Activation on a phone chip stays app-only; web activation, if built, is option D (Candy Key mode) and is a separate, weaker kind of account (owner, 2026-12-14).
- iOS support is a separate, later project.
- Unactivated accounts log in with the password only (already built; confirmed by the owner's test, 2026-12-15).