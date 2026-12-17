# Open problems (skipped for now, fix later)

The owner's rule: when a problem can't be fixed quickly, it goes here and work
moves on. Each entry says what happens, what's known, and where to look.

## Sweet ID / encryption

### 1. Logging out on a PC doesn't remove the device (found 2026-11-17)
- **What happens:** "Log out" on the PC (website) logs it out, but the PC stays in the
  phone's Settings → Devices list (it doesn't disappear when the tab is reopened). So
  PC slots fill up.
- **Already fixed around it:** the server's token reading (`^Bearer\s+` had lost its
  backslash), a stale device id kept after re-joining, and "this device" now being
  found by session.
- **Still to find:** whether `device-forget-self` gets the session id and finds the row.
  The logout now shows a reason for 4 s: `no_session_in_token` or `no_device_for_session`
  (also logged to the console as `[Sweet ID] device not removed on logout`).
- **Look at:** `supabase/functions/sweet-id/index.ts` → `deviceForgetSelf`, `pendingClaim`
  (stores `session_id`), `logic.ts` → `sessionIdFromJwt`;
  `src/components/sweetId/LogoutSheet.tsx`.
- **Workaround:** remove the PC from the phone's Devices tab.

### 2b. ~~A queued message that hits the unactivated 10/day limit~~ FIXED 2026-11-20 (3b)
- The outbox now treats `SWEET_LIMIT_*` and "the other person hasn't activated" as permanent: it stops retrying and marks the message failed.

### 3. Candy Key mode can't be tested on the Redmi 13C
- It has a strong fingerprint sensor. Needs a phone without one (or a forced test switch).

