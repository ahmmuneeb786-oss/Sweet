# Sweet Encryption — Phase 0 Design (draft for approval)

Status: DRAFT — nothing in here is built. Every decision marked **[Q#]** waits for the owner.
Date: 2026-11-16

## ✅ Decisions log (round 1 answers, 2026-11-16)
- Q1: no real users, only the owner testing → **no data migration needed**; test data can be wiped before encryption goes live (Phase 7 and the backup worry disappear).
- Q3: login needs **password AND passkey** (option i). If a device can't use a passkey: password, then wait on a verification screen until another signed-in device approves through the official Sweet account (Candy Match + biometric on the approving device).
- Q6: Bedtime Jar times/timezone may stay readable to the server.
- Q13: max **2 phones + 2 computers** per account.
- Quantum: **add the quantum-safe layer now** (hybrid X25519 + ML-KEM).
- delivery_status (ticks): owner wants it **encrypted**.
- Unused columns (profiles.is_online, profiles.push_subscription, chats.theme, chats.last_message) → **delete**, after verifying nothing uses them.
- visits / visit_events → **part of this project**: drop revealing columns, keep only what's needed.
- Discovery idea (Q11): every user gets a **random public key/code** for being found; the username is only for login.
- Q12 (round 2): sign-up works WITHOUT biometric. Unactivated accounts: warning on every app open to activate with biometric; **deleted if not activated within 7 days** (anti-scam); limited to **1 friend and 10 messages/day** until activated (must be enforced server-side). At least one biometric required at sign-in; in the very rare case a device/user has none of the key sources, the **account password alone** unlocks the key. An **extra password on top of the fingerprint** (shared-phone protection — exact meaning to confirm in Phase 2). Device slots full → **user must remove one** first (premium may raise limits later).
- Native first: **Phase 0.5 = convert to a real app** before encryption. Other open items get confirmed phase by phase.
- Q2 (2026-11-20): **option A**, improved with a per-message one-way chain and a fresh chat key every 24 h. Details: PHASE3_PLAN.md.
- **All Phase 3 decisions (final list): PROGRESS.md → "Decisions that are easy to misunderstand".** Q5 (local cache plain text) and Q8 (no third parties; Yandex/Giphy pending #12) are applied there.
- Open: Q4, Q8, Q9, Q10 default, Q16, metadata level (mailbox design), visits columns, keep web version?

### Round 3 (2026-11-17)
- Phase 0.5 done: Sweet runs as a native Android app (tested on a Redmi 13C). Known bug left for later: native status/navigation bar colours.
- ML-KEM library: **@noble/post-quantum** (option 1a). Strength: **ML-KEM-768**.
- Phase 1 (crypto core) built: `src/lib/crypto/`, byte formats in [FORMATS.md](FORMATS.md), 48 tests (`npm test`).
- Candy Key: **not candy-only words**. Use a big general word list (~7,776 words) so fewer words give the same strength (~12 words).
- Extra PIN on top of fingerprint = **optional "Shared phone protection"**, the user's own choice. Offered (with a plain explanation) the first time they set up fingerprint/face; **highly recommended if family members' fingerprints are registered on the phone**. PIN or any password the user likes. When turned on, it is asked **only for important actions** (new-device sign-in, approving a device, changing password/devices, viewing the Candy Key, deleting the account), **never for the everyday App Lock**. Principle: don't stack locks on locks; protect without annoying.
- Sub-keys use **keyed BLAKE2b** rather than HKDF (the libsodium JS build has no HKDF; keyed BLAKE2b is libsodium's own recommended KDF and is cross-checked in the tests).

---

## 1. The goal in one sentence

The Sweet server (Supabase) stores only scrambled bytes. The keys that unscramble
them live only on the user's own devices, so nobody else can read an account's data:
not a hacker who steals the database, not Supabase staff, not you as the owner.

This is called **end-to-end / zero-knowledge encryption**. The server still *moves*
data around. It just can't *read* it.

---

## 2. What it protects against, and what it can't

### Protects against
| Threat | Why it's covered |
|---|---|
| Database leak or hack | Attacker gets scrambled bytes and no keys |
| Supabase staff, a rogue admin, or you | Same: the server never holds keys |
| A court order or legal request to Sweet | You can only hand over scrambled data and metadata (section 6) |
| Someone snooping the network | Already covered by HTTPS; encryption adds a second layer |
| A stolen backup of the database | Scrambled, same as a leak |

### Can NOT protect against (true for every encrypted app, including Signal)
| Limit | Explanation |
|---|---|
| **An unlocked or infected phone** | Once data is shown on screen it's readable. Malware or a person holding the unlocked phone sees everything. | ---- this problem is well known to me that's why i added app lock in my app.
| **The other person** | They can screenshot, copy or photograph the screen. | ---- i'll make sure that no one could be able to do it and the screan shot warnings and when i turn my web app to a proper app then i'll block ss and handover the user the key that if he wants then other user can take ss.
| **Metadata** | The server must know *who* talks to *whom*, *when*, and *how much* to deliver messages (section 6). | ---- please tell me what is section 6, if it's the 6th point in this file then i'll read it when i'll reach there and if it is a law (as you named it before too) then explain it.
| **A changed app** | See section 3. This is the biggest one for Sweet. | ---- ok, i'll write the feedback when i read that section.

---

## 3. ⚠️ The biggest limitation: Sweet is a web app

In a web app, the server sends the app's code to the browser **every time it
opens**. Whoever controls the hosting (you, or anyone who hacks your hosting or your
Vercel/Netlify account) could ship a changed version that quietly sends keys
away. Users can't tell.

Signal and WhatsApp avoid most of this because their apps are installed from app
stores and signed. A web app can't fully solve it. Ways to reduce it:

1. **Pin the code with the service worker:** the installed app keeps its own copy of
   the code and only updates when the user accepts. A hacked server can't silently
   swap code for installed users. Cheap; I can build it.
2. **Publish the code (open source) plus hashes of each release:** anyone can check.
3. **Ship a real app later** (Capacitor wraps the same code into Android/iOS apps):
   signed by the app stores. The real fix, and it costs store fees (Google $25 once,
   Apple $99 per year).

**[Q7]** Which of these do you plan? I recommend 1 now, and 3 before or after launch.

---- I need more info about how can i convert my app into a proper app, i think i'll need to change the language of my code or whatever. when i first time made this app i forgot that it'll be a web app and i kept building without knowing and i now have to wrap my code with other things like electron but i'll be verythankfull if you provide me a way to convert my app to an orignal app.

---

## 4. Where every piece of data lives today, and what happens to it

Legend: 🔒 = encrypted (server sees junk) · 👁 = stays readable to the server
(and why) · 🗑 = removed

### profiles
| Column | Plan |
|---|---|
| id | 👁 needed to address the account (random UUID, reveals nothing) | ---- it's fine as it don't tell whoos id this is.
| username | 🔒 stored encrypted, plus a "blind index" for search (section 5.6) |
| display_name, bio, avatar_url | 🔒 profile key; only people your privacy settings allow get the key |
| is_online | 🗑 already replaced by realtime presence | ---- if this already in no use then delete this column from supabase
| last_seen | 🔒 encrypted for allowed people only. The server still knows roughly when you connect (section 6) |
| push_subscription | 🗑 legacy column | ---- what it does? do it reveal anything?

### profile_photos (photo history)
🔒 files encrypted before upload. The row keeps only an id and a time.

### privacy_settings
🔒 for your own reading. Enforcement happens through *who receives keys*, not
server rules, so the server doesn't need to read them.

### friends, friend_requests
👁 who is friends with whom. The server needs this to deliver requests and key
updates. This is metadata (section 6). Hiding even the friend graph is possible
later but very complex. ---- it's fine as far as it don't truly tell who talks to who like ali talks to sara by either direct way or indirect

### chats
| Column | Plan |
|---|---|
| id, type, created_at, created_by | 👁 needed to route messages |
| name, description, avatar_url, wallpaper | 🔒 chat key |
| shared_theme | 🔒 chat key (server-side theme validation moves to the app) |
| theme (old), last_message (old, unused) | 🗑 | ---- if they are unused then remove them.

### chat_participants
👁 who is in which chat, plus mute and lock flags. **is_locked** reveals that you
hid a chat. **[Q15]** Encrypt the lock and mute flags too? Muted chats then stop
working server-side; the service worker would decide instead.

### messages
| Column | Plan |
|---|---|
| id, chat_id, sender_id, created_at | 👁 routing (sealed sender could hide sender_id later) |
| content, type, file_name, media_url, media_thumbnail, reply_to_id | 🔒 all packed into one encrypted envelope |
| file_size | 👁 roughly (sizes are padded to buckets so exact sizes don't leak) |
| delivery_status (sent/delivered/read) | 👁 needed for ticks. Could later become encrypted "receipt messages". | ---- i need encryption in this if possible.
| disappear_at | 👁 the server must know when to delete |
| is_starred, is_pinned | 🔒 move into per-user encrypted data (today one shared flag, which is also a bug) |

### message_reactions
🔒 the emoji is encrypted. The server sees only "someone reacted".

### Storage buckets (chat-media, chat-docs, voice-notes, avatars)
🔒 every file is encrypted on the phone before upload. Each file gets its own random
key, which travels inside the encrypted message. File names become random ids.

### vault_settings (Locked Chats and app lock)
| Column | Plan |
|---|---|
| pin_hash / password_hash (+ salt) | ⚠️ Today the server holds a PBKDF2 hash of a **4-digit PIN**. Anyone with the database can test all 10,000 PINs in minutes. Plan: 🔒 encrypt with the account key, so it's useless without the key. |
| face_descriptor | ⚠️ A **biometric template of the user's face** stored on the server. Plan: 🔒 encrypt, or better, keep it on the device only. **[Q16]** |
| fingerprint_credential_ids, flags | 🔒 |

### Theme tables (user_themes, user_theme_settings, chat_theme_overrides)
🔒 the server's colour validation moves into the app.

### notification_prefs, notification_jars, notification_jar_items
This is where encryption **conflicts with features you built last session**:
- **Bedtime Jar** checks quiet hours **on the server** and sends the wake-up digest
  through **pg_cron**. The server must read your quiet-hour times and timezone,
  and those reveal when you sleep or work. ---- isn't it fine when anyone don't even know whose this account is?
- Jar names ("Work", "Sleep") would be 🔒. Times and timezone 👁 or moved.

**[Q6]** Keep the times readable (the jars keep working as now, with a small
leak), or move the quiet-hour checks onto the phone? A phone can't schedule the
wake-up digest by itself, so the digest would have to become "shown the next
time you open the app".

### push_subscriptions
👁 the endpoint is needed to send pushes. Device labels 🔒.

### visits / visit_events
Skipped by your decision. Not touched. ---- not in encryption! i skipped it because i was going to do it in encryption steps. we will delete some revealing colums and just some will stays, which are importants.

### Local device cache (Dexie / IndexedDB)
Today it holds **plaintext** messages, profiles and the vault copy on the phone.
**[Q5]** Choose:
- (a) Leave it plaintext. Fast. Anyone who copies the browser data from an
  unlocked device can read it.
- (b) Encrypt it with a device key that unlocks when the app opens. Safer. Costs
  a little speed on low-end phones, and the app must unlock (passkey or PIN) on
  each fresh open. ---- this problem will solve when we will turn my app to a proper app, right? and it's ok to store it as plan text if app get converted.

---

## 5. The key system (how keys are made, stored and used)

### 5.1 Building blocks (no home-made algorithms)
| Job | Algorithm | Library |
|---|---|---|
| Encrypt data | XChaCha20-Poly1305 (or AES-256-GCM) | libsodium / WebCrypto |
| Send a key to one person | X25519 sealed box | libsodium |
| Signatures (prove a device or key is really yours) | Ed25519 | libsodium |
| Turn a password or Candy Key into a key | Argon2id | libsodium |
| Derive sub-keys | HKDF / BLAKE2b | libsodium |

- **libsodium** (`libsodium-wrappers-sumo`): free (ISC licence), widely audited,
  about 250–300 KB. It's **loaded only when needed**, so the first screen stays fast.
- *Your design, proven parts.* You design the system (what is encrypted, the key
  tree, the flows). The maths underneath must be these audited algorithms. ---- i'm not running from these algorithms but i want that if these have any limit and can be bypass then i do it.

### 5.2 The key tree
```
Account Root Key (ARK) ─ 32 random bytes, made on your first device
 │
 ├─ Identity keys (Ed25519 + X25519) ─ "who you are" cryptographically
 │    public half: on the server, readable by others
 │    private half: on the server ENCRYPTED by the ARK
 │
 ├─ Profile key ─ encrypts name, bio, photo, last seen
 │    sent (sealed) to each person allowed to see them
 │    replaced with a new one when you unfriend/block someone
 │
 ├─ Personal data key ─ encrypts your settings, themes, vault, jars, stars
 │
 ├─ Chat keys ─ one per chat, per "epoch" (replaced periodically)
 │    each member gets a copy sealed to their identity key
 │
 └─ (per file) Media keys ─ random, travel inside the encrypted message

Device keys ─ every phone/browser makes its own pair
 │  the private half never leaves that device
 └─ the list of your devices is SIGNED by your identity key, so the server
    can't secretly add a fake device to spy on you
```

### 5.3 Where each thing is stored
| Thing | Server | Your device | Nowhere (never stored) |
|---|---|---|---|
| ARK | only **locked copies** (see 5.4) | in memory while unlocked; optional non-extractable copy in IndexedDB | |
| Identity private key | locked by the ARK | in memory | |
| Device private key | | IndexedDB, as a non-extractable WebCrypto key where supported | |
| Profile, chat and personal keys | sealed copies | in memory / local cache | |
| Password | (Supabase stores a hash of a *derived* login key, never the password) | | ✅ |
| Candy Key words | | | ✅ the user writes them down |
| Fingerprint / face | | inside the phone's secure chip only (passkey) | ✅ |

### 5.4 How the ARK is locked (the "locks" on the safe)
The server keeps several locked copies of the same ARK. Any one of them opens it:

1. **Passkey lock:** your fingerprint or face unlocks a passkey, and the passkey's
   **PRF** feature produces a secret that unlocks the ARK. One copy per passkey.
2. **Candy Key lock:** the recovery words, stretched with Argon2id.
3. **Password lock (optional) [Q3]:** see the questions.

Browser support for PRF isn't universal (good on Android Chrome with Google Password
Manager and iOS 18+; patchy on some desktops and older phones). So "devices
without PRF" need your exception plan **[Q12]**.

### 5.5 Login (Sweet ID) and keys together
1. The user types a username and password. The app runs Argon2id on the password
   and splits the result into a **login key** (sent to the server like a password)
   and a **lock key** (never leaves the device). The server never sees the real
   password, the same trick Bitwarden and 1Password use.
2. Supabase checks the login key. Accounts use a hidden random internal email,
   so no real email is ever stored.
3. The passkey step runs: an edge function checks the signature, so the
   biometric step can't be skipped by a modified app.
4. The passkey's PRF unlocks the ARK on the device, and everything decrypts.

**New device:**
- Synced passkey (same Google/Apple account): works straight away.
- No passkey: **approve from an old device** with 🍬 Candy Match. The old device
  sends the ARK sealed to the new device's key, and the server only relays junk.
- No old device: **Candy Key**.
- None of these: **your exceptions [Q12]**. I need your plan here.

### 5.6 Usernames, encrypted but still searchable
- Stored: the encrypted username, plus a **blind index** = HMAC(secret pepper,
  username) for "is it taken?" and "find @ali".
- Honest limit: because usernames are short and guessable, anyone who has the
  database *and* the pepper can test guesses ("is 'ali' here?"). It still protects
  against a plain database leak if the pepper is kept separately (in edge function
  secrets). ---- need more info and it's solution, there should be no any way of leak.

### 5.7 Messages: which protocol? **[Q2]**
| Option | Forward secrecy* | Multi-device / history | Complexity | Time |
|---|---|---|---|---|
| **A. Chat keys with rotation (recommended to start)** | Partial (rotate every 7 days or N messages; a stolen key exposes only that period) | Easy: history readable on new devices | Low | weeks |
| B. Signal protocol (double ratchet) | Full | Hard (Signal itself avoids server history) | Very high; no official browser library | months |
| C. MLS (RFC 9420, via OpenMLS WASM) | Full | Designed for it | High; ~1 MB WASM | months |

\*Forward secrecy = if a key is stolen today, older messages stay safe.

Every encrypted envelope carries a **version number**, so we can move from A to C
later without breaking old messages. ---- need more info

### 5.8 Account deletion becomes "crypto-shredding"
Delete the locked copies of the ARK plus the account's keys, and everything left
becomes junk forever, even in old backups. This fits your "remove its existence"
rule perfectly.

---

## 6. What the server will STILL know (metadata)
Even after all this, the server or Supabase can see:
- which account ids exist and when they were created
- who is in which chat, who is friends with whom
- when messages are sent, roughly how big they are, and who sent them (until
  sealed sender)
- read/delivered ticks, and when you are online (presence is a live connection,
  which can't be hidden from the server that holds it)
- IP addresses (Supabase logs) and push timing (Google/Apple push services)

Reducing this further (sealed sender, padding, hiding the friend graph) is possible
in later rounds. It's mentioned so nothing is a surprise. ---- again, it's fine if any id don't tell the user it belongs to.

---

## 7. Server features that change or move into the app
| Feature | Today | After |
|---|---|---|
| Push notification text (send-sweet-push reads message content and names) | server builds the text | **empty wake-up push**; the service worker decrypts and builds the text itself. LockPreview logic moves into the SW. If keys aren't available: "New candy 🍬". |
| Bedtime Jar checks and digest | server | depends on [Q6] |
| Muted / locked chat push rules | server reads flags | depends on [Q15] |
| Theme validation | SQL functions | in the app |
| Message search | — | on the device only |
| Chat list last-message preview | from data | decrypted locally |
| Abuse reports / moderation | possible | **impossible to scan content**. A report must include the decrypted messages, sent by the reporter with consent **[Q9]** |
| Debugging user problems | you can look at rows | **you can't**; rows are junk. Needs good in-app diagnostics (like Sweet Pulse). |

---

## 8. Third-party leaks outside encryption
| Service | What it learns | Options **[Q8]** |
|---|---|---|
| Giphy (GIF search) | what you search, plus your IP | keep with a notice / proxy through an edge function / remove |
| Yandex static maps, OpenStreetMap tiles | **the location you share**, plus your IP | proxy, or render the map without a third party |
| Google Maps link | when tapped | fine (user's choice) |
| Google STUN (calls) | your IP | normal for calls; a self-hosted TURN costs money later |
| Google/Apple push services | that a push arrived, and when | unavoidable for push; content is hidden |
| Supabase | all metadata in section 6 | unavoidable unless self-hosted |

---

## 9. Every cost

### Money
| Item | Cost |
|---|---|
| Libraries (libsodium) | free |
| Supabase | a little more storage (each message ~40 bytes bigger, files +16 bytes per chunk); a few more edge function calls. Fits the free tier for now. | ---- already hitting that wall :(
| Domain / email | **not needed** (no emails in this design) |
| App store accounts (optional, section 3) | Google $25 once, Apple $99/year | ---- i can pay it if it really worth
| Security audit before launch (recommended, not required) | professional audits usually cost thousands of dollars; cheaper path: open-source the crypto code and invite review |

### Speed and battery (performance levels respected)
| Operation | Cost |
|---|---|
| Encrypt/decrypt a text message | well under 1 ms, unnoticeable |
| Opening a long chat (hundreds of messages) | small extra; decrypted in batches, cached |
| Argon2id at login | 0.5–2 s on purpose (it makes guessing slow); tuned lower for low-end phones |
| Big videos | encrypted in chunks (streaming), never all in memory, so low-end phones don't freeze |
| libsodium download | ~250–300 KB, loaded once in the background |

### Risk
- **A bug can lock data forever.** If a key is lost through a bug, nobody can
  recover that data. This needs automated tests, versioned formats, and a
  migration that keeps the old copy until the new one is verified. ---- make sure no bugg can happen in my app related to this.
- **Users who lose everything lose everything.** All devices + Candy Key gone =
  account and history gone, and you as the owner can't help them. Support must
  say this honestly. ---- doesn't all app do this?
- **Quantum computers.** X25519 isn't quantum-safe. Someone could store junk now and
  decrypt it decades later. Signal added a quantum-safe layer (ML-KEM) in 2023; we
  can add a hybrid later, and the versioned envelope makes that possible. ---- add the safe layer

### Time
The biggest project in Sweet so far: weeks, built phase by phase with your approval
at each step.

---

## 10. Moving existing data **[Q10]**
- Existing plaintext rows get encrypted by each user's device the first time they
  set up Sweet ID, and then the plaintext is deleted.
- ⚠️ **Old plaintext survives in Supabase backups** until those backups expire
  (depends on your plan: free tier has no downloadable backups; Pro keeps daily
  backups ~7 days; point-in-time recovery longer). **[Q14]** Which plan are you on?
- Accounts that never come back stay plaintext until deleted. **[Q10]** Delete them
  after N days, or encrypt them on the server once and accept that the server saw them?

---

## 11. Build phases (each one: plan → your go → build → report)
0. This design, approved by you
1. Crypto core: libsodium wrapper, envelope format with versions, full tests (no UI)
2. Sweet ID: username accounts, Argon2 login split, passkeys verified by an edge function, device keys, signed device list, Candy Match approval, Candy Key, your exceptions
3. Encrypted messages + reactions (chat keys, rotation)
4. Encrypted media (chunked files, thumbnails)
5. Encrypted profiles, usernames (blind index), personal data (themes, vault, jars)
6. Push: wake-up push + SW decryption, notification features re-wired
7. Moving existing data + deleting plaintext
8. Privacy tab on top (key sharing = privacy rules), then disappearing messages

---

## 12. Questions that need the owner
- **Q1** Does the app have real users now, or only you testing? ---- it's just me, no real users.
- **Q2** Message protocol: A (chat keys + rotation, recommended to start) / B / C? ---- need more info.
- **Q3** The password's role. Option (i): password **and** passkey both needed to
  unlock keys (strongest; recommended). Option (ii): either one alone unlocks (easier,
  weaker: a weak password becomes the way in). Option (iii): password only logs in,
  keys come only from passkey or Candy Key. ---- login isn't allowed until both password and passkey matches so i'll go with option 1. the option 3 can be applicable when a user can't use passkey in a device and my app's orignal account will send the permission request (as i told before in chat) until then user will stay on verification screen.
- **Q4** Candy Key words: a candy-themed list means fewer possible words, so a
  longer phrase (e.g. 16 candy words instead of 12 normal words) for the same
  strength. OK? ---- no, no need of just candy themed words, you can add more type of words to increase security
- **Q5** Local cache: plaintext (a) or encrypted (b)? ---- explained before in file.
- **Q6** Bedtime Jar: keep quiet-hour times readable, or move the checks to the phone? ---- it's ok if time is visible as no one will know whose account this is.
- **Q7** Web code trust: which of the section 3 options? ---- explaind above
- **Q8** Giphy and maps: keep with a notice / proxy / remove? ---- are there any alternatives that don't take data? if no then add proxy, also tell how can i use map without third party?
- **Q9** Abuse reports: allow "report = send the decrypted messages with consent"? ---- how will anyone report the abuse? i don't have any system for abuse right now
- **Q10** Old accounts that never return: delete after N days, or server-encrypt? ---- we will apply the system that telegram uses but first confirm from me.
- **Q11** Are usernames public handles (people share them to be found)? This changes how much we protect them. ---- how about we give a random key to every user and that key will open their profile in search tab and username stays just for login?
- **Q12** Your login exceptions plan (no biometric, no PRF support, lost phone, shared family phone).
- **Q13** Maximum devices per account? ---- 2 mobiles and 2 computers/laptops
- **Q14** Supabase plan (affects backups and old plaintext)? ---- as there is no real user then isn't it fine to take risk? i probably need more info for answering
- **Q15** Encrypt locked/muted chat flags (mute logic moves to the phone)? ---- what types of flags it read? and what will be affect if i move it to phone
- **Q16** Face lock template: encrypt on the server, or keep it on the device only? ---- will there any use of it? like for verification in login?
