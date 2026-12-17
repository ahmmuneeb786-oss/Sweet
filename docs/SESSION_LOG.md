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
- 3e-e answers: 1a (new Candy Key), 2a (other devices signed out + removed; re-join approved from the resetting phone), 3a (reset offered in
  alerts), Q4 yes (current password too). Owner's worry (thief + Candy Key) answered: Candy Key alone = loud 24-hour recovery that every
  device can cancel; the 3a reset button cancels it at once.
- Owner committed the project himself. **3e-e-1 built** (server + key core, no screens yet): migration 13 `20261127120000_e2e_key_reset.sql`
  (generation columns, `e2e_identity_history`, device-key generation trigger, `e2e_public_keys` + history, `sweet_keys_reset()` all-or-nothing);
  `sweet-id` actions `keys-reset-info` / `keys-reset` (phone session, chip pass, password, fingerprint over the exact new keys, PIN, 72 h);
  `identityGen.ts` (+4 tests: v2 secrets, vouch chain, fake old key refused); accountKeys v2 + `createResetKeys` + pending-ARK safety net;
  keyring: old generations for copies/bundles, device certs per generation; `epochNeeded` reason `reset` (+tests); `keyReset.ts`
  (`resetMyKeys`, `finishInterruptedReset` on every open). 160 tests pass.
- **3e-e-2 built**: `ResetKeysFlow.tsx` (explain → devices that will be signed out → chip check (🔴 blocked) → password → new Candy Key
  words + retype → PIN → fingerprint → done; wrong password keeps the same words; error texts say "Nothing was changed"), "Reset my keys"
  row in `SecuritySection.tsx` (last reset + "again in …" from `keys-reset-info`, saved offline; greyed out on PC / during the 72 h),
  "Reset my keys (recommended)" in the recovery alert (owner 3a). No "device removed" notice exists to put it in (a removed device is
  signed out). 160 tests pass. Not tested yet (TESTING.md 3e-e).
- 3e-e first test: (1) the new-Candy-Key page was cut off at the top on the phone (full-screen flows used flex items-center inside a
  scrolling box) → fixed in 5 screens (ActivationFlow, NewCandyKeyFlow, NewDeviceWaiting, RecoveryWaiting, ResetKeysFlow) with `my-auto`;
  (2) reset failed "Something went wrong" BEFORE reaching the server (nothing changed): the pending-ARK secure-store name was 48 chars,
  the store allows 40 → renamed `arkp-<user id without dashes>` (37). The flow now logs the real error code to the console.
