# How to test Sweet

## Automatic tests (on the PC)
```
npm test
```
112 tests (2026-11-21), covering:
- **Crypto core:** official RFC test vectors, cross-checks against a second library, tamper and fuzz tests, and frozen v1 samples that must always open.
- **Sweet ID server rules:** `supabase/functions/sweet-id/logic.test.ts`
- **Candy Key and key-tree checks:** `src/lib/sweetId/__tests__/`

⚠️ Never edit `src/lib/crypto/__tests__/v1-fixtures.ts`. If those fail, the code is wrong, not the file.

Typecheck: `npx tsc --noEmit -p tsconfig.app.json`. One old error is known: FriendList `isOnline`.

## Test devices
- **Phone 1:** Redmi 13C (adb id `75EQMVFU5L7LINYT`). Activated test account, fingerprint registered.
- **Phone 2:** Xiaomi 2409BRN2CA (adb id `7T5T85CENNXWQC5P`). Its USB link drops often.
- **PC website:** `npx vite --port 5173`, then open http://localhost:5173. It acts as a "computer" device.
- On Xiaomi phones the **"Install via USB" prompt lasts about 5 s, and Install is on the LEFT** (Deny is on the right).

The 🧪 test panel was removed in 2f.

## Feature tests (what to try, what should happen)

