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
- `npm run lint` is broken (package `"type": "commonjs"`), see OPEN_PROBLEMS.md.