- Phone's internet failing (ERR_NAME_NOT_RESOLVED, realtime TIMED_OUT) made Saved Messages sit on "Sending" until it came back: not a
  reset bug (live console capture over USB). First reset ✅ on the Redmi; the fresh account had no messages, so the old-messages check needs
  a second reset (`last_key_reset` cleared by hand in the SQL Editor). Supabase then turned "unhealthy" (likely Disk IO budget, #22).
  Asked the owner whether to fix #22 now.

**Summary of session 8 (2026-11-27):** 3e-d-2 ✅ after 2 fixes (Deno EC signatures → @noble/curves; a failed check now stops block screens).
3e-e built (migration 13, `keys-reset`, generations + vouch chain, pending-ARK safety net, Reset screen, 3a button); first reset ✅ after
2 fixes (secure-store name length; cut-off full-screen layouts in 5 screens). **Resume: PROGRESS "Where we stopped (session 8)".**

## Session 9: 2026-11-27
- Owner has no phone right now (PC only), so nothing can be tested (a PC can't sign in without a phone approving it). Owner: 3e-e is
  built → move on; its second-reset test went to OPEN_PROBLEMS **#29**. PROGRESS updated (3e = built, tests pending).
- 3f plan written for the owner (column clean-up findings: `profiles.push_subscription` and `chats.last_message` unused;
  `chats.theme` only read in 2 leftover places (replaced by `shared_theme`); `profiles.is_online` still written on every open/close
  but the green dot comes from realtime presence; `messages.content` / `reply_to_id` / `file_name` still needed by unactivated
  accounts; `media_url` stays until Phase 4). Waiting for answers + "go".
- Owner's 3f answers: drop the unused columns (but don't disturb the heartbeat); #22, #14, #15 stay pending. **3f built:**
  `is_online` removed from AuthContext (now `touchLastSeen`, saves only `last_seen`), ChatWindow, CreateChat, FriendList, types and the
  `sweet-id` sign-up; `chats.theme` removed from ChatList, ChatWindow (incl. Saved Messages), CreateChat, FriendList (no longer written
  on chat create), LockedChatsPanel, local DB type and types (it was in ~6 files, not the 2 reads first mentioned). Old migration 3's
  official-account insert no longer names `is_online`. **Migration 14** `20261127130000_drop_unused_columns.sql` (also drops the old
  push_subscription trigger). Heartbeat + presence untouched. 160 tests pass, build OK, typecheck only the old #5 error.
  Not deployed: order = deploy `sweet-id` → install app on the phone → paste migration 14 → TESTING "3f". Pending tests #30 (3c-d) and
  #31 (3e-b) added. **Phase 3: building closed, NOT finished (tests + open problems remain on the pending list). Next: Phase 4 (plan + "go").**
- Owner: migration 14 + the 3f test → pending (**#32**). Owner's rule from now on: **whatever can't be tested on the PC goes on the
  pending list**. Correction: the owner's account IS still logged in on the PC (so PC-only tests are possible; don't log it out).
- Owner: never write Phase 3 as done while tests/open problems remain → PROGRESS, PHASE3_PLAN, SESSION_LOG and memory now say
  "building closed, NOT finished". **Phase 4 plan written** (`docs/encryption/PHASE4_PLAN.md`: today's media flow, per-file keys +
  64 KB pieces, `<chat id>/<random>` storage rule, steps 4a–4f, questions Q4-1…Q4-7). Found: received videos have no player in
  Message.tsx; "Delete for everyone" never deletes the stored file. Waiting for answers + "go".
- Owner: Phase 4 starts with fixing media messages (location has no proper map; the app turns a link into a map) and removing every
  third party that gets user data. Whole code searched → PHASE4_PLAN **Part A**: third-party table T1–T8 (Yandex maps, OSM tiles, Google
  Maps link, Giphy search + pictures, any-website GIF links = IP-tracking trick, Google call servers, bolt.new picture), mistakes M1–M11
  (location sent as text; any text with "maps" becomes a map card; "Open in Maps" opens any link in the message; silent London
  fallback; Giphy key inside the app; no video player; files never deleted; unpinned server libraries), solutions + questions Q4-A1…A4.
  #12 moved into Phase 4 Part A. Waiting for answers + "go".
- Owner's Part A answers: Q4-A1 = a (built-in map; costs written in PHASE4_PLAN 0.5), Q4-A2 = Sweet's own full-screen map
  (+ Android "Open in another map app", user's choice), Q4-A3 = a (GIF proxy) + own packs → pending #33, Q4-A4 = b (remove Google
  call servers) + own call server → pending #34. Waiting for "go" on Part A.
- Owner: "go" on Part A. **A1 built** (location messages + Sweet's built-in map): Natural Earth 5.1.2 (public domain) packed by
  `scripts/build-map-data.mjs` into `public/map` (6.5 MB, ~2.5 MB compressed; 467 squares, biggest 135 KB); drawing in a background
  worker (OffscreenCanvas) with a main-thread fallback for the full map only; card pictures drawn once and kept (Cache Storage);
  colours from the chat's theme; Leaflet kept (react-leaflet removed), OpenStreetMap tiles gone. Real `location` type, content = geo URI
  inside the lock (no server change); old Google-link messages shown read-only on an exact match only. Fixed: any text with "maps"
  became a map card / wasn't editable / was labelled "📍 Location"; "Open in Maps" opened any link; silent London; Yandex picture.
  New picker (GPS reasons, no default place), full-screen viewer (copy, how far, Android "open in another map app"). Service worker
  keeps used map files (`sweet-map-v1`). +5 tests (165 pass), build OK. Visual check with a temporary harness (deleted): cards and
  map at zoom 5 and 10 look right; fixed overlapping city names, heart covering the name, busy region lines.
  PC test → TESTING "Phase 4 Part A, A1"; phone part → pending #35.
- Owner looked at A1 on the PC: (1) the location card didn't fit its bubble (pink strip right/bottom, corners didn't match): the card
  used `w-full` + negative margins, so it shifted left without growing; fixed to a fixed 260 px width, margins matching the bubble's
  padding (px-4 py-2.5), corners 31 px (bubble 32 px minus border). Checked in a copy of the real bubble (own + theirs). (2) Owner finds
  the built-in map too plain (district cities only, no streets/cafés). Options given (own map server / downloadable country map /
  both / keep); owner: **keep it like this for now** (street maps later).

## Session 10: 2026-11-28
- Owner has the phone again (Redmi 13C, adb id 75EQMVFU5L7LINYT). New app built + installed (A1, 3e-e/3f code, bubble fix). Map files load
  inside the app (a square in 13 ms), OffscreenCanvas + Worker + geolocation available.
- Owner: the app never asked for location. Cause (old bug): `PermissionManager.checkPermission('location')` queried **camera**, and
  `requestPermission('location')` returned false without asking. Fixed (query `geolocation`; asking = requesting the position). `gps.ts`
  no longer double-asks. Note: Sweet already had Android location permission (granted earlier); Xiaomi blocks `pm revoke` over adb, so
  the owner removed it by hand to see the first-time prompt → prompt ✅.
- "Open in another map app" opened Google Maps directly: correct (only one map app installed; Android only shows a list with 2+).
  Renamed "Open in my map app" + honest wording.
- Owner: "couldn't find my location". Probed in the app: the phone's **Location switch was off** (`cmd location is-location-enabled` =
  false; every request timed out after 20 s). Added native `SweetLocationPlugin` (`isEnabled`, `openSettings`; reads no position) +
  `src/lib/native/location.ts`: picker says "Your phone's Location is turned off" with a **Turn on Location** button and retries by
  itself when Sweet comes back; "How far is it?" shows the same button. Verified in the app: plugin reports `enabled: false`.
