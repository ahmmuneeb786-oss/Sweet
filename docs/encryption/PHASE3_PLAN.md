# Phase 3 plan: encrypted messages + reactions

Status (2026-11-27, session 9): **Phase 3 is NOT finished.** Building is closed (3a–3f all built), but tests and open problems remain: the untested parts are on the pending list (OPEN_PROBLEMS #10, #17, #21, #23, #27–#32, #18 unactivated) and migration 14 is not pasted. Phase 3 is finished only when those pass (see 15.7 "Phase 3 is done when"). Current status always lives in PROGRESS.md.
Date: 2026-11-20. Builds on Phase 1 (crypto core) and Phase 2 (Sweet ID, account keys).

## ⚠️ READ FIRST: which parts of this file are out of date
This file is a **history**: the first draft (sections 0–10), the owner's answers (11–12, written after `----`),
and the 3c work (13). Later sections replace earlier ones. The final decisions are listed in
**PROGRESS.md → "Decisions that are easy to misunderstand"**; if anything here disagrees with that list, the list wins.

| Section | Says | Replaced by |
|---|---|---|
| §3 Signatures | messages signed by the account **identity** key | **device signing keys** certified by the identity key (§12 "Added to the plan" 2). Built that way. |
| §5 row "Unactivated accounts" | "see P3-2" | P3-2 final: plain while unactivated, **encrypted at activation** (§12, §13.5b, built in 3c-d) |
| §5 row "Reactions" | one locked row per person **per message** | one locked row per person **per chat**; server can't see which message (§13.3b, built) |
| §5 row "Forwarding" | re-locked for the new chat | **pending** (OPEN_PROBLEMS #11, owner's decision) |
| §5 rows "Theme-change… sticker" | content locked like text | theme notes stay readable until Phase 5; location = text (locked); GIF link locked (3c-c); no sticker type exists (§13.2) |
| §5 row "Offline outbox" | locked *before* going into the outbox | locked when the outbox **sends** it; the queued copy on the phone stays readable like the rest of the cache (Q5) |
| §5 row "Chat list preview" | from the local cache | the newest message of each chat is unlocked for the preview (only that one) |
| §10 "3b" | server refuses plaintext except the official account | also allowed: `theme_change` notes and unactivated accounts (≤ 50 chars) |
| §10 "3c" list | includes forwarding, captions | as built: 3c-a reactions, 3c-b delete, 3c-c GIF link, 3c-d relock at activation (§13) |
| §11 Questions | open | **all answered** (§12, §12.4) |
| §13.1 2nd bullet | (session 4) "unactivated never encrypted" | **struck out**: misunderstanding, reverted |
| §13.3 "After 3c-a" | one row per (message, person) | §13.3b (per chat) |
| §13.7 C3/C5 | questions | answered: C3 everything encrypted; C5 OK to delete old test reactions |

## 0. Decisions already made (2026-11-20)
- Protocol **Q2 = option A**: chat keys with rotation, **improved**:
  - every message gets **its own key** from a one-way chain (free, no extra storage)
  - a **fresh chat key every 24 hours** in an active chat (idle chats cost nothing)
  - a fresh key **at once** when someone joins/leaves and on the **"Refresh keys"** button
- Old chat keys are kept (locked inside each member's account), so **new devices can read old chats** (fits Candy Match). ---- tell me is there any way of then being stolen?
- Keys are protected on the device by the phone's chip and **wiped from memory** on background / App Lock.

---

## 1. What changes for the user
Almost nothing visible. Chats look and work the same. New things:
- a small 🔒 "End-to-end encrypted" line at the top of each chat (tap → explanation)
- **Candy Check** in chat info: a short code both people compare to be sure nobody is in the middle (section 6)
- **Refresh keys** in chat info
- a warning in the chat if someone's account keys change, or if a message fails its signature check
- push notifications say "New candy 🍬" instead of the message text **until Phase 6** (section 8)

---

## 2. How a message is locked (simple version)
```
Chat key for today (random, 32 bytes)  ← made by whoever sends first after 24 h
  │   a locked copy for each member, sealed to their account (quantum-safe)
  │
  ├─ Ali's chain:   step 1 ─► step 2 ─► step 3 ─► …   (one-way)
  └─ Sara's chain:  step 1 ─► step 2 ─► …
          each step gives the key for exactly ONE message
```
- Each sender has their **own chain** in the chat, so two people typing at once never clash.
- Sending: take the next step, lock the message with that step's key, **erase the old step**.
- Reading: open today's chat key, walk to the message's step, unlock it, **erase both keys**.
  The decrypted text is kept in the phone's local cache (your Q5 decision: plaintext is fine
  inside the native app, which is sandboxed and has backup turned off).
- So most of the time **no chat key is in memory at all**. Only the sender's current chain
  step stays while a chat is open, and it can only go forwards.

### What a thief could get (honest table) ---- how easy it is to stole one key from memory?
| Stolen | Exposes |
|---|---|
| one message's key | that one message |
| a sender's current chain step (from memory) | that sender's next messages **until the next fresh key (max 24 h)** or "Refresh keys"; nothing earlier |
| a whole day's chat key | that one day of that chat |
| the whole unlocked account (password + fingerprint + phone, or Candy Key) | the history, because history is what we chose to keep for new devices. Protection = the account itself + disappearing messages (Phase 8) |

---

## 3. Signatures: catching fake messages
Every message is **signed** by the sender's **account identity key** (Ed25519, made at activation
and kept in the account's key tree). Receivers check it; a message with a wrong or missing signature
is not shown as normal: it shows "⚠️ This message couldn't be verified" instead.

**Correction to what I said earlier:** I said messages would be signed by the *device's chip key*.
That isn't practical: the chip asks for a fingerprint **every time** it signs, so it would ask on
every message. The identity key gives the same protection against fake messages (only the real
account can sign), without a fingerprint per message.

---

## 4. What the server can still see (metadata)
| Visible to the server | Hidden from the server |
|---|---|
| which chat, who sent, when, roughly how big | the text, the message type (text/photo/voice/theme change…), replies, edits' new text, reactions, ticks |
| that a key changed in a chat, and when | the keys |

Starred/pinned flags, chat themes and wallpapers stay readable **until Phase 5** (personal data).
`disappear_at` stays readable until Phase 8 (the server needs it to delete on time).

---

## 5. Everything Phase 3 covers
| Feature | How it works encrypted |
|---|---|
| Text, emoji | locked as above |
| Replies | the "reply to" link goes inside the locked part |
| Edit | a new locked version replaces the old one (signed again) |
| Delete for everyone | the locked bytes are **erased** on the server, not just hidden |
| Theme-change, location, GIF, sticker messages | their content is locked like text |
| Photos, files, voice | the **caption and file info** are locked now; the files themselves in **Phase 4** |
| Forwarding | re-locked for the new chat (never copied as raw bytes) |
| Reactions | each person has one locked row per message holding their reactions |
| Ticks (sent / delivered / read) | one locked "read up to here" marker per person per chat; the server only sees that the marker changed, not which message |
| Chat list preview | built on the phone from the local cache (`chats.last_message` gets deleted, as you decided) |
| Search | on the phone only |
| Offline outbox | messages are locked **before** they go into the outbox |
| Saved Messages (chat with yourself) | locked with a key only your account has |
| Official Sweet chat | stays readable: the server writes it, and it only holds security notices (no private content). It's marked "from Sweet" so nobody confuses it with an encrypted chat. |
| Unactivated accounts | see question **P3-2** |

---

## 6. Candy Check (making sure nobody is in the middle)
To lock a chat key for Sara, my phone needs Sara's **public** key, which comes from the server.
A hacked server could hand out a fake one. Two protections:
1. **Pinning:** the first time my phone sees Sara's key, it remembers it. If it ever changes, the chat
   shows a warning. (Sara's key normally never changes: recovery and a new Candy Key keep the same account keys.)
2. **Candy Check:** in chat info, both phones show the same short code (e.g. 6 candy emoji + numbers),
   made from both people's keys. Compare in person or on a call; if it matches, nobody is in the middle.
   After a match the chat shows ✅ "Checked".

---

## 7. Keeping keys from being stolen
1. **At rest:** everything key-related saved on the phone is locked by a key held inside the phone's
   chip (Android Keystore / StrongBox), which can never leave the chip. Copying the app's files gives
   nothing. Android backup is already off for Sweet.
2. **In memory:** keys are used and erased right away (section 2). When Sweet goes to the background
   or App Lock locks, **every unlocked key is wiped**; they come back only with fingerprint / app password. ---- so this mean even when the user hasn't on the fingerprint lock or app lock he still have to use it? like how this will work?
3. **Detection:** rooted / modified phone checks (section 9) with an automatic reaction.
4. **Damage limit:** per-message chain + 24 h fresh key + Refresh keys.
5. **Website / PC:** browsers have no chip; keys are locked with the browser's protected key storage
   (non-extractable) and wiped on lock. Weaker than the phone; the desktop app can later use Windows'
   protected storage.

---

## 8. Push notifications until Phase 6
Today the `send-sweet-push` server reads the message to build the notification text. After Phase 3 it
**can't** (it only has locked bytes). Until Phase 6 (the phone decrypts the push itself), notifications say:
- **"New candy 🍬"** with the sender's name (names are still readable until Phase 5)
- the "full preview" setting temporarily shows the same text, with a note in Settings explaining why

---

## 9. Rooted or modified phones (your decision, explained)

### What it means
- **Normal phone:** Android keeps every app in its own locked box (the "sandbox"). Sweet's memory and
  files can't be read by other apps. This box is what keeps keys safe while Sweet is running.
- **Rooted phone:** the owner (or malware) has given themselves **"root"**, the master key of the
  phone's system. With root, any app that gets permission can read **any other app's memory and files**,
  including Sweet's unlocked keys. People root phones for customisation, ad-blocking, or games; spyware
  also uses root.
- **Modified system (custom ROM):** the phone runs a different Android build than the maker's
  (e.g. LineageOS, or a cheap phone with a tampered system). The safety checks of the original system
  may be missing or broken. Some custom systems are actually *more* secure (GrapheneOS), but an app
  can't easily tell good ones from bad ones.
- **Unlocked bootloader:** the first step before rooting/modifying. Not dangerous by itself, but the
  phone can no longer prove its system is untouched.

### How Sweet can tell
| Check | How | Limits |
|---|---|---|
| Google **Play Integrity** | Google tells Sweet's server whether the phone passes ("device integrity" / "strong integrity") | needs Google Play services (fails on phones without Google, e.g. new Huawei); the phone contacts **Google** each check (a small privacy cost); free up to 10,000 checks a day, more on request; skilled users can fake a pass with special tools |
| Sweet's own checks | looks for root tools (su, Magisk), hooking tools (Frida, Xposed/LSPosed), a debugger attached, a test-key system | no Google involved; quick; but a skilled attacker can hide these | ---- we will use this not the first one.

Neither is perfect. Together they catch **most** cases, not all.

### Your choices and what each one costs
| Choice | Safety | Who gets hurt |
|---|---|---|
| **1. Warn only** | the user knows the risk; chats still open | a user who doesn't understand the warning stays exposed; spyware on a rooted phone still works |
| **2. Refuse to open chats** | strongest: keys are never unlocked on a risky phone | blocks tech-savvy users, people on custom ROMs (including the secure GrapheneOS), phones without Google services, and false alarms. A blocked user can't even read old chats on that phone. Determined attackers can still fake a pass, so it doesn't stop the most dangerous ones |
| **3. Middle: warn + protective mode** *(my suggestion)* | chats open, but on a risky phone Sweet: shows a clear warning once (and a small badge in Settings), **refreshes chat keys every hour instead of 24 h**, never keeps a chain step in memory longer than needed, wipes keys the moment the screen turns off, and tells the **other person** in the chat nothing (privacy: no shaming) | slightly more battery/data on those phones only; still not safe against strong spyware (nothing is) |
| **4. Let each user choose** for their own account ("allow my account on rooted phones": on/off) | the owner of the account decides | the other person in a chat can't choose; most users won't understand the setting |

Things to know whichever you pick:
- Checks only exist on the **phone app**. The website/PC can't be checked this way.
- Play Integrity also tells whether the app is the **real Sweet** from your build (not a modified copy).
  That's useful later (PHASE0 section 3, "a changed app").
- If you choose 2 or 3, I'll still use Sweet's own checks without Google if you'd rather not send
  anything to Google (then the detection is weaker). ---- i chose 3+4 combination. it's rare that user who have installed an another system in their mobile and don't know what it is called so we will give user the rooted settings but as our app will know too so that app will explain the user about the rooted device of theirs and they will know exactly the problem and sweet will say them to on the rooted device settings and protective mode will only last untill they don't on the settings and sweet will show the warning each time they open the app until the settings is on. you mentioned that google can be involved, i don't want any third party to be involved in my app's system. you also mentioned that my app itself can tell if the app is modified, i'm not sure what you mean by this line "If you choose 2 or 3, I'll still use Sweet's own checks without Google if you'd rather not send"

---

## 10. Building steps (each tested on the phones before the next)
- **3a. Keys:** tables for chat keys and their locked copies; making, sealing, opening and rotating
  chat keys (24 h / join-leave / Refresh); per-sender chain; signing; key pinning; heavy unit tests.
  Server rules: only members can read their own locked copy; two phones making a new key at the
  same moment can't clash (the second one uses the first one's key).
- **3b. Messages:** sending and receiving locked text messages in ChatWindow, sync, offline outbox,
  the local cache and the chat list preview; generic push text; the server **refuses plaintext**
  messages (except the official Sweet account).
- **3c. Everything else on a message:** replies, edits, delete for everyone (real erase), forwarding,
  reactions, captions/file info, theme-change/location/GIF messages.
- **3d. Ticks:** the locked "read up to here" markers.
- **3e. Protection:** wipe keys on background/lock, Refresh keys button, Candy Check screen and
  key-change warnings, rooted/modified phone handling (your choice), 🔒 explanation screen.
- **Performance (your rule):** opening a day's key uses the quantum-safe lock (a few ms, once per chat
  per day); everything else is very fast. A new device catching up on a long history decrypts in small
  batches in the background so the phone never freezes; on **minimal** performance level it decrypts
  only what's on screen.
- **No old data to convert:** test data was wiped in 2f; the first encrypted message is the first message.
- Docs updated after every step (PROGRESS, TESTING, SESSION_LOG, FORMATS for the new byte formats).

---

## 11. Questions for the owner
- **P3-1 Rooted / modified phones:** choice 1, 2, 3 (suggested) or 4 from section 9? And: use Google
  Play Integrity, or only Sweet's own checks (no Google)? ---- answered above
- **P3-2 Unactivated accounts:** their encryption keys are only made at activation, so today they
  have no keys. Choose:
  - (a) **They can't send or receive messages until activated** (suggested: simplest, safest, and
    stronger against scam accounts; the 10 messages/day limit then becomes 0 until activation), or
  - (b) make keys at sign-up, locked by the password only, and move them under the fingerprint at
    activation (more work; a weak password protects those first messages). ---- don't encrypt the messages of unactive accounts, unactive accounts are like trash, they will be deleted after 7 days and with 10 messages limit it's ok, i'll also like to add characters limit of 50 for each message of unactive accounts also disable calls and reactions of them. this is because scamers will not be able to do anything to real users. also real users will activate their account as soon they will read the warning but somehow someone have sent some messages or any data is connected to the account before activation then that data will get encrypted too.
