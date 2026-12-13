# App download (web "Get the Android app" button): progress

Last updated: 2026-12-12 (UI + system code written and unit-tested; release APK build being tested; nothing uploaded, migration pasted and bucket checked).

## How to read this file
- **This file is the source of truth** for the download feature. Plan + decisions + status all live here.
- **Never decide something on the owner's behalf.** If it isn't written under "Decisions", ask.
- Every move + decision: [LOG.md](LOG.md). Publishing + later updates: [LATER_UPDATES.md](LATER_UPDATES.md). Tests: [TESTING.md](TESTING.md). Related: [../DEV_SETUP.md](../DEV_SETUP.md), [../SESSION_LOG.md](../SESSION_LOG.md), [../TESTING.md](../TESTING.md), [../OPEN_PROBLEMS.md](../OPEN_PROBLEMS.md).

## Goal
A download button in the **web version** that gives users the Android app (APK).

## What is what (corrected at session start)
- Phone app = **Capacitor** (Android, `android/` folder). Desktop app = **Tauri** (`src-tauri/`). The owner first said "Tauri for mobiles"; that was a mix-up.
- Helpers already exist in `src/lib/platform.ts`: `isNativeApp()`, `isDesktopApp()`, `isInstalledApp()`.

## Decisions (owner, 2026-12-12)
- **Platform: Android only** for now (no desktop installer, no iOS).
- **Hosting: Supabase Storage** (public bucket `app-downloads`).
- **No zipping.** An APK is already a zip and a phone cannot install from a .zip. Upload the bare APK. (Owner dropped the zip idea.)
- **Nothing goes to the user that they shouldn't have.** Users only ever get the finished signed release APK. Never the `android/` folder, source, keystore, `keystore.properties`, `local.properties`, `.env`, service keys.
- Owner wants to be told what is included and why.

## Plan
1. **Bucket + migration**: public-read bucket `app-downloads`; nobody writable from the app; only `.apk` + `latest.json`; size limit.
2. **Release APK**: build a signed *release* build (only a debug APK exists today, 14 MB). Never read the signing key files.
3. **latest.json**: version, file name, size, SHA-256, date. The button reads it, so a release = upload 2 files, no site rebuild.
4. **scripts/publish-apk.mjs**: refuses anything except a signed release APK; refuses if the APK contains secrets (.env, keystore, service key); computes checksum; writes latest.json; uploads both. Service key comes from an env var supplied by the owner (never seen by Claude).
5. **UI (web only, hidden when `isInstalledApp()`)**:
   - "Get the Android app" card in **Settings** (covers desktop panel + mobile page): icon, version, size, Download APK button, "allow install from this source" hint. On desktop browsers: "Open this page on your Android phone" (no link).
   - Dismissible one-line banner at top of the chat list, **only in an Android mobile browser**; dismissal stored locally.
   - Loading state; disabled + reason when not published yet; follows performance levels (no animation at reduced/minimal).
6. **Verify**: list APK contents and scan for secrets; real-shaped test of latest.json missing / present / offline; screenshot web at the three performance levels.
7. **Docs**: DEV_SETUP "publishing a release", SESSION_LOG, TESTING.

## What goes in the bucket (and only this)
| File | Why |
|---|---|
| `sweet-<version>.apk` | The signed release app users install |
| `latest.json` | Version/size/checksum so the button knows what to offer |

## Status
- [x] Plan agreed with owner
- [x] 1 Bucket migration written + pasted by owner + checked from outside
- [x] 2 Release APK built + dry-run clean (not uploaded, not installed)
- [x] 3 latest.json format + website loader (20 tests)
- [x] 4 publish script + APK inspector (17 tests); not run against real Supabase
- [x] 5 UI built first (owner asked UI before system), reads data through src/lib/appRelease.ts (now the real loader); NOT yet visually checked
- [ ] 6 Verification (P1 mostly done) (test list: [TESTING.md](TESTING.md))
- [x] 7 Docs: LOG.md (every move + decision), LATER_UPDATES.md (how to publish each update)

## Not verified / open
- UI written and type-checks, but not yet looked at in a browser (no screenshots at full/reduced/minimal, no Android-browser check).
- Dev preview: in a dev build set localStorage `sweet-appdl-demo` to `ready` or `loading` to see the other states.
- System code is written but never run against the real Supabase: needs the owner to paste the migration, then a real publish + phone install (TESTING P1-P9).
- Unrelated existing TS error: FriendList.tsx(88) unused `isOnline` (from earlier uncommitted work).

## Where we stopped (2026-12-12)
Built and committed by the owner: UI, bucket migration (pasted, bucket checked), APK inspector, publish script, docs.
**Waiting for:** the owner to fix sign-up so login works on mobile web (separate task, not part of this feature).
**Then, in order:**
1. Deploy the website with the new button.
2. Look at the UI in a browser (TESTING A-E) now that login works.
3. Build a fresh release APK from the fixed code (LATER_UPDATES "Every release"), `--dry-run`, then publish with the owner's service key (typed by the owner only).
4. Test on a real Android phone (TESTING P3-P9), then mark step 6 done.
Do NOT publish an APK built before sign-up is fixed.
The sign-up fix is planned (not built) in [../signup/TASK_WEB_ACTIVATION.md](../signup/TASK_WEB_ACTIVATION.md): a useful "finish in the app" screen on web + a heads-up on the Sign Up tab. It is NOT a login bug: activation is app-only by design.
