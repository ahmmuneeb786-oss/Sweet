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
- [ ] **3c-d** (TESTING.md 3c-d): B's plain messages get encrypted when B activates.
- [ ] **3d ticks:** no read ticks in B's chats (one tick only), no errors; unread badges still right; after B activates, read ticks work.
- [ ] **3e-a Refresh keys:** in B's chats the button is greyed out with "Activate your account to use encryption keys." In A's
  "waiting for activation" chat with B it says "Available once B activates their account." No 🔒 line in either.
- [ ] **3e-c key packing:** nothing happens for an unactivated account (no errors); after activation it packs normally (needs keys older than 7 days, or the test switch).
- [ ] **3e-b Candy Check:** no "Candy Check" in the menu and no key-change bar in chats with B (B has no keys yet); after B activates, Candy Check works.
- [ ] **3e-d-2 chip check:** with `SWEET_ATTEST_TEST_RED` = B's user id, B's activation shows the WARNING (never a block) and can continue.
- [ ] **3e-d-1 rooted phone:** with the fake switch (`sweet.dev.fakeRoot` = `su`) on B's phone: the warning and the "Rooted device" switch still show; nothing errors (B has no chat keys, so protective mode has nothing to do); after B activates, protective keys work.

### 4. Native status/navigation bar colours don't apply in the Android app
- `SweetChromePlugin.java` + `src/lib/native/systemBars.ts`. Deferred since Phase 0.5.

### 5. Typecheck error (old): `src/components/FriendList.tsx` `isOnline` is never read

### 6. `npm run lint` fails
- `package.json` has `"type": "commonjs"`, so `eslint.config.js` (ESM) can't load.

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

### 12. Map pictures and GIF search go to outside companies (found 2026-11-21)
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

### 23. 3e-c "key archive packing" test not done yet (2026-11-22)
- Built and installed; migration 12 (`chat_key_bundles`) is pasted. TESTING.md → 3e-c: on the PC site set Local Storage
  `sweet.dev.packAgeDays` = `0`, reload, then check `chat_key_copies` (only each chat's newest key left), `chat_key_bundles`
  (one row per chat), and that old messages still open on the PC AND the phone. Remove the switch afterwards. **Pending test.**
