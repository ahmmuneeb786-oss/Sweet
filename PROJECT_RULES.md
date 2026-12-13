# Sweet - Project Rules (read before you change anything)

These are the owner's standing rules. They exist because each one was learned the hard way. If a task seems to conflict with a rule here, **stop and ask the owner** instead of working around it.

Last verified against the code: 2026-12-13. For what the project is, see [README.md](README.md). For how it is built, see [BUILD_SUMMARY.md](BUILD_SUMMARY.md).

---

## 1. How to work with the owner

1. **Plan first, then wait for "go".** For any larger feature: explain the idea and a full phased plan, then wait. Build phase by phase and report after each phase. Nothing may be built outside the owner's knowledge.
2. **Never decide on the owner's behalf.** If an answer is not written in a plan file or a PROGRESS "Decisions" section, ask. (Text after a `----` line inside the plan files is the owner's own words.)
3. **Never write a step or phase as "done" while its tests or open problems remain.** Example: encryption Phase 3 is "building closed, NOT finished".
4. **Ask again right before wiping any data**, even if it was agreed earlier.
5. **Do not add background polling** (timers that ask the server every few seconds) without asking. Prefer Supabase realtime.
6. **Stubborn bugs and "later" items** go into [docs/OPEN_PROBLEMS.md](docs/OPEN_PROBLEMS.md) (what / what is known / where / workaround). Then move on. Remove the entry when fixed. Check that list whenever you touch a related area.
7. **Keep the docs current at the end of every step** (PROGRESS, SESSION_LOG, TESTING, OPEN_PROBLEMS, DEV_SETUP in `docs/`). The owner does not want to depend on chat history.
8. Things only the owner can do (pasting SQL into Supabase, deploying edge functions, secrets, signing, publishing the APK) are **never done by the assistant**. Give the owner the exact command or steps.

## 2. Privacy and security (never compromised)

1. **Privacy is never traded away.** If a feature needs a third party or leaks metadata, offer only two options: (a) a private route we build ourselves, or (b) switch the feature off. Never offer "ship it and disclose it in the Privacy tab" or a temporary exception. (GIFs were removed this way: the Giphy proxy was built, then ruled out.)
2. **Read a third party's terms and privacy policy before building any integration.**
3. **Everything is encrypted; no third parties** (no Play Integrity, no outside map tiles, GIF services or analytics).
4. **Never read, open, print, copy, grep or ask for secrets**: signing keys and keystores (`*.jks`, `*.keystore`, `android/keystore.properties`), the owner's keys folder, `.env*` files, the Supabase service key, `SWEET_ID_PEPPER`, push keys. Never ask the owner to paste a password. Deny rules enforce this; do not work around them.
5. **Frozen formats.** Do not change anything listed in [docs/encryption/FORMATS.md](docs/encryption/FORMATS.md). To change a format, add a new version byte. **Never edit `src/lib/crypto/__tests__/v1-fixtures.ts`**: if those tests fail, the code is wrong, not the fixtures.
6. **RLS policies must never read server-only tables** (`sweet_accounts`, `sweet_devices`, ...). Use a SECURITY DEFINER yes/no function instead.
7. Only the finished, signed release APK may reach users, never the `android/` folder, keystores, `.env` or service keys.
8. Never log or print message contents, tokens or keys while debugging; print verdicts only.

## 3. UI and product rules

