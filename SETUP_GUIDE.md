# Sweet - Setup Guide

How to run, test and build Sweet. Last verified against the code: **2026-12-13**.

Owner-specific details (exact PC paths, Android SDK/Java/Gradle versions, release signing steps, phone install tips) are in [docs/DEV_SETUP.md](docs/DEV_SETUP.md). This guide does not repeat them. Rules for working on the project are in [PROJECT_RULES.md](PROJECT_RULES.md).

> Never put secrets in this repo or share them with an assistant: signing keys, `.env` files, the Supabase service key, `SWEET_ID_PEPPER`, push keys.

---

## 1. Prerequisites
- **Node.js and npm** (the project has a `package-lock.json`).
- A **Supabase project** (database, auth, realtime, storage, edge functions).
- For Android: Android Studio (SDK + bundled Java), Gradle wrapper 9.1 (already in `android/`).
- For desktop: Rust toolchain (edition 2024, Rust 1.90+) and the Tauri prerequisites.
- Optional: the Supabase CLI (`npx supabase ...`) for deploying edge functions.

## 2. Install and configure
```bash
npm install
```
Create a `.env` file in the project root (it is git-ignored; never commit it) with:
```
VITE_SUPABASE_URL=<your Supabase project URL>
VITE_SUPABASE_ANON_KEY=<your Supabase publishable (anon) key>
```
The anon/publishable key is public by design. The app throws at start if either variable is missing. There is no `.env.example` file.

## 3. Set up the Supabase backend
Migrations and edge functions are **not automatic**.

1. **Database:** open Supabase Dashboard → SQL Editor and paste each file from `supabase/migrations/` **in filename order** (baseline first). Every file is written to be safe to run twice.
2. **Manual items that are not in SQL** (from the baseline migration header):
   - a Vault secret named `push_webhook_secret`;
   - Auth → Hooks: "Before User Created" must call `public.hook_restrict_signup`;
   - the Supabase **Email auth provider must stay ON** (the `sweet-id` function mints sessions with it, even though users never type an email).
3. **Edge function secrets** (set in the dashboard or CLI; names only here): `SWEET_ID_PEPPER`, `SWEET_APP_CERT_SHA256` (comma list of allowed app signing-certificate fingerprints), `PUSH_WEBHOOK_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`.
4. **Deploy the functions:**
   ```bash
   npx supabase functions deploy sweet-id --no-verify-jwt
   npx supabase functions deploy send-sweet-push --no-verify-jwt
   ```
5. The baseline migration hard-codes the live project URL inside two SQL functions (`can_read_chat_file`, `notify_push_on_message`). A different Supabase project needs those edited.
6. `supabase/scripts/wipe_test_data.sql` deletes test data. It is **not** a migration; run it only when the owner asks.

## 4. Run the web app
```bash
npm run dev            # Vite dev server (the service worker also runs in dev)
npx vite --port 5173   # the form used in the project docs
npm run build          # runs check:theme, then builds into dist/
npm run preview        # serve the production build
```
Sign-up works on the web, but **activation needs an Android phone** (fingerprint + Candy Key). An unactivated account is deleted after 7 days and has tight limits. A computer can log in, but a new device must be approved from an activated phone (Candy Match).

## 5. Checks and tests
```bash
npm test               # vitest run (crypto, edge function logic, scripts, ~279 tests)
npm run typecheck      # tsc on tsconfig.app.json and tsconfig.sw.json
npm run check:theme    # theme files agree with the Sweet preset (also part of build)
```
- Use `npm run typecheck`, **not** `tsc -p .` (that checks nothing). One known error: `FriendList.tsx` `isOnline` (#5).
- `npm run lint` works (config: `eslint.config.mjs`; it takes up to about 2 minutes) but reports **136 known problems** (87 errors, 49 warnings in 47 files): 68 `no-explicit-any`, 30 `react-hooks/exhaustive-deps`, 15 `react-refresh/only-export-components`, 14 `no-unused-vars`, plus a few others. None blocks the build or the app, and lint is not part of `npm run build`. Do not bulk-fix them; some `exhaustive-deps` warnings are deliberate. Details and plan: [docs/OPEN_PROBLEMS.md](docs/OPEN_PROBLEMS.md) #6.
- Manual per-feature test lists are in [docs/TESTING.md](docs/TESTING.md).

## 6. Android app
```bash
npm run app:sync        # build web + npx cap sync android
npm run app:android     # same, then open Android Studio
```
Command-line debug build (details and paths in [docs/DEV_SETUP.md](docs/DEV_SETUP.md)):
```bash
npx vite build && npx cap sync android
cd android && JAVA_HOME="<Android Studio JBR path>" ./gradlew assembleDebug
```
- Run `gradlew` from **bash**, not PowerShell. Gradle 9.1 is required because the bundled Java is 25.
- Output: `android/app/build/outputs/apk/debug/app-debug.apk` (release: `.../release/app-release.apk`).
- Builds are signed with the owner's key if `android/keystore.properties` exists (git-ignored, created by the owner); otherwise with this PC's debug key. A phone that has an app signed with a different key must uninstall it first.
- App id `com.sweet.app`, minSdk 24, targetSdk 36. There is no iOS project.

## 7. Publishing the Android APK to the website
Done by the owner only, with the Supabase service key typed into his own shell (never stored):
```bash
node scripts/publish-apk.mjs --dry-run   # checks the release APK without uploading
node scripts/publish-apk.mjs             # uploads the APK and latest.json to the app-downloads bucket
```
Full steps: [docs/app-download/LATER_UPDATES.md](docs/app-download/LATER_UPDATES.md). Not published yet as of 2026-12-13.

## 8. Desktop app
```bash
npm run desktop:dev      # tauri dev (starts Vite)
npm run desktop:build    # tauri build
```
It is only a window around the web build (1200x800). There is no content security policy configured yet.

## 9. Offline map data (rarely needed)
`public/map` already holds the generated data. To rebuild it from Natural Earth GeoJSON: `node scripts/build-map-data.mjs <folder-with-geojson>`. If the data changes, rename the service worker cache `sweet-map-v1` in `src/sw/sw.ts`.

## 10. Troubleshooting
| Problem | Check |
|---|---|
| Blank page / "missing env" error | `.env` has both `VITE_` variables; restart the dev server after editing. |
| Sign-up says it is only possible in the Sweet app | Expected: the server blocks email sign-ups; use the Sweet ID form. |
| Login hangs or errors | Is `sweet-id` deployed? Are `SWEET_ID_PEPPER` and the email provider set? Check the function logs in Supabase. |
| Messages do not appear live | Realtime publication includes `messages`; check the browser console for the `global-message-sync` channel. |
| Notifications do not arrive | Run Settings → Notifications → "Send me a test candy"; it shows which step fails. iPhones need the site installed to the Home Screen. |
| `npm run build` fails at `check:theme` | A theme token list or the `:root` block in `src/index.css` no longer matches the Sweet preset. Do **not** change Sweet to satisfy it; see [PROJECT_RULES.md](PROJECT_RULES.md). |
| Android build: "Unsupported class file major version 69" | Gradle older than 9.1 with Java 25. |
| Phone not found by adb | `adb kill-server`, replug USB. Xiaomi phones show an install prompt that disappears after about 5 seconds. |
| Locked-out or odd local state | Local data is cleared on sign-out. Site data in the browser holds device keys; clearing it makes that browser a new device. |