- **P3-3 Push text until Phase 6:** "New candy 🍬" + sender name. OK? ---- ok
- **P3-4 Candy Check:** OK as described in section 6 (name, emoji code, ✅ after a match)? ---- make sure your emojies and numbers somehow don't expose the key of user
- **P3-5 Starred/pinned, chat themes:** OK to leave them readable until Phase 5? ---- ok

---

## 12. Owner's answers + updates (2026-11-20, round 2)

### Decided
- **P3-1 Rooted / modified phones:** choices **3 + 4 combined**, **Sweet's own checks only. No Google, no third party at all** (Play Integrity dropped). Flow: Sweet detects it → explains in plain words what was found → asks the user to turn on the "Rooted device" setting → until then: protective mode + a warning on **every app open**. (Open: does protective mode stay on after the setting is turned on? See 12.3 A.)
- **P3-2 Unactivated accounts:** their messages are **not encrypted** (they're "trash" accounts: deleted after 7 days). Extra limits: **50 characters per message**, **no calls**, **no reactions** (plus the existing 10 messages / 24 h, 1 friend request). **When the account is activated, everything it sent before gets encrypted** (the phone re-locks it and the server's plain text is replaced). Honest limit: Supabase backups taken before activation may still hold the plain copy until they expire. (A session-4 note on 2026-11-21 wrote the opposite by mistake; corrected the same day.)
- **P3-3:** push text "New candy 🍬" + sender name until Phase 6: OK.
- **P3-4 Candy Check:** OK. The code is made only from both people's **public** keys through a one-way hash, shortened, so it can't reveal any key.
- **P3-5:** starred/pinned and chat themes stay readable until Phase 5: OK.

