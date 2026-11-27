# Session log

Short summaries of each work session: what was decided, built and learned.
Details live in [encryption/PROGRESS.md](encryption/PROGRESS.md) and the phase files.

## Session 1: 2026-11-16 → 2026-11-18

**Started as:** a rebuild of the Privacy tab. The owner paused it to build end-to-end encryption first (privacy is Sweet's core promise). The Privacy tab became Phase 8.

**Decided**
- Phase 0 design, plus all of the owner's answers (see PHASE0_DESIGN.md decisions log and PHASE2_PLAN.md §12):
  - no real users, so test data can be wiped
  - login = password + fingerprint
  - 2 phones + 2 computers per account
  - quantum-safe layer now (ML-KEM-768, @noble/post-quantum)
  - unactivated accounts: 7-day delete, 1 friend request ever, 10 messages per rolling 24 h
  - Candy Key = 12 EFF words
  - shared phone PIN is optional and only for important actions, never App Lock
  - official Sweet chat: automated, not pinned, can be muted, read-only
  - change password = current password + (Candy Key or approval)
  - sign-in requests last 3 hours
  - screenshot blocking later, for the whole app at once
- Unconfirmed items are listed as open in PHASE0_DESIGN.md: protocol Q2, maps/GIF Q8, abuse reports Q9, Melt Timer default, face template, metadata level.

**Built**
- **Phase 0.5:** Android app (Capacitor 8). Electron removed (it was unsafe). Tauri desktop scaffolded.
- **Phase 1:** crypto core with heavy tests.
- **Phase 2 (2a → 2e-2):** the whole Sweet ID system.
  - no email
  - fingerprint keys inside the phone's chip, checked by the server
  - Candy Key, Candy Match (4 candies, commit-reveal)
  - official Sweet chat
  - Devices tab, recovery with a 24-hour safety wait
  - PIN, new Candy Key, change password (realtime approval)
  - unactivated limits

**Bugs found and fixed while testing**
- Logout ended **all** sessions (Supabase default `global`); it's now `local`.
- The server's token reading lost a backslash (`^Bearers+`), which broke "this device". Now it's a tested helper.
- A device re-joining kept a stale device id, causing a false "device removed" logout.
- The chat list didn't show a brand-new chat until restart (this also affected the first message from new contacts).
- Gradle 8 couldn't run on Java 25; the wrapper was upgraded to 9.1.

**Still open:** see [OPEN_PROBLEMS.md](OPEN_PROBLEMS.md). The main one is that PC logout doesn't remove the device.

**Owner's working rules learned this session:** see PROGRESS.md → "Working rules".

**Next:** the owner tests 2e-2, then step 2f (switch-over: ask again before wiping), then Phase 3 (explain Q2 first).

## Session 2: 2026-11-18

- Owner tested all of 2e-2: passed.
- Follow-ups built:
  - Change password: the new password can't equal the current one. Checked in the app (`ChangePasswordSheet.tsx`) by comparing the "Current" and "New" fields (it can't know if the current one is right until the server checks it; owner reworded the message to "Both fields must be different."), because the server only sees a freshly salted Argon2 key and can't compare passwords (by design, for privacy).
  - Settings → Account Settings: the Back button now sits at the top, above the Sweet ID security section.
