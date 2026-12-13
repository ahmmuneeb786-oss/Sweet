# Dev setup: build, install, deploy

## Paths on the owner's PC
- Android SDK: `D:\Downloads\Android studio\SDK` (`android/local.properties` points here and is git-ignored)
- adb: `D:\Downloads\Android studio\SDK\platform-tools\adb.exe`
- Java: Android Studio's bundled JBR (Java 25) at `D:\Downloads\Android studio\Install\jbr`
- Gradle wrapper: **9.1.0**. 8.x can't run on Java 25 ("Unsupported class file major version 69").

## Build the Android app
```bash
npx vite build
npx cap sync android
cd android
JAVA_HOME="/d/Downloads/Android studio/Install/jbr" ./gradlew assembleDebug
```
The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.
Run `gradlew` from **bash**; from PowerShell, `cmd /c gradlew.bat` failed to find it.

## Release signing key (OPEN_PROBLEMS #26; the owner does this once)
Nobody gives this key: you make it yourself with `keytool`, which comes with Java (Android Studio's JBR).
```bash
"/d/Downloads/Android studio/Install/jbr/bin/keytool" -genkeypair -v \
  -keystore sweet-release.jks -alias sweet -keyalg RSA -keysize 4096 -validity 10000
```
- It asks for a password and a name (any name, e.g. "Sweet"). Save the `.jks` file **outside the project folder** and keep
  2 private backups (e.g. a USB stick + a private cloud folder) together with the password. **Lost key = Sweet can never be
  updated on existing phones again.** Never send the file or password through the assistant.
- Same thing with buttons: Android Studio → Build → Generate Signed App Bundle / APK → Create new.
- `*.jks`, `*.keystore` and `keystore.properties` are git-ignored.
- **Wired in (3e-d-2):** create `android/keystore.properties` (the owner types the passwords himself; never through the assistant):
  ```
  storeFile=D:/Downloads/Sweet keys/signing key/sweet-release.jks
  storePassword=YOUR_KEYSTORE_PASSWORD
  keyAlias=sweet
  keyPassword=YOUR_KEYSTORE_PASSWORD
  ```
  (keytool uses the same password for the key unless you chose another.) When the file exists, `assembleDebug` AND release builds are
  signed with this key; without it, builds use this PC's debug key.
- **First install with the new key:** uninstall Sweet on the phone once (`adb uninstall com.sweet.app`), install the new APK, then log in:
  the phone re-joins with Candy Match from the PC (or the Candy Key).
- The key's public fingerprint (not secret) goes into the `sweet-id` secret `SWEET_APP_CERT_SHA256`:
  `"/d/Downloads/Android studio/Install/jbr/bin/keytool" -printcert -jarfile android/app/build/outputs/apk/debug/app-debug.apk`
  → the "SHA256:" line.

- **The assistant is blocked from secrets (owner, 2026-11-26):** deny rules in the owner's `~/.claude/settings.json` stop every Claude
  session on this PC from reading/editing `keystore.properties`, `*.jks`, `*.keystore` and the keys folder, and from shell commands that
  name them. Gradle still signs builds (it reads the file itself; the assistant never sees it). To change the rules: edit that file or `/permissions`.

## sweet-id secrets for the phone chip check (3e-d-2)
- `SWEET_APP_CERT_SHA256`: SHA-256 of Sweet's signing certificate (hex; colons are fine; comma-separate several). Unset = the
  "is this the real Sweet" part is skipped.
- `SWEET_ATTEST_TEST_RED`: **test only**: your user id (or `all`) → the server treats that phone as 🔴. Delete after testing.
- Set with `npx supabase secrets set NAME=value` (or Dashboard → Edge Functions → Secrets). No redeploy needed for secrets.

## Install on a phone
```bash
adb devices                      # the phone must say "device"
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell monkey -p com.sweet.app -c android.intent.category.LAUNCHER 1
```
- **Xiaomi:** turn on Developer options → **Install via USB** (needs a Mi account). The install prompt lasts about 5 s, and **Install is on the LEFT**.
- **No device / "unauthorized" / "offline":** run `adb kill-server; adb start-server`, wait ~3 s, and unlock the phone to see the "Allow USB debugging?" popup.

## Website (local)
`npx vite --port 5173`, then open http://localhost:5173. It reloads by itself after code changes.

## Supabase (the owner does these)
- **Migrations:** paste the SQL file into the dashboard **SQL Editor** and press Run. Every file is safe to run twice.
- **Functions:**
  ```
  npx supabase functions deploy sweet-id --no-verify-jwt
  npx supabase functions deploy send-sweet-push --no-verify-jwt
  ```
- **Email provider stays ON** (Authentication → Providers). The `sweet-id` function uses it internally to make login sessions; it never sends email. Sign-ups are blocked by the hook (`hook_restrict_signup`) unless they come from `sweet-id`.
- **Wiping test data (2f, one time):** `supabase/scripts/wipe_test_data.sql` is NOT a migration. Run it only after the owner confirms. Then empty the storage buckets: Storage → open each bucket (`avatars`, `chat-media`, `chat-docs`, `voice-notes`, `message-media`) → select all (tick the header box) → Delete. Folders inside must be opened and emptied too.
- **Secret** `SWEET_ID_PEPPER`: created once by the owner and backed up privately. Never change it, and never send it through the assistant.

## Code-editing lessons
- **RLS policies must never read server-only tables** (`sweet_devices`, `sweet_accounts`, ...). The check runs as the signed-in user and fails with "permission denied". Put the check in a small SECURITY DEFINER function that answers yes/no.
- **Never write regexes or backslashes through bash heredocs or `node -e`.** The backslashes get eaten: `^Bearer\s+` turned into `^Bearers+` and broke device sessions. Use the file editor tools instead, and add a test for anything that parses text.
- Check edge functions with `npx esbuild supabase/functions/sweet-id/index.ts --format=esm > /dev/null`.
- `npm run lint` runs since 2026-12-13 (config renamed to `eslint.config.mjs`) but reports 136 old problems (87 errors, 49 warnings); none block the app. Don't bulk-fix them, see OPEN_PROBLEMS.md #6.
- **Tests with toy data hide real bugs (2026-12-05).** The locked-photo check allowed chat ids up to 64 characters; real direct-chat ids are 73, so the first real photo failed and sat as "Saved" while all tests were green (they used `chat-1`). Use real-length ids/sizes in tests, test the limit and limit + 1, and run the real flow before handing over.
- `String.replace("...$/", ...)` and `tsc -p .`: a replacement text containing `$/` can silently not apply, and `tsc -p .` checks nothing in this repo (`files: []`). Use `npm run typecheck`, and re-read a file after a scripted edit.
