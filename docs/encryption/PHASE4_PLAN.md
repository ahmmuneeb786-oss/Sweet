# Phase 4 plan: media messages fixed + no third parties, then encrypted media

Status (2026-11-27, session 9): **Part A in progress.** A1 (location + built-in map) ✅ tested 2026-11-28. Next A2. Part B: questions Q4-1…Q4-7 still open.
Current status always lives in PROGRESS.md. Text after `----` is the owner's own words.
Phase 3 is **not finished** (tests + open problems on the pending list); only its building is closed.

**Owner's order (2026-11-27):** "we will first update the media messages like the location message (...) doesn't have a proper
map but my app itself detect the link and turn it into map. also there thing come of third parties so we will solve that too as
my rule is: no third party will be use which will get user's data." → **Part A** (sections 0.1–0.4) comes first, then **Part B**
(encryption, sections 1–4). OPEN_PROBLEMS #12 (map pictures + GIF search) is solved by Part A.

# Part A: media messages done properly, and no third party gets user data

## 0.1 Every outside company the app talks to (searched the whole code, 2026-11-27)
| # | Who | When | What they learn | Breaks the rule? |
|---|---|---|---|---|
| T1 | **Yandex** (`static-maps.yandex.ru`, `Message.tsx`) | every time a location message is SHOWN, on both phones | the **exact place** + both people's internet address (IP), and when they looked | ❌ yes, worst one |
| T2 | **OpenStreetMap** tile servers (`LocationPicker.tsx`) | while picking a place to send | the area you're looking at (usually where you are) + your IP | ❌ yes |
| T3 | **Google Maps** (link written into the message; "Open in Maps") | when "Open in Maps" is tapped | the place + IP (+ Google account if signed in on that browser) | ❌ yes |
| T4 | **Giphy** search (`SweetKeyboard.tsx`, `App.tsx`) | every GIF search / trending list | what you search for + your IP | ❌ yes |
| T5 | **Giphy** pictures (`media.giphy.com`) | every time a GIF message is SHOWN, on both phones | which GIF + both people's IP and when | ❌ yes |
| T6 | **Any website** (GIF "paste a link" accepts any `.gif/.png/.jpg` link from anywhere) | when the message is shown | the receiver's IP, the moment they read it | ❌ yes, and it's an **attack**: a sender can link a picture on their own server to learn the receiver's IP / when they read |
| T7 | **Google** call servers (`stun.l.google.com`, `useCall.ts`) | every call | both people's IPs + when and how long they call | ❌ yes |
| T8 | **bolt.new** picture (`index.html` link-preview image, left over from the template) | when someone shares Sweet's website link | nothing about users (just shows a wrong picture) | ⚠️ remove anyway |
| — | `esm.sh` / `deno.land` (server code libraries) | only when a server function is deployed | no user data | ✅ OK (but versions should be pinned, see M10) |
| — | Google's revoked-key list (`sweet-id` attestation, 3e-d-2) | the server downloads a public list | no user data (nothing is sent) | ✅ OK |
| — | Browser push service (Google for Chrome/Android) | each notification | only that "a push arrived"; the content is locked by the Web Push standard | ✅ for now; Phase 6 (native push) will look at it again |
| — | Phone GPS (Android's own location service) | when you share a location | the phone system's business, not Sweet's | out of the app's control |

## 0.2 Mistakes found in media messages
- **M1 Location is not a real message type.** It's sent as TEXT: `📍 My Location: https://maps.google.com/?q=<lat>,<lng>`.
- **M2 Any text containing "maps" turns into a map card.** "I hate google maps" shows a broken "Sweet Spot" card; any `number,number`
  in it (e.g. "1,2") becomes coordinates and a map of the wrong place.
- **M3 "Open in Maps" opens the FIRST link in the message**, whatever site it is: a crafted message "maps https://bad-site" sends the
  reader to that site (phishing). Without a link it falls back to Google Maps (T3).
- **M4 The map picture leaks the place to Yandex (T1)** and isn't saved on the phone, so offline it shows a pulsing heart forever.
- **M5 Location picker:** map tiles from OpenStreetMap (T2); if GPS fails it silently starts in **London** (a user can send London by mistake).
- **M6 GIFs:** search and every display go to Giphy (T4, T5); **the Giphy key is written into the app** (anyone can copy it and use
  up Sweet's limit, or get it blocked); a pasted link from any website is accepted (T6).
- **M7 Received video messages have no player** in `Message.tsx` (photos, voice, files, GIFs, location do). A video arrives as an empty bubble.
- **M8 "Delete for everyone" never deletes the stored file** (message erased, file stays on the server forever).
- **M9 Calls use Google's servers (T7).**
- **M10** Server functions import `supabase-js@2` from esm.sh without an exact version (a new upload there could change Sweet's server
  code on the next deploy). Small, but easy: pin exact versions like `deno.json` already does for `@noble/curves`.
- **M11** `index.html` still has the template's bolt.new preview picture and text (T8).

## 0.3 Solutions (owner chooses where there are options)
**Location (M1–M5):**
- A real `location` message type: the place goes **inside the lock** as numbers (`lat`, `lng`, accuracy), never as a link. Only
  messages of that type show a map card (M2 fixed). "Open in Maps" builds the link itself from the numbers, never from message text (M3 fixed).
- **The map picture (Q4-A1):**
  - (a) **Sweet draws the map itself, on the phone**, from a small world map shipped inside the app (coastlines, countries, regions,
    big cities, ~3–6 MB): no internet needed, works offline, nobody learns anything. Shows the area + 💗 pin, **not streets**.
  - (b) **Sweet's own map server** with street-level maps (OpenStreetMap data hosted by Sweet, not by OSM): full street detail, but it
    costs money (a small server ~US$5–10/month + ~70–100 GB disk), and Sweet's own server would see which area is looked at
    (it can't tell who if requests carry no account, but it IS the server we promised can't see message content).
  - (c) No map picture: a Sweet-styled card with the place's numbers, distance from you, and "Open in Maps".
  - Recommended: **(a) now**; (b) can be added later if you pay for a server.
- **"Open in Maps" (Q4-A2):** on Android it opens a `geo:` link, so the phone asks which map app to use (the USER chooses, not Sweet).
  On the PC there's no such thing: (a) show the numbers with a Copy button, or (b) open openstreetmap.org (a third party, but only
  when the user taps and is told so). Recommended: Android `geo:`, PC (a) Copy + an explained (b) button.
- **Picker (M5):** "Send my current location" button (GPS, shows accuracy "± 20 m"), and the picker uses the same built-in map
  (a) to move the pin. If GPS fails: clear message "Couldn't find your location", never a silent London.
- Old location messages (text with a Google link) keep working read-only: shown as a location card only if they match the exact old
  format `📍 My Location: https://maps.google.com/?q=<lat>,<lng>`.

**GIFs (M6, T4–T6) (Q4-A3):**
- (a) **Sweet's own GIF proxy**: GIF search goes to a Sweet server function that asks Giphy *for* the user. Giphy sees only Sweet's
  server (no IP, no account, no device); the Giphy key moves to the server (hidden). When a GIF is SENT, the sending phone downloads it
  (through the proxy) and sends it as a **locked file** (like a photo, Part B), so the **receiver never contacts anyone**. Sweet's server
  sees the search words (not stored, not logged). Costs: a few more function calls; GIF files use storage (small).
- (b) **No Giphy at all**: Sweet's own GIF packs, stored on Sweet's storage. Nobody outside learns anything; but no search of the
  whole internet's GIFs, and you'd need to collect + host packs (licensing!).
- (c) Both: built-in packs + the proxied search.
- Pasted links (T6): accepted only through the proxy too (downloaded by the sender, sent as a locked file), never shown straight from a website.
- Recommended: **(a)** (or (c) if you want packs).

**Calls (M9, T7) (Q4-A4):** calls need a "meeting point" server (STUN, and TURN for phones on mobile data). Options:
(a) **Sweet's own call server** (open-source "coturn") on a small server ~US$5/month: no third party, and calls also work on
mobile networks (today they often won't without TURN); (b) remove Google's servers now: calls then work only on the same Wi-Fi /
simple networks until (a) exists; (c) leave until the calls work later (pending list). This isn't media; it could be its own step.

**Others:** M7 video player → part of Part B 4d (needed to test videos). M8 → Q4-3. M10 pin exact versions (tiny, no question).
M11 replace with Sweet's own picture + text (tiny).

## 0.4 Part A steps
| Step | What | PC test? |
|---|---|---|
| A1 | Location: real type in the lock, built-in map (if Q4-A1 = a), picker, "Open in Maps", old messages read-only | ✅ PC (GPS may be rough on a PC; the pin can be moved) |
| A2 | GIFs: Sweet proxy function + key on the server; search/trending/paste through it (sending as locked file comes in Part B) | ⛔ DONE DIFFERENTLY 2026-12-05: Giphy removed from the app (owner: option C), GIFs off until Sweet's own system (#33) |
| A3 | Small ones: pin server library versions (M10), index.html picture/text (M11) | ✅ done 2026-12-05 (redeploy of the 2 functions pending, #38) |
| A4 | Calls (if Q4-A4 = a or b) | ⚠️ a real call needs 2 devices → pending |

# Part B: encrypted media

## 1. How media works today (found in the code, 2026-11-27)
- **Photos:** shrunk on pick (`lib/imageCompression`), uploaded to the `chat-media` bucket as `uploads/<random>.<ext>`.
- **Voice notes:** `voice-notes` bucket, `<user id>/<time>.wav`.
- **Video notes** (recorded with the camera) and picked videos: `chat-media`, `<user id>/videos/<time>_<name>`.
- **Files / documents:** `chat-docs`, `<user id>/docs/<time>_<real file name>`.
- The file's storage link goes into `messages.media_url` **in plain view**, and **the file itself is stored as-is**: anyone with
  access to the Supabase project (or a leak of it) can open every photo, voice note, video and document.
- The buckets are private. A reader gets a 1-hour signed link (`lib/signedMedia.ts`); the database function `can_read_chat_file`
  allows it by finding a message whose `media_url` equals that file. Received photos are cached on the device (`lib/mediaCache.ts`).
- Offline sends: the outbox keeps the file (`media_blob`) and uploads it later (`hooks/useOfflineSync.ts`).
- Unactivated accounts can send media (stored plain; at activation 3c-d re-locks the text but the file stays plain).
- Found while reading: **a received video message has no player in `Message.tsx`** (photos, voice, files, GIFs and locations
  do), and **"Delete for everyone" never deletes the stored file** (the message is erased, the file stays forever).
- Profile photos (`avatars` bucket) belong to **Phase 5** (encrypted profiles), not here.

## 2. The idea
Every file is **locked on the device before it leaves**, with its **own random key**. That key, the file's place in storage, its
real name, type, size, length and a tiny blurred preview all travel **inside the locked message** (the server can't read them).
The server only stores locked bytes under a random name.

```
phone                                         server (Supabase)
─────                                         ─────────────────
photo ──► shrink (as today) ──► lock in        chat-media/<chat id>/<random id>   ← locked bytes only
          64 KB pieces with a NEW random key
message payload (already locked by 3b):        messages.enc  ← contains { place, file key, name,
  { place, file key, name, size, preview… }                    size, type, preview } — unreadable
```

- **Pieces ("chunks")**: a file is locked in 64 KB pieces (XChaCha20-Poly1305, the cipher already used everywhere). Each piece is
  bound to the file id, its number and an "is last piece" mark, so pieces can't be swapped, reordered or cut off.
  Low-end phones lock/unlock piece by piece and never hold a big video twice in memory (performance levels).
- **Who can download**: files are stored under `<chat id>/<random id>`. A new storage rule allows reading only for members of
  that chat (the server already knows who is in which chat). `media_url` is no longer used for new messages.
- **Integrity**: a changed or cut file fails to open ("This file was changed and can't be opened"), never shows garbage.
- **On the device**: the unlocked copy is kept in the existing media cache (owner's Q5: local cache stays plain), so a photo is
  downloaded and unlocked once.
- **Formats**: a new FORMATS.md section "Media v1" (piece layout, file key, payload field). Never changed later; upgrades add a version.

## 3. Steps
| Step | What | PC test? |
|---|---|---|
| 4a | Crypto core: lock/unlock a file in pieces (+ tests: swapped, missing, cut, wrong key, big file without freezing) | ✅ DONE 2026-12-05 (40 tests; FORMATS "Media v1") |
| 4b | Send + open encrypted **photos** (incl. preview, cache, offline outbox), new storage rule (migration 15). *(GIFs removed 2026-12-05, see 0.5e: no GIF step here any more; own GIF system later = #33)* | 🧪 BUILT 2026-12-05 (code + 228 tests); migration 15 not pasted yet, PC test pending |
| 4c | **Voice notes + files/documents** (real file name only inside the lock) | 🧪 BUILT 2026-12-05 (tests pass); PC test pending (needs migration 15 like 4b) |
| 4d | **Video notes + videos**, and the missing video player in `Message.tsx` | ✅ PC webcam |
| 4e | Delete the stored file on "Delete for everyone" / Clear chat / account deletion (if Q4-3 = yes) | ✅ partly (Dashboard → Storage) |
| 4f | Finish: drop `messages.media_url` (owner's rule) once nothing uses it, old plain files (Q4-4), docs | ✅ partly |
A second person receiving the file (other account, phone) → pending list, per the owner's rule.

## 4. Questions for the owner
Part A: **Q4-A1** map picture (a/b/c), **Q4-A2** "Open in Maps" on PC, **Q4-A3** GIFs (a/b/c), **Q4-A4** calls (a/b/c) — see section 0.3.
Part B:
- **Q4-1 Preview:** put a tiny blurred preview (~1–3 KB) of each photo/video inside the lock, so the chat shows a blurry
  picture before the real one downloads (like today's loading spinner, but nicer)? Recommended: **yes**.
- **Q4-2 Size hiding:** the server can see each stored file's size (a 3-second voice note vs a 2-minute one, a photo vs a PDF).
  Options: (a) round sizes up a little (to the next ~5 %, costs at most ~5 % more storage) — recommended, since storage is tight;
  (b) round to big steps (hides more, can cost up to 2× storage); (c) don't hide sizes.
- **Q4-3 Real delete:** when a message is deleted for everyone (and when a chat is cleared or an account deleted), also delete
  its stored file? Today the file stays forever. Recommended: **yes**.
- **Q4-4 Old plain files:** files uploaded before Phase 4 stay readable on the server. They're test data. Delete them all at
  the end of Phase 4 (I'd ask again right before), or leave them?
- **Q4-5 Unactivated accounts and media:** today they can send photos/voice/files, stored PLAIN, and activation (3c-d) doesn't
  lock the file. Options: (a) unactivated accounts **can't send media** at all (text only, 50 chars) — simplest and safest;
  (b) they can, and at activation the phone re-uploads every file locked, then deletes the plain one (more work, slow on bad
  internet). The plan needs your choice; I won't pick it for you.
- **Q4-6 Video player bug:** the missing video player — fix it inside 4d (it's needed to test videos anyway)? Recommended: **yes**.
- **Q4-7 Size limit:** the app sets no limit today (Supabase's free plan itself refuses files over 50 MB). Set Sweet's own (e.g. 50 MB per file, explained before sending) so a huge
  file can't freeze a low-end phone or eat the storage budget?

----
**Owner's answers (2026-11-27, session 9), Part A:**
- **Q4-A1 = a** (Sweet draws the map itself from a built-in world map). Owner asked for its performance costs → section 0.5.
- **Q4-A2:** "can't we use sweet's map built into the app, it's a silly question so if this isn't possible then go with your
  suggestion" → it IS possible: tapping a location opens **Sweet's own full-screen map** (zoom to city level, pin, distance from you,
  Copy numbers). Extra button on Android only: "Open in another map app" (`geo:` link: the phone asks which app; the user chooses,
  Sweet sends nothing). PC: no outside site at all.
- **Q4-A3 = a** for now (Sweet's GIF proxy; sent GIFs become locked files). Sweet's own GIF packs (b) → pending **#33**.
- **Q4-A4 = b**: remove Google's call servers now (calls work only on the same Wi-Fi / simple networks); Sweet's own call server → pending **#34**.

## 0.5 Built-in map (Q4-A1 a): what it costs
- **Data:** Natural Earth (free, public domain, no company behind it): coastlines, countries, regions/states, lakes, rivers, ~7,000
  cities + towns. Cut into small squares of the world ("tiles") and packed, ~**3–6 MB** inside the app. Detail ≈ city level
  (a coast or border is off by up to ~1 km); **no streets**. The pin itself is exact (the real numbers are kept and shown).
- **App size:** APK +3–6 MB. PC website: downloaded once from Sweet's own site, then kept by the service worker. **Network use after
  that: zero.** Works fully offline.
- **Start-up:** nothing. The map is loaded only the first time a location card is shown or the picker opens, and only the squares
  around that place (usually 50–300 KB read from the app, not the whole world).
- **Drawing:** in a background worker (OffscreenCanvas), so the screen never waits. About 10–50 ms per card on a mid phone,
  100–250 ms on a low-end phone; each card is drawn ONCE and the picture saved on the device (~20–40 KB each), so scrolling a chat
  costs nothing after that. Memory: 1–5 MB while drawing, released afterwards.
- **Performance levels:** full = animated 💗 pin + smooth zoom/drag; reduced = no animations; minimal = the saved card picture only,
  and the full-screen map moves without animation. If a phone can't run the background worker, the card falls back to a simple
  styled card (no freeze).
- **Battery:** nothing ongoing (no GPS unless you are sending your own location; no internet).

----

## 0.5 GIF system, Telegram style (owner direction 2026-12-05 — "we will follow the Telegram GIF system")
**Direction (owner):** GIFs work like Telegram's: a "GIF" is a short silent looping **video (MP4)**; search goes through Sweet's server; picking a GIF
makes it **Sweet's own file** (the receiver never contacts Giphy or any website); "saved GIFs" belong to the **account** and sync between devices.
Difference from Telegram: Sweet **locks** every GIF file (Telegram's cloud chats can read them).
Telegram facts above come from memory, not checked against current docs. **Open points below are NOT decided; owner answers them before building.**

| Piece | How | Phase / step |
|---|---|---|
| Search + trending via Sweet's server | `sweet-gif` (key hidden) | A2 ✅ built (deploy + test pending) |
| Ask Giphy for the MP4 (not GIF) version | proxy returns the MP4 rendition link; no conversion needed | next, with 4b |
| Sent GIF = locked file in Sweet storage | same machinery as photos (own file key, locked pieces, key inside the locked message) | 4b |
| Player: muted, looping `<video>` / WebP, not an `<img>` | `Message.tsx`, keyboard grids | 4b |
| Saved GIFs per account, synced, encrypted | list of file references inside the account's encrypted personal data | Phase 5 |
| Pasted links | proxy downloads → (convert to MP4 or keep GIF) → locked file | 4b (decide) |

**Advantages**
- Privacy: receiver contacts nobody; Giphy sees only Sweet's server; sender's search words reach only Sweet; closes T4/T5/T6 and the "pasted link learns your IP" attack.
- MP4 is ~5-10× smaller than GIF: faster chats, less storage and mobile data, smoother on low-end phones (matches the performance levels).
- GIFs keep working even if Giphy changes/removes a GIF or the API (the file is Sweet's copy).
- Offline: a GIF already seen stays visible.
- One file machinery for photos, GIFs, stickers later; fewer special cases than today's "link in `media_url`".
- Server can't tell which GIF was sent (it's a locked file like any other).
- Giphy key off the app; no one can burn Sweet's quota.

**Disadvantages / costs**
- **Storage + bandwidth cost:** every sent GIF is a file in Sweet storage (small, 100 KB-1 MB, but real; many GIFs × many users grows). Saving per chat/one copy per GIF helps, but locked files can't be shared across chats without the server seeing "same file".
- **Giphy terms are unknown to me** (caching / re-hosting / attribution / key rules; free "beta" keys have low limits). Must be read before launch, or switch to own packs (#33). Biggest risk.
- **Giphy still sees "someone using Sweet's server searched X"** (words in clear to Sweet's server; to Giphy only Sweet's IP). Search words are not covered by the lock. Say so honestly in the Privacy tab.
- **Sender needs the file on the phone before sending** (download via proxy, then lock + upload): slower send than sending a link; needs internet; offline outbox must keep the file (`media_blob`).
- **Pasted links:** converting GIF→MP4 needs ffmpeg.wasm/WebCodecs on the phone (heavy, battery) or on the server (server then sees the picture before locking: acceptable for public pictures, not for private ones). Option: keep pasted GIFs as plain GIF files (bigger, still locked).
- **Not every phone plays looping MP4 well** (many videos on one screen on a low-end phone): need limits (pause off-screen, max concurrent players, Minimal level = still frame + tap to play).
- **Encrypted saved-GIF list needs Phase 5** (account-wide encrypted data + sync). Until then the library stays as links in local storage (#37).
- **Old messages:** existing GIF messages are links; they must keep working read-only (like old location messages), so two display paths for a while.
- **Abuse:** the proxy `fetch` is an open door to the internet: SSRF protection, size/type limits, rate limits must stay strict; "G" rating only; no reporting system for bad GIFs yet.
- **Storage rules:** needs the new storage rule (migration 15, 4b) + deleting the file when the message is deleted (M8).
- **Telegram comparison honesty:** Telegram's trick of "one stored copy shared by everyone" is NOT possible here without telling the server which GIF it is.

**Questions to answer before building (owner)**
1. Giphy only, or also Tenor (second provider, fallback if Giphy limits/changes)? Or own packs from the start (#33)?
2. Pasted links: convert to MP4 (heavy) or keep as GIF file?
3. Free Giphy key limits are low: OK to apply for a production key later, and cache search results on the server?
4. How many saved GIFs per account (Telegram ~200)?
5. Show Giphy attribution ("Powered by GIPHY") in the GIF panel? (usually required by their terms.)
6. Old GIF messages: keep as read-only links, or ask the receiver's phone to fetch through the proxy?

### 0.5b Giphy's caching rule (owner pasted it 2026-12-05) — it CONFLICTS with the Telegram direction when Giphy is the source
Giphy API terms (owner's quote): *"Caching: Don't cache API responses or media URLs, and don't cache or store copies of GIPHY's media assets. GIPHY says this is vital for ensuring content safety. The idea is that GIPHY can pull or change content on its side and have that take effect everywhere."*
- Telegram-style "Sweet keeps its own copy of the GIF as a locked file" = **storing a copy of Giphy's media → not allowed**, whatever the lock. Same for saved-GIF files per account, and for server-side caching of search results.
- Done now: the A2 device picture cache (Cache API) was removed; pictures are held in memory only while the app is open.
- Still open: the old design (GIF = Giphy link in `media_url`, receiver loads from Giphy) obeys the rule but leaks the receiver (T5). Options (owner decides, NOT decided): (1) **own packs** (#33) or a provider whose terms allow storing (must be read; Tenor's API future/terms unchecked) → full Telegram style; (2) Giphy + **no storing**: the sent message holds only the Giphy GIF id (locked); each phone shows it through Sweet's proxy on every view (nothing stored, but Sweet's server sees which GIF is shown, to whom, when: weaker than "server can't see"); (3) Giphy link direct (leak T5 stays; say so in the Privacy tab).
- The "Telegram system" parts that don't depend on the source still apply: MP4 playback, account-saved list (of GIF ids, not files, if Giphy), proxy search.

### 0.5c Giphy's other rules (owner pasted them 2026-12-05) — CORRECTION: Giphy and Sweet's privacy promise cannot both hold
Owner's quotes: *"Rehosting: Storing copies of the media assets is already banned under the caching rule, so you can't copy GIFs to your own servers or CDN and serve them from there."* · *"Proxying: Don't proxy requests to GIPHY, whether API calls or media URL loads. All requests should go directly from the client (your app or browser). A backend that fetches and relays GIPHY content is out."* · *"URLs: Don't strip or modify the URLs the API returns, including their query parameters, when rendering the media."*
- **The A2 proxy (`sweet-gif`) breaks the Proxying rule. Do NOT deploy it for Giphy.** Option 2 above ("show through Sweet's proxy on every view") is dead too, and so is every "Sweet keeps a copy" idea (Telegram style) while Giphy is the source.
- Giphy's terms require the phone to talk to Giphy directly: Giphy then always learns the user's IP, search words and which GIFs are shown. That is the leak T4/T5 and can't be removed while using Giphy.
- Real choices (owner decides, NOT decided): **(A) Own GIF packs / a source whose terms allow proxying + storing** (= #33; full Telegram style, no leaks; the terms of any other provider, e.g. Tenor, must be read first); **(B) Keep Giphy, direct from the phone**, and say plainly in the Privacy tab that GIF search/display contacts Giphy (an exception to "nobody outside learns anything"); **(C) Remove GIFs until (A) is ready.**
- Code state: `sweet-gif`, `gifProxy.ts`, `GifImg.tsx` are built but must not be used for Giphy; the app source currently calls `sweet-gif` (not deployed) so GIF search would fail in a new build until the owner picks. The installed app on the Redmi is the old one (direct Giphy).

### 0.5d What Giphy's own privacy policy says (read 2026-12-05; file `giphy's privacy policy.txt`, "Last Updated: June 11, 2024", Giphy, Inc.)
- **Collected automatically "when you search for, select, view, or receive a GIF": IP address, device ID, user query information, cookie information.** Used to deliver GIFs, fight spam, improve the service, and "facilitate collection of Personal Data concerning your interaction" (clicks).
- **Cookies** may be matched with personal data; they use **Google Analytics** (Google); **targeted ads** by IP/location via ad networks, web beacons, mobile advertising IDs (this part is about Giphy's own site/apps; whether plain API/CDN calls from a WebView get any of it is not stated).
- Unregistered users: "Personal Data concerning their use ... may be tracked through the use of cookies and stored by us."
- **Shared:** IP + device ID with "service providers" (cloud, analytics, monitoring, content moderation, email marketing); US section adds "Internet and electronic network activity" and **geolocation data**, also with "Third-Party Services that you used". They say they do **not "sell" or "share"** personal data as the US laws define it, and give no personal data to ad networks "for use outside of the Services".
- **Retention:** no fixed time ("as long as you have an open Account ... or as otherwise necessary", then depersonalized). Sale of the company: personal data is transferred to the buyer. They may disclose data to authorities/legal process. "Do Not Track" is ignored. They do not guarantee security.
- Not stated: what the plain API/media requests from another app contain beyond the above; how long raw request logs live.
- Meaning for Sweet: option B = Giphy gets IP + every search text + which GIF + when, with no promised deletion, shared with its providers, can pass to a buyer or authorities.

### 0.5e DECISION (owner, 2026-12-05): option C — remove Giphy and the GIF feature
- Reason (owner): "my app will never compromise in privacy, never ever." Giphy can't be used privately (0.5b–0.5d).
- Done: `sweet-gif` function, `gifProxy.ts`, `GifImg.tsx` deleted; GIF mode, library and "GIF Studio" removed from keyboard/App/ChatWindow/dashboards; the saved GIF library (`sweet_user_gifs` in local storage) is deleted on app start; old GIF messages show "🎞️ GIF (paused…)" and are NEVER loaded from their website; GIFs can no longer be sent. The decoder for old 'gif' messages stays (codec/messages), previews still say "🎞️ GIF".
- Next for GIFs = own GIF system (#33): needs a proper plan (source/licensing, storage, Telegram-style locked MP4 files, saved GIFs in Phase 5). Section 0.5 keeps the design thinking.

----
**Owner's answers, Part B (2026-12-05, session 11):**
- **Q4-1 = yes** (blurred preview inside the lock).
- **Q4-2 = b (owner, 2026-12-05): pad to a size class (Padmé).** Earlier: owner asked where file size is used. Found: the server (Supabase Storage) always records each object's byte size, no Sweet SQL/function reads it; the phone's Storage tab (`storage/*`, `forecast.ts`, `mediaCache.ts`) measures the UNLOCKED local copy (only `mediaCache.ts:363` reads the download's `Content-Length`: change it to measure the unlocked copy); in chat only the sender's pre-send document chip shows a size (`ChatWindow.tsx:2369`), after Part B the real size lives inside the lock (file bubble size, big-download warning, the Q4-7 limit, photo-shrink threshold). Options: (a) round ~5%, (b) pad to a size class (≤ ~12% extra, hides exact + blurs rough size), (c) none. My recommendation (b) under the privacy rule. Padding is part of the file format, so this must be decided BEFORE 4a.
- **Q4-3 = yes.** Clarified: three separate events each delete the stored file: message deleted for everyone, chat cleared, account deleted (none causes another).
- **Q4-4 = yes**, delete old plain files at the end of Phase 4 (owner: there is no media, just some location messages). Ask again right before wiping.
- **Q4-5 = a:** unactivated accounts can't send media (text only, 50 chars).
- **Q4-6 = yes** (video player inside 4d).
- **Q4-7 = yes** (Sweet's own per-file size limit, e.g. 50 MB, explained before sending).

## 5. Step 4a: the file lock (crypto core only, no screen, no server) — ✅ BUILT 2026-12-05 (owner said go). Real header = 24 bytes (3 + 16 file id + 4 piece size + 1 flags). The `unlockPiece` (single piece for video seeking) is NOT in 4a; 4d adds it (the format already allows it).
**New files:** `src/lib/crypto/padme.ts` (padding sizes), `src/lib/crypto/media.ts` (lock/unlock), `src/lib/crypto/__tests__/media.test.ts` + frozen sample in a new fixtures file, FORMATS.md section "Media v1". Exported from `crypto/index.ts`. Nothing else changes; the app does not use it until 4b.

**Format "Media v1" (suite byte `0x20`, common header `53 01 20`):**
- Header: `[53 01 20]` + `[16 bytes file id, random]` + `[u32 piece size = 65536]` (+ reserved flags byte, 0). The header is part of every piece's checked data.
- Body: pieces of 64 KiB plaintext, each locked with XChaCha20-Poly1305 (+16 byte tag), key = the file's own random 32-byte key (never reused for another file), nonce = piece number (so no nonce can repeat inside a file). Every piece's checked data = header + piece number + "last piece" mark + context (`media.file`, chat id, file id) → pieces can't be swapped, reordered, cut off, extended, or moved to another file/chat. Each piece opens on its own (video can later jump to the middle).
- Inside the locked bytes: `[u64 real length][file bytes][zero padding]`. Total is padded with **Padmé** (size classes: round up so only the top few bits of the length remain; at most ~12% extra, about 3-6% for typical photos; small files get a minimum of 1 KiB): the server sees only the size class, never the exact size. The padding is checked to be all zeros; the real length is checked against the stored length.
- Overhead: 24 header bytes + 16 per 64 KiB piece (~0.025%).
- Errors (never garbage): `MEDIA_CORRUPT` (changed, swapped, cut, extended, wrong key, wrong chat/file), `UNSUPPORTED_VERSION`, `BAD_INPUT`.

**API (pure functions, work on Blob/Uint8Array, piece by piece):**
`newFileKey()`, `lockFile(blob, key, {chatId}) → { blob: locked, fileId, realSize, paddedSize }`, `unlockFile(lockedBlob, key, {chatId}) → Blob` (+ `unlockPiece(...)` for 4d). They yield to the screen every few pieces (full level: every 16, reduced: 8, minimal: 2) so a low-end phone never freezes; the unlocked bytes of one piece are wiped after use; peak memory ≈ the file itself once (limit 50 MB, Q4-7).

**Tests (npm test, all on the PC):** round trips at 0 B, 1 B, 65535, 65536, 65537, 1 MB, 50 MB (also times it and checks it yields); wrong key, wrong chat, wrong file id; flip a bit in header / piece / tag; swap two pieces; drop the last piece; drop a middle piece; add an extra piece; cut mid-piece; padding not zero; real length lie; unknown version; Padmé: never smaller than the input, ≤ 12% extra (for sizes ≥ 1 KiB), same class for neighbours, deterministic; a frozen sample file that must open forever (freeze test like `v1-freeze.test.ts`).

**Done when:** all tests pass, `npm run typecheck` clean, FORMATS.md "Media v1" written, PROGRESS/TESTING/SESSION_LOG updated. No migration, no deploy, no phone needed.

## 6. Step 4b: encrypted PHOTOS — 🧪 BUILT 2026-12-05 (owner answered Q4B-1 yes, Q4B-2 yes, Q4B-3 yes = 44 MB real). Migration 15 `20261205120000_e2e_locked_media.sql` must be pasted BEFORE the new app is used. What was built: see SESSION_LOG session 11.
**Only photos.** Voice/files (4c) and video (4d) keep the old plain path until their step, so those stay readable on the server for now (test data only; wiped at the end of Phase 4, Q4-4).

**How a photo travels (new):**
1. Pick → shrink as today (`imageCompression`) → make a tiny blurred preview (max 32 px side, JPEG ~0.5-1.5 KB, Q4-1) and note width/height.
2. New random file key + file id → `lockFile` (4a, chat id inside the checked data) → upload the locked bytes to a **new private bucket `locked-media`** at `<chat id>/<file id hex>` (no user id, no real name, no extension; stored as `application/octet-stream`).
3. The message is locked as today (3b). **Its secret part gets a new field `m`**: `{ p: path, k: file key, s: real size, y: mime, w, h, pv: preview }` (+ `f` real file name later for documents). `messages.media_url` stays **empty** for new photos.
4. Receiver: the message unlocks → sees `m` → downloads `locked-media/<path>` with its own sign-in (no link needed) → `unlockFile` → shows the photo. Before the download finishes the blurred preview shows in the right-sized box.
5. The unlocked copy is saved in the existing on-device media cache (owner Q5: local cache stays plain) under a stable id `sweet-media:<chat id>/<file id>`, so it's downloaded + unlocked once, works offline, and the Storage tab / clean-up / keepsakes / viewer keep working unchanged.

**Server (migration 15, owner pastes in Dashboard → SQL Editor, BEFORE the new app is used):**
- Create bucket `locked-media` (private; size limit set in the bucket; no public access).
- Storage policies: **upload** only by a member of the chat in the path's first folder AND an **activated** account; **read** only by chat members (`is_chat_member`); delete = own uploads (real delete comes in 4e).
- **Unactivated accounts can't send media (owner Q4-5 = a):** the message guard refuses image/voice/file/video from unactivated senders (database rule) + the app shows why the button is off (red hint "Activate your account to send photos").
- Old `can_read_chat_file` + old buckets stay for old files until the wipe.

**App pieces:** `src/lib/e2e/codec.ts` (+ `m`, tests), `messages.ts` (decrypt exposes `media_ref`; send takes it), new `src/lib/e2e/mediaFiles.ts` (preview, lock + upload, download + unlock, tests with a fake storage), `db.ts` (`media_ref` stored beside the local message copy), `ChatWindow.tsx` + `useOfflineSync.ts` (send + outbox), `Message.tsx`, `ChatImage.tsx`, `ImageViewerModal`, `mediaCache.ts` (the `sweet-media:` ids), performance levels (preview blur: full = CSS blur, minimal = plain colour; lock speed yields every 16/8/2 pieces).

**Offline outbox:** the pending message keeps the plain photo, plus its file id + key, made when it is queued. A retry locks the same bytes again with the same key and id, which gives the **identical** locked file (checked in 4a tests), so an interrupted upload never leaves a different file behind. (Never lock different bytes with a reused key; the code guards this.)

**Sub-steps (each ends with tests + docs):** 4b-1 migration 15 + guard · 4b-2 payload `m` + tests · 4b-3 `mediaFiles.ts` + tests · 4b-4 send path + outbox + unactivated hints · 4b-5 show path (bubble, viewer, cache) · 4b-6 docs + PC test (Saved Messages).

**Found while planning (owner should know):**
- **The 50 MB limit (Q4-7) needs adjusting:** Supabase's free plan refuses objects over 50 MB and the locked file is a little bigger than the real one (padding + tags: my 4a test had a 50 MB file stored as 53.5 MB). So the app limit must be **44 MB of real file** so the stored file stays under 50 MB. (Photos are shrunk to ~1-3 MB anyway; this matters from 4d on.)
- **The file key is kept on the phone beside the local message copy, in plain** (like the message text itself, owner Q5), so a photo can be shown again after the cache is cleaned. It opens only that one photo, which already sits unlocked in the on-device cache. See Q4B-1.
- **Location messages for unactivated accounts:** an unactivated account's messages are plain text on the server, and a location message carries exact coordinates. Under the privacy rule this should be refused for unactivated accounts like media. See Q4B-2.

**Questions (owner):**
- **Q4B-1:** keep the file key on the phone in plain beside the local copy (recommended, same rule as the message text and cached photo), or **don't store it** (then a photo whose cached copy was cleaned can only be reopened online by re-reading the locked message, and not at all if offline)?
- **Q4B-2:** block location messages for unactivated accounts too (recommended: yes, same reason as media)?
- **Q4B-3:** per-file limit = **44 MB real** (so the stored file stays ≤ 50 MB on the free plan), explained before sending. OK?

### 4c: voice notes + documents — 🧪 BUILT 2026-12-05 (owner: "do next step", no new questions; plan = sections 2-4)
- One send route for photo / voice / document (`ChatWindow.tsx`, `lockKind`), same outbox route (`useOfflineSync.ts`). Videos stay on the old path until 4d (a photo, voice note or document attached together with a video is sent as the video).
- Voice: shows its length from the reference, downloads + opens on play, kept in memory only, "Voice note unavailable" if it can't be opened. Document: bubble shows the size ("2.3 MB • Tap to save"), tap = download + open + save under the real name, also for a document just sent from this phone.
- Size limit 44 MB is now explained when the file is PICKED (documents and photos), not only when sending.
- Not cached offline on purpose: the Storage tab's photo cache lists every saved item as a picture and cleans by the photo limit, so voice/documents would show up as broken pictures there. Offline voice/documents → pending #41.

### 4d plan (owner answers 2026-12-05: "your recommendations", plus: wants a PROPER video player; asked about zip) — WAITING FOR "GO"
- Decisions (owner): whole-file download first (streaming later), 44 MB limit for videos too, recorder format kept (webm) and checked on the Redmi.
- **Proper player (owner requirement):** custom controls in the bubble and a full-screen viewer (like the photo viewer): play/pause, seek bar with elapsed/total time, mute + volume, speed (0.5x-2x), double-tap ±10 s, full-screen, picture-in-picture where the phone supports it, keyboard keys on the PC (space, arrows, M, F), theme colours, accessible labels; **download progress** ("Downloading 45%", with cancel) by reading the locked file as a stream; blurred preview picture until ready; only one video plays at a time; off-screen videos are paused and released; Minimal level = preview picture + tap to play, no animations.
- **Zip idea (owner, 2026-12-05):** answered NO for general use (see OPEN_PROBLEMS #42): photos, voice and video are already compressed (a zip saves ~0-2% and costs battery), Word/Excel files are already zips, and compress-then-lock leaks "how compressible" through the stored size. Possible later: compress only truly compressible types (text, CSV, raw audio) with the browser's built-in compressor, flagged in the file header.

### 4d: videos + the proper player — 🧪 BUILT 2026-12-05 (owner: "go")
- Locked like photos/voice/documents (`lockKind` 'video': picked videos and camera video notes). The plain video upload and ALL other plain upload branches in `ChatWindow.tsx` and the outbox are gone: nothing is sent unlocked any more (an old queued message without a reference gets one when it is sent).
- Length, size and a preview frame are read when the video is picked/recorded (`readVideoInfo`), so sending is instant. Pick-time 44 MB limit message.
- Download with progress + cancel (`streamLockedFile`, `downloadAndUnlock` with `onProgress`/`signal`).
- Player: `src/components/video/` (`VideoPlayer.tsx` = `VideoSurface` + `VideoViewer`, `VideoBubble.tsx`, `useLockedVideo.ts`); logic + tests in `src/lib/videoPlayer.ts` (time, speed, seek, keys, taps, bubble size, one-at-a-time + 2 in memory).
- Old plain videos (before encryption) still play through the same player (signed link) until the old files are wiped (4f).
- Verified later the same day: the player in headless Chrome (40 checks, see TESTING). NOT verified: real download from storage, second person, real touch, PiP, the Redmi (webm/mp4 support, speed, Minimal level).

## 7. Step 4f: drop `messages.media_url` + old plain files — AUDITED 2026-12-06, NOT built (waiting for the owner's 4b-4d tests)
**Audit result (read-only):** new messages never write the server `media_url` (all send paths set null for locked files; GIFs are gone). The SERVER column is used only by: `can_read_chat_file` (old buckets), the unactivated-sender check in `e2e_message_rules` (migration 15, `or new.media_url is not null`), and its index. Not used by `sweet-id`, `send-sweet-push`, the chat list query, `wipe_test_data.sql` or the Android code.
**The phone's own `media_url` (Dexie, `db.ts`) is a different thing:** it holds the LOCAL name `sweet-media:<path>` of a locked photo. It stays; renaming it is a later tidy-up.

**Code to change (C1-C4, harmless while the column still exists; do after the owner's tests):**
- C1 `useMessageSync.ts:141` stop copying `row.media_url` from the server row.
- C2 `relockOld.ts:49,76` stop selecting `media_url` (old GIF re-lock is dead code).
- C3 `messages.ts` ~519-561 + tests: the GIF-link-inside-the-lock path (`payload.mediaUrl`) is dead since GIFs were removed.
- C4 `supabase.ts:64` type; the `media_url: ... ? null : ...` leftovers in `ChatWindow.tsx` / `useOfflineSync.ts` send paths.
**Server (migration 16, DRAFT at `PHASE4F_DRAFT_migration16.sql`, not pasted):** message rule without the column check; old storage rules re-made for `avatars` ONLY (profile photos stay until Phase 5); drop `can_read_chat_file`; drop the column; drop the old buckets AFTER they are emptied through Dashboard > Storage (deleting rows with SQL leaves the bytes behind).
**Found:** the old upload rule still lets ANY signed-in user upload plain files into `chat-media`/`chat-docs`/`voice-notes`; migration 16 closes it.
**Owner's two counts (Dashboard > SQL Editor):** `select count(*), type from messages where media_url is not null group by type;` and `select bucket_id, count(*) from storage.objects where bucket_id in ('chat-media','chat-docs','voice-notes','message-media') group by bucket_id;`
**Order:** tests 4b-4d pass → owner runs the counts → ASK before wiping → C1-C4 + tests → empty the buckets by hand → paste migration 16 → docs. Never wipe or drop without asking again.

**4f correction + progress (2026-12-06):** `useMessageSync.ts:141` copies the LOCAL name made by decrypting (`lockedMediaFields`), not the server column, so it STAYS. What had to go (writes/selects of the SERVER column) is DONE: `relockOld.ts` (select + gif link), `messages.ts` (`plain.media_url`, `hide`), `ChatWindow.tsx` + `useOfflineSync.ts` inserts (`media_url:` key), `supabase.ts` type. 273 tests + typecheck OK. Left for the end: migration 16 (draft), the owner's two counts, the wipe (ASK first). Also (owner tests): gallery picker now accepts videos (`SweetKeyboard.tsx`), second full-screen button removed (`VideoPlayer.tsx`).