1. **The Sweet theme is hand-made. Never change its look to fit a rule.** The reference is git commit `fe3e1fb`. Do not let derive/contrast rules, token renaming or new defaults alter it; propose a change and wait. Floating hearts are Sweet-only. The sign-in screen is always Sweet.
2. **Every new UI must obey the three performance levels** (`full` / `reduced` / `minimal`, read with `usePerformance()` and exposed as `<html data-perf>`): gate canvas/SVG/JS animation loops, put new decorative CSS animations in the freeze list in `index.css`, do not rely on `backdrop-blur`, no per-frame `setState`, pause hidden work, lazy-load heavy panels. Check all three levels before reporting done. Low-end Android phones must never freeze.
3. **Colours come from `th-*` tokens** (Tailwind classes such as `bg-th-card`, `text-th-ink`), never hard-coded colours. The `theme` prop passed around is legacy.
4. **"Mobile" means Android AND iPhone.** Never plan Android-only. If code is Android-only (biometric chip, native app, APK download, hardware attestation, map hand-off), say so and flag the iOS gap. There is no `ios/` folder yet.
5. **Offline-first.** Everything read from the database is also stored locally (Dexie / localStorage). Show the local copy first, then refresh from the server. Nothing may sit on "Checking..." while offline. Wipe local caches on log out. Design the cache together with the server read.
6. **Build the small details without being asked**: a visible reason when a button is disabled, red/green validation per field (red only when the value can't be right, not while typing), visible errors instead of silent failures, convenience buttons (e.g. "copy all"), an explanation for every warning.
7. **Notifications:** UI on `th-*` tokens; jar greetings must fit the jar's name, type and end time; locked chats are always treated as Secret.
8. The wording of the "Messages are end-to-end encrypted" sheet (`E2eInfoSheet`) was approved by the owner. Do not reword it.

## 4. Database rules

1. Migrations live in `supabase/migrations/`. The owner pastes each file into the Supabase SQL Editor, so **every migration must be safe to run twice**. They do not run automatically.
2. Drop a column only after proving it is unused everywhere: `src/`, `supabase/functions/`, all functions/triggers/policies/views in migrations, and the realtime publication. If it is still used, keep it and note when it can go (`messages.media_url` stays until Phase 4f).
3. Edge functions are deployed by the owner with `--no-verify-jwt` (`sweet-id`, `send-sweet-push`).
4. Unactivated accounts have hard limits enforced in the database (errors start with `SWEET_LIMIT`). Do not loosen them in the client.

## 5. Verifying your work

1. **Green tests are not proof.** Use real-shaped data (for example 73-character direct chat ids, real file sizes and mime types) and test the limit and limit+1. Trace the whole flow a change touches (create -> open -> send -> receive).
2. Run `npm test` and `npm run typecheck`. Do **not** use `tsc -p .` (it checks nothing). `npm run lint` works (config is `eslint.config.mjs`) but reports **136 old problems** (87 errors, 49 warnings, mostly `any` types and hook-dependency warnings). They do not block the build. Do not add new ones in files you touch, and **do not bulk-fix them**: the `react-hooks/exhaustive-deps` warnings are often deliberate (for example in `App.tsx`), and "fixing" them can bring back bugs. Details: open problem #6.
3. `npm run build` runs `check:theme` first; it fails if the Tailwind token list, `tokens.ts` and the `:root` block in `src/index.css` disagree with the Sweet preset.
4. Tell the owner what you verified **and what you did not**. Ask him only for checks that need a person (fingerprint, a second account, his eyes).
5. Unactivated-account test parts go to open problem #18. Never suggest logging the PC out: signing in again needs a phone to approve.

## 6. Easy-to-break places in the code

- **`src/App.tsx` splash/lock logic**: the splash gate is derived (`profileSyncedFor`), the face-lock cache is "fail-locked", the effect must depend only on `[user?.id, loading]`, and `AppLockGate` must stay an *overlay* (the chat list has to mount under it). Comments explain the flashes this prevents.
- **Two near-identical dashboards** (`MobileDashboard`, `DesktopDashboard`): any new panel or prop must be added to both, wired to the back button with `useBackableState`.
- **`ChatWindow.tsx` (about 2,750 lines)** is the riskiest file. `Message` is `memo`'d with a custom `arePropsEqual`; handlers passed from ChatWindow must stay stable `useCallback`s or the whole list re-renders on every keystroke.
- **`LockedChatsSettings.tsx`** also exports shared UI used by `AppLockSettings` and `StorageTab` (`styles`, `LockCard`, `SheetFrame`, `PasswordSetupSheet`). Do not break those exports.
- **`VaultGate`** is the one place the vault is verified. No path may skip it.
- **E2E keys are wiped when the app goes to the background.** Do not assume unlocked keys stay in memory.
- `OfflineSyncEngine.tsx` has no importers (dead code; the real logic is in `hooks/useOfflineSync`).

## 7. Coding lessons

- Do not write regexes or backslashes through shell heredocs or `node -e` (backslashes get eaten). Use the editor tools and re-read the file after any scripted edit.
- Check an edge function compiles with `npx esbuild supabase/functions/sweet-id/index.ts --format=esm > /dev/null`.
- Android builds: run `gradlew` from **bash**, not PowerShell. See [docs/DEV_SETUP.md](docs/DEV_SETUP.md).