### Sign-up, activation, login (2c)
1. Sign up with username, display name and password. The activation reminder appears.
2. Activate: fingerprint, then 12 words (copy button works), then retype 3. A wrong word turns its box red.
3. The done screen offers Shared phone protection.
4. Log out, then log in: it asks for your fingerprint.
5. A wrong password says "Wrong username or password". An unknown user gets the **same** message.
6. (#52, after deploying `sweet-id` 2026-12-16) Sign up on the web (no phone). Log in on a second browser with the password only: it works. Log in on the Android app with the password only: it works and shows the activation popup.
7. (#52, needs the phone) On the phone start activation, add the fingerprint, then close the app before the words step. Clear the app's data (or use another browser) and log in with the password only: it must NOT say "finish activating on your phone"; it logs in. Activate normally afterwards: it works and the Devices tab shows ONE phone. An activated account must still ask for the fingerprint (item 4).
8. (Session limit, after pasting the migration + deploying) Unactivated account: log in on browser A, then on browser B (both web): A is signed out (within about an hour, or on its next refresh), B works. Log in on the Android app: it works and B stays signed in (different platform). Two tabs logging in at once: only one survives.
9. (Session limit) Activate in the app: Supabase table `sweet_unactivated_sessions` has no row for the account; a second computer can then join with Candy Match. An already-activated account is never signed out by logging in on web + app.
10. (Finish-in-the-app screen) Unactivated account in a browser, tap the popup button ("How to activate"): Android browser shows the 3 steps + Download (disabled with "Not available yet" until an APK is published); iPhone browser shows "isn't ready yet"; computer shows steps + Copy page address. Not now closes it (there is no Log out button on this screen). The "N days left" line is above Download / Copy page address and the Not now button does not touch them. Look at it at full / reduced / minimal performance.
11. (Sign-up note) The Sign Up tab in a browser shows the note (red on iPhone); inside the Android app it shows nothing.

### Candy Match (2d)
1. Log in on a new device (phone 2 or the PC). It shows "Approve from your phone".
2. On phone 1, the Sweet chat (🍬, badge, not pinned) shows a request card. It appears live, without reopening the app.
3. "This was me" shows 4 candies on both screens. "Yes, approve" asks for the fingerprint (+ PIN if on). The new device logs in.
4. Full slots: the card asks which device to remove and shows names with date + time.
5. The official chat has no typing box, no calls, no reactions and no "View Profile".

### Devices + logout (2d)
- Settings → Devices lists phones and computers (x of 2 each), "This device", added date + time. Removing a device needs fingerprint + PIN.
- Log out on a phone offers "Log out" (keep the phone) or "Log out and remove this phone".
- ⚠️ Known bug: logging out on a PC doesn't remove it (OPEN_PROBLEMS #1).

### Recovery (2e-1)
1. **Forgot password + phone approval:** "Lost your phone or forgot your password?" → username + 12 words → tick "I forgot my password" → new password → "I still have one of my phones" → approve on the phone. The new password works.
2. **Lost devices:** choose "I lost all my devices". The phone gets a red alert → "It wasn't me, cancel it". The waiting device shows "Recovery cancelled" (it checks once a minute).
3. The Candy Key box shows only a neutral count and marks misspelled words. It never confirms that the key is right.

### Important actions (2e-2)
1. Settings → Account Settings → **Shared phone protection** → set a PIN (twice) → fingerprint.
2. Approve a new sign-in. It asks for the PIN. A wrong PIN shows "N tries left"; 5 wrong locks it for 15 minutes.
3. **Make a new Candy Key:** warning, 12 new words, retype 3, fingerprint + PIN. The old words stop working.
4. **Change password:**
   - typing your current password as the new one turns the field red, says "Both fields must be different", and keeps the button disabled.
   - with the Candy Key: instant.
   - with approval from the other phone: a request appears in the Sweet chat, and the waiting screen updates **instantly** (realtime) once approved or denied.
5. **Unactivated limits:** a fresh, unactivated account can send 10 messages per 24 h. The 11th is refused and explained. It gets 1 friend request ever and 1 friend at most. It's deleted after 7 days by a daily job.

### Switch-over (2f)
1. The login screen shows only Login / Sign Up with a username. No email field and no "Old email login" link.
2. The main button says why it's disabled (e.g. "Enter your username.", "Choose an available username.").
3. Settings → Log out always opens the keep/remove-device sheet. Account Settings always shows the security section.
4. Email sign-up is refused by the server, even outside the app. In bash, with the values from `.env`:
   `curl -s -X POST "$VITE_SUPABASE_URL/auth/v1/signup" -H "apikey: $VITE_SUPABASE_ANON_KEY" -H "Content-Type: application/json" -d '{"email":"x@gmail.com","password":"Aa1!aaaaaa"}'`
   The answer must contain "Sign-up is only possible in the Sweet app." and no new user may appear in Authentication → Users.
5. After the wipe: a phone that was signed in shows "This account no longer exists, so this device has been signed out." on the next open and returns to the login screen.
6. Fresh start: sign up on phone 1, activate, sign in on phone 2 with Candy Match, sign in on the PC, chat between two new accounts.

### Encrypted chats: 3a (keys)
Nothing is visible in the app yet (3b connects it to chats).
1. Paste `supabase/migrations/20261120120000_e2e_keys.sql` in the SQL Editor. It must finish with "Success".
2. Check in the SQL Editor: `select count(*) from chat_key_epochs; select count(*) from chat_key_copies; select count(*) from e2e_device_keys;` all return 0 without errors.
3. Unit tests: `npm test` (keys, chain, signatures, pins).

### Encrypted chats: 3b (messages): ✅ passed 2026-11-21 (item 5 offline → #14; item 9 not checked → #10)
Setup: paste `20261120130000_e2e_messages.sql`, deploy `send-sweet-push`, install the new build on both phones (and reload the PC site).
1. **Send between two activated accounts** (phone 1 ↔ phone 2): text, emoji, a reply, an edit. Everything shows normally on both sides, live.
2. **Server sees nothing:** in the dashboard, Table Editor → `messages`: the new rows have `content` empty, `type` = `e2e`, and a long `enc` value.
3. **Chat list preview** shows the real last message on both phones (and after restarting the app).
4. **Push notification** on the other phone says "Sara 🍬 / New candy 🍬" (never the text).
5. **Offline:** turn on airplane mode, send a message (it waits), turn it off: it's delivered and readable.
6. **Delete for everyone:** the bubble becomes "deleted" on both phones; in `messages` the row's `enc` is now empty.
7. **PC + phone of the same account** both read the chat (each device has its own chain).
8. **Unactivated account** (fresh sign-up, don't activate):
   - its chat shows "Not activated: up to 50 characters…" with a counter; a 51st character turns it red and sending explains why (the text stays)
   - no call buttons; tapping a reaction says "Activate your account to react"
   - the ACTIVATED person's side shows "⏳ Waiting for X to activate…" instead of the message box, and no call buttons
9. **Background wipe:** send a message, switch to another app for a moment, come back, send again: it still works (keys reopen silently).
Photos/voice/files still upload as before: their captions/names are locked, the files themselves are encrypted in Phase 4.

### Encrypted chats: 3c-a (reactions): ✅ passed 2026-11-21 (item 5 offline waits for #14)
Setup: paste `20261121120000_e2e_reactions.sql` (it deletes the old test reactions), install the new build, reload the PC site.
1. React to a message on phone 1: it appears on the other device **live**, and still after restarting both apps.
2. Change the reaction, then remove it: both sides follow.
3. Both people react to the same message with the same emoji: it shows "2".
4. **Server sees nothing:** Table Editor → `chat_reactions`: one row per person per chat, with a long `enc` value; no emoji and no message id anywhere.
5. **Offline:** airplane mode, react (it shows on your screen), airplane mode off: the other device gets it within a few seconds.
6. **Unactivated account:** tapping a reaction says "Activate your account to react". In a "waiting for activation" chat, it says "Reactions open once this person activates their account".
7. Phone + PC of the same account react at nearly the same moment in the same chat: both reactions survive.

### Encrypted chats: 3c-b (delete for everyone): ✅ item 1–2 passed 2026-11-21; item 3 Clear chat ❌ → #15; item 4 waits for #14
1. Delete one of your messages "for everyone" (PC and phone both open on the chat). Both sides should show "This message was deleted".
   **If an error appears on screen** ("Couldn't delete it for everyone: …"), send the exact text: it's the cause of OPEN_PROBLEMS #8.
2. In the dashboard, Table Editor → `messages`: that row has `is_deleted` = true and `enc`/`sig` empty.
3. Chat menu → Clear chat: your messages become "deleted" on both sides.
4. (With #14 fixed) Offline: delete for everyone, reconnect: the other side sees it deleted.

### Encrypted chats: 3c-c (GIF link locked): ✅ passed 2026-11-21
No server change. Install the new build, reload the PC site.
1. Send a GIF from the keyboard: it shows normally on both sides, live, and after a restart.
2. **Server sees nothing:** Table Editor → `messages`: the GIF's row has `type` = `e2e` and **`media_url` empty**.
3. The chat list preview says "🎞️ GIF". Replying to the GIF shows it in the reply preview.
4. An unactivated account can still send a GIF (not encrypted, as decided).

### Encrypted chats: 3c-d (old messages encrypted at activation): ⏳ pending → OPEN_PROBLEMS #30
Needs: one activated account (A) and a FRESH account (B, signed up but not activated).
1. B sends A a few short messages (≤ 50 characters). Dashboard → `messages`: B's rows show plain `content`.
2. Activate B on the phone (fingerprint + Candy Key).
3. Within a few seconds: B's old rows now have `content` empty, `type` = `e2e`, and an `enc` value. Same times, same order.
4. Both sides still read B's old messages normally; they are NOT marked "edited". B's "Not activated" bar disappears from the open chat right away.
5. A and B can now message each other normally (encrypted).

### Encrypted chats: 3d (encrypted ticks + unread counts + "Saved"): ✅ passed 2026-11-22 (after fixing the tick flash and the official-chat badge); item 4 → #17; unactivated → #18
Before testing, in this order: (1) deploy `sweet-id` (`npx supabase functions deploy sweet-id --no-verify-jwt`), (2) paste
`supabase/migrations/20261122120000_e2e_receipts.sql` in the SQL editor, (3) install the new build, reload the PC site.
If the SQL stops with "Still uses messages.delivery_status, fix these first: …", send that text (a function made outside the migrations still writes the old column).
1. **Read ticks live:** A sends B a message (one grey tick). B opens the chat: within ~3 s A's message turns into two blue ticks, without reloading.
2. **After restart:** close and reopen both apps: the same ticks show.
3. **Unread badges:** B gets 3 messages with the chat closed: badge "3". Open it → 0. The "Unread messages" divider sits above the first new one.
4. **Two devices:** B has phone + PC. B reads the chat on the PC: the phone's badge for that chat drops to 0 live (or on the next list load).
5. **Saved (offline):** airplane mode, send a message: it shows a 💾 "Saved" icon (not "Waiting to reconnect"). Airplane mode off: it changes to one tick by itself.
6. **Server sees nothing:** Table Editor → `chat_receipts`: one row per person per chat with a long `enc`; no message id or time inside readable columns. `messages` has **no `delivery_status` and no `status` column** any more.
7. **Theme change** still works (Chat theme → "Both of us"): the note appears in the chat (its function no longer writes the dropped columns).
8. Unactivated, "waiting" and official chats: no read ticks, but unread badges still work. A new official Sweet message still arrives (sweet-id no longer writes the dropped columns).

### Encrypted chats: 3e-a (Refresh keys + 🔒 explanation): items 1, 4, 6, 7 ✅ 2026-11-22; items 2, 3, 5 → OPEN_PROBLEMS #21
No server change. Install the new build, reload the PC site.
**Good to know:** Refresh keys changes only the **chat key** (what locks the messages). It does NOT change your **account keys**, so
the Candy Check candies stay the same and the other person sees **no warning**. That is correct. (The warning only appears when someone
uses "Reset my keys", 3e-e.)
1. ✅ Open an encrypted chat: at the top there is "🔒 Messages are end-to-end encrypted. Tap to learn more." The sheet opens and closes (Got it, X, outside, Back).
2. Chat menu (⋮) → **Refresh keys** → confirm → "New keys made…".
   **Check in the database:** Supabase dashboard → **Table Editor** (left menu) → table **chat_key_epochs** → click **Filter** → `chat_id` *equals*
   the chat id (it is the `chat_id` of any message of that chat in the `messages` table) → click the **epoch** column header to sort, newest
   at the top. The top row must have `reason` = **refresh**, `created_by` = your user id, and `created_at` = the moment you pressed it.
3. Send a message after it: both people read it normally (it uses the new key). In the same table, the next message's row in `messages` has
   `key_epoch` = that new epoch number.
4. Open the menu again: the button is greyed out and says "You can refresh again in 59 min", plus "Keys refreshed 1 min ago". The other person's menu says the same (the hour counts for the whole chat).
5. **Offline:** turn on airplane mode, open a chat you opened before, open the menu: the button says "You're offline. Connect to make new keys." and still shows "Keys refreshed … ago" (saved on the phone). It must NOT say "Checking this chat's encryption…". The 🔒 line also shows offline.
6. **Saved Messages:** the line at the top says "Only you can read your Saved Messages. Tap to learn more."
7. Official Sweet chat: no Refresh keys button and no 🔒 line.
(Unactivated-account part: OPEN_PROBLEMS #18.)

### Encrypted chats: 3e-b (Candy Check + key-change warning): ⏳ pending → OPEN_PROBLEMS #31 (code changed to 6 candies + 10 characters on 2026-11-22; item 5 = 3e-e item 7)
No server change.
1. In an encrypted chat with a friend: chat menu → **Candy Check**. Both phones show the **same** 6 candies and the same 10 characters (like `k3x9q-7mzp2`, with `-` or `_` in the middle). The screen also explains how to compare when far apart.
2. "It matches ✅" → a shield ✅ appears next to the friend's name in the chat header; reopening Candy Check says "You checked these on …".
3. "It doesn't match" → the explanation shows; "Compare again" goes back.
4. The 🔒 sheet has a "Candy Check" part with "Open Candy Check →".
5. **Warning bar** (owner: test after 3e-e exists, with a real "Reset my keys"; or fake one on the PC site): F12 → Application → Local Storage → key `sweet.e2e.pins.<your id>` → change one character of the friend's value → reload and open that chat.
   - A red bar right under the chat header: "<name>'s security keys changed" with **Check candies** and **Accept**. On the phone it's a slim bar.
   - Tap the text → the explanation (likely: they reset keys; possible: a hacker) with the fix.
   - **Accept** → "Accept without checking?" with Check candies / Accept anyway / Cancel. "Accept anyway" → the bar goes away (no ✅).
   - Fake it again → Check candies → It matches → the bar goes away AND the ✅ appears.
   - While the bar shows, sending still works.

### Encrypted chats: 3e-c (key archive packing): ⏳ pending → OPEN_PROBLEMS #23 (migration 12 already pasted)
Before: paste `supabase/migrations/20261122130000_e2e_key_bundles.sql` in the SQL editor, install the new build, reload the PC site.
Your keys are all younger than 7 days, so use the **test switch** on the PC site: F12 → Application → Local Storage → add key
`sweet.dev.packAgeDays` with value `0` → reload. (It packs every chat key except each chat's newest one, on every app open.)
1. Wait ~10 s after the reload. Dashboard → Table Editor → **chat_key_copies** → filter `user_id` = your id: only the NEWEST epoch of each chat is left for you.
2. Table **chat_key_bundles** → filter `user_id` = your id: one row per chat, with `from_epoch` / `to_epoch` covering the packed keys.
3. **Old messages still open** on the PC, scroll up in a chat with history from several days/refreshes: everything reads normally, nothing says "couldn't be opened".
4. **Phone too:** open the same chats on the phone: old messages still open (the phone opens the PC's bundle: it's sealed to your account, not to one device).
5. Send new messages both ways: normal.
6. Remove the test switch afterwards (delete the `sweet.dev.packAgeDays` key).
7. (Later) A new device joined with Candy Match reads old messages.
(Unactivated-account part: OPEN_PROBLEMS #18: no packing runs for an unactivated account — it has no keys.)

### Encrypted chats: 3e-d-1 (rooted / modified phone: own checks, warning, switch, protective mode): ✅ items 1–5, 7, 8 passed 2026-11-26 (owner); item 6 (hourly `time` keys) → OPEN_PROBLEMS #27
No server change. The **test switch** fakes findings: Local Storage key `sweet.dev.fakeRoot` = `su` (or a comma list: `su,hooking`).
On the PC site: F12 → Application → Local Storage. On the phone: plug it in, open `chrome://inspect` on the PC → Sweet → Inspect →
Application → Local Storage. Remove the key after testing.
1. **Real check on the Redmi (no switch):** nothing shows, and Settings → Account → Sweet ID security has NO "Rooted device" row.
   (If a warning appears, tell me exactly what it lists: it may be a false alarm to look at.)
2. **Fake a finding** (`su`) → reload / reopen the app → the warning "This phone looks rooted or modified" lists "Root access (su)" with
   the explanation. "Remind me next time" closes it; reopen the app → it's back.
3. Settings → Account → Sweet ID security: a **"Rooted device"** row (red shield) with the switch OFF and "Found: Root access (su)".
   Tap → confirm sheet → "I understand, turn on" → switch ON, text "On: no warning. Protective mode stays on…". Reopen the app → no warning.
   (The warning's own button "I understand, turn on 'Rooted device'" does the same.) Turning it OFF → the warning is back on the next open.
4. **New kind:** switch ON, then change the fake to `su,hooking` → reopen → "Sweet found something new on this phone" listing ONLY the
   hooking tool. The row says "Something new was found (A hooking tool)…".
5. **Clean again:** delete the fake key → reopen → no warning, the row is gone. Put `su` back → the warning returns (the switch was forgotten).
6. **Protective keys** (fake on, in one encrypted chat): send a message. Dashboard → `chat_key_epochs` for that chat: a NEW row is
   added only when the newest key is ≥ 1 hour old and you send; its reason is **`time`** (never `protective`). Don't send for a while →
   no new rows (idle hours cost nothing). The other person sees nothing different.
7. **Still works after wipes:** with the fake on, send, wait ~40 s, send again; turn the screen off and on, send again; read old messages
   (scroll up). Everything opens normally (keys reopen silently in a few ms).
8. On the PC site with no fake: nothing changes (checks exist only in the phone app).
(Unactivated-account part: OPEN_PROBLEMS #18.)

### Encrypted chats: 3e-d-2 (hardware chip check: block Candy Key actions on a 🔴 phone): ✅ items 1–4, 6, 7 passed 2026-11-27 (after 2 fixes, see SESSION_LOG session 8); item 5 → OPEN_PROBLEMS #28
Before: `sweet-id` deployed; the phone runs a build signed with the release key (DEV_SETUP "Release signing key"), and the
secret `SWEET_APP_CERT_SHA256` is set. The test switch is the secret `SWEET_ATTEST_TEST_RED` (your user id, or `all`): it makes the
server treat the phone as 🔴. **Remove it after testing.**
1. **Normal (no test switch):** Settings → Account → Sweet ID security → Make a new Candy Key → a short "Checking this phone's security
   chip…" → the words show as before. Cancel (don't save) unless you want new words.
2. **Test switch ON** (secret = your user id, redeploy not needed for secrets): Make a new Candy Key → **"Not on this phone"** sheet with
   "test mode…" in the reasons → OK → the flow closes. No words were shown.
3. Change password → choose "With my Candy Key" → same block sheet; the choice is not selected. Choosing "approval" works, and on
   Continue a **warning** sheet ("This phone may not be safe") offers Cancel / Continue anyway.
4. Approving a new device (Candy Match card) and approving a password change: the warning sheet first; Cancel = nothing approved.
5. (Optional, logged out, secret = `all`) Recover your account on the phone: the block sheet shows BEFORE the form can be filled, then
   it goes back to login.
6. **Test switch OFF** again (delete the secret): everything works normally. Dashboard → `sweet_challenges`: no rows pile up (passes are
   single-use and cleaned up).
7. PC website: none of this appears (no chip there).
(Unactivated-account part: OPEN_PROBLEMS #18. Activation shows a WARNING, never a block — needs a fresh account to see.)

### Encrypted chats: 3e-e (Reset my keys): 🟡 items 1, 2, 9 ✅ 2026-11-27 (first reset, after 2 fixes); items 4–8, 10 need a SECOND reset with old messages → OPEN_PROBLEMS #29 (owner has no phone right now)
Before: migration 13 `20261127120000_e2e_key_reset.sql` pasted, THEN `sweet-id` deployed. PC website logged in (it will be signed out).
Best with a second account in a chat with you (to see the "keys changed" bar = also 3e-b item 5).
1. **Settings → Account → Sweet ID security → "Reset my keys"** (red circle arrow): subtitle "Never used…". On the PC the row is greyed
   out with "Do this on your phone".
2. Tap it → explanation → Continue → **list of your other devices** ("These devices will be signed out") → Continue → short chip check →
   **password** (Continue stays disabled until typed) → **12 new words** (write them down) → retype 3 → "Reset my keys" → PIN (if on) →
   **fingerprint** → "Making your new keys…" → **"Your keys were reset"**.
3. **Wrong password** once: "That password isn't right. Nothing was changed." and you're back on the password step; the SAME words are kept.
4. **PC:** signed out (reload if it was open). Log in again → Candy Match → approve on the Redmi → the PC reads OLD messages and new ones.
5. **Old messages** on the Redmi: everything still opens, nothing says "couldn't be verified" (old device keys are trusted through the
   vouch chain).
6. **New messages:** send one in a chat → Dashboard `chat_key_epochs`: a new row with reason **`reset`** for that chat (one per chat, on
   your next send only). The other person reads it normally.
7. **Your contact's phone:** the warning bar "<you>'s security keys changed" appears in your chat; Candy Check shows a NEW code (= 3e-b item 5).
8. **Old Candy Key:** no longer works (e.g. Recover account on another device with the old words → "wrong"). The new words work.
9. **72 hours:** Settings row now says "Last reset 1 min ago. You can reset again in 2 days" and is greyed out.
10. Dashboard: `sweet_accounts.identity_generation` = 2, `e2e_identity_history` has 1 row (generation 1), old `e2e_device_keys` rows have
    `revoked_at` set, and the Redmi has a NEW row (generation 2).
(Recovery-alert button "Reset my keys (recommended)": shows on a phone in a waiting recovery alert; tested with #28 or later.
 Unactivated part: not applicable — unactivated accounts have no keys to reset; the row isn't useful there, see OPEN_PROBLEMS #18.)

### Encrypted chats: 3f (unused columns dropped): 🟡 migration 14 pasted 2026-11-28; checks found the "first message stays Saved in a new chat" bug (fixed, see SESSION_LOG session 10); online dot OK (owner, see #36); rest not re-run
Order first: `sweet-id` deployed → new app installed on the phone → migration 14 `20261127130000_drop_unused_columns.sql` pasted.
1. **Dashboard → Table Editor:** `profiles` has no `is_online` / `push_subscription`; `chats` has no `theme` / `last_message`.
2. **Friends tab** (phone + PC): list loads, friend search finds people, nothing in the console about `is_online`.
3. **Green dot:** open the app on both devices → the dot shows online at once and goes off when one closes (realtime presence).
4. **Last seen:** close Sweet on one device → the other shows "last seen just now"; after a few minutes it counts up (heartbeat).
5. **Chats:** chat list, a direct chat header, Saved Messages and Locked Chats all open; a chat's theme ("Just me" / "Both of us")
   still works and the theme note still appears.
6. **New friend chat:** start a chat with a new friend from the Friends list → it opens and the first message sends.
7. **Notifications:** Notifications tab → **Sweet Pulse** test → all steps green and the test notification arrives (push uses `push_subscriptions`, not the dropped column).
8. **New account sign-up** (if a test one is made): works (sign-up no longer writes `is_online`).

### Phase 4 Part A, A1 (location messages + Sweet's built-in map): ✅ tested on the phone 2026-11-28 (owner: "it worked"; after 3 fixes: permission prompt, Location-off message, bubble fit). Not reported separately: item 5 (Network check, PC) and item 8 (Minimal level)
On the PC website (`npx vite --port 5173`), in **Saved Messages**. Keep F12 → **Network** open the whole time.
1. **Picker:** attachment menu → Location → "Pick Your Spot" shows the whole world (Sweet's own map) + "Finding your location…".
   - Allow location → the map moves to you, 💗 pin + a light circle; under the map: numbers + "± N m".
   - Block location (or no GPS) → a red box says why; **no pin**; "Send this spot" is greyed out with "Tap the map to place the pin first."
   - Phone only: first time ever → Android asks "Allow Sweet to access this device's location?". Phone Location switch OFF → red box
     "Your phone's Location is turned off" + **Turn on Location** (opens the settings); turn it on, come back → it finds you by itself.
     (It must NOT start in London.)
2. Tap the map → the pin moves; text says "placed by hand". "Use my location" brings it back to you.
3. **Send this spot** → a "Sweet Spot" card with Sweet's map picture and the 💗 (its tip on the spot). Chat list shows "📍 Location".
   Reply to it → the quote says "📍 Location". Your typed draft (if any) is still in the box.
4. **Open map** → full screen: zoom in/out (city level, no streets), "Copy numbers" → green "Copied…", "How far is it?" → "… from you"
   (or a short reason). No "Open in another map app" button on the PC. Esc / browser Back closes it.
5. **Nobody else asked:** in Network, filter `yandex`, `openstreetmap`, `google`, `maps`: **nothing**. Only `/map/…json` files from
   your own site (and nothing at all the second time: they're kept).
6. **Not a location:** send the text `I hate google maps 1,2` → stays normal text (no map card) and **can be edited**.
7. **Offline:** after a card was shown once, Network → Offline, reload → the card picture still shows; the full map shows the areas
   you already looked at.
8. **Performance:** Settings → Performance → Reduced or Minimal → the card's heart doesn't bounce, the pin doesn't pulse, zoom isn't animated.
9. **Dashboard** → `messages`: the new row's `type` = `e2e`, `content` empty (the place is inside the lock).

### Phase 4 Part A, A2: GIFs REMOVED (owner, 2026-12-05) — test after the next APK is installed
1. Open a chat → open the Sweet keyboard → emoji page: there is no "Gif" button any more; emojis still work.
2. No "GIF Studio" anywhere; nothing in the app searches for GIFs.
3. An old GIF message (if any exists in a test chat) shows "🎞️ GIF (GIFs are paused…)" and the picture is never loaded (DevTools Network on the PC: no request to giphy.com at all).
4. Chat list preview of such a message still says "🎞️ GIF".
Setup (owner): create a NEW Giphy key (developers.giphy.com), then in the project folder:
`npx supabase secrets set GIPHY_API_KEY=<new key>` and `npx supabase functions deploy sweet-gif --no-verify-jwt`.
1. Keyboard → GIF → Discover: trending GIFs appear (pictures load through the server).
2. Type a search word: results change; clear it: trending again.
3. Network check (PC, DevTools → Network): **no request to giphy.com** from the app, only `sweet-gif` calls (a sent GIF's link is the one exception until 4b).
4. Internet off: GIFs show "Couldn't load" (by design: Giphy forbids storing copies, nothing is kept on the device); searching shows the red "Couldn't reach GIF search" + Retry.
5. GIF Studio (big panel): search works; paste a normal https `.gif` link: it previews; paste `http://...` or `https://127.0.0.1/a.gif`: red "That link can't be used"; paste a web-page link: "That link is not a picture".
6. 40+ searches in a minute: "Too many GIF searches, wait a moment."
7. Send a GIF from the library and from Discover: still arrives as before.

### Phase 4 Part B, 4a (file lock, crypto core only): ✅ tested by `npm test` 2026-12-05 (40 tests in `src/lib/crypto/__tests__/media.test.ts`; 205 tests total). No phone or screen part. 50 MB lock+unlock took ~2.6 s on the PC and stored +2.0% (Padmé). **Pending (phone, with 4b):** speed of locking a big file on the Redmi + Minimal level (yieldEvery 2).

### Phase 4 Part B, 4b (locked photos): 🧪 built 2026-12-05. `npm test` part ✅ (228 tests: codec, lock, transport, cache). Real checks wait for migration 15.
Setup (owner): Dashboard → SQL Editor → paste `supabase/migrations/20261205120000_e2e_locked_media.sql` → Run. Then on the PC use the new app (`npm run dev`).
1. In a chat (or Saved Messages) send a photo. It shows in the bubble, ticks work.
2. Dashboard → Storage → **locked-media**: one file named `<chat id>/<32 hex characters>`, no extension, no readable name. Download it: it is unreadable junk (not a picture). Its size is a bit bigger than the photo (padding).
3. Dashboard → Table editor → `messages`: the new row has `media_url` EMPTY and `type` = `e2e`; nothing about a photo is readable.
4. Reload the app: the photo is still there (from the device copy). Clear the photo cache in the Storage tab, reopen the chat: it downloads + opens again (blurred preview first, at the Full effects level).
5. Network check (DevTools): the only request for the photo is to `.../storage/v1/object/authenticated/locked-media/...`; **no request to `locked.sweet.invalid`**, no request to any outside site. ---- i could not varify it
6. Photo viewer: open the photo, swipe, Download: the saved file is the real photo. Heart (keepsake) works.
7. Offline: turn the network off, send a photo: it shows "Saved"; turn it on and reopen/restart the app: it sends (outbox) and shows 2 normal ticks after the other side reads. One locked file in storage (no orphan).
8. A photo over 44 MB (use a big one, or temporarily test with a video file picked as photo): red message "That file is too big. The limit is 44 MB."
9. Second person (phone / second account) receives and opens the photo → **pending list (needs a second device)**. ---- i don't have any photo over 44mb
10. Unactivated account (→ OPEN_PROBLEMS #18): gallery, video, place, file and mic buttons are greyed out; tapping shows "Activate your account to send photos, files, voice, video or places…"; the line above the input says why; a direct database insert of an `image`/`location` message by that account is refused (`SWEET_NO_MEDIA`). ---- will be done along with open problems of unactive account testings
11. Minimal effects level (Settings → performance): the photo box is a plain colour before the photo (no blurred preview); sending still works and the screen doesn't freeze.

> **Rule for every new test (owner, 2026-12-05):** use real-shaped data (real ids such as the 73-character direct chat id, real sizes), test each limit and limit + 1, and trace the real flow. Green tests with toy data have already hidden two real bugs.

### Phase 4 Part B, 4c (locked voice notes + documents): 🧪 built 2026-12-05. `npm test` ✅ (246 tests). Run AFTER 4b's checklist works (same bucket, migration 15 already pasted).
1. Record and send a voice note in a chat. Dashboard → Storage → **locked-media**: a new file `<chat id>/<32 hex>`, unreadable. Table editor → `messages`: `media_url` empty.
2. The voice bubble shows the length (e.g. 0:07) at once. Tap play: it plays (a short "download" moment first is normal). Waveform appears.
3. Reload the app, tap play again: still plays (downloaded again, nothing is kept). Network offline + never played: "Voice note unavailable" (no crash, no endless spinner).
4. Send a document (PDF and a Word file). The bubble shows its real name and size ("2.3 MB • Tap to save"). Storage → locked-media: the file name is NOT the document's name and has no extension. ---- ok wait, it can be mistake in my test but please once see how my app write the name like do it put ".+file type" at the end of name? also my app don't have any type of file oppener and in web-desktop version it download the file but in mobile apk it simply does nothin but show opening lock for a split seconds
5. Tap the document: it downloads under its real name and opens in your PDF/Word viewer; the saved bytes are identical to the original (compare the file size / open it). A name like `../x.exe` can't escape the downloads folder. ---- there is no file viewer in my app, name 
6. Pick a document over 44 MB: red message "That file is too big. The limit is 44 MB." at once, before sending. ---- i don't have any doc over 44 mb
7. Offline: send a voice note and a document with the network off ("Saved"), turn it on and restart: both send, one file each in storage (no orphan). ---- previous sent vioce note can't be played in offline mode ---- offline system doesn't work in mobile yet as pending problem but pc version passed test
8. Second person receives and plays/saves → **pending list (needs a second device)**. Unactivated account (→ OPEN_PROBLEMS #18): mic / file buttons greyed with the explanation. ---- didn't understand the test
9. Network check (DevTools): voice + documents only talk to `.../storage/v1/object/authenticated/locked-media/...`; none to `locked.sweet.invalid` or any outside site. ---- i could not varify it

### Phase 4 Part B, 4d (locked videos + the player): 🧪 built 2026-12-05. Unit tests: `videoPlayer.test.ts` (19) + streaming download tests (8). **The player UI itself has NOT been run in a browser yet.** Run after 4b/4c work (same bucket, migration 15).
1. Record a video note (camera) and send it. Storage → locked-media: a new unreadable file; table `messages`: `media_url` empty. The bubble shows the video at once (sent from this phone), tap to play. ---- record video note need upgrade (add in pending list)
2. Pick a video file from the gallery/computer and send it. Same checks. A video over 44 MB: red "too big" message when you PICK it. ---- my app don't have the video sending option right now
3. Reload the app: the bubble shows a blurred preview, the length and size ("0:12 • 4.1 MB") and a play button. Tap: "Downloading 45%" with a Cancel button; cancel works (button returns to play); play again: it plays.
4. Player controls: play/pause; drag and tap the seek bar; time shows elapsed / total; mute + volume (open the full-screen viewer); speed button cycles 0.5x…2x; double-tap the left/right side = -10 s / +10 s; full-screen button opens the viewer (continues from the same second); Esc or ✕ closes it; picture-in-picture button (where the browser has it). ---- there are two full screen buttons on each video and both work same remove the top right one
5. Keyboard on the PC (click the video first): Space/K play-pause, ←/→ ±5 s, J/L ±10 s, ↑/↓ volume, M mute, F full-screen, </> speed, 0-9 jump. Typing in the chat box must NOT trigger any of these.
6. Two videos in one chat: playing one pauses the other. Scroll a playing video out of view: it pauses.
7. A video recorded in the browser (webm): the seek bar and total time work (length is measured on pick/record).
8. A changed/removed file: "This video was changed on the way…" / "This video is no longer available." (Dashboard → Storage: delete the file by hand to test).
9. Offline: send a video with the network off ("Saved"), turn it on + restart: it sends (outbox), one file in storage. A received video can't be watched offline (pending #43).
10. Network check: video traffic only to `.../storage/v1/object/authenticated/locked-media/...`. ---- i could not varify it
11. Minimal effects level: preview is a plain colour, controls stay visible, no animations; Reduced: no blur. **Phone (Redmi): webm/mp4 playback, speed, memory with a 40 MB video → pending list. Second person → pending. Unactivated account (#18): video button greyed + explanation.**

> **4d player check done by me (2026-12-05, headless Chrome on the PC, temporary test page, 40 checks, all passed):** a real browser-recorded webm (length "infinite") gets its length measured, preview ≤ 3000 chars; tap-to-play; controls auto-hide at Full and stay visible at Minimal (no transitions there); Space/K, ←/→, 0-9, M, >/<; typed letters do nothing; seek bar click + drag; double-tap right/left = skip, kept inside the video; single tap toggles; speed + mute buttons; playing a 2nd video pauses the 1st; a broken video shows "can't be played"; expand opens the full-screen viewer at the same second and the bubble pauses; volume slider; Esc closes; no console errors. **Still for the owner / phone:** the real download from storage (needs a real chat), a second person, picture-in-picture, real touch, the Redmi.
