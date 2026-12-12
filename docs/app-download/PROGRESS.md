# App download (web "Get the Android app" button): progress

Last updated: 2026-12-12 (session start: plan agreed, nothing built yet).

## How to read this file
- **This file is the source of truth** for the download feature. Plan + decisions + status all live here.
- **Never decide something on the owner's behalf.** If it isn't written under "Decisions", ask.
- Tests: [TESTING.md](TESTING.md). Related: [../DEV_SETUP.md](../DEV_SETUP.md), [../SESSION_LOG.md](../SESSION_LOG.md), [../TESTING.md](../TESTING.md), [../OPEN_PROBLEMS.md](../OPEN_PROBLEMS.md).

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
- [ ] 1 Bucket migration
- [ ] 2 Release APK built
- [ ] 3 latest.json format
- [ ] 4 publish script
- [x] 5 UI built first (owner asked UI before system), reads data through src/lib/appRelease.ts (stub: "not published"); NOT yet visually checked
- [ ] 6 Verification (test list: [TESTING.md](TESTING.md))
- [ ] 7 Docs

## Not verified / open
- UI written and type-checks, but not yet looked at in a browser (no screenshots at full/reduced/minimal, no Android-browser check).
- Dev preview: in a dev build set localStorage `sweet-appdl-demo` to `ready` or `loading` to see the other states.
- System (steps 1-4) not started; the UI shows "not published" until then.
- Unrelated existing TS error: FriendList.tsx(88) unused `isOnline` (from earlier uncommitted work).