### Added to the plan (owner agreed to "Reset my keys")
1. **Identity key kept out of memory as much as possible:** the sealing secret is opened only to unlock a chat's daily key (about once per chat per day), then wiped.
2. **Device signing keys:** each device has its own signing key, certified once by the account identity key; it signs the messages. A key stolen from one phone only works as that phone, and **removing the device in the Devices tab kills it**. (Replaces "signed by the identity key" in section 3.)
3. **"Reset my keys"** (Security settings, fingerprint + PIN): new identity keys, a fresh key in every chat; contacts see "X's keys changed" and can redo Candy Check. The thief can't read anything new afterwards; what was already taken can't be undone.
4. **Times on every key-reset button** (owner's rule): each button shows when it was last used and has a waiting time between uses (values: 12.3 C).

### Answers to the owner's notes
- **Can old chat keys be stolen?** On the server they're sealed to the identity key (a leak gives junk); on the phone they're locked by the chip. Only the unlocked account or a key caught in memory while in use exposes them.
- **How easy is stealing from memory?** Normal updated Android: very hard (needs a sandbox-breaking exploit, Pegasus level). Rooted phone with a malicious root app: easy. PC/website: easier than a phone (PC malware, bad browser extensions).
- **Keys wiped on background: does a user without App Lock need the fingerprint each time?** No. The chip key that protects the ARK on the phone needs no fingerprint, so Sweet silently reopens the keys in a few milliseconds when it comes back. With App Lock on, keys reopen only after unlocking.
- **"Sweet can tell if the app is modified":** that was a Play Integrity feature (Google). Dropped with Google. Sweet's own self-check is weak (a modified copy can remove it), so it isn't relied on.

### 12.3 Still open
- **A.** After the user turns on the "Rooted device" setting: warning stops, but does **protective mode stay on**? (Suggested: yes; otherwise the setting only hides the warning.) ---- i'm thinking about the server cost due to 1 hour of your protective mode key reset. if there is any way to reduce it then add that way too also tell me how many people usually root their device in average?
- **B.** Real users replying to an **unactivated** account: (a) can't reply until it activates, the chat shows "Waiting for X to activate" (suggested: no real user's message is ever stored unencrypted), or (b) replies go unencrypted with a notice? ---- A
- **C.** Waiting times: **Refresh keys** once per **10 min** per chat (chat info shows "Keys refreshed 2 h ago") ---- do it 1 hour; **Reset my keys** once per **24 h** ---- do 72 hours if it's fine (shows "Last reset: …"). OK, or other values?

### 12.4 Round 3 answers (2026-11-20)
- **B = (a):** real users can't message an unactivated account; the chat shows "Waiting for X to activate".
- **C:** Refresh keys: once per **1 hour** per chat. Reset my keys: once per **72 hours**. Both show when they were last used.
- **A:** protective mode **stays on** while the phone is rooted (the setting only stops the warning). Owner asked to reduce the cost, so:
  - Hourly fresh keys are only made in an hour when the rooted user actually **sends** in that chat (idle hours/chats cost nothing).
  - **Key archive packing (for everyone, not just rooted phones):** each locked key copy is ~1.2 KB, almost all of it the quantum-safe lock, while the key itself is 32 bytes. Each member's own device periodically packs its old copies (older than 7 days) into **one** locked bundle per chat and deletes the single copies. 30 daily keys: ~36 KB → ~2 KB. This cuts the yearly storage estimate from ~9 MB to **~1 MB per user**, and makes rooted-phone hourly keys cost about the same as normal daily ones after packing.
  - How common is rooting: no exact public figure; commonly quoted estimates are **roughly 1–5 % of Android phones**, higher in some markets. At 1,000 users that's about 10–50 people; with packing their extra storage is a few hundred KB each per year.
  
---

## 13. Step 3c plan (written 2026-11-21, revised the same day after the owner's review)

Where this came from: the **scope** of 3c is from the earlier plan (section 10 "3c", the section 5 table, PROGRESS next steps). The **detailed steps below were written by the assistant in session 4 (2026-11-21)** and changed after the owner's review (13.1).

