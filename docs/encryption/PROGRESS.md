# Encryption + Sweet ID: progress

Last updated: 2026-11-28 (end of session 10: phone back; migration 14 pasted; Phase 4 A1 ✅; new-chat first-message bug fixed, app built not installed; next: online-dot review (#36) or A2).

## How to read these files (so nothing gets misunderstood)
- **This file is the source of truth.** If any other file disagrees with it, this file wins.
- After this file, the next most important is **"Decisions that are easy to misunderstand"** below. Those decisions are final unless the owner changes them.
- The plan files (PHASE0_DESIGN, PHASE2_PLAN, PHASE3_PLAN) keep their **history**: early drafts, questions, and the owner's
  answers written after `----`. Older sections are sometimes replaced by later ones. PHASE3_PLAN starts with a list of which sections are out of date.
- **Never decide something on the owner's behalf.** If something isn't written down here or in a plan's "answers"
  section, ask. Session 4 (2026-11-21) wrote a "decision" the owner never made (unactivated accounts); it had to be reverted.
- Text after `----` in the plan files is the **owner's own words**.

**Related files**
- [PHASE0_DESIGN.md](PHASE0_DESIGN.md): the whole design, threat model, costs, and the **owner's decisions log** at the top.
- [PHASE2_PLAN.md](PHASE2_PLAN.md): Sweet ID plan. **Section 12 lists all confirmed answers.**
- [PHASE3_PLAN.md](PHASE3_PLAN.md): encrypted messages plan (history + answers; starts with a list of out-of-date sections).
- [FORMATS.md](FORMATS.md): every byte format and key "place". These must never change; upgrades add a version.
- [../OPEN_PROBLEMS.md](../OPEN_PROBLEMS.md): the pending list (bugs and things skipped for later).
- [../TESTING.md](../TESTING.md): how to test everything (results noted per step).
- [../DEV_SETUP.md](../DEV_SETUP.md): build, install and deploy commands + code-editing lessons.
- [../SESSION_LOG.md](../SESSION_LOG.md): what happened in each work session.

## Working rules (from the owner)
- **"Tests pass" is not "it works" (owner, 2026-12-05).** A previous session and this one both handed over green tests that were broken in real use. Tests must use REAL-SHAPED data: real ids (a direct chat id is 73 characters: two user ids joined), real sizes, real message flows (new chat, offline, two devices), and anything that carries an id, a length or a format needs a test at the real length AND at the limit + 1. Before saying "done": trace the whole real flow (create, send, receive, reopen, offline), check limits and formats against what the app really produces, and test it in the real app myself where I can (PC). Say plainly what was NOT verified.
- Plan first, explain, wait for "go". Ask whenever unsure. Nothing gets built outside the owner's knowledge.
- Privacy is the app's core promise. Never compromise it. **"Everything has to be encrypted; we can't skip anything and
  then claim at launch that everything is encrypted"** (owner, 2026-11-21).
- **PRIVACY IS NEVER COMPROMISED. Never, ever (owner, 2026-12-05).** No feature, deadline, convenience or "temporary exception" may weaken it. If a feature can't be built privately (e.g. GIFs through Giphy), it is **switched off** and the owner **finds another way** to build it properly later. Never offer "ship it with a disclosure" as the answer; offer a private route or removal.
- **No third party in the app's system** (no Google Play Integrity, etc.).
- Small details matter: say why a button is disabled, use red/green fields and clear errors, add convenient buttons.
- Every new screen follows the performance levels (full/reduced/minimal). Low-end phones must never freeze.
- No background polling without asking. Prefer realtime.
- **Offline first (owner, 2026-11-22):** everything the app reads from the database is ALSO stored on the device (localDB / localStorage), and the app shows the stored copy FIRST, then refreshes from the server. Nothing may stay on "Checking…" offline.
- **Unactivated-account tests** of every step go into OPEN_PROBLEMS #18 (owner has no unactivated account right now).
- Stubborn or "not today" problems go in OPEN_PROBLEMS.md (the pending list), then work moves on.
- **Ask again right before wiping any data.**
- Sweet's hand-made look must not be "fixed" to fit rules.
- **Drop a database column once nothing uses it** (check everywhere first). See "Columns to drop" below.
- Keep these docs current at the end of every step.

## Phase status
| Phase | What | Status |
|---|---|---|
| 0 | Design + decisions | ✅ done (PHASE0_DESIGN.md) |
| 0.5 | Real app: Capacitor Android, Tauri desktop scaffold, Electron removed | ✅ done. Known bug: native bar colours (OPEN_PROBLEMS #4) |
| 1 | Crypto core `src/lib/crypto/` | ✅ done, tested |
| 2a–2f | Sweet ID (username-only accounts, fingerprint chip keys, Candy Key, Candy Match, recovery, PIN, switch-over) | ✅ all done + tested by 2026-11-20 (details below) |
| **3** | **Encrypted messages** | 🧪 **NOT finished: building closed 2026-11-27 (3a–3f built), tests + open problems remain.** Remaining tests are on the pending list; migration 14 pasted 2026-11-28 (see "Where we stopped") |
| 4 | Part A: media messages done properly + no third party (location, GIFs, calls). Part B: encrypted media (photo/voice/file/video files + their links) | 🔨 Part B: **4a ✅ file lock; 4b 🧪 photos built 2026-12-05 (migration 15 + test pending)**, next 4c. Part A in progress (A1 ✅ tested 2026-11-28; A2 GIFs: Giphy REMOVED 2026-12-05 (owner: option C); own GIF system later = #33); Part B not started. Plan: PHASE4_PLAN.md |
| 5 | Encrypted profiles, usernames (blind index), personal data (themes, starred/pinned, vault, jars); random "Sweet Code" for discovery | ⏳ |
| 6 | Native push + notification features re-wired (phone decrypts the push itself) | ⏳ |
| 7 | Moving data: not needed (no real users; test data was wiped in 2f) | – |
| 8 | Privacy tab on top, then disappearing messages | ⏳ |

Phase 2 detail: 2a chip plugin + Argon2 worker ✅ · 2b `sweet-id` server ✅ · 2c login, activation, Candy Key ✅ ·
2d Candy Match, official Sweet chat, Devices tab ✅ (PC-logout bug #1) · 2e-1 recovery ✅ (Candy Key mode untested, #3) ·
2e-2 PIN, new Candy Key, change password, unactivated limits ✅ · 2f switch-over + wipe ✅ 2026-11-20.

## Phase 3 in detail
| Step | What | Status |
|---|---|---|
| 3a | Keys: device signing keys, chat keys ("epochs") + sealed copies, per-device chain, key pinning | ✅ built + tested 2026-11-20 |
| 3b | Encrypted messages (send, edit, read, outbox, chat list, push text) + unactivated rules | ✅ tested 2026-11-21. Pending tests: #10 (keys after background), #14 (offline resync) |
| 3c-a | Encrypted reactions: one locked row per person per chat | ✅ tested 2026-11-21 (offline part waits for #14) |
| 3c-b | Delete for everyone: real erase, errors shown, offline queue | ✅ tested 2026-11-21. **Clear chat button is broken → #15** |
| 3c-c | GIF link inside the lock | ✅ tested 2026-11-21 |
| 3c-d | Messages sent before activation get encrypted at activation | 🧪 built 2026-11-21, **not tested yet** (TESTING.md 3c-d) |
| 3d | Encrypted ticks: one locked "read up to here" marker per person per chat (`chat_receipts`); no "delivered" state; offline sends show "Saved"; unread badges counted on the phone; `delivery_status` + `status` dropped | ✅ tested 2026-11-22 (after 2 fixes: tick flash, official-chat badge). Pending tests #17 (two devices), #18 (unactivated) |
| **3e** | **Protection** (3e-a ✅ mostly, Refresh test → #21; 3e-b built, test pending, warning-bar test waits for 3e-e; 3e-c built, migration 12 pasted, test → #23; **3e-d-1 ✅ tested 2026-11-26 (hourly-key check → #27); 3e-d-2 ✅ tested 2026-11-27 (recovery block test → #28)**; 3e-e later, owner): Candy Check screen + key-change warnings; Refresh keys (1 h cooldown) and Reset my keys (72 h cooldown) buttons with "last used" times; rooted/modified phone handling (own checks only, protective mode); key archive packing; 🔒 "end-to-end encrypted" explanation screen | ⏳ (needs a plan + "go") |
| 3f | Finish Phase 3: phone tests → pending list (owner); unused columns removed from the code + migration 14 (`is_online`, `push_subscription`, `chats.theme`, `chats.last_message`); #22, #14, #15 stay pending (owner) | 🧪 built 2026-11-27, not tested; migration 14 + TESTING "3f" → pending #32 |
**Detailed plans for every remaining step (3d, 3e-a to 3e-e, 3f) with decided points, open questions (Q-…), files and tests: PHASE3_PLAN.md section 15.** Order: 3d → 3e-a → 3e-b → 3e-c → 3e-d → 3e-e → 3f.
Already done early (planned for 3e): keys are wiped from memory when the app goes to the background and on log out.
Not in Phase 3: **forwarding** (owner moved it to the pending list, #11).

## Decisions that are easy to misunderstand (final unless the owner changes them)
1. **Protocol (Q2) = option A, improved:** chat keys ("epochs") that change every **24 h** in an active chat (idle chats
   cost nothing), at once when members change, and on "Refresh keys". Inside an epoch every **sending device** has its
   own one-way **per-message chain** (each message has its own key; a stolen key can't go backwards). Old epoch keys are
   kept (sealed to the account) so **new devices can read history**.
2. **Who signs:** every message/reaction is signed by the **sending device's own signing key** (Ed25519), which the
   account identity key certifies once. NOT the identity key directly, NOT the chip key (the chip would ask for a
   fingerprint on every message). Removing a device revokes its key.
3. **Unactivated accounts:** NOT encrypted while unactivated (no keys yet). **At activation, everything they sent
   before gets encrypted** (3c-d). Limits: 50 characters per message, 10 messages per 24 h, 1 friend request ever,
   1 friend, no reactions, no calls, deleted after 7 days. Real (activated) users **can't message** them ("⏳ Waiting
   for X to activate"), so a real user's message is never plain text. Full detail: "Unactivated accounts" below.
4. **Reactions:** one locked row per person per chat. The server can't see **which message, which emoji, or how
   many** (owner: everything encrypted). It only sees "X changed their reactions in chat C at time T".
5. **Stays readable on purpose (for now):** the official Sweet chat (server-written security notices, no private
   content); `theme_change` notes and chat themes, starred/pinned flags (until Phase 5); `media_url` storage links of
   uploads (until Phase 4); who/when metadata (unavoidable for delivery).
6. **Push text** is "New candy 🍬" + sender name until Phase 6 (the server can't read messages).
7. **Local cache on the phone stays plain text** (owner's Q5). Keys are never stored in plain text.
8. **No third parties:** rooted-phone detection uses Sweet's own checks only (Google Play Integrity rejected).
   Map pictures (Yandex) and GIF search (Giphy) are still third parties → pending #12.
9. **Rooted/modified phones (P3-1 = choices 3+4):** Sweet explains what it found → asks the user to turn on the
   "Rooted device" setting → warning on every open until it's on. **Protective mode stays on** while rooted
   (fresh keys every hour, only in hours the user sends; keys wiped when the screen turns off).
10. **Cooldowns:** Refresh keys once per **1 hour** per chat; Reset my keys once per **72 hours**. Every reset button
    shows when it was last used.
11. **Key archive packing** (3e): each device packs its old sealed key copies (older than 7 days) into one bundle per
    chat to cut storage (~9 MB → ~1 MB per user per year).
12. **Forwarding** is pending (#11): it needs a whole forwarding system; the owner will do it later.
13. **Candy Check** code is made only from both people's PUBLIC keys through a one-way hash (can't reveal any key).
14. **Ticks (3d, owner 2026-11-22):** NO "delivered" state. One tick = reached the server, two ticks = the other person read it. A message sent **offline** shows a **"Saved" icon** (not a tick, not "waiting for internet") until it is sent. Read-receipt switch = Phase 8. Direct chats only. The server can see WHEN a marker changes (accepted, no random delay).

## Unactivated accounts (how they work)
A new account is **unactivated** until its owner activates it on a phone (fingerprint + 12-word Candy Key).
Unactivated accounts are treated as "trash" accounts: the limits below make them useless to scammers,
and a real person activates as soon as they read the reminder.

**Not encrypted while unactivated, encrypted at activation (owner's decision P3-2, 2026-11-20; built in 3c-d).** An
unactivated account has no keys yet, so what it sends is stored as plain text. **When it activates, everything it sent
before gets encrypted**: the newly activated phone re-locks those messages and the plain text on the server is
replaced. Honest limit: Supabase backups taken before activation may still hold the plain copy until they expire.
(Session 4 once wrote "stays plain text after activation": that was a misunderstanding, reverted in session 5.)

Limits (enforced by the database, explained in the app):
- **Deleted after 7 days** if not activated (daily job). "Activate your account" reminder on every app open.
- **10 messages per rolling 24 hours**, **50 characters per message** (counter in the chat; too long = explained, text kept).
- **One friend request ever** (accepted or not), **at most 1 friend**.
- **No reactions, no calls.**
- Activation happens on a **phone** only; computers are linked from a phone afterwards.
- Real (activated) users **can't message** an unactivated account: their chat shows "⏳ Waiting for X to activate their account."

Where: `20261118120000_sweet_id_limits_pin.sql` (messages/day, friends, 7-day delete), `20261120130000_e2e_messages.sql`
(50 chars, no reactions, plain text allowed), `20261121120000_e2e_reactions.sql` (no reactions), `src/lib/e2e/messages.ts`
(`chatE2eState`, `messageFields`), `src/lib/e2e/relockOld.ts` (encrypt at activation), `ChatWindow.tsx`, `Message.tsx`,
`ActivationReminder.tsx`.

## Columns to drop when unused (owner's rule, 2026-11-21)
Drop a column once no code uses it any more (check `src/`, `supabase/functions/`, all SQL functions/triggers/policies, realtime).
- `messages.media_url`: **still used** (photo/voice/file/video storage links until Phase 4; unactivated accounts' GIFs). Drop in Phase 4.
- `messages.content`, `reply_to_id`, `file_name`: still used by unactivated accounts' plain messages (and `content` by the official chat and theme notes).
- Already dropped: `message_reactions` (whole table, 3c-a); `messages.delivery_status`, `messages.status` (3d, in migration 11).
- Dropped in 3f (migration 14, 2026-11-27; code updated, migration pasted only after the phone has the new app): `profiles.is_online`, `profiles.push_subscription` (+ its old trigger), `chats.theme`, `chats.last_message`. `profiles.last_seen` stays (heartbeat).

## Server pieces (owner pastes SQL in the dashboard; deploys functions)
Migrations, in order (all safe to re-run; 1–10 pasted by 2026-11-21, 11 on 2026-11-22):
1. `20261117120000_sweet_id.sql`: accounts, devices, challenges, throttle, sign-up hook
2. `20261117130000_sweet_id_activation.sql`: Candy Key verifier, mode
3. `20261117140000_sweet_id_candy_match.sql`: pending logins, official account + chat guards, sessions
4. `20261117150000_sweet_id_recovery.sql`: recoveries, forgot password
5. `20261118120000_sweet_id_limits_pin.sql`: unactivated limits + 7-day delete, approvals
6. `20261118130000_switch_over.sql`: sign-up hook = Sweet ID only; old email functions/tables dropped
7. `20261120120000_e2e_keys.sql`: device signing keys, chat key epochs + sealed copies, key directory (3a)
8. `20261120130000_e2e_messages.sql`: encrypted message columns, plaintext refused (except official / theme notes / unactivated ≤ 50 chars), real erase on delete, no reactions for unactivated (3b)
9. `20261120140000_e2e_fix_device_policy.sql`: fix for "permission denied for table sweet_devices" (3b test)
10. `20261121120000_e2e_reactions.sql`: encrypted reactions (`chat_reactions`); old `message_reactions` dropped (3c-a)
11. `20261122120000_e2e_receipts.sql`: encrypted read markers (`chat_receipts`); `messages.delivery_status` + `messages.status` dropped; theme function + message guard updated (3d). **Deploy `sweet-id` BEFORE pasting it.** Deployed + pasted 2026-11-22.
12. `20261122130000_e2e_key_bundles.sql`: key archive bundles (`chat_key_bundles`), one per chat per pack (3e-c). Pasted 2026-11-22.
13. `20261127120000_e2e_key_reset.sql`: "Reset my keys" (3e-e): identity generations, `e2e_identity_history`, device-key generation,
    `e2e_public_keys` + history, `sweet_keys_reset()` (all or nothing). Paste it BEFORE deploying the `sweet-id` that has `keys-reset`.
15. `20261205120000_e2e_locked_media.sql` (4b, **NOT pasted yet**): private bucket `locked-media` + storage rules (activated members upload, members read, uploader deletes) + unactivated accounts can't send media/locations. Paste BEFORE using the app that sends locked photos.
14. `20261127130000_drop_unused_columns.sql`: 3f column clean-up (see "Columns to drop"). **Pasted 2026-11-28** (after `sweet-id` was redeployed and the phone had the new app).
3e-d-2 needed no migration (secrets `SWEET_APP_CERT_SHA256`, test-only `SWEET_ATTEST_TEST_RED`).
3c-b, 3c-c and 3c-d needed no server change.

Not a migration: `supabase/scripts/wipe_test_data.sql` (one-time wipe, used in 2f; ask before ever running it again).

Functions: `sweet-id` (all of Sweet ID) and `send-sweet-push` (notification wording; "New candy 🍬" for encrypted).
Secret: `SWEET_ID_PEPPER`. The owner keeps a private backup. **Never change it**, or every login breaks.

## Where the code lives
- `src/lib/crypto/`: crypto core (envelope, hybrid seal, signatures, Argon2 worker, ECDSA check)
- `src/lib/native/biometric.ts` + `android/.../SweetBiometricPlugin.java`: chip keys
- `src/lib/sweetId/`: `client.ts` (server), `accountKeys.ts` (key tree, ARK on device), `candyKey.ts` / `wordlist.ts`,
  `candyMatch.ts` (new-device approval), `recovery.ts`, `security.ts` (PIN, new Candy Key, password change),
  `device.ts` / `localWipe.ts` / `secureStore.ts` / `finishLogin.ts` / `official.ts`
- `src/components/sweetId/`: every Sweet ID screen and card
- `src/lib/map/` (Phase 4 A1): `geo.ts` (location format, tests), `render.ts` (drawing), `map.worker.ts` + `mapClient.ts` (background drawing, card pictures, colours from the theme), `sweetLayer.ts` (Leaflet layer), `gps.ts`; UI `components/map/` (`SweetMap`, `LocationCard`, `LocationViewer`) + `LocationPicker.tsx`; data `public/map/` built by `scripts/build-map-data.mjs` (Natural Earth, see FORMATS "Sweet map v1")
- `src/lib/e2e/` (Phase 3):
  - `keys.ts`: pure key rules (epochs + signed commits, per-device chain, device certificates, lifetimes, cooldowns)
  - `pins.ts`: key pinning (warn if a contact's keys change)
  - `keyring.ts`: device key registration, key directory, create/open chat keys, memory wipe (`wipeAllKeys`)
  - `codec.ts`: what's inside a locked message (`t`,`c`,`r`,`f`,`u`) + message signatures
  - `messages.ts`: lock on send / unlock on read. **Every `messages` read and write goes through it**
    (`messageFields`, `decryptMessages`, `chatE2eState`, `lockWithNextStep`, `stepKey`)
  - `reactionCodec.ts` + `reactions.ts`: encrypted reactions (one locked row per person per chat, version check, offline queue)
  - `relockOld.ts`: 3c-d, encrypt an account's pre-activation messages
  - `receiptCodec.ts` + `receipts.ts`: encrypted read markers / ticks (3d): local marker, 3 s write limit, offline queue, live
  - `protective.ts` (protective mode flag + timers, 3e-d-1; switched by `src/lib/native/integrity.ts` + `integrityRules.ts`,
    native `SweetIntegrityPlugin.java`; UI `RootedDeviceWarning.tsx` + the "Rooted device" row in `SecuritySection.tsx`)
  - `refresh.ts` (Refresh keys, 3e-a), `candyCheck.ts` + `contactSecurity.ts` (Candy Check + key-change warning, 3e-b), `keyBundle.ts` + `keyArchive.ts` (key archive packing, 3e-c)
- Wired into: `ChatWindow.tsx`, `ChatList.tsx`, `Message.tsx`, `ChatMenu.tsx`, `hooks/useMessageSync.ts`,
  `hooks/useOfflineSync.ts` (outbox: messages, reactions, deletes), `App.tsx` (wipe keys on background),
  `AuthContext.tsx` (wipe on log out; offline profile fallback), `ActivationReminder.tsx` (3c-d)
- `supabase/functions/sweet-id/` (`index.ts`, `logic.ts`, `logic.test.ts`), `supabase/functions/send-sweet-push/`
- Tests: `npm test` (273 pass on 2026-12-05).
- Removed in 2f: the 🧪 test panel (CryptoLab, `VITE_SWEET_DEVTOOLS`) and `UsernameSetup.tsx`.

## Next steps (in order)
**Where we stopped (end of session 11, 2026-12-05) — resume here:**
- **Phase 4 Part A done** (A1 map ✅, A2 GIFs: Giphy REMOVED, A3 ✅, A4 calls still to do). **Part B: 4a lock ✅, 4b photos 🧪, 4c voice + documents 🧪, 4d videos + the proper player 🧪** — all built, unit-tested (273 tests) and the player checked in headless Chrome (40 checks). Migration 15 is pasted. **NOT yet tested by the owner on a real chat:** 4b (a bug was found + fixed: 73-character chat ids), 4c, 4d. The checklists are in TESTING.md ("4b", "4c", "4d"). Nothing is installed on the phone yet (new APK needed; Redmi tests pending).
- **Next, in order:** (1) owner tests 4b → 4c → 4d on the PC and reports; I fix what breaks. (2) **4e** real delete of stored files: **POSTPONED 2026-12-06 (owner will correct the ChatWindow functions first) → OPEN_PROBLEMS #46** (Clear chat #15 is a separate button fix). (3) **4f** (AUDITED 2026-12-06, plan = PHASE4_PLAN section 7, migration draft = `PHASE4F_DRAFT_migration16.sql`, nothing built or pasted; waits for the owner's 4b-4d tests) drop `messages.media_url`, wipe the old plain files (ASK first), docs. (4) **#45 offline saved copies** for videos/voice/documents (owner wants it right after 4e/4f). (5) A4 calls. Then Phase 5.
- Also pending: **#40 sending is slow** (measure first), #36 online dot review, #38 link preview picture + redeploy `sweet-id`/`send-sweet-push` once, #18 unactivated tests (now includes 4b/4c/4d media buttons), Phase 3 phone tests (#29 first).
- Rules to keep: **privacy is never compromised** (switch a feature off instead), **"tests pass" is not "it works"** (real-shaped data, trace the real flow, say what was NOT verified), plan first and wait for "go", keep docs current.
- The PC's Node lives on drive **E:** (it disconnected once this session, see #44).

**Session 11 (2026-12-05):** newest app installed on the Redmi. **GIFs REMOVED (owner chose C):** Giphy's rules (no proxy / no stored copies / direct from phone) + its privacy policy (IP, device ID, search text, cookies, ad tracking, shared with providers) can't fit Sweet's privacy. The proxy code was deleted, the GIF keyboard + GIF Studio were removed, old GIF messages show a placeholder (never loaded). Replacement = own GIF system later (#33, needs a proper plan). New rule: privacy is never compromised (see Working rules). Needs a new APK build to reach the phone. **Part B 4c 🧪 built 2026-12-05 (voice notes + documents locked, same bucket/migration 15; 246 tests; test = TESTING "4c"). Next: 4d (video).** **Part B 4b 🧪 built 2026-12-05 (locked photos: bucket + rules = migration 15 NOT pasted, `mediaFiles.ts`, payload field `m`, `lockedSrc.ts`, cache/viewer/outbox/unactivated rules; 228 tests pass; test = TESTING "4b", needs migration 15). Next: 4c (voice + files).** Part B 4a ✅ built (file lock `src/lib/crypto/media.ts` + `padme.ts`, FORMATS "Media v1", 40 tests, 205 total pass; next 4b = photos + migration 15 + storage rule).** A3 ✅ done (pinned `supabase-js@2.57.4` in sweet-id + send-sweet-push; bolt.new picture removed from index.html; #38). Next: A4 (calls, phone test later), Part B planning (Q4-1…Q4-7), or #36.
**Where we stopped (end of session 10, 2026-11-28) — resume here:**
- **The owner has the phone again** (Redmi 13C, adb id 75EQMVFU5L7LINYT). The PC is logged in too.
- **First thing:** the newest app (with the new-chat fix) is BUILT but NOT installed: `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`
  (warn the owner about the "Install via USB" prompt first). Then the owner closes + reopens Sweet on the device whose first message
  stayed "Saved" (the outbox only sends on start, #14).
- Done in session 10: `sweet-id` redeployed + **migration 14 pasted**; **Phase 4 A1 (location + built-in map) ✅ on the phone**
  (fixes: location permission helper checked the CAMERA; Location-switch-off detection via new native `SweetLocationPlugin`;
  card fits its bubble); **new-chat first-message bug fixed** (`src/lib/directChat.ts`, member guards in `messages.ts`), see SESSION_LOG.
- The owner is tired of finding breakage: **verify things yourself first** (code review, tests, the phone over USB) and only ask the
  owner for checks that truly need a person.
- **Next (owner to choose):** (a) review the online dot / last seen code myself (#36) and report findings BEFORE changing anything, or
  (b) Phase 4 **A2** = Sweet's GIF proxy (PHASE4_PLAN 0.3). Then A3 = pin server library versions + remove the bolt.new picture in
  index.html; A4 = remove Google call servers (owner Q4-A4 = b). Part B questions Q4-1…Q4-7 still open.
- Still waiting (phone tests): **#29 second "Reset my keys"** (most important Phase 3 test), #10, #17, #21, #23, #27, #28, #30, #31;
  3f checks only partly re-run (#32). Phase 3 is NOT finished.
- Owner decisions this session: built-in map stays as it is for now (street maps = own server / country download, later);
  "Open in my map app" opening Google Maps directly is fine (only one map app).
- Release key in use (APK "CN=Sweet", SHA-256 `50f00c401045eb832b639ce063ff67658a74f1e25c77c043bc691a8b4f075f3c` = secret
  `SWEET_APP_CERT_SHA256`). The Redmi is at identity generation 2.
- Lessons: a PC can NOT approve a new sign-in. SQL goes in the Dashboard SQL Editor, never the terminal. secureStore names ≤ 40 chars.
  Xiaomi blocks `pm revoke` over adb (permissions are removed by hand). Headless screenshots: the first Vite load can take 40 s.
4. Pending list items to do soon after Phase 3 (owner decides): **#22** (Disk IO: ChatList downloads every message), **#14** (offline
   resync), **#15** (Clear chat), **#16** (phone app doesn't detect offline), **#19** (offline-first for older screens).
5. Then Phase 4 (encrypted media).
