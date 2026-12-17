# App download: move-by-move log (for the owner to review)

Every move and every decision I make is written here, newest at the bottom, with the reason.
"DECISION" = my call that you may want to overrule. "MOVE" = something I did. "NOT DONE" = something I did not do on purpose.
Source of truth for status is [PROGRESS.md](PROGRESS.md); how to publish new versions is [LATER_UPDATES.md](LATER_UPDATES.md).

## Session 1 (2026-12-12)

### Earlier in the session (before this log existed)
- MOVE: found that phone app = Capacitor, desktop app = Tauri (you said "Tauri for mobiles"). Told you; you agreed to Android only.
- DECISION (yours): Android only, Supabase Storage, no zip, nothing leaks to users.
- MOVE: wrote the UI first (as you asked): `src/lib/appRelease.ts`, `src/components/appDownload/AppDownloadCard.tsx`, `AppDownloadBanner.tsx`; card added to `src/pages/Settings.tsx` (above Logout), banner added to `src/components/ChatList.tsx` (above search).
- MOVE: wrote `TESTING.md`. You then said you can't log in on web right now (sign-up is being fixed), so you skipped the UI tests for now. They stay in TESTING.md for later.

### Step 1-4: the system (you said: do the next task)
- MOVE (step 1): wrote `supabase/migrations/20261212120000_app_downloads_bucket.sql` (NOT pasted into Supabase; you paste it in the SQL Editor).
  - DECISION: bucket has **no storage policies at all**. A public bucket serves downloads without any policy, and with no write policy nobody but the service key can write. Fewer rules = fewer ways to get it wrong. The migration also deletes any hand-made `sweet: app-downloads*` policy.
  - DECISION: only accepts mime types `application/vnd.android.package-archive` and `application/json`; limit 100 MB. Supabase's free plan caps uploads at 50 MB anyway (APK is ~14 MB).
  - Existing policies ("sweet: upload to app buckets" etc.) only list other bucket names, so they don't open this bucket (checked in baseline + locked-media migrations).
- MOVE (step 4a): wrote `scripts/lib/apk.mjs`, the APK inspector. It opens the APK in memory (tiny zip reader, no new packages) and **refuses** it if it finds:
  - forbidden files: `.env*`, key files (`.jks .keystore .p12 .pem .key`), `keystore.properties`, `local.properties`, ssh keys, source maps, `.ts/.tsx`, `.sql`, `node_modules`, `.git`, and `supabase/ docs/ scripts/ src-tauri/` folders;
  - secrets inside text files: private-key blocks, `sb_secret_...`, `storePassword=`, and **every JWT-shaped string is decoded**: a `service_role` key refuses, the public `anon` key is allowed (it is meant to be in the app);
  - an unsigned APK, or something that is not an Android app (no manifest / no code).
  - WHY: you said "make sure nothing goes to the user which they aren't supposed to have". This is the last gate before upload, independent of how the APK was built.
