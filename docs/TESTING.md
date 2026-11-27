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

### Encrypted chats: 3c-d (old messages encrypted at activation): 🧪 not tested yet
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

### Encrypted chats: 3e-b (Candy Check + key-change warning): 🧪 not tested yet (code changed to 6 candies + 10 characters on 2026-11-22; item 5 waits for 3e-e)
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