- Owner: location works on the phone → **A1 ✅** (2026-11-28). #35 closed.
- Owner deployed `sweet-id` + pasted **migration 14** (2026-11-28). 3f checks: **first message in a new chat stayed "Saved"**, chat list
  said "No messages yet", the friend never got it; the 2nd message worked. Owner: online dot works "but has deep bugs inside"; doesn't
  want to keep testing a broken app.
- Cause (old, not from the column drop): Friends list opened the chat FIRST and made the chat + its members on the server in the
  background afterwards (2 separate writes, members' error ignored). A first message sent in that gap failed (the app parks any failed
  send as "Saved"; the outbox only retries on restart, #14). Worse, hidden: the "who's in this chat" answer was remembered 60 s, so a
  list fetched mid-creation ("only me") could make a chat key the friend can never open.
  Fixes: `src/lib/directChat.ts` `ensureDirectChat` (chat + both members, idempotent, repairs half-made chats, errors checked); Friends
  list makes the chat BEFORE opening (spinner on the button, clear error if it can't); New chat screen + ChatWindow (opening a chat the
  server can't find = repair, not give up) use it too; `messages.ts`: an incomplete member list is never remembered, and no chat key is
  made unless all members are there (send fails cleanly instead). 165 tests pass.

**Summary of session 10 (2026-11-28):** phone back. App installed 3×; `sweet-id` redeployed + migration 14 pasted. **Phase 4 A1 ✅**
(after fixes: location permission helper checked the camera, Location-switch-off message + "Turn on Location" (native plugin), card fits
the bubble). 3f checks found the **new-chat first-message bug** (chat opened before it existed on the server; hidden risk of a chat key
the friend can't open) → fixed with `ensureDirectChat` + member guards. Newest APK built, NOT installed. Owner tired of finding
breakage → verify myself first. **Resume: PROGRESS "Where we stopped (end of session 10)".** New pending: #36 (online dot review).

**Session 11 (2026-12-05):** installed the newest app on the Redmi (adb OK). **Phase 4 A2 built (privacy part only, owner's call):** new function `supabase/functions/sweet-gif` (search / trending / fetch; sign-in checked, Giphy key as secret `GIPHY_API_KEY`, https + public-address-only fetch with size/type/time limits, per-user rate limit, search words never stored); app side `src/lib/gifProxy.ts`, `src/components/GifImg.tsx`; `SweetKeyboard.tsx` + `App.tsx` no longer contain the Giphy key or call Giphy. Other GIF problems → pending #37. `tsc` clean; not deployed/tested yet (owner makes the new key).
**Session 11, later:** owner pasted Giphy's API rules (no caching, rehosting, proxying, URL changes). Result: A2 proxy + Telegram-style copies are not allowed with Giphy; recorded in PHASE4_PLAN 0.5b/0.5c, OPEN_PROBLEMS #37, TESTING. Device picture cache removed. Waiting for the owner: A (own packs / other source) / B (Giphy direct + disclose) / C (no GIFs for now).
**Session 11, end:** owner chose **C**: Giphy + GIFs removed (privacy never compromised). Deleted sweet-gif/gifProxy/GifImg; removed GIF UI from SweetKeyboard, App, ChatWindow, Desktop/MobileDashboard; Message.tsx shows a placeholder for old GIF messages (never loaded); saved-GIF local storage deleted on start. New rule in PROGRESS Working rules. Found: the earlier "tsc clean" was empty (`tsc -p .` checks nothing); the real check is `npm run typecheck` / `-p tsconfig.app.json` (now clean except an old unused `isOnline` in FriendList.tsx:88). 165 tests pass. New APK not built yet.
**Session 11, A3 ✅:** server libraries pinned: `supabase-js@2.57.4` (same as the app's) in `sweet-id` + `send-sweet-push` (`web-push@3.6.6`, `std@0.168.0`, `@noble/curves@2.4.0` were already exact); `index.html`: bolt.new og/twitter picture removed, Sweet title + description added, card type `summary` (picture later = #38). Functions need one redeploy to use the pinned version.
**Session 11, Part B planning:** owner answered Q4-1 yes, Q4-3 yes (3 separate events), Q4-4 yes, Q4-5 a, Q4-6 yes, Q4-7 yes; Q4-2 (size hiding) open until the owner chooses a/b/c. PHASE4_PLAN section 4 has the answers + where file size is used. 4a waits for Q4-2 (padding is part of the format).
**Session 11, Part B 4a ✅:** owner chose Q4-2 = b (Padmé) then "go". Built `src/lib/crypto/padme.ts`, `media.ts` (lockFile / unlockFile / newFileKey; 64 KiB pieces, XChaCha20-Poly1305, piece number + last mark + chat + file id in the checked data, `[u64 length][file][zero padding]` padded to a Padmé class, yields to the screen every N pieces), new error code `MEDIA_CORRUPT`, exports in `crypto/index.ts`, FORMATS "Media v1", `media.test.ts` (40 tests) + frozen sample `media-fixtures.ts`. 205 tests pass. `npm run typecheck`: only the old unused `isOnline` in FriendList.tsx:88 remains. Next: 4b (photos; needs a plan + go).

**Session 11, Part B 4b 🧪:** owner answered Q4B-1/2/3 (yes, yes, 44 MB real). Built: migration 15 (private bucket `locked-media` + storage rules + unactivated accounts can't send media/locations, redefines `e2e_message_rules`); payload field `m` (`MediaRef`, validated on both sides, other-chat paths dropped); `lockedSrc.ts` (local id `https://locked.sweet.invalid/<chat>/<file>` + key registry); `mediaFiles.ts` (preview, lock + upload, download + open, 44 MB limit, perf-level yielding); `mediaCache.ts` (locked photos: download once, open, save unlocked copy, never a web request); `signedMedia.ts` (locked id can't be resolved/opened); `ChatImage.tsx` (blurred preview at Full level, "unavailable" on failure); `ImageViewerModal` (download from the local copy); `ChatWindow.tsx` (lock + upload on send, id/key made at queue time, unactivated media blocked with explanation, old `uploadImage` removed); `useOfflineSync.ts` (outbox locks + uploads); `db.ts` (`media_ref`). New tests: codec +5, messages +3, mediaFiles 15, mediaCache.locked 5; 228 total pass; typecheck only has the old `isOnline` warning; `vite build` OK. NOT pasted: migration 15. Next: owner pastes migration 15, then PC test (TESTING "4b"), then 4c.
**Session 11, 4b bug (found by the owner 2026-12-05):** first real photo to another person stayed "Saved". Cause: the locked-photo reference check allowed a chat id of at most 64 characters, but a direct chat's id is two user ids joined = **73 characters**, so `encodePayload` threw `Bad media reference` AFTER the upload and the message went to the outbox. My tests used short ids (`chat-1`), so they missed it. Fix: limit 128 (`codec.ts`), tests now use a real 73-character chat id (codec, mediaFiles, mediaCache), plus a test that a 129-character id is refused. **Lesson: tests for anything that carries an id must use REAL-length ids.** 234 tests pass. The stuck photo: reopen the chat and tap it / restart the app; the outbox locks the same file again (no duplicate).

**Session 11, Part B 4c 🧪:** owner said "do next step until i am testing 4b" → built 4c (no new questions). One send route for photo / voice / document (`lockKind`, `makeMediaRef`), `MediaRef.duration` (`m.d`), mime up to 127 characters and cleaned of parameters (`normalizeMime`; a recorder type "audio/webm;codecs=opus" and Word's 65-character type would both have failed the real flow), `safeDownloadName`, voice play + waveform from the opened file (memory only), documents saved under their real name, size limit explained at pick time, outbox generalised (only photos go into the photo cache). Applying the new rule (real-shaped data): tests use the 73-character chat id, real Word/PDF/recorder types, a real-length path. +18 tests (246 total pass), typecheck only the old `isOnline` warning, `vite build` OK. A full test run failed once (not reproducible in 5 reruns): the likely cause was my timer-tick test of "hands control back to the screen" finishing before the first tick; rewritten with a 40-piece job. Not verified: real server (migration 15 already pasted), second person, phone speed.
**Session 11, Part B 4d 🧪 (written when the Node drive E: dropped out):** owner said "go" (whole-file download, 44 MB, recorder format kept, "a proper video player", zip idea answered no = #42). Built: `streamLockedFile` + `downloadAndUnlock(onProgress, signal)`; `readVideoInfo` (length incl. the recorded-webm "infinite" fix, size, preview frame) + shared `smallPreviewFrom`; `lockKind` 'video' in ChatWindow with video info read at pick/record time; ALL plain upload branches removed from ChatWindow and the outbox (`ensureMediaRef`); `videoPlayer.ts` (+19 tests) and 8 streaming-download tests; `components/video/` (`useLockedVideo`, `VideoSurface` with seek bar / time / mute + volume / speed / double-tap skip / PiP / full-screen / keyboard / auto-hiding controls / performance levels, `VideoViewer`, `VideoBubble` with preview, "Downloading 45%" + cancel, retry); `Message.tsx` shows video bubbles (also old plain videos). Verified: unit tests for the pieces (videoPlayer 19 + mediaFiles 30 passed before the last wiring) and `npm run typecheck` clean (only the old `isOnline`). NOT verified: the full test run + `vite build` after the last edits, the player in a real browser, a second person, the Redmi. See #43, #44.
**Session 11, 4d verified:** the Node drive E: came back. `npm run typecheck` (only the old `isOnline`), 273 tests, `vite build` all OK. Built a temporary test page (records a real webm in Chrome, renders the player) and drove it in headless Chrome over the DevTools protocol: 40/40 checks passed (list in TESTING 4d note). First run showed 26/34 only because the test page lacked the app's CSS (a test-setup bug, not a player bug); with the real stylesheet everything passed. Temporary page + dev server removed. Not verified: real download from storage, second person, real touch, PiP, the Redmi.

**Summary of session 11 (2026-12-05):** installed the newest app on the Redmi. A2 GIFs: built a proxy, then Giphy's own rules (no proxy/caching/rehosting) + privacy policy made Giphy impossible → owner chose C: Giphy and GIFs removed (privacy never compromised, rule written). A3 done. Part B: 4a file lock (Media v1 + Padmé size classes), 4b photos (migration 15 pasted; real-world bug: 73-character chat ids), 4c voice + documents, 4d videos + a proper player (verified in headless Chrome); every plain upload path removed. New rule: tests must use real-shaped data. Pending added: #37-#45 (GIF leftovers, link preview, slow sending #40, offline saved copies #45). Resume: PROGRESS "Where we stopped (end of session 11)".

## Session 12: 2026-12-06
- Read the docs, built + installed the app on the Redmi (twice; the USB link dropped each time and needed a replug).
- **4e (real delete of stored files) POSTPONED** by the owner → OPEN_PROBLEMS #46; Clear chat (#15) is a button fix, not encryption.
- **4f audited + code part done:** nothing writes/selects the server `media_url` any more (relockOld, messageFields, ChatWindow/outbox inserts, type). Migration 16 is only a DRAFT (`docs/encryption/PHASE4F_DRAFT_migration16.sql`); the owner's two counts, the wipe (ASK first) and the migration are still to do. PHASE4_PLAN section 7.
- **Owner's 4b-4d test answers handled:** gallery picker now accepts videos; second full-screen button removed; new pending #47 (documents can't open in the phone app, owner decides), #48 (video note recorder upgrade, details needed), #49 (big-file + network checks not possible).
- **#36 online dot reviewed (read-only):** findings in OPEN_PROBLEMS #36; owner put it back to PENDING. Privacy questions for the owner: global presence room, visit-tracking analytics, no hide-online setting.
- **#40 sending slow SOLVED (owner confirmed "it worked"):** (1) the "sending" indicator now turns to sent when the insert is accepted instead of waiting for the realtime echo + re-download; (2) `warmUpSending()` prepares keys while typing so the first message after a pause is fast (read-only, 6 new tests; 279 tests pass). A timing switch `sweet.dev.sendTiming` is still in `messages.ts` (remove when the owner is done).
- Not verified: the phone running the new build (installed at the end; owner to test), second person, Redmi speed.

## Session 13: 2026-12-16 (sign-up / login for mobile web)
- Read all of `docs/signup/` and the real code behind it (the earlier plan came from a browser Claude that could not see the files). Found: phone browsers count as "computers" (no fingerprint, cannot activate), so web sign-ups dead-end; iPhone can never activate without option D.
- **Step 1 built (login dead end, OPEN_PROBLEMS #52):** unactivated accounts are always password-only, even with a leftover phone row (`phoneRequiredForLogin` in `logic.ts`, used by `login-finish`); `register-phone` clears an unactivated account's old phone rows. 5 new tests (27 pass in `logic.test.ts`). Stale message in `Auth.tsx` ("recovery arrives in the next update") fixed. **Not deployed, not tested on a phone**: owner deploys `sweet-id`, then TESTING items 6-7.
- New reference: `docs/signup/LOGIN_SYSTEM.md` (whole login system in plain words; read it instead of the code).
- Agreed order of the rest: step 2 "finish in the app" screen + sign-up note (options 1+2) -> step 3 option D with the #51 fix and a "no master key" guard -> step 4 session limits. None started; each needs the owner's go.
- **Activation reminder popup redesigned (owner's request):** sectioned layout with a "days left" pill (red at 2 days or less), an "Until you activate" list (friends, messages, no media, devices, time limit), an "After you activate" list, then Activate now / Later. Numbers come from the real constants (`ACTIVATION_DAYS`, `MAX_PHONES`, `MAX_COMPUTERS`, `UNACTIVATED_MAX_CHARS`). "Takes about a minute" now shows only inside the Android app (it is false in a browser). **The "1 website session and 1 app session" line states the owner's rule, but the limit is NOT enforced yet (TASK_UNACTIVATED_SESSIONS); build that task or reword the line.** Typecheck: only the old `isOnline` error. Not looked at on a screen yet.
- **Session limit built (owner chose "replace"):** migration `20261216120000_sweet_unactivated_sessions.sql` (table + `sweet_unactivated_claim`), `claimUnactivatedSlot` in `sweet-id` (`signup`, `login-finish`), rows deleted in `activate`, client sends `platform`. `sessionPlatform` in `logic.ts` + 2 tests. **Owner: paste the migration, THEN deploy `sweet-id`.** Not run against a real database.
- **"Finish in the app" screen built (options 1 + 2, owner chose "note only" for iPhone; later the Log out button was REMOVED at the owner's request, the "N days left" line moved above the action button and Not now got its own divided block):** `activationHint.ts` (pure, 6 tests), shared `AndroidDownload.tsx` (button + copy address, Settings card now uses it), `FinishInApp.tsx` wired into `ActivationFlow`, popup button says "How to activate" outside the app, sign-up note in `Auth.tsx`. Typecheck: only the old `isOnline` error; all 330 tests pass. **Not looked at on a screen yet** (full / reduced / minimal, Android / iPhone / desktop user agents).
- **Owner decision:** iPhone users will be looked at when the iPhone app is built; only the honest messages stay for now. Option D is on hold pending the owner's word.
- **Download button work:** built a fresh signed release APK (1.0 / code 1, 11.7 MB) from the current code, dry-run clean. Not installed or published: owner steps are in `docs/app-download/PROGRESS.md` "Where we stopped (2026-12-16)".
- **APK 1.0 published (owner, with the new `sb_secret_` key; the legacy service_role key is disabled on this project).** Verified from outside: `latest.json` 200, APK size and SHA-256 match. Website not deployed, phone test pending (tomorrow).