### 8. ~~"Delete for everyone" doesn't work in encrypted chats~~ FIXED 2026-11-21 (3c-b; owner: "working perfectly")
- Errors are no longer swallowed, offline deletes are queued, the server erases `content`/`enc`/`sig`.
  (The separate "Clear chat" button is still broken: #15.)

### 10. 3b test "keys after the app goes to the background" not checked yet (2026-11-21)
- TESTING.md → 3b item 9: send a message, switch to another app for a moment, come back, send again.
  It should still work (keys reopen silently). The owner couldn't check it yet. **Pending test, not a known bug.**

### 17. 3d test "ticks on two devices" not checked yet (2026-11-22)
- TESTING.md → 3d item 4: the same account on phone + PC. Read a chat on one device: the other device's unread badge
  for that chat drops to 0, and the sender's two ticks show on both of the sender's devices. **Pending test (owner's request).**

### 18. Unactivated-account tests of EVERY step (owner has no unactivated account right now, 2026-11-22)
Owner's rule: the unactivated part of each step's test goes here. Needs a fresh account that is signed up but NOT activated (B),
and an activated friend (A). Tick each line when done.
- [ ] **4c (voice + documents, TESTING "4c" item 8):** B's mic and file buttons are greyed with the explanation; sending is refused.
- [ ] **4b (locked photos, TESTING "4b" item 10):** B's media buttons are greyed with the explanation; the database refuses B's image/location messages. Also check B can still send plain text and that a friend A sees B's text.
- [ ] **3c-d** (TESTING.md 3c-d): B's plain messages get encrypted when B activates.
- [ ] **3d ticks:** no read ticks in B's chats (one tick only), no errors; unread badges still right; after B activates, read ticks work.
- [ ] **3e-a Refresh keys:** in B's chats the button is greyed out with "Activate your account to use encryption keys." In A's
  "waiting for activation" chat with B it says "Available once B activates their account." No 🔒 line in either.
- [ ] **3e-c key packing:** nothing happens for an unactivated account (no errors); after activation it packs normally (needs keys older than 7 days, or the test switch).
- [ ] **3e-b Candy Check:** no "Candy Check" in the menu and no key-change bar in chats with B (B has no keys yet); after B activates, Candy Check works.
- [ ] **#52 login fix (TESTING "Sign-up, activation, login" items 6-7):** unactivated account with a left-over phone row logs in with the password only; activation afterwards leaves exactly one phone.
- [ ] **3e-e Reset my keys:** an unactivated account has no keys: the row should not offer a reset that fails (check what it shows).
- [ ] **3e-d-2 chip check:** with `SWEET_ATTEST_TEST_RED` = B's user id, B's activation shows the WARNING (never a block) and can continue.
- [ ] **3e-d-1 rooted phone:** with the fake switch (`sweet.dev.fakeRoot` = `su`) on B's phone: the warning and the "Rooted device" switch still show; nothing errors (B has no chat keys, so protective mode has nothing to do); after B activates, protective keys work.

### 4. Native status/navigation bar colours don't apply in the Android app
- `SweetChromePlugin.java` + `src/lib/native/systemBars.ts`. Deferred since Phase 0.5.

### 5. Typecheck error (old): `src/components/FriendList.tsx` `isOnline` is never read

### 6. `npm run lint` reports 136 problems (config fixed 2026-12-13; the code cleanup is not done)
- **Config fixed:** `eslint.config.js` was ESM inside a `"type": "commonjs"` package, so ESLint crashed on start and had never checked the code. The owner renamed it to `eslint.config.mjs`; lint now runs.
- **Result of the first run (2026-12-13): 136 problems = 87 errors + 49 warnings, in 47 files.** None of them stops the app from building or running.
  - `@typescript-eslint/no-explicit-any`: 68 (error). Needs real typing, file by file. Example: `src/theme/store.ts`.
  - `react-hooks/exhaustive-deps`: 30 (warning). **Do NOT "fix" these in bulk.** Several are deliberate (for example the splash/lock effect in `src/App.tsx` must depend only on `[user?.id, loading]`); adding the missing dependencies can bring back screen-flash and re-run bugs. Judge each one.
  - `react-refresh/only-export-components`: 15 (warning). Only affects hot reload while developing.
  - `@typescript-eslint/no-unused-vars`: 14 (error). Safe to remove (for example `PermissionManager.ts`, `sweet-id/index.ts` `_body`).
  - `prefer-const`: 4, `no-control-regex`: 1, and 4 with no rule id (not examined).
  - Only 3 errors + 4 warnings can be auto-fixed with `--fix`.
- **Plan:** not urgent. Clean the safe ones (unused vars, `prefer-const`) when touching those files; type the `any`s as each file is edited; leave `exhaustive-deps` alone unless a real bug is found. Optionally lower some rules to `warn`/`off` in `eslint.config.mjs`.
- **For anyone editing code:** do not add new lint errors in files you touch, and do not mass-edit to clear old ones.

### 9. ~~The app doesn't open when the internet is off~~ FIXED 2026-11-21 (owner tested: it opens offline)
- Cause: the start screen waited for the profile, and `AuthContext.loadProfile` had no offline fallback. Now it uses the
  profile saved on the device. Follow-up problem: #14.

### 14. Offline mode: after the internet comes back, nothing syncs until the app is restarted (found 2026-11-21)
- **What happens:** open the app offline (works since #9), then turn the internet on: queued messages/reactions aren't
  sent and new messages don't arrive until the app is closed and opened again.
- **Owner (2026-11-21):** offline mode needs an update; not today.
- **Pending test with it:** TESTING.md 3c-a item 5 (offline reaction is sent when the connection returns).
- **Probably look at:** the reconnect triggers all listen to the browser `online` event (`useOfflineSync` flushAll,
  `useMessageSync` catch-up, `AuthContext` profile reload). In the Android app that event may not fire reliably:
  use Capacitor's Network plugin (`@capacitor/network`, `networkStatusChange`) as well. Also check the realtime
  socket reconnects after starting offline (it never connected the first time).

### 11. Forwarding isn't built (found 2026-11-21)
- The Forward item in a message's menu does nothing (`Message.tsx`: `action: () => {}`).
- Owner moved it out of 3c into this list. When built: re-lock each copy for the target chat (never copy locked bytes),
  "Forwarded" mark inside the lock, no forwarding into the official chat or "waiting for activation" chats.
  Earlier draft: PHASE3_PLAN.md history (session 4).

### 12. Map pictures and GIF search go to outside companies (found 2026-11-21) → moved into Phase 4 Part A (owner, 2026-11-27; PHASE4_PLAN 0.1–0.4, with calls + other third parties found)
- Location bubbles load the map picture from **Yandex** (`static-maps.yandex.ru`, with the exact coordinates), so Yandex
  sees where the location is and the viewer's IP. "Open in Maps" goes to Google Maps (only when tapped).
- The GIF keyboard searches **Giphy** (`api.giphy.com`) with what the user types, and GIFs load from Giphy.
- The owner wants no third party in the app's system, so this needs a decision later. Not part of encryption.
  Look at: `Message.tsx` (~line 644), `SweetKeyboard.tsx` (~line 305), `ChatWindow.tsx` `handleConfirmLocation`.

### 13. Official Sweet chat cards re-check their status on every open (found 2026-11-21)
- **What happens:** the official chat's messages ARE cached in localDB, but each card (sign-in request,
  password-change approval, recovery alert) asks the server for its status every time it's shown, even for
  requests that finished long ago. So opening the chat reloads every old card's status.
- **Fix idea:** remember a card's FINAL status (approved / denied / expired / cancelled / done) on the device and
  never ask again; only cards still waiting ask the server (and listen to the realtime broadcast, OPEN_PROBLEMS #7).
- **Look at:** `src/components/sweetId/DeviceRequestCard.tsx`, `ApprovalRequestCard.tsx` (`getApproval` in an effect),
  `RecoveryAlertCard.tsx` (`getRecovery`).

### 15. ⚠️ The "Clear chat" button in the chat menu doesn't work (found 2026-11-21, 3c-b test)
- **What happens:** chat menu → Clear chat → confirm: **nothing is deleted**, the app just reloads.
- **Look at:** `src/components/ChatMenu.tsx` → `handleClearChat`: it marks only MY messages `is_deleted` on the server
  (the other person's stay), then calls `window.location.reload()`. Check whether the update fails (the error is now
  shown on screen since 3c-b part 1, but the reload may hide it), whether "Clear chat" should mean "delete for me"
  (hide the whole chat history on this device) rather than "delete for everyone", and replace the full reload with
  a normal refresh of the chat. Decide with the owner what Clear chat should do.
- **2026-12-06 (owner):** this is a **button/function fix, NOT encryption work**, so it stays on the pending list and is not part of step 4e.
  When it is fixed, it must also delete the stored locked files of the cleared messages (same file-delete code as 4e "Delete for everyone").
  My recommendation (not decided): Clear chat = hide the whole history on this device only; a separate "Delete my messages for everyone" action.

### 16. The phone app doesn't show "Offline Mode" like the desktop version does (found 2026-11-22, 3d test)
- **What happens:** offline, the desktop version shows the "Offline Mode" pill; the phone app doesn't. (Sending offline
  itself works: the message shows "Saved" and goes out when the connection returns.)
- **Look at:** `src/components/OfflineBadge.tsx` (shown from `navigator.onLine` + the `online`/`offline` events; on the
  mobile layout only where `mobileOnly` badges are placed: ChatWindow, CreateChat, FriendList, and ChatList's own badge).
  Check whether the Android WebView fires those events / reports `navigator.onLine` correctly (if not, use Capacitor's
  Network plugin for the real state), and whether the chat-list header on the phone renders the badge at all.
- **More symptoms (2026-11-22):** the Refresh keys button doesn't say "You're offline" on the phone in airplane mode (#21). The app checks
  `navigator.onLine` in ~49 places, so one shared, reliable "am I online" source (Capacitor Network plugin on the phone) would fix them all.

## Improvements to do later (not bugs)

### 7. Use realtime instead of timed checks on the other waiting screens
- "Change password → approval" now uses a realtime broadcast from the `sweet-id` function
  (`broadcastStatus()`, topic `sweet-approval-<id>`), plus a 30 s safety check.
- The Candy Match waiting screen (checks every 2.5–4 s while open) and the recovery
  waiting screen (once a minute) could use the same broadcast, so they update instantly
  with almost no checking. The owner prefers realtime over polling.

### 19. Older parts of the app don't follow the offline-first rule yet (owner's rule, 2026-11-22)
- **Rule:** everything read from the database is also stored on the device (localDB / localStorage) and shown from there FIRST.
- **Done so far:** encryption state per chat, Candy Check info, last "Refresh keys" time (3e fixes), read markers (3d), messages + chat list (earlier).
- **To check:** every other screen that asks the server when it opens (e.g. ChatMenu lock/mute status, profile view, Settings
  sections, Devices tab, Sweet ID security section, official chat cards #13). Make each one show its saved copy first.

### 20. Friend's profile should explain the Candy Check shield (owner, 2026-11-22)
- After "It matches ✅" a shield shows next to the friend's name in the chat header. The friend's **profile view** should also show
  it with a short explanation ("You did a Candy Check with X on <date>: nobody is in the middle") and a button to open Candy Check.
- **Look at:** `src/components/UserProfileView.tsx`, `cachedContactSecurity()` in `src/lib/e2e/contactSecurity.ts`.

### 21. "Refresh keys" button test not done yet (3e-a, 2026-11-22)
- TESTING.md 3e-a items **2, 3 and 5**: press Refresh keys → new `refresh` row in `chat_key_epochs`; the next message uses the new
  epoch; offline wording. The owner hit the 1-hour wait and moved on. **Pending test.**
- Item 5 (offline) showed only "Keys change by themselves every day" instead of "You're offline…": most likely the phone app
  doesn't report offline correctly (`navigator.onLine` stays true in the Android app), which is the same cause as **#16**. Fix #16 first.

### 22. Supabase warns "Your project is about to deplete its Disk IO Budget" (2026-11-22)
- **What it means:** the plan's daily disk read/write allowance is running low; when empty, the database slows down until it refills. No data loss.
- **Main suspect:** `ChatList.tsx` `loadChats()` downloads EVERY message of EVERY chat (`messages … .in('chat_id', chatIds)` with no limit)
  on each list load, only to find each chat's newest message and count unread. Fix idea: fetch only the newest message per chat
  (a small SQL function / view), and count unread from the local cache (3d already keeps the read marker locally).
- **Check:** dashboard → Reports → Database (Disk IO) and Query Performance (heaviest queries).

### 24. Reminder: the local message cache is plain text, also on rooted phones (owner, 2026-11-24, 3e-d R-3)
- Root malware can copy Sweet's stored messages straight from the phone's storage (no key needed). Protective mode doesn't cover it.
- Idea discussed: on rooted phones, lock the local cache with a chip key (costs a little speed when opening chats). Owner: keep
  plain text for now (Q5 stands), decide later.

### 25. Screenshot / screen-recording blocking (owner, 2026-11-24, 3e-d R-4)
- Was suggested for rooted phones now (`FLAG_SECURE`, so screen-reading spyware sees black). Owner: **not now**; do it ONCE for
  the whole app together with the planned screenshot rules (block + let the user allow the other person to take screenshots,
  PHASE0 §2), including the rooted-phone case.

### 26. ⚠️ Make Sweet's release signing key (needed before the 3e-d-2 test, and for launch) (2026-11-26)
- Today every APK is signed with this PC's automatic **debug key** (`%USERPROFILE%\.android\debug.keystore`). If this PC dies or
  is reset, that key is gone and no phone can update Sweet any more. 3e-d-2 (hardware attestation) proves "this is the real Sweet"
  by the signing key's fingerprint, so it must be the final key.
- **The owner creates it himself** (nobody issues it): see DEV_SETUP "Release signing key". Keep 2 private backups + the passwords.
- **Switching keys means uninstalling Sweet once** on each phone (Android refuses an update signed by another key). That wipes the
  phone's chip keys → the phone re-joins with Candy Match (from the PC) or the Candy Key. Do it once, at a planned moment.
- If Sweet is ever published on Google Play, Play uses its own "app signing key": its fingerprint (Play Console → App integrity)
  must then be added to `sweet-id` as well.

### 27. 3e-d-1 test "hourly keys saved as `time`" not done yet (2026-11-26)
- TESTING.md → 3e-d-1 item 6 (Part 4C of the guided test): with `sweet.dev.fakeRoot` = `su` on the PC site, send in a chat whose newest
  key is over 1 hour old → `chat_key_epochs` gets a new row with reason **`time`** (never `protective`); idle → no new rows.
  Needs about an hour of waiting; the owner will do it later. Everything else in 3e-d-1 passed. **Pending test.**

### 28. 3e-d-2 test item 5 "recovery is blocked on a 🔴 phone" not done yet (owner, 2026-11-27)
- TESTING.md → 3e-d-2 item 5: log out on the phone, set the secret `SWEET_ATTEST_TEST_RED` = `all`, open "Recover your account" →
  the block sheet shows BEFORE anything can be typed, then it goes back to login. Unset the secret afterwards. **Pending test.**
  (Same block code as the new Candy Key / password screens, which passed.)

### 29. 3e-e test "second reset: old messages survive" not done yet (owner has no phone right now, 2026-11-27)
- Built, migration 13 pasted, `sweet-id` deployed. First reset ✅ (TESTING.md 3e-e items 1, 2, 9), but that account had no messages.
- To do (needs the phone): Dashboard → SQL Editor `update public.sweet_accounts set last_key_reset = null where user_id = '<UID>';`
  → second reset on the phone → TESTING.md 3e-e items 4–8 and 10 (old messages + reaction open, new message → `reset` epoch,
  identity generation 3 + 2 history rows, old device key revoked, PC re-joins and reads old messages, old Candy Key refused).
  The keys-changed bar on a contact (also 3e-b item 5) needs a second account. **Pending test.**

### 30. 3c-d test "messages sent before activation get encrypted at activation" not done yet (2026-11-27, 3f)
- Built 2026-11-21, never tested. Needs a phone AND an unactivated account (see #18). TESTING.md → 3c-d. **Pending test.**

### 31. 3e-b test "Candy Check + key-change warning" not done yet (2026-11-27, 3f)
- Built; code changed to 6 candies + 10 characters on 2026-11-22. Needs the phone (a PC can't sign in alone) and ideally a second
  account. TESTING.md → 3e-b (item 5 = 3e-e item 7, see #29). **Pending test.**

### 32. ~~3f: migration 14 not pasted~~ pasted 2026-11-28; "3f" checks partly done (found + fixed the new-chat first-message bug; see #36)
- The code no longer uses `profiles.is_online`, `profiles.push_subscription`, `chats.theme`, `chats.last_message`; migration 14
  `20261127130000_drop_unused_columns.sql` drops them. It waits because the phone still has the OLD app, which asks for `is_online` /
  `chats.theme` (its friend list, friend search, chat header and locked chats would fail after the drop).
- When the phone is back, in this order: (1) `npx supabase functions deploy sweet-id --no-verify-jwt`; (2) build + install the app on
  the phone; (3) Dashboard → SQL Editor: paste migration 14; (4) TESTING.md "3f" (8 checks). **Pending.**

### 23. 3e-c "key archive packing" test not done yet (2026-11-22)
- Built and installed; migration 12 (`chat_key_bundles`) is pasted. TESTING.md → 3e-c: on the PC site set Local Storage
  `sweet.dev.packAgeDays` = `0`, reload, then check `chat_key_copies` (only each chat's newest key left), `chat_key_bundles`
  (one row per chat), and that old messages still open on the PC AND the phone. Remove the switch afterwards. **Pending test.**

### 33. Sweet's own GIF packs (owner, 2026-11-27, Phase 4 Q4-A3)
- For now GIFs go through Sweet's GIF proxy (Phase 4 Part A, Q4-A3 = a). The owner would like Sweet to have **its own GIF packs**
  (stored on Sweet's storage, no outside company at all) later. Think about licences (who made the GIFs). **Later feature.**

### 34. Sweet's own call server (owner, 2026-11-27, Phase 4 Q4-A4)
- Phase 4 Part A removes Google's call servers (`stun.l.google.com` in `useCall.ts`), so calls only connect on the same Wi-Fi /
  simple networks. Real fix: Sweet's own STUN + TURN server (open-source "coturn", small server ~US$5/month); it also makes calls work
  on mobile data. Needs the owner to rent a server. **Later.**

### 35. ~~Phase 4 A1 (location + built-in map) phone test~~ DONE 2026-11-28 (owner on the Redmi; see SESSION_LOG session 10)
- Needs the phone: build + install the app, then TESTING.md "Phase 4 Part A, A1" on the phone too, plus: GPS on the phone (accuracy
  circle), **"Open in another map app"** (Android only: the phone must show its "open with" list; if nothing happens, the Capacitor
  WebView isn't passing `geo:` links on → fix needed), card + full map speed on the Redmi (Minimal level too), app size grew by ~2.5 MB.
  **Pending test.**

### 36. Owner: "the online dot works but has deep bugs hidden inside it" (2026-11-28, 3f checks)
- Not described further; the owner didn't want to keep testing. To do: review `usePresence.ts` / `useHeartbeat.ts` / the dot in
  ChatList, ChatWindow, FriendList, CreateChat myself (stale dot after sleep/offline, two devices of one account, app in background,
  "last seen" vs dot disagreeing) and list concrete findings for the owner before changing anything. **To investigate.**
- **REVIEW DONE 2026-12-06 (read-only, nothing changed; owner decides what to fix).** Files: `usePresence.ts`, `useHeartbeat.ts`, `VisitTrackingContext.tsx`, the dot in ChatList/ChatWindow/CreateChat/UserProfileView.
  1. **Privacy: one global realtime room `online-users` for everybody** (key = user id). Every signed-in client receives the full list of ids of ALL online users, friends or not; the room has no authorization rule (no `realtime.messages` policy anywhere in `supabase/`). Whether the Dashboard's Realtime "public access" setting is on was NOT checked (can't from here). Fix ideas for the owner: a private room per chat/friend pair, or per-user rooms that only friends join.
  2. **No way to hide your online status** (no setting yet; presumably Phase 8 Privacy tab). The server also always sees who is online (unavoidable for presence).
  3. **`VisitTrackingContext.tsx` is app analytics tied to the account:** `start_visit` sends the user agent, referrer and entry path, `link_visit_to_user` ties the visit to the account, `touch_visit` runs every 30 s, and a global error capture sends every error message + file name + line to the server (`visit_events`). It is Sweet's own server (not a third party), but it is metadata the owner's privacy rule should decide on (keep, trim, or switch off). Error texts may carry ids.
  4. **Writes:** `last_seen` is written every 60 s per open app (`useHeartbeat`) and every change is pushed by realtime to every friend's open chat list (ChatList subscribes to profile updates); plus `touch_visit` every 30 s. Likely adds to the Disk IO problem (#22).
  5. **Friend list shows no online dot:** `FriendList.tsx:88` takes `isOnline` and never uses it (same line as the typecheck error, #5). Either a regression or leftover; decide whether the friend list should show the dot.
  6. **Stale dot window after sleep/background:** after a long sleep the socket may be dead before the app notices; `trackSelf()` then fails silently and no new `sync` arrives until realtime-js rejoins, so a partner can show wrongly online/offline for some seconds. It also depends on `navigator.onLine`, which the phone app doesn't report right (#16).
  7. **Two devices of one account:** works (same key, several entries; the dot stays on while any device is visible). "Last seen" can be up to 60 s behind the dot going off (the hide-time write can be lost on a fast close).
  8. Not checked at all: real phone behaviour (needs a person or the phone over USB).

### 37. GIF system: everything except A2's privacy part (owner, 2026-12-05, Phase 4 A2)
- Owner: the GIF system has many problems and needs proper care later. A2 only did the **privacy part** (proxy + hidden key). Not done on purpose:
  - **The receiver still loads a sent GIF straight from its website** (a link in `messages.media_url`). Fixed by 4b (GIFs sent as locked files). Until then T5 + T6 (a pasted link leaks the receiver's IP to the sender's chosen website) stay open on the RECEIVER's side.
  - Saved "My GIFs" are stored as links (not converted to device copies); the new picture cache only keeps what the phone has seen.
  - Possible bugs / mismatches left as they are: `handleAddFullPack` re-searches by text; library grouping by pack name; "Save Pack" and keyboard search are two separate code paths (GIF panel in `App.tsx` vs keyboard duplicate each other); no pagination (25 results); rate limit is per server instance (best effort); `Retry` only in the keyboard.
  - Sweet's own GIF packs = #33.
- **Pending test:** deploy `sweet-gif` + secret, then TESTING.md "Phase 4 Part A, A2". **Pending.**
- **Owner direction 2026-12-05:** follow Telegram's GIF system (MP4 files, Sweet's own copy, account-saved GIFs, but locked). Full list of advantages, costs and open questions: PHASE4_PLAN section 0.5.
- (Giphy policy read: PHASE4_PLAN 0.5d.) **2026-12-05 CORRECTION:** Giphy's terms ban caching, rehosting, **proxying** and changing URLs. The A2 proxy must NOT be deployed for Giphy; Telegram-style copies are impossible with Giphy. Owner chooses A (own packs / other source, #33) / B (Giphy direct + disclose) / C (no GIFs for now). See PHASE4_PLAN 0.5c. Until then the app source's GIF search calls an undeployed function.

- **2026-12-05 DECISION:** owner chose C: Giphy + GIF feature REMOVED from the app (code deleted). Rest of #37's list is moot except: own GIF system = #33 (needs a proper plan: source/licensing, locked MP4 storage, saved GIFs). New APK needed for the phone to lose GIFs.

### 38. Link-preview picture for Sweet's website (owner later, Phase 4 A3, 2026-12-05)
- A3 removed the wrong bolt.new picture from `index.html` and added Sweet's own title + text. A real preview picture (`og:image`) needs Sweet's own picture file + the website's full public address (not known yet). Add both when the website exists. **Later.**
- Also: `sweet-id` and `send-sweet-push` must be **redeployed** once for the pinned library version to take effect (`npx supabase functions deploy sweet-id --no-verify-jwt`, same for `send-sweet-push`). Do it with the next deploy, no rush (the same code, just an exact library version). **Pending.**

### 39. Phase 4 4b locked photos: migration 15 + tests (owner, 2026-12-05)
- Built + unit tested (228 tests). **Migration 15 is not pasted yet** (Dashboard → SQL Editor, `20261205120000_e2e_locked_media.sql`); until then the new app can't send photos (the bucket doesn't exist). Then TESTING "4b" on the PC (items 1-8, 11), second person + phone speed (item 9 + the Redmi, Minimal level) → pending. **Pending.**
- While old plain media is still sent by 4c/4d steps (voice, files, video) those stay readable on the server until their step is done (test data only).

### 40. Sending ANY message takes a long time to show as sent (owner, 2026-12-05, seen while testing 4b photos)
- Reported by the owner: "sending any message takes so much time to be sent" (text too, not only photos). Not investigated yet; no cause is known.
- **Code review 2026-12-06 (no measuring yet, nothing changed):** per send the lookups are cached (activation: kept for good; chat members: 60 s; key directory: 5 min; chat key: 60 s), so the network work per message should be just ONE insert, except the first send after a cache expires (one `chat_participants` query, maybe a key-directory query). That looks cheap, so the delay is probably elsewhere. Suspects, in order: (a) `deviceSigningKey()` reads the device secret from secure storage on EVERY message (`loadSecret`; on the phone that may be a slow native keystore call); (b) the realtime echo + tick update after the insert; (c) the outbox / `queueForLater` path; (d) the PC dev server being slower than a build. To settle it, time each step with `performance.now()` (needs a small temporary src edit; not done now because the owner is testing on the dev server).
- **Timing switch added 2026-12-06 (`writeWithFreshKey` in `messages.ts`):** on the PC site set Local Storage `sweet.dev.sendTiming` = `1`, reload, send a few messages; the console prints `[Sweet send timing] lock X ms, server insert Y ms`. Big "lock" = key/secret work on the phone (suspect a); big "server insert" = network/database. Remove the switch when #40 is closed. For the phone, the number is readable over USB (CDP, see phone-app debugging). **Waiting for the owner's numbers.**
- To do (when the owner decides): MEASURE first, per step of a send: lock the message (`messageFields`: chat key / device key / key directory lookups, `chatE2eState`), insert, realtime echo / tick update, and the outbox. Check whether the same slowness happened before Phase 3 (encryption added work on every send), whether the key directory or chat key is re-fetched on every send, and the time on the PC vs the phone. Respect the performance levels. **To investigate.**

### 41. Locked voice notes and documents are not saved for offline (Phase 4 4c, 2026-12-05)
- A received locked voice note / document is downloaded each time (online only), like before encryption (signed links). Photos ARE saved on the device. To make voice/documents work offline, give them their own saved-copy store with its own size limit + clean-up and a list in the Storage tab (the photo cache can't hold them: its list shows every item as a picture and cleans by the photo limit). **Later.**
- Also: a voice note's waveform is only drawn after the first play (unchanged). **Later.**

### 42. Compress files before locking ("zip" idea, owner 2026-12-05) — decided NOT for general use
- Photos (already shrunk by `imageCompression`), voice notes (opus), videos (webm/mp4) and Word/Excel/PowerPoint files (they ARE zip files) are already compressed: zipping saves ~0-2% for a battery + memory cost, and unzipping a big file on a low-end phone is slow. Compress-then-lock also lets the stored size reveal how compressible the content is (the size padding blunts it, not fully).
- Real savings are elsewhere: smaller videos by re-encoding (lower resolution/bitrate, like WhatsApp) = heavy work on the phone (WebCodecs), maybe later as an option; photos are already handled.
- Possible later (small): compress ONLY types that compress well (text, CSV, JSON, raw/WAV audio, BMP) with the browser's built-in `CompressionStream`, signalled by the reserved flags byte in the Media v1 header (a new format version, never changing v1). **Later, only if the owner wants it.**

### 43. Videos: not saved for offline, and format/speed on the phone unknown (Phase 4 4d, 2026-12-05)
- A received locked video is downloaded each time it is played (online only, up to 2 kept in memory). Offline videos need their own saved-copy store with a limit and a Storage-tab list (like #41). **Later.**
- Streaming (play while downloading) is not built: the whole file is downloaded, opened, then played (owner's choice for now). With a 40 MB video on a slow connection that means waiting. **Later, if wanted** (the lock format already allows opening any piece on its own).
- Unknown until tested on the Redmi: can it play browser-recorded webm and mp4 videos, how heavy is a 40 MB video in memory, does the player stay smooth at Reduced/Minimal. **Pending phone test.**
- Not built: re-encoding big videos smaller (see #42).

### 44. The PC's Node drive (E:) disconnected during session 11 (2026-12-05)
- Node, npm and VS Code live on drive **E:** (`E:\Downloads\Node\Files`). When E: is not connected nothing node-based can run (tests, typecheck, build, dev server). After reconnecting, run: `npm run typecheck`, `npx vitest run`, `npx vite build` (not run after the last 4d edits except typecheck, which was clean). It came back the same day; consider installing Node on C: or D: as a backup. **Owner.**

### 46. Step 4e (real delete of stored locked files) POSTPONED (owner, 2026-12-06): "I'll correct the ChatWindow functions later"
- **Not built.** Today "Delete for everyone" erases the message but the locked file stays in `locked-media` forever (locked, key erased with the message, so no leak, but not really deleted and storage grows). Same for Clear chat (#15) and failed sends.
- **Why it's encryption work:** the file path is inside the locked message, so the server can't match files to messages. The phone that deletes the message must delete the file itself.
- **Plan (agreed in outline, owner said go later):**
  1. Delete for everyone: erase the message first, then delete the file from storage (path from the message's local copy). Only the sender can do it; the existing "delete own uploads" rule already allows it (no migration). Offline: the file path goes into the delete queue (`flushDeleteQueue`), saved when queued because the local copy is erased at once.
  2. A permanently failed send deletes the file it just uploaded (no orphans). Crash orphans: a later sweep by the sender's phone of its own unreferenced files.
  3. Clear chat (#15): delete its files too, once #15 is fixed (needs the owner's decision: hide on this device vs delete my messages for everyone).
  4. Account deletion: feature doesn't exist yet (only the 7-day cleanup of unactivated accounts, who can't send media); when built, delete the user's uploads too.
- **Limit to document:** a second person's device may keep a saved plain copy of a photo it opened (owner's Q5, local cache stays plain).
- **Tests:** real 73-char chat ids + fake storage (order, offline queue, retry, foreign path refused); real check = send each media type, delete, look in Dashboard → Storage → `locked-media`.
- Depends on: the owner's ChatWindow function corrections. **Pending (postponed).**

### 45. PLANNED STEP: offline saved copies for videos, voice notes and documents (owner, 2026-12-05) — "do it right after 4e and 4f"
- Today (by design): photos are downloaded once and saved on the device (work offline); **videos, voice notes and documents are downloaded EVERY time they are opened and don't work offline** (a video stays in memory only while its bubble is on screen, max 2 at once). Owner asked for offline to work for what the user has opened.
- Plan to write (needs the owner's "go"): ONE shared saved-copy store for all three (not the photo cache: its Storage-tab list shows every item as a picture and cleans by the photo limit). Needs: its own size limit + automatic clean-up of the oldest/least viewed; a list in the Storage tab with sizes and delete buttons; a rule for WHEN to save (after the first play, or Wi-Fi only; follow the existing auto-download setting); voice notes + documents are small (cheap, do them first), videos are big (limit + warning); keep the "plain copy on the device" rule (owner Q5); respect the performance levels. Maybe "play while downloading" for long videos (the lock format already allows opening any piece on its own). Replaces #41 and the offline part of #43.

### 47. Documents can't be opened in the phone app (owner test 4c items 4-5, 2026-12-06) — NEEDS THE OWNER'S DECISION
- **What happens:** on the PC a tapped document downloads under its real name. In the Android app nothing happens (the lock icon flashes for a moment): the Android WebView ignores a blob `<a download>` click, and the app has no file opener. (The name is kept as the sender typed it, e.g. `report.pdf`; an extension is only added for PDFs that lack one — `safeDownloadName`.)
- **Look at:** `Message.tsx` `saveLockedDocument()`, `mediaFiles.ts` `safeDownloadName`.
- **Options (owner chooses, not decided):** (a) a small own native plugin (like `SweetLocationPlugin`): write the unlocked file to the app's private cache and open it with Android's "open with" list through a FileProvider (no new third-party library; needs manifest + Java); (b) the same via the official Capacitor Filesystem + a file-opener plugin (new dependencies); (c) "Save to Downloads" only (no opening). Recommended: (a). Also decide: should the file stay on the phone afterwards (cache clean-up rule)?

### 48. Video note recorder needs an upgrade (owner test 4d item 1, 2026-12-06)
- The "Video" button only records a camera video note (`isRecordingVideoNote` in `ChatWindow.tsx`, plain `MediaRecorder`, Blob typed `video/mp4` although browsers record webm). Owner: it "needs upgrade"; details not given yet (ask what is wrong/missing: front/back camera, timer, preview before sending, limit, quality, round video-note look?). **Pending, ask the owner.**

### 49. Items the owner could not test (2026-12-06): 4b item 9 / 4c item 6 / 4d item 2 big files (>44 MB) and the "no outside request" network checks (4b-5, 4c-9, 4d-10)
- No file over 44 MB was available. The network check could not be done (DevTools). Cover by code instead: unit tests already refuse over 44 MB (`MediaTooBigError`); a code search found no request to anything but `locked-media` (and `locked.sweet.invalid` is only a LOCAL name, never fetched). **Left open, low risk.**

- **#40 RESULT (owner's numbers, 2026-12-06):** lock = 20-30 ms (once 370 ms), server insert always > 300 ms, but the "sending" indicator took ~3 s or more to turn to "sent". So the lock is NOT the problem. **Cause found:** after the insert succeeded, `ChatWindow.handleSendMessage` only updated the local DB; the on-screen indicator changed only when the realtime echo of the own message arrived AND was downloaded again (`select * + profiles`, done twice: global `useMessageSync` + the open chat's own listener) and unlocked. **Fixed (part 1):** the indicator now turns to "sent" right after the insert is accepted. **Not changed (decision for the owner):** (a) the 300+ ms insert is mostly the distance to the Supabase server region (check Dashboard → Project Settings → region vs. Pakistan; moving it is a big step); (b) the two repeat downloads per message (could skip the re-download for own messages already on screen, but then the server time of the message isn't taken from the server); (c) the timing switch `sweet.dev.sendTiming` is still in `messages.ts` (remove when #40 is closed). **Needs a check by the owner:** send a message, the indicator should now turn to sent in about the insert time.
- **#36 online dot: stays PENDING (owner, 2026-12-06).**

- **#40 part 2 (owner, 2026-12-06): the FIRST message after a pause / reopening the tab took 0.5 s+.** Cause (found by reading `messages.ts`): after a pause the caches are cold (chat members 60 s, key directory 5 min) and after the tab was in the background the keys are wiped on purpose, so the send had to fetch, one after another: members, key directory, the newest chat key (`latestEpoch`) and its sealed copy (`openEpochKey`), each a ~300 ms round trip; the insert can also pay for a fresh connection. **Fixed:** `warmUpSending()` (messages.ts) runs when the user starts typing (`handleTyping` in ChatWindow) and gets all of that ready BEFORE send. It is READ-ONLY (never makes a chat key: idle chats still cost nothing), skipped in protective mode (rooted phone: keys stay short on purpose), at most once per 20 s per chat, never throws. 6 new tests with real 73-character chat ids (`warmup.test.ts`: key opened ahead when fresh; no key made when none / older than 24 h / members changed; throttle). **NOT verified in the real app (owner to check):** reopen the tab, wait > 1 min, type a few letters, send: the "lock" timing (`sweet.dev.sendTiming`) should now show ~20-30 ms instead of 300+. **Cannot be fixed by the app:** a cold network connection for the insert itself (first request after a pause) and the distance to the server region; sending right away without typing (e.g. a quick "send" of a pasted text) can still be slower once.

### 50. Web-only accounts (Candy Key mode, no phone): what can't work (audit 2026-12-15, option D)
Owner decision 2026-12-15: allow activation on the website in `candy_key` mode so people without an Android phone can use Sweet. The account has **no phone chip and no registered phone**. Found by reading `supabase/functions/sweet-id/index.ts` and `logic.ts`. **VERIFIED** = read in the server code; **UNVERIFIED** = guessed from the docs/client, needs a check.
- **VERIFIED, works already:** `activate` accepts `candy_key` with no phone; `login-finish` lets a Candy Key account with no phone in after password + 12 words (`decideLogin`: `hasActivePhone` is false for `candy_key` mode).
- **VERIFIED, every login needs the 12 words:** on every device, also the same browser after a log out. Candy Match is never used for these accounts (it only starts when a phone exists).
- **VERIFIED, no device row:** a web login creates no `sweet_devices` row (rows only come from `register-phone` and Candy Match). So: Devices tab shows nothing to manage; `status` returns `deviceStatus: null`, so "removed from another device → wipe local data" can never fire; no per-browser log out / forget-self / session revoke; the "2 computers" limit is not enforced.
- **VERIFIED, needs a phone fingerprint, impossible for web-only:** remove a device (`device-remove`), make a **new Candy Key** (`candy-key`, `phoneSigned`), **Reset my keys** (`keys-reset`, "only from the phone this session belongs to"), shared-phone **PIN** (`pin-set`), approve a password change from another device (`approval-decide`, `passwordChangeRequest`). **Change password with the Candy Key** (`password-change`) needs no phone and should work.
- **VERIFIED, weaker recovery:** `recover-start` with no devices at all has **no 24-hour wait and no alert** (nobody to warn). "Forgot password" then needs only the 12 words (about 155 bits; failure lock and rate limits still apply). Phone accounts keep the wait + alert.
- **VERIFIED, no hardware protection:** no chip-held key, no fingerprint check at login, no hardware attestation, no rooted-phone check for these accounts. Protection = password + 12 words.
- **UNVERIFIED (client not read):** App Lock fingerprint/face (password should still work), `PhoneTrust` / root warnings on web, Devices tab behaviour with zero rows, the offline cache and key wipe on a browser, how the website keeps the master key (`secureStore.ts`, "non-extractable browser key" per `accountKeys.ts`). Clearing site data in a browser removes that browser's key copy.
- **Workaround today:** none needed for the happy path; for the missing actions the user would have to link an Android phone later (not designed; adding a phone to a Candy Key account is itself an open question).
- Where: `ActivationFlow.tsx` (web branch), `index.ts` (`activate`, `loginFinish`, `recoverStart`, `phoneSigned`, `keysReset`, `candyKeyReplace`, `pinSet`).

### 51. Candy Key login on a NEW device gives a session but NOT the account keys (found 2026-12-15, audit for #50)
- `login-finish` for a Candy Key account only returns a session. The sealed master key (`candy_key_lock`) is returned **only** by `recover-claim` (recovery) and `keys-reset` paths. `Auth.tsx` on `status: ok` only calls `setSession`.
- So a second browser (or a browser whose site data was cleared) can log in but has no master key and cannot read or send encrypted messages, unless some code I have not seen restores it (`AuthContext.tsx`, not read). Related: #3 (Candy Key mode never tested on a real second device).
- Needed for #50 to be usable: `login-finish` returns `candy_key_lock` after password + Candy Key are both correct; the app opens it with the Candy Key's lock key and saves the master key on the device (`saveArkOnDevice`). Server change = owner deploys `sweet-id`.

### 52. ✅ FIXED IN CODE 2026-12-16 (needs deploy + test): unactivated account that already registered a phone (found 2026-12-15)
- **Fix:** `phoneRequiredForLogin` (logic.ts): an unactivated account is password-only even with a leftover phone row; `register-phone` clears an unactivated account's old phone rows. Tests in `logic.test.ts`. Full explanation: [signup/LOGIN_SYSTEM.md](signup/LOGIN_SYSTEM.md) section 4. **Owner: deploy `sweet-id`, then run TESTING "Sign-up, activation, login" items 6-7** (needs a phone; also listed under #18).
- Original problem, kept for history:
- Activation registers the phone (step 1) **before** the Candy Key words (step 3). If activation is abandoned or fails after step 1, the account has a registered phone but no keys.
- Logging in from any other device (or this phone after its record is lost: reinstall, cleared data) returns `needs_device` + `not_activated`; `Auth.tsx` shows "Finish activating it on your phone first" and there is no pending request to approve. The only way out is a new sign-up. A web sign-up with **no** phone registered does **not** have this problem: `decideLogin` lets it in with the password alone.
- Not fixed. Options for the owner: allow password-only login while `activated_at` is null even if a phone is registered (weakens the "no password-only" rule for accounts that have no keys yet), or register the phone only together with activation. Also covered by the unactivated-account tests in #18.