### 13.1 Owner's decisions (2026-11-21)
- **Forwarding → pending list** (OPEN_PROBLEMS #11). The Forward button does nothing today; it isn't built in 3c.
- ~~Unactivated accounts are outside the app's encryption, even after activation.~~ **Corrected 2026-11-21:** this was a misunderstanding. The owner's decision stands (P3-2, section 12): not encrypted while unactivated, **encrypted at activation**. Built in **3c-d** (13.5b).
- **Delete for everyone is part of 3c** (OPEN_PROBLEMS #8: the other person still sees the message).

### 13.2 What the code looks like today (checked 2026-11-21)
- Every message write (send, edit, outbox) goes through `messageFields()`. Text, the real type, replies and file names are locked (3b).
- **Location** messages are **text** (`📍 My Location: https://maps.google.com/?q=lat,lng`), so they're already locked. The bubble recognises the link and draws a map.
- **GIF** messages have type `gif` (locked) but the **GIF link is in the `media_url` column, which is NOT locked**: the server can see which GIF was sent.
- **Photos/videos/voice/files:** `media_url` (the storage link) is also unlocked. That's Phase 4 (encrypted media), not 3c.
- **Stickers:** there is no sticker message type in the app.
- **Reactions:** emoji stored in plain text (details in 13.3).

### 13.3 3c-a: encrypted reactions
**Today:**
- Table `message_reactions`: one row per (message, person, emoji), with the emoji in plain text (`reaction`).
- Reacting = 3 requests (read my rows → delete them → insert the new one). Not atomic. Offline reactions only change the screen and are lost.
- Loading: one request for the reactions of all loaded messages (`message_id in (...)`).
- Live updates: **no filter**. The chat subscribes to the whole table, so every reaction change in **any** chat you're in reaches the open chat, and each one triggers a new request for that message's reactions. The server's access rule (`can_see_message`) only stops reactions from chats you're not in.
- Unactivated accounts can't react (server trigger + app message).

**After 3c-a:**
- One row per person per message: `chat_id`, `enc` (the locked emoji), `key_epoch`, `key_device`, `key_n`, `sig`; `reaction` empty. Unique (message, person).
- The emoji is locked with the **same per-message chain** as messages (one chain step per reaction change), context `react.body` (chatId, messageId, userId) and signed by the device key, context `react.sig`. Readers refuse a bad signature or a removed device, like messages.
- Reacting = **one** request (insert-or-replace my row); removing = delete my row.
- Server trigger refuses plain-text or incomplete reactions, checks the device and the chat key, and checks `chat_id` matches the message's chat.
- Live updates **filtered by `chat_id`**: the open chat only receives its own reactions, and the row in the live event is unlocked directly (no extra request).
- **The server still sees:** that person X reacted to message Y, and when. **Hidden:** which emoji.

### 13.3b 3c-a as BUILT (2026-11-21, after the owner's answers)
- **C3 (owner):** "everything has to be encrypted". So the server must not even learn *which message* got a reaction. Changed design: **one locked row per person per chat** (`chat_reactions`) holding all their reactions there (`{messageId: emoji}`). The server only sees "X changed their reactions in chat C at time T" (like it sees that X sent a message). Not which message, which emoji, or how many.
- **C5 (owner):** OK to delete the old test reactions → the plain-text table `message_reactions` is dropped.
- **Offline (owner: yes):** reactions made offline are queued on the device and sent when the connection returns; they keep showing meanwhile.
- Locked with the same per-device chain as messages (context `react.body` (chatId, userId)), signed by the device key (context `react.sig`), and the signature covers a **version** number that goes up by 1 on every change: two devices of the same person changing at once can't overwrite each other (the second retries), and the server can't replay an older row as new.
- Loading a chat's reactions = one small request (one row per person). Live updates filtered to the open chat; the row in the event is unlocked directly.
- Server refuses: unactivated accounts, wrong version, unknown/removed device, unknown chat key. "Waiting for activation" chats: no reactions (no chat key yet), explained in the app.
- Limit: a person keeps at most 3,000 reactions per chat; the oldest go first.
- Reactions on a deleted message: 3c-b decides (they're inside each person's locked row, so the server can't delete them; the app hides them and the owner's next change drops them).

### 13.4 3c-b: delete for everyone (OPEN_PROBLEMS #8)
- Find why the other person still sees the message (server update refused? the other side's live update ignores a row with no `enc`? local cache?). Fix it so both sides show "This message was deleted" live, and after restart.
- Server: the locked bytes are erased (already in the 3b trigger) **and the message's reactions are deleted**.

### 13.4b 3c-b as BUILT, part 1 (2026-11-21)
- Server rules for the delete checked (RLS update policy, `guard_message_update`, `e2e_message_rules`): they allow the sender's delete. So the real error was being swallowed: the app only logged "Cloud deletion delayed" to the console while the screen showed "deleted".
- Now: the delete checks that the server really changed the row (`.select('id')`), and a failure is **shown on screen** with the server's reason → the owner's next test reveals the cause (part 2 = the actual fix).
- Delete made **offline** was lost (never sent): now queued (`sweet.delq`) and sent by the outbox when the connection returns.
- "Clear chat" (chat menu, deletes all my messages): checks the server's answer and erases my messages' text from this device's cache too (the 3b gap).
- Reactions on deleted messages: deleted bubbles don't show reactions; my locked reaction row drops entries for deleted messages on my next reaction change.

### 13.5 3c-c: GIF link inside the lock
- The GIF link moves from `media_url` into the locked part (new optional field `u` in the payload, format stays v1-compatible: old readers ignore unknown fields). `media_url` stays empty for GIFs.

- **Built 2026-11-21:** payload field `u` (https only, ≤ 2048 chars; anything else is refused when locking and dropped when opening). Encrypted GIF rows have `media_url` empty. Unactivated accounts' GIFs stay plain (they're not encrypted at all until activation). No server change needed.

### 13.5b 3c-d: encrypt an account's old messages at activation
- Who: each account re-locks **only the messages it sent itself** (an unactivated account never receives from real users, because they can't message it; messages from another unactivated account are re-locked when *that* account activates).
- When: right after activation succeeds, and again on later app opens until nothing is left (a flag per account, so it stops checking once done).
- How: for each of my plain-text messages (not official notices, not theme notes): lock it with the normal chat key + chain (`messageFields`), then update the row: `content` becomes empty, `enc`/`sig` set. Same message id, time and order; not marked "edited".
- A chat whose other member is still unactivated can't be locked yet (they have no keys): those messages are left and retried on the next open. If that account is deleted after 7 days, its chat goes with it.
- Honest limit: Supabase backups made before activation may still hold the plain copy until they expire.
- Small batches in the background (performance levels: minimal = 10 at a time, when the phone is idle).

- **Built 2026-11-21:** `src/lib/e2e/relockOld.ts` (`relockMyOldMessages`), called from ActivationReminder right after activation (caches reset first) and on every later app open until a "done" flag is set. Batches of 20 in idle time. Update only touches rows that still have no lock (`enc is null`), so two devices can't overwrite each other. No server change: the 3b rules already accept an activated sender replacing its own plain text with a lock. Open chats drop the "not activated" bar right away (`sweet-activated` event).

### 13.6 Order of work
1. 3c-a reactions → test → 2. 3c-b delete for everyone → test → 3. 3c-c GIF link → test → 4. 3c-d old messages encrypted at activation → test. Docs (PROGRESS, FORMATS, TESTING, SESSION_LOG) updated after each.

### 13.7 Questions for the owner
- **C3** Reactions: OK that the server knows *that* someone reacted, not *which* emoji? (Hiding even that needs fake rows: much more cost, little gain.)
- **C5** The 3c-a migration deletes the reactions already in the table (plain-text test reactions from 3b testing). OK to delete them?
- **Answers (2026-11-21):** C3 → "everything has to be encrypted, we can't skip anything" (so which message got a reaction is hidden too → §13.3b). C5 → OK to delete. Offline reactions queued → yes. Forwarding → stays pending (#11).

### 13.8 Results (2026-11-21)
- 3c-a ✅ tested (live in ~1 s; offline part waits for OPEN_PROBLEMS #14).
- 3c-b ✅ delete for everyone works on both sides. **Clear chat (chat menu) is broken → #15.**
- 3c-c ✅ tested.
- 3c-d 🧪 built, not tested yet.

## 14. Still to do in Phase 3 (short version; **the detailed plans are in section 15**)
- **3d. Ticks (sent / delivered / read):** today `delivery_status` is a readable column the reader updates on the sender's rows.
  Plan from §5: one locked "read up to here" marker per person per chat; the server only sees that the marker changed.
  To decide with the owner: how "delivered" works, the read-receipts privacy setting (Phase 8), unread counts in the chat list
  (today counted from readable `delivery_status`), and dropping `delivery_status`/`status` once unused.
- **3e. Protection:** Candy Check screen + key-change warnings (pins already recorded since 3a); "Refresh keys" (1 h cooldown,
  shows last time) and "Reset my keys" (72 h cooldown, fingerprint + PIN, shows last time); rooted/modified phone detection
  (own checks only) with the "Rooted device" setting and protective mode (§12 P3-1, §12.4 A); key archive packing (§12.4);
  🔒 "end-to-end encrypted" line + explanation screen. (Wiping keys on background/log out is already done.)

---

## 15. Remaining Phase 3: detailed step plans (written 2026-11-21, session 5, by the session that built 3a–3c)

**How to use this section:** each step below is a plan, NOT built and NOT approved. Before building a step: explain it to the
owner in plain words, ask its open questions (marked **Q-…**), write the owner's answers here (after `----`), and wait for
"go". Decisions already made are marked **Decided** (with where they come from) and must not be re-asked or changed.
Order: **3d → 3e-a → 3e-b → 3e-c → 3e-d → 3e-e → 3f.** Steps can be merged when they're small (owner's rule: "if a task
is easy/short, do the next one too").

Rules that apply to every step (from 3a–3c; don't break them):
- Every new locked thing uses the same machinery: a chain step from the chat key (`lockWithNextStep` in `messages.ts`),
  its own `ctx("<thing>.body", …)` context, signed by the device key with its own `ctx("<thing>.sig", …)`, and a
  **version** number inside the signature when one row is overwritten again and again (like `chat_reactions`).
  Readers refuse bad signatures and removed devices (`senderDeviceKey`) and replayed old versions.
- Server rules go in a SECURITY DEFINER trigger. RLS policies must never read server-only tables (DEV_SETUP lesson).
- New byte formats → FORMATS.md. New migration → PROGRESS migrations list. Tests for every pure rule.
- Unactivated accounts and the official Sweet chat have **no chat keys**: anything that needs a chat key is simply not
  available there. Explain it in the app; never fail silently.
- After each step: drop columns that became unused (owner's rule), update PROGRESS / TESTING / SESSION_LOG /
  OPEN_PROBLEMS, install on the Redmi for the owner's test.

### 15.1 Step 3d: encrypted ticks (sent / delivered / read) + unread counts

**Today (checked in the code 2026-11-21):**
- `messages.delivery_status` (readable): `sent` on insert. When someone opens a chat, `markMessagesAsRead()`
  (ChatWindow) sets **every** unread message of the other person to `read`, so the server sees exactly which message
  was read and when. `delivered` is **never** set (there is no double-grey tick today).
- The old `messages.status` column is also written (`sent`) by the `sweet-id` official-message insert; nothing reads it.
- Unread badge in the chat list = count of the other person's rows with `delivery_status <> 'read'` (ChatList
  `loadChats`, from readable server data). The "Unread messages" divider in a chat = the first such message.
- Ticks are drawn in `ChatWindow.tsx` (~line 254): `read` → read ticks, `sent` → one tick. The local-only states
  `sending` / `pending` / `failed` live in the local cache (outbox) and never on the server.

**After 3d:**
- New table `chat_receipts`: **one locked row per person per chat**, same shape as `chat_reactions` (`chat_id`,
  `user_id`, `version`, `enc`, `key_epoch`, `key_device`, `key_n`, `sig`, `updated_at`). Inside the lock:
  `{v:1, read:{at, id}, delivered?:{at, id}}` = "I have read up to message <id>, sent at <at>". Contexts
  `rcpt.body` / `rcpt.sig` (chatId, userId). The server only sees "X's marker in chat C changed at time T".
- Ticks: my message shows "read" when its `created_at` ≤ the other person's read marker (computed on the phone).
- Writing: when I read new messages in an open chat, my marker moves forward. **Debounced** (at most one write every
  ~3 s while reading, plus one when leaving the chat), and only forwards (never backwards). Not written while the
  chat is behind the vault lock (same rule as today).
- Live: ChatWindow subscribes to `chat_receipts` filtered by its chat (like reactions) and unlocks the row directly.
- **Unread counts move to the phone:** my own read marker per chat is also kept in the local cache (`LocalChat` gets
  `read_up_to_at`), so the chat list counts unread messages from the local messages cache, without server data and
  without unlocking anything (fast on low-end phones). My server marker only syncs the count between my own devices
  (phone + PC): on chat-list load, unlock MY row per chat lazily, only for chats that have new messages.
- Server: `delivery_status` stops being written for encrypted chats; the read-update query is removed. Then, by the
  owner's rule, **drop `messages.status`** (unused) and **`messages.delivery_status`** if nothing else needs it
  (check: unactivated chats, the official chat, `send-sweet-push`, the sweet-id official insert; the storage manager's
  `UNSENT` uses only the local field). The local cache field `delivery_status` stays (it holds sending/pending/failed).
- Unactivated / "waiting" chats and the official chat: no chat key → **no read ticks there**. Unread counts still
  work there, because they're local now.

**Decided:** tick data must be encrypted (PHASE0 decisions log: "delivery_status (ticks): owner wants it encrypted");
one marker per person per chat (§5 table); everything encrypted, nothing skipped (C3).

**Open questions (ask before building):**
- **Q-3d-1 Delivered ticks:** today there is no "delivered" tick at all. Add it? Each device would write a "delivered up
  to here" marker whenever messages arrive (more writes, also while the chat isn't open). Suggestion: yes, but only
  written while the app is open (no background work), merged into the same row.
- **Q-3d-2 Read receipts off:** Phase 8 decided "read receipts off = you can't see other people's either". Build the
  switch now, or leave it for Phase 8? Suggestion: leave the switch for Phase 8, but write the code so it's one flag.
- **Q-3d-3 Groups:** "read" in a group = read by everyone? Groups don't exist in the UI yet. Suggestion: direct chats
  now, groups later.

**Owner's answers (2026-11-22):**
- Q-3d-1 ---- no delivered state. Online send that reaches the database = one tick (sent), read = double tick. Instead: a
  message sent while **offline** shows a **"saved" icon** (not a tick, not "waiting for internet") until it's sent.
- Q-3d-2 ---- read receipts switch is Phase 8, leave it.
- Q-3d-3 ---- direct chats only; groups don't exist yet.
- Q-3d-4 (marker timing visible to the server) ---- leave the time as it is (no random delay).
- Q-3d-5 ---- just do 3d (not 3e-a with it).
- Found while planning: theme-change SQL functions (`custom_themes`, `guard_shared_theme`) also write `status` /
  `delivery_status`; the 3d migration updates them before the columns are dropped.

**Built 2026-11-22 (session 6), not tested yet:** as planned above, minus "delivered" (owner). Migration `20261122120000_e2e_receipts.sql` (table + trigger + realtime; reader exception removed from `guard_message_update`; `set_shared_chat_theme` rewritten without the old columns; safety check; `delivery_status` + `status` + their index dropped). `receiptCodec.ts` (+ tests), `receipts.ts`. My marker = the newest message from the other person I have on screen; saved locally at once, server write at most every 3 s + on leaving the chat, queued offline (outbox flush). Ticks: by position when the marker message is loaded (a wrong phone clock can't fake "read"), otherwise by time. Unread badges from the local marker; my server marker unlocked only for chats that still look unread; live from my other devices (`subscribeMyReceipts`). One-time after the update: chats with no unread badge count as read. Offline sends show 💾 "Saved".

**Files:** new migration `…_e2e_receipts.sql`; new `src/lib/e2e/receiptCodec.ts` (pure + tests) and `receipts.ts`
(load / live / write with version check, like `reactions.ts`); `ChatWindow.tsx` (tick drawing, `markMessagesAsRead`,
unread divider, subscription); `ChatList.tsx` (unread counts from local data); `db.ts` (`read_up_to_at`);
`useMessageSync.ts` (stop copying `delivery_status` from the server); `sweet-id/index.ts` official insert (drop
`status` / `delivery_status` there before dropping the columns).

**Test:** read ticks appear live on the sender's side; restart both apps: same ticks; unread badges right on both of my
devices (phone + PC) after reading on one of them; dashboard `chat_receipts` shows no message ids or times; `messages`
has no tick data left (columns dropped); unactivated and official chats: unread badges still work.
**Done when:** tested on phone + PC, columns dropped, docs updated.

### 15.2 Step 3e-a: "Refresh keys" button + the 🔒 line and explanation (small; done together)

**Already built (3a):** server reason `refresh` with a **1-hour cooldown per chat** (trigger `chat_key_epoch_rules`),
`createEpoch(…, 'refresh')`, `lastRefresh(chatId)`, `REFRESH_COOLDOWN_MS`, `cooldownLeft()`.

**After 3e-a:**
- Chat menu (`ChatMenu.tsx`) → **"Refresh keys"**: makes a fresh chat key now. Shows **"Keys refreshed 2 h ago"** (any
  member's last refresh). Inside the cooldown, a disabled button that says **why**: "You can refresh again in 38 min"
  (owner's polish rule). Success: "New keys made. Messages from now on use them." Not shown in the official chat;
  "waiting for activation" chats explain why it isn't available.
- After a refresh, my send state is reset (`resetSendState`), so the next message uses the new key.
- **🔒 line:** a small tappable line at the top of encrypted chats: "🔒 Messages are end-to-end encrypted." Tap → an
  explanation sheet in plain words: what is locked (text, replies, reactions, GIFs, ticks after 3d), what the server
  still sees (who/when, file links until Phase 4, themes until Phase 5), Candy Check (after 3e-b), Refresh keys.
  Official chat: keep "🔒 Only Sweet sends messages here…". Unactivated chat: the existing "Not activated…" bar.
  Follows the performance levels (no animation on minimal).

**Decided:** 1-hour cooldown, show the last time (owner, §12.4 C). The explanation screen is part of 3e (§1, §10).
**Open questions:** none expected (show the owner the sheet's wording for approval).
**Owner (2026-11-22):** ---- remove the "what the server can still see" part from the sheet. Keys line reworded: "Keys change by themselves every day in active chats. If you think someone may have stolen today's key for this chat, tap Refresh keys to make a new one." Build 3e-a to 3e-d now; 3e-e later.
**Built 2026-11-22 (session 6), not tested yet:** `src/lib/e2e/refresh.ts` (`refreshChatKeys`, `refreshStatus`, `shortDuration` + test); ChatMenu "Refresh keys" (confirm first; "Keys refreshed X ago"; disabled with the reason: cooldown time left, offline, waiting, unactivated, checking; not in the official chat); 🔒 line at the top of encrypted chats (also Saved Messages) → `E2eInfoSheet.tsx` (no animation/blur on reduced/minimal). Candy Check paragraph is added to the sheet in 3e-b. No server change.
**Test:** refresh in a chat → dashboard `chat_key_epochs` gets a `refresh` row; the next message uses the new epoch; a
second refresh within the hour is refused with the time left shown; the 🔒 sheet opens and reads well on a small phone.

### 15.3 Step 3e-b: Candy Check + key-change warnings

**Already built (3a):** `pins.ts` remembers a fingerprint of each contact's account keys on first sight (`checkPins`,
`acceptPin`), and `publicKeys()` marks `keyChanged`. **Nothing shows it to the user yet.**

**After 3e-b:**
- **Candy Check** (chat info / profile of a direct chat): both phones show the **same short code**, made only from BOTH
  people's **public** keys: `hashParts("candy-check", sorted(signPubA‖hybridPubA, signPubB‖hybridPubB))`, shown as
  e.g. **6 candy emoji + 6 digits** (from a fixed list of 64 sweet emoji). Public keys only, one-way hash → it reveals
  no key (owner's P3-4 condition). "Compare it with your friend in person or on a call." Button **"It matches ✅"** →
  saved on this device (the pin gets `checked`); the chat shows a small ✅ "Checked". Button "It doesn't match" →
  explains what it may mean, suggests not sending anything sensitive and checking again.
- **Key-change warning:** when a contact's keys differ from the pinned ones (`keyChanged`), a clear banner in that chat:
  "⚠️ Sara's security keys changed. This happens if she reset her keys, or if something is wrong. Do a Candy Check."
  with buttons "Candy Check" and "Accept the new keys" (→ `acceptPin`, the ✅ is cleared).
- The pins (`sweet.e2e.pins.<me>`) gain a `checked` flag; format change → FORMATS.md.

**Decided:** Candy Check exists and the code comes from public keys only (P3-4); key pinning with warnings (§6).
**Open questions:**
- **Q-3e-b-1** While a contact's keys are "changed and not accepted": keep sending normally with the banner (Signal
  style, suggested), or **block sending** until the user accepts or checks?
  ---- (owner 2026-11-22) **a**, keep sending. The warning stays on screen in that chat ALL the time (until accepted or checked), as its own bar right below the chat header (smaller on the phone), with "Accept" and "Check candies" buttons. Tapping the bar explains the likely cause and the fix (Candy Check or accept). Pressing Accept first warns about the possibility of a hacker and offers: check candies, or continue with the risk.
- **Q-3e-b-2** Code style: 6 emoji + 6 digits (suggested), only emoji, or only numbers?
  ---- (owner 2026-11-22) a: 6 emoji + 6 digits. **Changed the same day (owner):** 6 candies + **10 characters** (a–z, 0–9) with "-" or "_" in the middle (≈ 88 bits; the 6-digit version was ≈ 56).
**Built 2026-11-22 (session 6), not tested yet:** `candyCheck.ts` (code = hashParts("candy-check", the two sides' public keys in a fixed order) → 6 of 64 sweet emoji + 6 digits; + tests), `contactSecurity.ts` (key state, accept, "it matches"; checks kept per device in `sweet.e2e.checked.<me>` as {userId: {fp, at}}: the pins format did NOT change, a check counts only while the fingerprint is the same), `ChatSecurity.tsx` (warning bar under the chat header, smaller on the phone; explain sheet; accept-with-risk sheet; Candy Check sheet with match / mismatch). Candy Check opens from the chat menu, the warning bar, and the 🔒 sheet. ✅ shield next to the name when checked. Sending keeps working while the warning shows (Q-3e-b-1 = a). Honest limit: 6 emoji + 6 digits ≈ 56 bits; enough to catch a swapped key in practice, but weaker than Signal's 60-digit numbers against an attacker with huge computing power.
**Test:** both phones show the same code; "It matches" shows ✅; a key change (after 3e-e, or a dev switch that clears
one pin) → banner appears; accept → banner gone.

### 15.4 Step 3e-c: key archive packing (storage)

**Decided (owner, §12.4 A):** each member's own device packs its old sealed key copies into one bundle per chat to cut
storage (~1.2 KB per copy → one bundle; ~9 MB → ~1 MB per user per year), for everyone, not only rooted phones.

**After 3e-c:**
- New table `chat_key_bundles` (`chat_id`, `user_id`, `from_epoch`, `to_epoch`, `sealed`, `created_at`), readable and
  writable only by its owner (`user_id = auth.uid()`). `sealed = sealTo(myIdentityHybridPub, encode([{epoch, key,
  commit}…]), ctx("chat.keybundle", chatId, userId, from, to))`.
- Packing runs on the phone in idle time (performance levels: minimal = small batches), at most once a day: for each
  chat, my copies older than 7 days → open them (checking each commit), write ONE bundle, then delete those copies
  (policy `chat_key_copies_own_delete` already exists from 3a). The newest 7 days are never packed (used most).
- `openEpochKey` (`keyring.ts`): if my copy is gone, look in my bundles for that epoch (cache the opened bundle for 60 s,
  like epoch keys). The epoch row, its signature and its commit are still checked exactly as today.
- Merging bundles later (bundle of bundles) only if they get many; not needed at first.
**Open questions:** none expected.
**Built 2026-11-22 (session 6), not tested yet:** migration `20261122130000_e2e_key_bundles.sql` (table + own-only RLS, no updates). `keyBundle.ts` (format + seal/open, range inside the lock; + tests). `keyring.ts`: `openEpochKey` falls back to my bundles when my single copy is gone (tries every bundle covering the epoch, 60 s cache, wiped with other keys), `sealMyBundle` seals to my OWN identity key from my secret (never the server's directory) and proves the bundle opens. `keyArchive.ts` `packOldKeys`: once a day from ActivationReminder, idle time; per chat: copies older than 7 days, never the chat's newest key, at least 2; each key verified (signature + commit) before packing; copies deleted only after the bundle is saved. Bundles of 60 keys (10 on minimal). Test switch: Local Storage `sweet.dev.packAgeDays` = 0 → packs everything except each chat's newest key, on every open.
**Test:** a test build with the age set to 0 days → copies disappear, bundles appear; old messages still open on the
phone AND the PC (each of my devices can open my bundle: it's sealed to my account identity); a new device joined
with Candy Match reads old messages.

### 15.5 Step 3e-d: rooted / modified phone detection + protective mode

**Decided (owner, §12 P3-1 and §12.4 A):**
- **Sweet's own checks only. No Google, no third party.**
- Choices 3+4: Sweet detects → explains in plain words what it found → asks the user to turn on the **"Rooted device"**
  setting → until it's on: a **warning on every app open** + protective mode. After it's on: the warning stops,
  **protective mode stays on** while the phone is rooted.
- Protective mode: **fresh chat keys every hour**, only in hours the user actually sends (reason `protective`; the
  server allows ≥ 55 min, already built in 3a); keys wiped the moment the screen turns off (already: background
  wipe); the send chain is never kept longer than needed (wipe it ~30 s after the last send). The OTHER person is told
  nothing.
- Checks only exist in the phone app (not the website/PC).

**After 3e-d:**
- Native checks in a small Android plugin (`SweetIntegrityPlugin.java`, no network): `su` in the usual paths, Magisk
  files/packages, `ro.build.tags` containing `test-keys`, `ro.debuggable=1`, a debugger attached
  (`Debug.isDebuggerConnected()`), hooking tools (Frida: `frida` / `gum-js` in `/proc/self/maps`, Frida's default port
  27042; Xposed/LSPosed classes or files), unlocked bootloader if readable. Returns a list of findings in plain words.
- App: `src/lib/native/integrity.ts` → `checkIntegrity()` on every open (cheap, a few ms). The results drive:
  - **Warning screen** (every open until the setting is on): what was found, what "rooted" means (§9 text), the risk,
    and a button to the setting.
  - **"Rooted device" switch** in Settings (only shown when something was found). On = no more warning.
  - **Protective mode** passed to `sendStateFor(…, { protective: true })` (already supported) + the chain wipe timer.
  - Nothing found any more (phone un-rooted) → protective mode turns off by itself and the setting is hidden.
- Honest limit (§9): a skilled attacker can hide these traces; this catches most cases, not all.
**Open questions:**
- **Q-3e-d-1** Where does the "Rooted device" switch live: in the Sweet ID security section (suggested, under Shared
  phone protection) or as its own row in Settings?
  ---- (owner 2026-11-22) a: in the Sweet ID security section, under Shared phone protection.

**Found while checking the code (session 7, 2026-11-24):**
- Protective mode is never switched on today: `lockWithNextStep` calls `sendStateFor` without `{ protective }` → needs one shared flag.
- **Privacy leak:** an epoch saved with reason `protective` tells the server (and the other member's phone) that this phone is rooted.
- The ~30 s send-chain wipe timer doesn't exist yet.
- Screen-off wipe relies on `visibilitychange` (App.tsx): must be confirmed on the Redmi.
- Sweet's own debug build is "debuggable": check the SYSTEM (`ro.debuggable`), never Sweet's own flag. USB debugging / Developer options are NOT flagged.
- Magisk hides/renames itself; Android 11+ limits package lookups → a `<queries>` list of known names, no QUERY_ALL_PACKAGES.
- Frida port check = local only (127.0.0.1), nothing leaves the phone.
- Findings + switch stored on the device only (offline first; the server never learns the phone is rooted). Checks on open AND on resume.
- Unactivated accounts: no keys → protective mode does nothing; warning still shows. Test → OPEN_PROBLEMS #18.

**Owner's answers (2026-11-24): yes to all suggestions.**
- Q-3e-d-2 ---- hourly keys apply to everything locked (messages, reactions, read markers).
- Q-3e-d-3 ---- the switch remembers which findings it was turned on for; a NEW kind of finding brings the warning back.
- Q-3e-d-4 ---- hourly keys use the normal `time` reason (never `protective`), so the server can't tell the phone is rooted. No migration needed (server allows `time` after 55 min).

**Round 2 (2026-11-24): owner asked about involving Google for important things.** Three layers were explained:
Layer 1 = Sweet's own checks; Layer 2 = **hardware key attestation** (the phone's chip signs: bootloader locked?, verified
boot, patch level, and the signing-key fingerprint of the app that asked = proves it's the real Sweet; checked by `sweet-id`
offline against Google's public root certificate, the phone never contacts Google); Layer 3 = Google Play Integrity.
Risk levels: 🟢 clean, 🟡 suspicious (Layer 1 only), 🔴 proven (Layer 2: unlocked/modified system or not genuine Sweet).
- R-1 ---- **Layers 1 + 2. No Google Play Integrity** (no third party stands).
- R-2 (what happens on a 🔴 phone for important actions) ---- threats explained (session 7): Candy Key shown/typed and the ARK made
  in memory can be copied by spyware; an extra PIN does NOT help against spyware (it's copied too); a reset made on an infected phone
  is useless. **Owner (2026-11-26): block the actions on a 🔴 device.** Blocked there: viewing the Candy Key, making a new Candy Key,
  recovery, Reset my keys (3e-e). Screen says to do it on another phone or after making this phone safe. **Activation** is the only
  exception when it's the user's ONLY phone (otherwise they'd be locked out forever): allowed with a clear warning that the Candy
  Key may be exposed and should be replaced from a safe phone later. Approving a device and changing the password: allowed with a warning.
- **Google on the server only (owner 2026-11-26): OK, but storage must not grow.** `sweet-id` downloads Google's PUBLIC revoked
  chip-key list (`android.googleapis.com/attestation/status`, no user data, the phone never takes part) **only when an attestation
  is being checked** (important actions = rare) and keeps it in the function's memory while warm. **Nothing is stored in the
  database** (zero storage, zero Disk IO, see #22). If Google can't be reached, the chain is still checked; the revocation part is
  skipped for that check (never blocks the user because of Google).
- **Split (owner 2026-11-26):** **3e-d-1** = Layer 1 own checks (`SweetIntegrityPlugin.java`), warning screen, "Rooted device"
  switch, protective mode (hourly `time` keys, 10 s key cache, 30 s chain wipe, screen-off wipe); no server change.
  **3e-d-2** = Layer 2 hardware attestation (Java: attested key with a server challenge; `sweet-id`: chain check against Google's
  root certificates + revocation list + Sweet's signing-key fingerprint, 🔴 rules for the actions above, test-only setting for the
  owner's account to fake 🔴, removed after testing). 3e-d-1 first, tested, then 3e-d-2.
- **Signing key (found 2026-11-26):** the app has no release signing key; builds are signed with this PC's debug key. Layer 2 checks
  the app's signing-key fingerprint, so the owner makes a release key (OPEN_PROBLEMS #26) **before the 3e-d-2 test**.
  Owner made it on 2026-11-26 (kept outside the project; wiring into the build happens in 3e-d-2).

**3e-d-1 built 2026-11-26 (session 7), not tested yet:** `SweetIntegrityPlugin.java` (kinds: su, root_app, hooking, debugger,
test_keys, debuggable_system, bootloader_unlocked; background thread; Frida port = 127.0.0.1 only; `<queries>` list in the manifest);
`src/lib/native/integrityRules.ts` (pure, 6 tests) + `integrity.ts` (saved result applied at start = offline first; check on open and
on resume, at most every 5 s; switch per phone, never sent to the server; test switch `sweet.dev.fakeRoot`); `e2e/protective.ts`
(flag); `messages.ts` (hourly keys while locking anything, saved as `time`; 10 s key cache with a wipe timer; send chain wiped 30 s
after its last use; turning protective on drops current chains/keys at once); `keyring.ts` (bundles 10 s + timer); `keys.ts`
`epochNeeded` returns `time` in protective mode; `App.tsx` (native `pause` also wipes keys = screen off; `resume` re-checks);
`RootedDeviceWarning.tsx` (every open until the switch covers everything; "something new" title for new kinds); "Rooted device"
row in `SecuritySection.tsx` (only when something is found; turning on asks for confirmation). No server change.

**3e-d-2 built 2026-11-26 (session 7), not deployed / tested yet:**
- Server `sweet-id/attestation.ts` (pure, no libraries, +10 tests): own DER/X.509 reader; every certificate must be signed by the next;
  the last one's key must be one of Google's 2 pinned root keys (RSA-4096 + ECDSA P-384 "Key Attestation CA1"); the key description
  must be on the first certificate only. 🔴 = (chip-level statement) bootloader unlocked / boot state not verified / package or signing
  digest not Sweet's / a revoked serial anywhere in the chain. 🟡 = no chain, broken chain, unknown root, software-only, stale challenge.
- `sweet-id` actions `attest-challenge` (signed in or not, 40 per 10 min per network) and `attest-verify` → `{level, reasons, passId?}`.
  The pass is a single-use `sweet_challenges` row (purpose `attest-pass`, 2 min); nothing about the verdict is stored.
  `candy-key-replace` (when the calling session is a phone) and `recover-start` (deviceKind phone) refuse without a pass.
  Revoked list fetched on demand (3 s timeout, 6 h in memory, never stored; unreachable = skipped). Secrets: `SWEET_APP_CERT_SHA256`,
  test-only `SWEET_ATTEST_TEST_RED`. No migration.
- Java `SweetIntegrityPlugin.attest` (throw-away EC key with the challenge, chain returned, key deleted).
- App: `src/lib/sweetId/attest.ts`, `components/sweetId/PhoneTrust.tsx` (checking note + block / warning sheets).
  **Block** (before anything is shown or typed): Make a new Candy Key, recovery on a phone (on opening the screen), change password
  "with my Candy Key". **Warn:** activation (Candy Key shown; advice to replace it from a safe phone later), approving a new device,
  approving a password change, change password by approval. Website/PC: no check (no chip).
- `android/app/build.gradle`: signs debug + release with the release key when `android/keystore.properties` exists (DEV_SETUP).
- Reset my keys (3e-e) must use the same **block** when it's built.
- R-3 (lock the local cache with the chip key on rooted phones) ---- **not now**, stays plain text → OPEN_PROBLEMS #24.
- R-4 (block screenshots on rooted phones now) ---- **not now**, done once with the whole-app screenshot blocking → OPEN_PROBLEMS #25.
- Strengthened protective mode kept: key cache 10 s (instead of 60 s) on rooted phones, chain wiped ~30 s after the last send, keys wiped on background + screen off.
- Layer 2 results are used for the decision only and **not stored** on the server.
**Test:** on a normal phone nothing shows; a dev switch fakes a finding → warning on every open, the switch appears,
turning it on stops the warning; `chat_key_epochs` shows `protective` keys at most hourly while sending, none when idle.

### 15.6 Step 3e-e: "Reset my keys" (the biggest step; its design needs the owner's answers)

**Decided (owner, §12 "Added to the plan" 3 and §12.4 C):** Security settings → "Reset my keys", needs **fingerprint +
PIN** (if PIN is on), **72-hour cooldown**, shows "Last reset: …". Gives new account keys and a fresh key in every
chat; contacts see "X's keys changed" (3e-b warning) and can redo Candy Check. A thief can't read anything NEW
afterwards; what was already taken can't be undone.

**What it really has to change (found while planning; explain this to the owner):**
- The account keys (identity) are locked by the **master key (ARK)**. If a thief has the ARK, new identity keys locked
  by the same ARK would be useless. So a real reset must also make a **new ARK**.
- A new ARK means the Candy Key lock on the server must be redone (it needs the Candy Key words, or a new Candy Key),
  and every OTHER device of the account still holds the old ARK.
- Devices' message-signing keys were certified by the OLD identity key, and old messages were signed by them. To keep
  old messages verifiable, the old public identity keys must be kept as **history** (generation 1, 2, …), and each
  device certificate records which generation signed it.
- Old chat keys were sealed to the OLD identity key. To keep reading my own history, the old identity secrets are kept,
  re-locked under the NEW ARK (a thief who already had them gains nothing new from this).

**Proposed design (for the owner's approval):**
1. Before the reset: fingerprint + PIN; the Devices tab is shown first ("remove any device you don't recognise"); the
   cooldown has passed.
2. The phone makes a new ARK, new identity keys (generation N+1) and a new device key for itself.
3. Server (new `sweet-id` action `keys-reset`, checking the device's chip signature like other important actions):
   stores the new identity public keys as generation N+1 (table `e2e_identity_history`: user_id, generation, sign_pub,
   hybrid_pub, created_at, retired_at), the new identity secrets (sealed by the new ARK, including the old generations'
   secrets), the new Candy Key lock; revokes all device keys of the account; **logs out every other device** (they
   re-join with Candy Match, which hands them the new ARK).
4. Every chat gets a fresh key with reason `reset` (my next send in each chat, or right away in the background).
5. Readers: a device certificate is checked against the identity generation it names; a message is valid if its device
   key was valid (not revoked) when it was sent. Pins: contacts see "keys changed" (3e-b).
**Open questions:**
- **Q-3e-e-1** Reset also makes a **new Candy Key** (the old words might be what leaked) → the user writes down 12 new
  words during the reset (suggested), or keeps the old Candy Key (then they must type it to re-lock)?
- **Q-3e-e-2** Other devices: **log them all out** and let them re-join with Candy Match (suggested: simpler and safer),
  or hand them the new master key automatically?
- **Q-3e-e-3** Offer the reset after "Someone is recovering your account" alerts or a "device removed" event?
  (suggested: show it as a recommended action, never automatic)
**Owner's answers (2026-11-27):** Q-3e-e-1 ---- **a** (the reset makes a NEW Candy Key). Q-3e-e-2 ---- **a** (log out every other
device; they re-join with Candy Match approved from the phone that did the reset — a PC can't approve). Q-3e-e-3 ---- **a** (a
"Reset my keys" button as a recommended action in the recovery alert / device-removed notices; never automatic).
Also decided earlier: blocked on a 🔴 phone (3e-d-2, R-2). Owner's worry: "if a thief tries to reset the keys, how can it be blocked?"
→ Q-3e-e-4 asked (require the current password too).

Q-3e-e-4 (owner 2026-11-27) ---- **yes**, the reset also needs the current password.

**3e-e-1 built 2026-11-27 (session 8)** (server + key core; screens = 3e-e-2): see SESSION_LOG session 8 and FORMATS "Reset my keys".
Design details settled while building: the resetting phone gets a NEW device id (its old device key is revoked like every other one, and a
fresh key is certified by the new identity); old generations are trusted only through a vouch chain from the current keys; the server's
clock decides which chat keys are "before the reset"; a pending copy of the new ARK protects against a crash mid-reset.

**Test:** reset on phone 1 → the PC is logged out; re-join the PC with Candy Match → old and new messages readable on
both; the contact sees "keys changed" and Candy Check shows a new code; a second reset within 72 h is refused with the
time left; dashboard: new generation row, old device keys revoked.

### 15.7 Step 3f: finish Phase 3
- Run the pending tests: #10 (keys after background) and 3c-d. Fix **#14 (offline resync)** if the owner wants it in
  Phase 3 (the offline parts of the 3b / 3c-a / 3c-b tests need it). Decide #15 (Clear chat) with the owner.
- Column clean-up (owner's rule): re-check `messages.content`, `reply_to_id`, `file_name`, `status`, `delivery_status`,
  `media_url` (stays until Phase 4) and the Phase 0 list (`profiles.is_online`, `profiles.push_subscription`,
  `chats.theme`, `chats.last_message`) → drop what's unused.
- Final docs pass (only once every Phase-3 test has passed): PROGRESS Phase 3 = ✅, FORMATS complete, TESTING results, SESSION_LOG summary, memory.
- **Phase 3 is done when:** 3d and all of 3e are tested on phone + PC, the pending Phase-3 tests pass (or the owner moves
  them to the pending list), and the docs say so.

**3f answers (session 9, 2026-11-27).** The owner has no phone right now (PC only):
- 3e-e: "if everything in 3e-e is built then let's move to next step and add the test in pending list" → #29. The other phone tests
  went to the pending list too (#30 = 3c-d, #31 = 3e-b, plus the existing #10, #17, #21, #23, #27, #28).
- Columns: "remove the column if nothing use them now" → `profiles.is_online`, `profiles.push_subscription`, `chats.theme`,
  `chats.last_message` (migration 14). Owner: the heartbeat system (realtime online-status backup) must not be disturbed → checked:
  `useHeartbeat` only writes `last_seen`, the green dot is realtime presence; neither uses `is_online`. `last_seen` stays.
- "problem 22 will stay in pending as right now supabase isn't complaining and giving that warning. problem 14 and 15 will also stay
  in pending for now."
----
