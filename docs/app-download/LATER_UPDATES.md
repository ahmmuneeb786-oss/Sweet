# Publishing the app, and every later update

How the download works: the website's button reads `latest.json` from a public Supabase bucket `app-downloads` and offers
the `.apk` named in it. **To release a new version you only upload two files; the website is NOT rebuilt or redeployed.**

## One-time setup (first release only)
1. **Paste the migration** `supabase/migrations/20261212120000_app_downloads_bucket.sql` into Supabase > SQL Editor > Run.
   Check: Storage shows a bucket `app-downloads` marked Public.
2. **Deploy the website** with the new button (the normal website deploy). Until the first release is published the button
   says "Not available yet".
3. **Service key:** Supabase > Project Settings > API Keys > the **secret key** (`sb_secret_...`; this project's legacy `service_role` key is disabled and gives "Legacy API keys are disabled"). It is a master key: never put it in a file in the
   project, never paste it into the assistant, never commit it. It is only typed into your own terminal (below).

## Every release (first one and every update), the exact steps
1. **Raise the version** in `android/app/build.gradle`:
   - `versionCode`: a whole number, **must be higher than the last release** (1, 2, 3 ...). Android refuses to install an
     update whose versionCode is not higher; the publish script also refuses it.
   - `versionName`: the text people see ("1.0", "1.1", "2.0"). **Must be new**: the file is called `sweet-<versionName>.apk`
     and an existing file is never overwritten.
2. **Build the release APK** (Git Bash):
   ```bash
   cd /d/Downloads/Sweet
   npm run app:sync
   cd android
   JAVA_HOME="/d/Downloads/Android studio/Install/jbr" ./gradlew assembleRelease
   ```
   Result: `android/app/build/outputs/apk/release/app-release.apk`. It is signed with your release key automatically
   (needs `android/keystore.properties`; without it the APK would be signed with a throwaway key; see DEV_SETUP).
3. **Test that exact file on a phone** before publishing (`adb install -r ...app-release.apk`). Remember: install over an
   older version only works if both were signed with the **same key**.
4. **Dry run** (checks everything, uploads nothing):
   ```bash
   node scripts/publish-apk.mjs --dry-run
   ```
   It prints what is inside the check and what it would publish. Any PROBLEM line means nothing may go out.
5. **Publish** (PowerShell shown; type the key yourself, it is not saved anywhere):
   ```powershell
   $env:SUPABASE_URL = "https://<your-project>.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<paste service_role key>"
   node scripts/publish-apk.mjs
   Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY
   ```
   It uploads the APK, then `latest.json`, then downloads both back and compares SHA-256. "PUBLISHED" = done.
6. **Look at the website** (hard refresh): the Settings card shows the new version and size.

## What users get, and what they never get
- Only two files exist in the bucket: `sweet-<version>.apk` and `latest.json`.
- The script refuses the upload if the APK contains: `.env` files, key files, `keystore.properties`, `local.properties`, source
  maps, TypeScript source, SQL, `docs/`, `supabase/`, `scripts/`, `src-tauri/`, a `service_role` key, private keys or signing
  passwords. The public anon key is allowed (it must be in the app).
- The bucket itself refuses uploads from the app or any user, and refuses any file type other than APK and JSON.

## Things that matter for updates
- **Users do not get automatic updates** from a downloaded APK. They must download the new version again from the website
  (Android installs it over the old one and keeps their data, as long as versionCode is higher and the key is the same).
  Idea for later (NOT built; ask first): inside the app, compare its own versionCode with `latest.json` and show "A new version is available".
- **Never lose or change the signing key.** A different key = phones refuse the update; users would have to uninstall first
  and lose local data. (DEV_SETUP, "Release signing key".)
- **Same file name twice is refused.** If a publish fails half way (APK uploaded, `latest.json` not), just run it again after
  raising versionName/versionCode, or delete the half-uploaded APK in Supabase > Storage > app-downloads.
- **Rolling back a bad release:** in Supabase > Storage > app-downloads, download the old `latest.json`'s previous content or
  edit it by hand so `android` points to the previous `sweet-<old>.apk` (versionCode, size and sha256 must match that file),
  upload it with "replace". Old APKs are kept in the bucket on purpose. Delete very old ones by hand to save space.
- **Free-plan limit:** Supabase free plan caps each upload at 50 MB. The APK is ~14 MB. If it ever grows near 50 MB, the
  script stops with a message.
- **Only the owner publishes.** The service key bypasses all rules; nobody else needs it.
- **Don't publish while unfinished work is in the build.** The APK is built from the working folder: whatever is in `src/`
  at that moment ships. Check sign-up/login work on the built APK first.
- **If you add a desktop or iPhone download later:** `latest.json` has `schema: 1` with an `android` block; add new blocks
  (`windows`, `ios`) and bump the website parser rather than changing the Android block.
