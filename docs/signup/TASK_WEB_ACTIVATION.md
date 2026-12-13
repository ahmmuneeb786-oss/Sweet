# Task: sign-up on mobile web vs activation (options 1 + 2)

Status: **PLANNED, NOT BUILT.** Plan written 2026-12-12. Waiting for the owner's "go" before any code.
Rule: explain idea + full plan, wait for go ([plan before editing]). "Mobile" = Android AND iOS; iOS is a
later project (see [README.md](README.md) "iOS status").

## The problem

- Sign-up works on mobile web, but **activation only works inside the native Android app**
  (`biometricSupported()` in `src/lib/native/biometric.ts` is true only for native Android).
- A web sign-up therefore ends on "Open Sweet on your phone to activate. Computers get linked from your
  phone." (`ActivationFlow.tsx`, the non-biometric branch), with the 7-day delete countdown running.
- Nothing tells the user before sign-up, and the dead-end screen has no download button.
- This is by design (the fingerprint key lives in the phone chip), not a bug. The fix is to make the web
  experience honest and useful.
- This is the "sign-up fix" that [../app-download/PROGRESS.md](../app-download/PROGRESS.md) waits on
  before the first APK is published. Do NOT publish an APK before this is done.

## What already exists (read 2026-12-12)

| Piece | Where | Note |
|---|---|---|
| Download card (Android / iPhone / desktop cases) | `src/components/appDownload/AppDownloadCard.tsx` | iPhone text: "Sweet for iPhone isn't available yet." |
| Helpers | `src/lib/appRelease.ts` | `useAndroidRelease`, `isAndroidBrowser`, `isIosBrowser`, `canOfferDownload`, `formatSize` |
| Platform helpers | `src/lib/platform.ts` | `isNativeApp`, `isDesktopApp`, `isInstalledApp` |
| Reminder popup (every open until activated) | `src/components/sweetId/ActivationReminder.tsx` | "Activate now" opens `ActivationFlow`; text says "takes about a minute" |
| Activation screens | `src/components/sweetId/ActivationFlow.tsx` | web branch around line 160-163 |
| Sign-up screen | `src/pages/Auth.tsx` | no web/app note today |

## Option 1: a useful "finish in the app" screen

Replace the plain "Open Sweet on your phone" line (web only) with a screen that shows:

- Header: "Your account is saved. Finish setting up in the Sweet app", with the days left.
- **Android browser:** Download app button (+ "allow installs from this browser" hint), then "Open the app and
  log in with the same username and password. It will guide you through activation."
- **iPhone browser:** "Sweet for iPhone isn't available yet." Honest: the account can't be activated on
  iPhone yet and is deleted after the 7 days. No promised date.
- **Desktop browser:** "Activate on your Android phone first. Computers are linked from your phone." + Copy
  page address button.
- A "Not now" button (and Log out: see open questions).
- Reminder popup wording on web: "Finish in the Sweet app" instead of "It takes about a minute"; button
  "How to activate" instead of "Activate now".

## Option 2: a heads-up on the Sign Up tab

In `Auth.tsx`, Sign Up tab, **web browsers only** (hidden inside the installed app):

- Android / desktop browser: soft note: "Sweet finishes setting up in the Sweet app. After you sign up,
  activate within 7 days."
- iPhone browser: stronger note: "Sweet for iPhone isn't available yet. You can create an account, but it
  can't be activated until the iPhone app arrives, and unactivated accounts are deleted after 7 days."
- The number of days comes from the existing `ACTIVATION_DAYS` constant, not typed in.

## Build order

1. Pure function that picks the message from: native app / Android browser / iPhone browser / desktop
   browser. Unit tests.
2. Extract the shared download button + install hint out of `AppDownloadCard.tsx`.
3. Build the web activation screen; wire it into `ActivationFlow` (and adjust the reminder popup text).
4. Add the notes to `Auth.tsx`.
5. Rules: Sweet theme colours (`th-*`), follow performance levels (no animation at reduced/minimal),
   disabled states with a reason, nothing shown inside the installed app.
6. Verify: screenshots at full / reduced / minimal for Android, iPhone and desktop user agents (see the
   visual-testing setup notes); check the Download button states (published / not published / offline).
7. Docs: this folder, `../app-download/TESTING.md` + PROGRESS, `../SESSION_LOG.md`, and the
   unactivated-account test goes to `../OPEN_PROBLEMS.md` #18.

## Not verified yet (check before building)

- `decideLogin` in `supabase/functions/sweet-id/logic.ts` not read. Expectation: an unactivated account
  logs into the app with password only (no fingerprint), so "install app, log in, then activate" works.
  Must be confirmed, ideally by a real test, because the whole flow depends on it.
- The Download button needs a published APK. Until then it shows "Not available yet".
- Nothing here has been run or looked at in a browser.

## Open questions for the owner

1. iPhone sign-up warning: **only a note** (recommended) or also an "I understand" tick box before
   Create Account?
2. Include a **Log out** button on the web activation screen, or only "Not now"?

## Decisions so far

- Options 1 and 2 are both in this task (owner, 2026-12-12).
- Activation stays app-only (security depends on the phone chip). No web activation.
- iOS support is a separate, later project.