- MOVE: ran it on your existing debug APK (read-only): 939 files, signed, clean.
- MOVE: wrote `scripts/lib/apk.test.mjs`, 17 tests that feed it deliberately bad APKs (.env, keystore, service key, unsigned, ...). All pass. Added `scripts/**/*.test.mjs` to `vitest.config.mts` so `npm test` runs them.
- MOVE (step 4b): wrote `scripts/publish-apk.mjs`. What it does, in order:
  1. only accepts `android/app/build/outputs/apk/release/app-release.apk` (a debug APK can never be picked up);
  2. reads versionName/versionCode from `android/app/build.gradle` (plain text, not secret);
  3. runs the inspector, stops on any problem;
  4. `--dry-run` stops here and prints what it would publish;
  5. needs `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` from YOUR shell environment (I never see or store it, and the script never prints it);
  6. refuses if versionCode is not higher than what is already published (Android would refuse that update);
  7. uploads the APK first (never overwrites: same version twice is refused), then `latest.json`, so users never see a pointer to a missing file;
  8. downloads both back from the public address and compares size + SHA-256.
  - DECISION: file name is `sweet-<versionName>.apk` (versioned), so old versions stay available for rollback and nothing is overwritten.
  - DECISION: `latest.json` has no download URL in it. The website builds the URL itself from your Supabase address + the file name, and only accepts names like `sweet-1.0.apk`. So even a tampered json can't point users to another site.
  - Not run against the real Supabase (no key, and you haven't pasted the migration). Dry-run refuses correctly when no release APK exists.
- MOVE (step 3): `src/lib/appRelease.ts` is now real (was a "not published" stub). It reads `latest.json` from the public bucket.
  - DECISION: the download URL is **built by the website** from your own Supabase address + a file name that must match `sweet-<letters/digits/._->.apk`; the json's content can never redirect users elsewhere. 20 tests (`src/lib/appRelease.test.ts`) try path tricks, other hosts, wrong types, bad sizes/versions: all rejected.
  - DECISION (your offline-first rule): last good `latest.json` is kept in `localStorage` (`sweet-appdl-release`) and shown first; the server refreshes it. Offline = last known version still shows. A 404 (nothing published / withdrawn) clears it. 8 s timeout so it never hangs.
  - DECISION: the download link uses Supabase's `?download=<file>` so the browser saves the file instead of trying to open it.
  - DECISION: the dev-only preview switch (`sweet-appdl-demo`) stays, but only exists when `import.meta.env.DEV`.
  - Known small cost: card and banner each ask for `latest.json` once (two tiny requests). Fine for now.
- MOVE: wrote `LATER_UPDATES.md` (exact steps for every future release + the pitfalls: versionCode must rise, same signing key forever, no auto-update for downloaded APKs, rollback, 50 MB free-plan limit).
- MOVE (step 2): started building a signed RELEASE APK (`npm run app:sync` + `gradlew assembleRelease`) only to test the pipeline. **It will NOT be uploaded.**
- NOT DONE (on purpose): nothing uploaded anywhere; migration not pasted; website not deployed; no key of yours touched or read.
- MOVE (step 2 result): release APK built and signed by Gradle with your key (I never read it): `android/app/build/outputs/apk/release/app-release.apk`, 11.7 MB (smaller than the 13.6 MB debug build). **Not uploaded, not installed.**
- MOVE: ran `node scripts/publish-apk.mjs --dry-run` on it: 936 files, signed, clean, would publish `sweet-1.0.apk` + `latest.json`.
- FOUND: the report said "0 public keys" although the app has one. Reason: your project uses Supabase's new `sb_publishable_...` key format (public by design), not an `eyJ` anon token. Fixed the inspector to count it (+1 test, 18 total in `scripts/`); it already refused `sb_secret_...` keys. Re-run: 1 public key found, still clean.
- Full test suite: 316 passed before this last small change (279 before this task + 37 new); `npm run typecheck` shows only the old `isOnline` warning in `FriendList.tsx`.
- WHAT IS NOT VERIFIED: the migration has never run; nothing was uploaded, so the real upload / public download / checksum check / 404 behaviour of the website have not been exercised; the APK was not installed on a phone; the UI has never been looked at in a browser (you can't log in right now); the CDN may cache `latest.json` ~60 s after a new release.

### After the owner pasted the migration (2026-12-12)
- MOVE: checked the live bucket from outside using only PUBLIC values taken from the website build (project address + `sb_publishable_` key); no secret used.
  - Bucket exists and is public: `…/object/public/app-downloads/latest.json` answers "Object not found" (a missing bucket answers "Bucket not found", compared side by side).
  - Public key **cannot upload** a json (403 row-level security), **cannot upload** an apk (403), **cannot delete** (nothing to delete / refused), **cannot list** (empty list).
  - FOUND: Supabase sends HTTP status **400** with `statusCode 404` in the body for a missing file. The website loader already treats both 400 and 404 as "not published", so the card shows "Not available yet" correctly.
  - NOT verified: that the server refuses a wrong file type or >100 MB (needs the service key to try); the bucket's `allowed_mime_types` can be checked in Dashboard > Storage > app-downloads > settings.

### 2026-12-16: first real release build
- MOVE: sign-up fix is built, so the hold is lifted. Ran `npm run app:sync` and `gradlew assembleRelease` (signed by Gradle with the owner's key; I never read it). Output 12,258,320 bytes, version 1.0 / versionCode 1.
- MOVE: `node scripts/publish-apk.mjs --dry-run`: 936 files, signed: yes, 1 public key, clean. Would publish `sweet-1.0.apk` (sha256 ed51a62f50d441b034858bf1548afc33de72c2a25c04762ab57c1773613d0f8e) + `latest.json`.
- NOT DONE: not installed on a phone, not uploaded (needs the owner's service key), website not deployed.
- The shared download button/copy-address pieces moved to `src/components/appDownload/AndroidDownload.tsx` (used by the Settings card and the finish-in-the-app screen).

### 2026-12-16: first publish attempt failed (401)
- The owner ran the publish with the old `service_role` key: "Legacy API keys are disabled" (disabled 2026-11-10). Nothing was uploaded.
- FIX: use the new SECRET key (`sb_secret_...`). `publish-apk.mjs` now sends `sb_secret_` keys in the `apikey` header only (they are not JWTs); legacy JWT keys still go as Bearer too. Docs (LATER_UPDATES one-time setup, script header) now say "secret key". Not yet run with the new key.

### 2026-12-16: PUBLISHED (version 1.0, versionCode 1)
- The owner published with the new `sb_secret_` key. Checked from outside with public values only: `latest.json` answers 200 and lists `sweet-1.0.apk` (12,258,320 bytes); the APK is served as `application/vnd.android.package-archive`; the downloaded file's SHA-256 is `ed51a62f50d441b034858bf1548afc33de72c2a25c04762ab57c1773613d0f8e`, the same as `latest.json` and the dry run.
- NOT done: website not deployed yet (the button is not visible to users until it is); the APK is not tested on a phone (owner tests tomorrow).