- **Next:** owner re-checks these two, then plan 2f (ask again before wiping).
- **2f switch-over built** (owner said go; UsernameSetup removal confirmed by owner: it was from the removed Telegram login):
  - App: login screen is Sweet ID only (email form, 6-digit email code, email reset, "old login" link removed) + "why disabled" hint on the main button; email functions removed from AuthContext; "old email account" checks removed (Settings log out, security section, Devices tab); 🧪 CryptoLab + `VITE_SWEET_DEVTOOLS` removed; `UsernameSetup.tsx` removed.
  - Deleted-account handling: on open, if `sweet-id` says the account is gone AND the auth server confirms (401/403/404, never on network errors), the device wipes its keys and signs out with a message.
  - Server: migration `20261118130000_switch_over.sql` (hook allows only Sweet ID sign-ups; drops `is_email_registered`, `is_username_available`, `signup_email_domains`, `signup_block_attempts`). Email provider must stay ON (sweet-id makes sessions with it).
  - Wipe script `supabase/scripts/wipe_test_data.sql`: all-or-nothing; keeps structure, official Sweet profile, visits stats. Storage buckets emptied by hand.
  - Checks: typecheck (only old #5), 81 tests pass, production build OK.

## Session 3: 2026-11-20
- Owner pasted the switch-over migration, ran the wipe and emptied the buckets.
- Verified: all 5 buckets empty (`chat-media/uploads/.emptyFolderPlaceholder` is only the dashboard's empty-folder marker); email sign-up via the API returns 403 "Sign-up is only possible in the Sweet app."
- Bucket check command (uses the CLI login, no service key needed): `npx supabase storage ls "ss:///<bucket>/" --experimental --linked -r`
- Owner's fresh-start test passed → **2f done**. Phase 3 started with the Q2 (message protocol) explanation.
- Q2 decided: option A + per-message chain + 24 h fresh key. Explained key theft limits (no trace when memory is read; detect the tools instead; signatures catch impersonation). Wrote PHASE3_PLAN.md (incl. rooted/modified phone explanation and choices). Found: chip keys can't sign every message (fingerprint each time) → identity key signs; unactivated accounts have no keys yet (P3-2).
- Round 3 answers: unactivated chats wait for activation (B=a); Refresh keys 1 h, Reset my keys 72 h; protective mode stays on + key archive packing to cut storage (~9 MB → ~1 MB per user per year).
- **3a built** (keys, no UI yet): `src/lib/e2e/keys.ts` (per-device chain, epochs with signed commits, device certificates, cooldown/lifetime rules), `pins.ts` (key pinning), `keyring.ts` (device key registration, key directory, create/open chat keys, memory wipe), wired into `wipeThisDevice`. Migration `20261120120000_e2e_keys.sql`. 19 new tests (100 total pass). Formats in FORMATS.md "Chats (Phase 3)".
- **3b built** (encrypted messages): `codec.ts` (payload + signatures), `messages.ts` (lock on send, unlock on read, batch chain walking, 60 s key cache, chat state for unactivated rules). Wired into ChatWindow (load, paging, realtime, send, edit, reply previews), ChatList (previews: only the last message per chat is unlocked), background sync, outbox, Message (local erase on delete, reactions blocked for unactivated), App (wipe keys on background) and AuthContext (wipe on log out). Push says "New candy 🍬" for `e2e`. Migration `20261120130000_e2e_messages.sql`. Tests: 111 pass (new: codec, decrypt pipeline with a fake server, push text). OPEN_PROBLEMS #2b fixed.
- 3b phone test: sending failed with "permission denied for table sweet_devices" (403 on `e2e_device_keys`). Cause: the 3a insert policy read server-only tables directly. Fix migration `20261120140000_e2e_fix_device_policy.sql` (check moved into a SECURITY DEFINER function). Lesson: RLS policies must not read server-only tables; use a SECURITY DEFINER yes/no function.
- 3b phone test: messages showed "couldn't be verified". Cause: the 5-minute public-key cache was filled (when the chat opened) before the sender's device key existed, so the new device was unknown. Fix in `decryptMessages`: an unknown device triggers one fresh key lookup (limited per person+device every 15 s). Regression test added (112 pass).

## Session 4: 2026-11-21
- Traced the encryption progress from the docs; 112 tests pass.
- Owner's 3b phone test: **delete for everyone didn't work** → OPEN_PROBLEMS #8. **App doesn't open with the internet off** (old problem, from before encryption) → #9. **Background-keys test (3b item 9) not checked yet** → #10.
- 3c planned (PHASE3_PLAN.md section 13, written by the assistant, reviewed by the owner). Owner's decisions: **forwarding → pending** (#11, it was never built); ~~unactivated accounts are outside encryption, even after activation~~ (**misunderstanding, reverted in session 5**: P3-2 stands, old messages are encrypted at activation → 3c-d); **delete for everyone is fixed in 3c** (3c-b).
- Correction: location and GIF messages DO exist. Location = a text message with a Google Maps link (already locked). GIF = type `gif` with the link in the unlocked `media_url` column → 3c-c locks it. No sticker type exists.
- Found: map pictures load from Yandex and GIF search uses Giphy (third parties) → #12.

## Session 5: 2026-11-21
- Owner reported that session 4 misunderstood parts of the plan. Checked session 4's notes against the code:
  - **Wrong, reverted:** "unactivated accounts stay plain text after activation". The owner's P3-2 decision stands: encrypted at activation. Added as **3c-d** (PHASE3_PLAN 13.5b).
  - **Correct (verified in code):** Forward does nothing yet; location = text with a Maps link (already locked); GIF link in unlocked `media_url`; no sticker type; reactions plain + unfiltered live subscription; OPEN_PROBLEMS #8/#9/#10/#12 entries.
  - #8 (delete for everyone): server rules checked (`guard_message_update`, `e2e_message_rules`, RLS) and look right for the sender; needs the browser console during a delete → first job of 3c-b.
- Official chat: confirmed its messages ARE cached; each card re-checks its status on every open → OPEN_PROBLEMS #13 (owner asked to list it).
- Owner's 3c-a answers: C3 "everything has to be encrypted" (so which message got a reaction is hidden too), C5 delete old test reactions OK, offline reactions queued: yes. Forwarding stays pending (#11, needs a whole forwarding system).
- **3c-a built**: one locked row per person per chat (`chat_reactions`, migration `20261121120000_e2e_reactions.sql`, old `message_reactions` dropped). `reactionCodec.ts` (pure, 6 tests), `reactions.ts` (load, live, write with version check + retry, offline queue flushed by useOfflineSync). `messages.ts` refactored: `lockWithNextStep`, `stepKey`, `senderDeviceKey`, `requireReadyChat` shared by messages and reactions. ChatWindow: one request per chat, live updates filtered to the chat. 118 tests pass.
- Owner's 3c-a test: reactions update live in ~1 s (PC + phone, two accounts). Offline 3c-a test blocked by #9 (app won't open offline).
- **#9 cause found + fix built:** the start screen needs `profile`, and `loadProfile` had no offline fallback → now uses the device's saved profile. Installed on the Redmi; waiting for the owner's offline test.
- Owner's offline test: app now OPENS offline (#9 fixed), but after reconnecting nothing syncs until a restart → OPEN_PROBLEMS #14 (owner: not today), together with the 3c-a offline test.
- **3c-b part 1 built**: delete-for-everyone no longer swallows errors (checks a row really changed; shows the reason on screen), offline deletes queued and sent by the outbox, Clear chat erases local text + reports errors, reactions on deleted messages dropped on the owner's next change. Installed on the Redmi. Waiting for the owner's delete test (TESTING.md 3c-b).
- Owner's 3c-b test: **Clear chat (chat menu) fails**: nothing deleted, the app only reloads → OPEN_PROBLEMS #15 (highlighted). Single delete-for-everyone: no failure reported (to confirm). Next: 3c-c.
- **3c-c built**: GIF link moved inside the lock (payload `u`, https only), `media_url` empty for encrypted GIFs; live send + outbox. Regex backslashes eaten by a heredoc again → replaced with `startsWith` via the editor (DEV_SETUP lesson). 120 tests pass. Installed on the Redmi.
- Owner's rule saved: drop a DB column once nothing uses it (after checking everywhere) → memory `drop-unused-columns`, PROGRESS "Columns to drop when unused". `media_url` checked: still used (uploads until Phase 4, unactivated GIFs) → kept.
- **3c-d built**: `relockOld.ts` re-locks my own pre-activation plain-text messages at activation (and on later opens until done), batches of 20 in idle time, `enc is null` guard. No server change. 120 tests pass.
- Owner: delete for everyone works perfectly (#8 closed); 3c-c passed. Owner asked to update all encryption files so a new session can't misunderstand anything.
- **Docs overhaul (end of session 5):** PROGRESS.md rewritten as the single source of truth: how to read the files, "Decisions that are easy to misunderstand" (13 final decisions), Phase 3 step table (3a–3c done, 3c-d test pending, **3d + 3e still to build: Phase 3 is NOT finished**), unactivated rules, columns to drop, migrations 1–10, code map, next steps. PHASE3_PLAN.md: "READ FIRST" table of out-of-date sections, answers to C3/C5, results (§13.8), remaining work (§14). TESTING.md: results per step. PHASE0_DESIGN: pointer to the final decision list.

**Summary of session 5 (2026-11-21):** reverted session 4's wrong "unactivated stays plain" note; official-chat card status → #13; 3c-a encrypted reactions (per person per chat) ✅; offline start fixed (#9) with follow-up #14; 3c-b delete for everyone ✅ (Clear chat broken → #15); 3c-c GIF link locked ✅; column-drop rule saved; 3c-d built. **Next: 3c-d test, then plan 3d (ticks), then 3e (protection).**
- Owner asked the session that started Phase 3 to plan the rest of it in detail. **PHASE3_PLAN §15 written**: 3d (encrypted ticks + unread counts on the phone; drop `status`/`delivery_status`), 3e-a (Refresh keys button + 🔒 line/explanation), 3e-b (Candy Check + key-change warnings), 3e-c (key archive packing), 3e-d (rooted detection, own checks only + protective mode), 3e-e (Reset my keys: needs a new ARK, identity generations, other devices logged out; 3 questions), 3f (finish: pending tests, column clean-up, docs). Each with today/after/decided/questions/files/tests.

## Session 6: 2026-11-22
- Owner's answers for 3d (written in PHASE3_PLAN §15.1): **no "delivered" state** (sent = one tick, read = two ticks); a message sent offline shows a **"Saved" icon** instead of "Waiting to reconnect"; read-receipt switch stays in Phase 8; direct chats only; marker timing stays as is (no random delay); just 3d (not 3e-a).
- **3d built:** table `chat_receipts` (one locked "read up to here" marker per person per chat, version + signature like reactions), migration `20261122120000_e2e_receipts.sql` (also: reader exception removed from `guard_message_update`, `set_shared_chat_theme` no longer writes the old columns, a safety check, then **`messages.delivery_status` and `messages.status` dropped**). `receiptCodec.ts` (+9 tests) and `receipts.ts`: marker saved locally at once, server copy at most every 3 s and when leaving the chat, queued offline (flushed by the outbox), live updates. Ticks computed on the phone; unread badges from my local marker (my server marker unlocked only for chats that still look unread, and live from my other devices). One-time step after the update: chats that had no unread badge count as read. `sweet-id` official insert no longer writes the dropped columns. 129 tests pass. Not tested yet (TESTING.md 3d).
- Found: `FriendList.tsx` has an unused `isOnline` variable (type check warning from earlier work, not 3d).
- **3d first test (owner):** "Saved" works perfectly; unread badges work in real chats. Two bugs, fixed the same day (retest pending):
  (1) on every chat open the ticks showed one tick for a moment: the other person's marker was only fetched from the server → it's now kept on the phone (`sweet.e2e.or.<me>`, `cachedOthersRead`) and shown instantly;
  (2) the official Sweet chat's badge came back on every restart: `localDB.upsertChat` (ChatWindow chat load, CreateChat, FriendList) replaced the whole cached row and erased my read marker → it now keeps `read_up_to_*`.
  Also: the device wipe (`forgetE2eOnDevice`) now also removes the reaction and tick data kept on the phone.
  Added to the pending list: #16 phone app doesn't show "Offline Mode" like desktop, #17 two-device ticks test, #18 unactivated-account ticks test.
- **3d retest ✅ (owner, 2026-11-22):** both fixes work. 3d done. Next: 3e.
- **3e answers (owner):** sheet without the 'what the server still sees' part; keys line reworded (refresh if you think today's key was stolen); Q-3e-b-2 = 6 emoji + 6 digits; Q-3e-d-1 = Sweet ID security section; build 3e-a..3e-d now, 3e-e later. Q-3e-b-1 needed explaining (asked again). **3e-a built** (Refresh keys in the chat menu + 🔒 line and sheet), not tested yet.
- **Q-3e-b-1 (owner):** a (keep sending), but the warning is its own bar under the chat header (slimmer on the phone), always shown in that chat until accepted/checked, with Accept + Check candies; tapping explains cause and fix; Accept first warns about a possible hacker (check candies or continue with the risk). **3e-b built** (Candy Check + warning bar), installed with 3e-a; not tested yet. 135 tests pass.
- **3e-a test round 1 (owner):** item 1 ✅. Refresh worked, but the owner expected a warning + new candies on the other side → explained: refresh changes the CHAT key, not the account keys (candies and warnings come from account keys); TESTING 3e-a now says so and has exact dashboard steps. Offline the button said "Checking this chat's encryption…" forever → **new owner rule: offline first** (everything read from the database is stored on the device and shown from there first; saved in memory + PROGRESS working rules; older screens → OPEN_PROBLEMS #19). Fixed: chat encryption state (`cachedChatE2eState`, `sweet.e2e.state.<me>`), Candy Check info (`cachedContactSecurity`, `sweet.e2e.sec.<me>`), last refresh time (`cachedRefreshStatus`, `sweet.e2e.lr.<me>`), all wiped on log out. Saved Messages: the 🔒 line itself now says "Only you can read your Saved Messages". Owner has no unactivated account → **every step's unactivated test goes to OPEN_PROBLEMS #18** (memory saved). Owner pointed out the Candy Check length limit should have been explained when asking Q-3e-b-2.
- 3e-a retest: items 4, 6, 7 ✅; item 5 offline showed only 'Keys change by themselves every day' (phone doesn't detect offline → #16/#21); Refresh keys itself not tested yet → #21. Pending: #20 Candy Check shield info in the friend's profile. 3e-b item 5 (warning bar) waits for 3e-e. Owner: start the next step (3e-c).
- **3e-c built** (key archive packing): migration 12 `chat_key_bundles`, `keyBundle.ts` (+4 tests), bundle fallback in `openEpochKey`, `sealMyBundle` (own identity key, proven to open before deleting), `keyArchive.ts` `packOldKeys` (daily, idle, never the newest key, verified keys only). Test switch `sweet.dev.packAgeDays`. 139 tests pass. Not tested yet; migration 12 not pasted yet.
- Owner: migration 12 pasted OK. Supabase warns 'about to deplete its Disk IO Budget' → explained, pending #22 (main suspect: ChatList loads every message of every chat). Owner: Candy Check code changes to 6 candies + 10 characters (a–z, 0–9) with '-' or '_' in the middle.
- Owner ended the day. Pending: #23 (3e-c test). Candy Check now 6 candies + 10 characters (installed, tests pass).

**Summary of session 6 (2026-11-22):** 3d encrypted ticks ✅ (no "delivered", offline "Saved" icon, unread counts on the phone, `delivery_status`/`status` dropped; fixed tick flash + official-chat badge). 3e-a Refresh keys + 🔒 sheet ✅ mostly (button test → #21). 3e-b Candy Check (6 candies + 10 characters) + key-change warning bar built, test pending (bar test waits for 3e-e). 3e-c key archive packing built, migration 12 pasted, test → #23. New owner rules: **offline first** (store everything read from the DB on the device, read it first) and **unactivated tests → #18**. New pending: #16 more symptoms, #19 offline-first for older screens, #20 shield info in friend's profile, #21 Refresh test, #22 Disk IO warning, #23 3e-c test. 139+ tests pass. **Next: 3e-d (rooted phone detection), already approved.**

## Session 7: 2026-11-24 → 2026-11-26
- Read all docs; confirmed Phase 3 is fully planned (only 3e-e has open questions). Pending list stays as it is until Phase 3 is done (owner).
- **3e-d planning** (PHASE3_PLAN §15.5). Code check found: protective mode is never switched on (`lockWithNextStep` passes no flag); a
  privacy leak (reason `protective` would reveal a rooted phone → use `time`); no 30 s chain wipe yet; screen-off wipe to be confirmed.
  Owner: yes to all (Q-3e-d-2..4). Owner asked about Google for important things → explained 3 layers; **chose 1 + 2** (own checks +
  hardware key attestation), no Play Integrity. R-2: **block** Candy Key / recovery / Reset my keys on 🔴 phones (activation on the only
  phone allowed with a warning). Google only on the server (public revocation list, fetched on demand, nothing stored). **Split into
  3e-d-1 and 3e-d-2.** New pending: #24 local cache plain on rooted phones, #25 screenshot blocking (whole app, once), #26 release
  signing key (steps in DEV_SETUP; `.gitignore` now ignores `*.jks`, `*.keystore`, `keystore.properties`).
- Owner made the release signing key (outside the project, in his keys folder). Said "go" for 3e-d-1.
- **3e-d-1 built** (details: PHASE3_PLAN §15.5 "3e-d-1 built"): native `SweetIntegrityPlugin.java`, `integrity.ts` + `integrityRules.ts`
  (+6 tests), `protective.ts`, hourly keys saved as `time`, 10 s key caches with wipe timers, 30 s send-chain wipe, native pause wipes
  keys, warning screen + "Rooted device" switch. No server change. 145 tests pass; type check only shows the old #5. APK built.
  Not tested yet (TESTING.md 3e-d-1); unactivated part → #18.
- **3e-d-1 tested ✅ (owner, 2026-11-26):** Redmi shows nothing (real check clean); fake finding, warning, "Remind me next time", switch on/off,
  the warning's button, "something new" (su,hooking), clean phone forgets the switch, sends after the 30 s chain wipe, screen off/on.
  Left for later: the hourly `time` key check in the dashboard → OPEN_PROBLEMS #27. Next: 3e-d-2.
- **3e-d-2 built** (owner: "start 3e-d-2"): `sweet-id/attestation.ts` (own DER/X.509 reader, chain check against Google's 2 pinned root keys,
  key description: challenge, bootloader, boot state, package + signing digest, security level; red/yellow/green; +10 tests with an
  OpenSSL-made fake chain), `sweet-id` actions `attest-challenge` / `attest-verify` (single-use pass, nothing stored; Google's revoked list
  fetched on demand, 6 h in memory), `candy-key-replace` and `recover-start` need a pass from a phone; Java `SweetIntegrityPlugin.attest`;
  app `attest.ts` + `PhoneTrust.tsx` (block: new Candy Key, recovery, password-with-Candy-Key; warn: activation, approving a device or a
  password change, password change by approval). `build.gradle` signs with the release key when `android/keystore.properties` exists.
  No migration. 155 tests pass. Not deployed / tested yet.
- Signing switch: `android/keystore.properties` made by the owner; deny rules in the owner's `~/.claude/settings.json` block every Claude
  session from the key files / keys folder (memory `never-read-secrets`). APK now signed "CN=Sweet", SHA-256
  `50f00c401045eb832b639ce063ff67658a74f1e25c77c043bc691a8b4f075f3c` (→ secret `SWEET_APP_CERT_SHA256`). Redmi: uninstalled + installed
  (owner confirmed). Found: a PC can't approve a new sign-in (needs a phone fingerprint), so the Redmi couldn't re-join from the PC.
- Owner chose a full test-data wipe (doesn't know which Candy Key belongs to which test account). `supabase/scripts/wipe_test_data.sql`
  updated for Phase 3 (dropped `message_reactions` removed; added `chat_key_bundles`, `chat_receipts`, `chat_reactions`, `chat_key_copies`,
  `chat_key_epochs`, `e2e_device_keys`).

**Summary of session 7 (2026-11-24 → 26):** 3e-d planned (layers 1 + 2, no Play Integrity, split). **3e-d-1 ✅** (own checks, warning, "Rooted device"
switch, protective mode; hourly-key dashboard check → #27). **3e-d-2 built** (hardware attestation, real Redmi chain verified green, 156 tests).
Release signing key wired + in use; Claude blocked from secrets by deny rules. Wipe script updated for Phase 3. **Resume: PROGRESS "Where we
stopped" a–d** (wipe → deploy + secret → new account on the Redmi → TESTING 3e-d-2). New pending: #24, #25, #26, #27.

## Session 8: 2026-11-27
- Owner wiped test data, made a fresh account, deployed `sweet-id`; secrets `SWEET_APP_CERT_SHA256` + test `SWEET_ATTEST_TEST_RED` set.
- 3e-d-2 test Part 1 (normal phone) ✅: "Checking this phone's security chip…" then normal (new Candy Key, password-with-Candy-Key).
- Part 2 (fake 🔴) FAILED: not blocked. Cause (probed inside the app): `attest-verify` crashed (500). The Redmi chain has a P-384 key signing
  with SHA-256, which the server's WebCrypto (Deno) refuses, and `signedBy` returned the verify promise without `await`, so the refusal
  escaped as a crash. Second bug: a failed check let BLOCK screens continue. Fixes: EC signatures via `@noble/curves` (deno.json maps it
  to npm:@noble/curves@2.4.0; same version in node_modules for tests), `return await` for RSA; PhoneTrust: a failed check now stops block
  screens ("Couldn't check this phone", try again online). 156 tests pass. App updated on the Redmi (same key, no data lost).
  Needs: redeploy `sweet-id`, then Part 2 again.
- deno.json fixed (exact mapping `@noble/curves/nist.js` → `npm:@noble/curves@2.4.0/nist.js`; a folder-style npm mapping can't bundle).
  Redeployed. **3e-d-2 ✅**: Part 2 (fake 🔴) blocks new Candy Key + password-with-Candy-Key, warns on password-by-approval; test switch
  removed, normal again. Recovery block test → OPEN_PROBLEMS #28 (owner).
