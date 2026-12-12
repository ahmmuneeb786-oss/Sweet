# Sweet encryption: byte formats (v1)

This file is the source of truth for every byte layout the crypto core
(`src/lib/crypto/`) writes. **A format that has been used must never change.**
To improve something, add a new version or suite byte, keep reading the old one,
and add frozen samples for the new one in `__tests__/v1-fixtures.ts` (or a new
fixtures file).

All multi-byte numbers are big-endian. `S` = `0x53`.

## Common header

| Byte | Meaning |
|---|---|
| 0 | `0x53` magic ("S") |
| 1 | format version, currently `0x01` |
| 2 | suite or type (tables below) |

Unknown version or suite → `UNSUPPORTED_VERSION`. The code never guesses.

| Suite/type byte | What |
|---|---|
| `0x01` | secret-key envelope (XChaCha20-Poly1305) |
| `0x02` | hybrid sealed envelope (X25519 + ML-KEM-768 → XChaCha20-Poly1305) |
| `0x10` | hybrid public key |
| `0x11` | hybrid secret key (only ever stored inside an encrypted envelope) |

## Context (where the data belongs)

`ctx(purpose, ...parts)` = `encodeParts("sweet/ctx/v1", purpose, part1, part2, ...)`.
- `encodeParts` writes each part as a `u32 length` followed by its bytes, so parts can't be confused.
- Text parts are prefixed with `$` and numbers with `#`, so `5` and `"5"` differ.
- The purpose must match `[a-z0-9][a-z0-9._-]{0,63}`.

Purposes in use:
- `ark.candy-lock` (userId): the account master key (ARK) sealed with the Candy Key lock key (server copy).
- `identity.secrets` (userId): identity signing seed (32) + hybrid secret key (99), sealed with `deriveKey(ARK, "identity-secrets")`.

- `candy-match.hello` (requestId): the new device's name/kind, sealed to the account identity key.
- `ark.device-transfer` (userId, requestId): the ARK sealed by the approving phone to the new device's key.
- `device.label` (userId): a device name, sealed with `deriveKey(ARK, "device-labels")`.

Sub-key labels in use: `login-key`, `lock-key` (from the password); `candy-lock`, `candy-login` (from the Candy Key); `identity-secrets`, `device-labels` (from the ARK).

## `0x01` secret-key envelope

```
[0]=0x53 [1]=0x01 [2]=0x01 [3]=L (0..64)
[4 .. 4+L)          key id (not secret; e.g. chat-key epoch)
[24 bytes]          random nonce
[rest]              XChaCha20-Poly1305 ciphertext + 16-byte tag
```
- Associated data = `encodeParts(header bytes [0 .. 4+L), context)`.
- Overhead: 44 + L bytes.

## `0x02` hybrid sealed envelope

```
[0]=0x53 [1]=0x01 [2]=0x02
[3 .. 35)           sender's one-time X25519 public key
[35 .. 1123)        ML-KEM-768 ciphertext (1088 bytes)
[24 bytes]          random nonce
[rest]              XChaCha20-Poly1305 ciphertext + tag
```
- Key = `BLAKE2b-256(encodeParts("sweet/hybrid-seal/v1", ssMLKEM, ssX25519, kemCiphertext, ephemeralX25519Pub, recipientX25519Pub, BLAKE2b-256(recipientMLKEMPub)))`.
- Associated data = `encodeParts(header bytes [0 .. 1123), context)`.
- Overhead: 1163 bytes.
- Anonymous: proves nothing about the sender (later phases use signatures for that).

## `0x10` / `0x11` hybrid keys

```
public: [S][0x01][0x10][X25519 public 32][ML-KEM-768 public 1184]   = 1219 bytes
secret: [S][0x01][0x11][X25519 secret 32][ML-KEM-768 seed 64]       =   99 bytes
```
The ML-KEM secret is stored as its 64-byte FIPS 203 seed (`d || z`), and the full key is rebuilt from it.

## Signatures

Ed25519 over `encodeParts("sweet/sig/v1", context, message)`, 64 bytes. The secret is stored as the 32-byte seed.

## Sub-keys and hashes

- `deriveKey(parent, label, info[], len)` = keyed `BLAKE2b(len, key=parent, encodeParts("sweet/kdf/v1", label, ...info))`. The parent is 32–64 bytes and the output 16–64 bytes.
- `hashParts(label, ...parts)` = `BLAKE2b-256(encodeParts("sweet/hash/v1", label, ...parts))`.

## Argon2id settings

```
[0]=0x01 version  [1..5) opsLimit u32  [5..9) memLimit KiB u32  [9..25) salt 16   = 25 bytes
```
- Profiles: `standard` = 64 MiB × 3 passes, `light` = 32 MiB × 4 passes.
- Accepted when opening: ops 2–10, memory 19–256 MiB. This blocks downgrades and phone-freezing values.
- String secrets are NFC-normalised before hashing.

## Text encoding for storage

URL-safe base64 without padding, decoded strictly (only canonical input is accepted).

## Chats (Phase 3)

Code: `src/lib/e2e/keys.ts` (pure rules, tested in `keys.test.ts`), `keyring.ts` (server + storage).

**Device signing key:** Ed25519, one per device, seed kept in `secureStore` as `dev-<userId>` (chip-locked on phones).
- Certificate = `sign(identitySeed, ctx("device.cert", userId), encodeParts(deviceId, devicePub))`. Stored in `e2e_device_keys`.
- A device key is valid for things created before its `revoked_at` (set when the device is removed).

**Epoch (chat key):** 32 random bytes per chat per period. Rows in `chat_key_epochs` (no secret).
- `keyCommit = hashParts("chat.key-commit", utf8(chatId), u32be(epoch), key)`. Stored as `key_commit`.
- Statement = `encodeParts(utf8(chatId), u32be(epoch), utf8(reason), utf8(createdBy), utf8(deviceId), commit, ...sorted member ids as utf8)`.
- Signature = `sign(deviceSeed, ctx("chat.epoch", chatId), statement)`.
- Reasons: `first`, `time` (24 h, or the chain used up), `member`, `refresh` (1 h cooldown), `protective` (rooted phone: 1 h), `reset` (Reset my keys: 72 h cooldown).
- Member copy = `sealTo(memberHybridPub, key, ctx("chat.key", chatId, epoch, memberId))` (format `0x02`, ~1.2 KB). Stored in `chat_key_copies`. After opening, the key must match the signed commit, or it's refused.

**Per-message chain (one per sending device per epoch):**
- `chain0 = deriveKey(epochKey, "chat-chain", [utf8(chatId), u32be(epoch), utf8(deviceId)])`
- `msgKey(n) = deriveKey(chain_n, "chat-msg")`, `chain_{n+1} = deriveKey(chain_n, "chat-step")`
- `0 <= n < 2000` (`CHAIN_LIMIT`). After that, a new epoch.

**Key pinning:** `fingerprint = hex(hashParts("id.pin", identitySignPub, identityHybridPubBytes))`, kept per contact on the device (`sweet.e2e.pins.<me>`).

Sub-key labels added: `chat-chain`, `chat-step`, `chat-msg`. Contexts added: `device.cert`, `chat.epoch`, `chat.key`. Hash labels added: `chat.key-commit`, `id.pin`.

**Messages (3b)** (`src/lib/e2e/codec.ts`, runtime `messages.ts`):
- Columns: `content` NULL, `type` = `e2e`, `enc` (base64url envelope), `key_epoch`, `key_device`, `key_n`, `sig`, and `reply_to_id` NULL (the reply link is inside).
- Payload (inside the lock) = UTF-8 JSON `{"v":1,"t":type,"c":content|null,"r":replyToId|null,"f"?:fileName,"u"?:mediaUrl}`, max 64 KiB. `u` (3c-c) = a link the server must not see (the GIF link); https only, ≤ 2048 chars; readers drop anything else. When `u` is set, the `media_url` column is empty.
- `enc = sealData(msgKey(n), payload, ctx("msg.body", chatId, messageId))` (format `0x01`). Edits re-lock with the next chain step, same message id.
- `sig = sign(deviceSeed, ctx("msg.sig", chatId, messageId), encodeParts(utf8(senderId), utf8(deviceId), u32be(epoch), u32be(n), enc))`.
- Readers refuse (don't show) a message whose signature fails, or whose device was removed before it was sent.
- Plaintext is only allowed for: the official Sweet account, `theme_change` notes, and unactivated accounts (≤ 50 characters). Enforced by the `e2e_message_rules` trigger.
- Delete for everyone erases `content`, `enc` and `sig` on the server (trigger).

Contexts added: `msg.body`, `msg.sig`.

**Reactions (3c-a)** (`src/lib/e2e/reactionCodec.ts`, runtime `reactions.ts`), table `chat_reactions`, one row per (chat, person):
- Payload = UTF-8 JSON `{"v":1,"r":{messageId: emoji, ...}}` (one emoji per message per person, ≤ 16 chars; ≤ 3,000 entries, oldest dropped).
- `enc = sealData(stepKey(n), payload, ctx("react.body", chatId, userId))`, using the writer's device chain like messages.
- `sig = sign(deviceSeed, ctx("react.sig", chatId, userId), encodeParts(utf8(userId), utf8(deviceId), u32be(epoch), u32be(n), u32be(version), enc))`.
- `version` starts at 1 and goes up by exactly 1 per change (server-enforced). Readers ignore a row older than the newest version they have seen for that (chat, person).

Contexts added: `react.body`, `react.sig`.

**Read markers / ticks (3d)** (`src/lib/e2e/receiptCodec.ts`, runtime `receipts.ts`), table `chat_receipts`, one row per (chat, person):
- Payload = UTF-8 JSON `{"v":1,"read":{"at":"<created_at of the message>","id":"<message id>"}}` = "I have read up to this message". Readers refuse an unknown `v`, a missing id (≤ 128 chars) or an unreadable time.
- `enc = sealData(stepKey(n), payload, ctx("rcpt.body", chatId, userId))`, using the writer's device chain like messages.
- `sig = sign(deviceSeed, ctx("rcpt.sig", chatId, userId), encodeParts(utf8(userId), utf8(deviceId), u32be(epoch), u32be(n), u32be(version), enc))` (same byte layout as reactions, different context).
- `version` starts at 1, +1 per change (server-enforced); readers ignore rows older than the newest version seen (`sweet.e2e.cv.<me>`). The marker only moves forward (a device never writes an older marker over a newer one).
- Ticks: one tick = on the server; two ticks = at or before the other person's marker (by position when the marker's message is loaded, otherwise by time). No "delivered" state. A message sent offline shows a 💾 "Saved" icon until it's sent (local only).
- Local: my marker is also kept in the local cache (`LocalChat.read_up_to_at` / `read_up_to_id`); unsent markers in `sweet.e2e.rcq.<me>`.

Contexts added: `rcpt.body`, `rcpt.sig`.

**Candy Check (3e-b)** (`src/lib/e2e/candyCheck.ts`):
- side = `encodeParts(identitySignPub, encodeHybridPublicKey(identityHybridPub))` (public keys only). The two sides are ordered by their hex text (smaller first), so both phones get the same code.
- `h = hashParts("candy-check", first, second)`; emoji i (0–5) = `CANDY_EMOJI[h[i] & 63]` (fixed list of 64, never reorder); middle mark = `h[6] & 1 ? "_" : "-"`; then 10 characters from `a–z0–9` taken from `h[7..]`: each byte < 252 gives `CHARS[byte % 36]`, bytes ≥ 252 are skipped (no bias); if the hash runs out, `h = hashParts("candy-check-more", h, [round])`. Shown as `xxxxx-xxxxx` / `xxxxx_xxxxx` (owner, 2026-11-22; ≈ 88 bits). Replaced the first shape (6 emoji + 6 digits) the same day, before any real use.
- Saved code in `sweet.e2e.sec.<me>` is `{emoji, text}`; an old saved entry without `text` is ignored.
- "It matches" memory (device only): `sweet.e2e.checked.<me>` = `{userId: {fp, at}}`, fp = the pin fingerprint (`id.pin`) of the checked keys. Pins (`sweet.e2e.pins.<me>`) are unchanged.
Context added: `candy-check` (hash name).

**Saved on the device for offline use (offline-first rule, 2026-11-22)** — all plain JSON in localStorage, public/metadata only, wiped by `forgetE2eOnDevice`:
- `sweet.e2e.state.<me>` = `{chatId: ChatE2eState}` (last encryption state of each chat)
- `sweet.e2e.sec.<me>` = `{userId: {fp, code: {emoji, digits}, changed}}` (last Candy Check info)
- `sweet.e2e.lr.<me>` = `{chatId: lastRefreshMs | null}` (last "Refresh keys" time)

**Key archive bundles (3e-c)** (`src/lib/e2e/keyBundle.ts`), table `chat_key_bundles` (chat_id, user_id, from_epoch, to_epoch, sealed):
- Plain bundle = `[0x01][u32be count]` then count × (`[u32be epoch][32-byte key]`), epochs strictly increasing, 1–1000 keys.
- `sealed = sealTo(myIdentityHybridPub, bundle, ctx("chat.keybundle", chatId, userId, from, to))` — sealed to the owner's OWN identity key (derived from their secret, never from the directory). The range is in the context, so the server can't relabel it.
- Readers check every key against `keyCommit` from the signed `chat_key_epochs` row, exactly like a single copy.
Context added: `chat.keybundle`. Local: `sweet.e2e.packAt.<me>` (last pack time); test switch `sweet.dev.packAgeDays`.

**Rooted / modified phone (3e-d-1)** (`src/lib/native/integrity.ts`, rules `integrityRules.ts`, native `SweetIntegrityPlugin.java`):
- Finding kinds (never rename): `su`, `root_app`, `hooking`, `debugger`, `test_keys`, `debuggable_system`, `bootloader_unlocked`.
- Local, per PHONE (not per account; NOT wiped on log out; never sent to the server): `sweet.integrity.found` = `{kinds, at}` (last
  check), `sweet.integrity.ack` = `{kinds, at}` (the "Rooted device" switch: the kinds it was turned on for; cleared when nothing is found).
- Test switch: `sweet.dev.fakeRoot` = comma list of kinds.
- Protective-mode epochs use reason `time` (reason `protective` is no longer written; still accepted for old rows).

**Reset my keys (3e-e)** (`src/lib/e2e/identityGen.ts`, `src/lib/sweetId/accountKeys.ts` + `keyReset.ts`, migration 13):
- Identity **generations**: 1 at activation, +1 per reset (`sweet_accounts.identity_generation`).
- Identity secrets **v2** = `sealData(deriveKey(ARK, "identity-secrets"), plain, ctx("identity.secrets.v2", userId))`,
  plain = `[0x02][count]` then count × (`[u32be generation][32-byte signing seed][99-byte hybrid secret key]`), **newest first**, generations
  strictly decreasing, 1–64 entries. v1 (`ctx("identity.secrets", userId)`, 32 + 99 bytes) is still read as generation 1. Readers try v2, then v1.
- History of old PUBLIC keys: table `e2e_identity_history` (generation, sign_pub, hybrid_pub, vouch). `vouch = sign(seed of generation g+1,
  ctx("id.history", userId), encodeParts(u32be(g), signPub_g, encodedHybridPub_g))`. Readers trust generation g only if every link from the
  CURRENT keys down to g verifies (first missing/bad link stops the chain).
- Device keys: `e2e_device_keys.generation` (set by the server) = which generation's identity key signed the certificate; certificates are
  checked with THAT generation's key. A reset revokes every old device key and gives the resetting phone a new device id.
- Chat keys made before my reset are replaced on my next send with reason `reset` (compared with the SERVER's reset time).
- Fingerprint detail for `keys-reset` = `SHA-256(signPub ‖ hybridPub ‖ SHA-256(identitySecrets) ‖ SHA-256(candyKeyLock) ‖ vouch)`, signed via
  `actionMessage("keys-reset", challenge, detail)` like other important actions.
- Local: `sweet.e2e.resetAt.<me>` (server reset time, ms), `sweet.e2e.resetInfo.<me>` (last reset / next allowed, offline-first),
  secure store `ark-pending-<me>` (the new ARK, only while a reset is in flight).
Contexts added: `identity.secrets.v2`, `id.history`.

## Location messages (Phase 4 Part A, step A1, 2026-11-27)
- Message type `location` (inside the locked payload `t`; for an unactivated account's plain row, the `type` column).
- Content (`c`) = a geo URI (RFC 5870): `geo:<lat>,<lng>` or `geo:<lat>,<lng>;u=<metres>`. Numbers written with 5 decimals
  (≈ 1 m); lat −90…90, lng −180…180, `u` = GPS accuracy in whole metres (0 < u ≤ 9 999 999; left out for a hand-placed pin).
  Readers accept exactly this pattern and nothing else (`src/lib/map/geo.ts`, `parseGeo`); anything else is shown as nothing / plain text.
- Never a website link. The app draws its own map and builds any link (Android `geo:` "open with") itself from the numbers.
- Old messages (before 2026-11-27): type `text`, content exactly `📍 My Location: https://maps.google.com/?q=<lat>,<lng>`. Still shown
  as a location (read-only), ONLY on an exact match (`parseLegacyLocation`). New messages never use it.
- No new payload field and no server change: a location is locked/signed like any text message.

## Sweet map v1 (built-in world map, Phase 4 Part A, step A1)
Not secret (public-domain Natural Earth 5.1.2 data shipped with the app), but the layout is fixed; a change = a new version
(new folder / file version + new cache names `sweet-map-v1` (service worker) and `/__sweet-map-card/v1/` (card pictures)).
Built by `scripts/build-map-data.mjs`; served from `public/map/`.
- `w0.json` (zooms 0–3, 110 m data), `w1.json` (zooms 4–5, 50 m data), `c/<x>_<y>.json` (zoom 6+, 10 m data in 10°×10° squares,
  `x = floor((lng+180)/10)`, `y = floor((lat+90)/10)`). `w0.json` also has `cells` (list of existing squares) and `cell` (= 10).
- File: `{ "v": 1, "q": <int>, "layers": { "land", "lake", "river", "b0", "b1" }, "city": [...] }`.
  Coordinates are integers = degrees × `q` (100 for w0/w1, 1000 for squares).
  Layer = list of `[minZoom, parts]`; part = `[x0, y0, dx1, dy1, …]` (first point, then differences). `land`/`lake` parts are rings
  (filled even-odd; cut at square edges); `river`, `b0` (country borders), `b1` (region borders) parts are lines.
  City = `[name, x, y, minZoom, capital 1/0]`, most important first.
- Drawing: Web Mercator, 256-px squares (`src/lib/map/render.ts`), max data zoom 10 (the map enlarges up to 12).

## Media v1 (locked files, Phase 4 Part B, step 4a, 2026-12-05)
Code: `src/lib/crypto/media.ts` + `padme.ts`. Frozen samples: `__tests__/media-fixtures.ts`. **Never change; upgrades add a version.**

A locked file (what is uploaded to storage):
```
[0]=0x53 [1]=0x01 [2]=0x20            common header, suite 0x20 = media file
[3 .. 19)    file id (16 random bytes, unique per file)
[19 .. 23)   piece size, u32 = 65536
[23]         flags = 0x00 (reserved; anything else is refused)
then pieces, each = XChaCha20-Poly1305 ciphertext + 16-byte tag
```
- **Key:** a random 32-byte key per file, kept inside the locked message (4b). Never reused for another file.
- **Piece i** locks up to 65536 plaintext bytes (only the last may be shorter, at least 1 byte). Nonce = 24 bytes, all zero except the last 4 = i (u32 big-endian); safe because the key is unique to the file.
- **Checked data (associated data)** of piece i = `encodeParts(header[0..24), u32(i), [1 if last piece else 0], ctx("media.file", chatId, hex(file id)))`. So a piece can't be swapped, reordered, dropped, added, moved to another file or chat. Every piece opens on its own.
- **Plain bytes** (before locking, split into pieces): `[u64 real length, big-endian][file bytes][zero padding]`. Total length = `max(1024, padme(8 + real length))`.
- **Padmé** (Nikitin et al. 2019): `E = floor(log2 L)`, `S = floor(log2 E) + 1`, `unit = 2^(E - S)`, result = `ceil(L / unit) * unit`; for L < 2 the result is L. At most ~12% extra (about 2% for a 50 MB file). The reader requires the total to be exactly this size class for the real length, and every padding byte to be zero.
- **Stored size** = 24 + padded plain + 16 × pieces. The server sees only this (a size class).
- **Errors:** `MEDIA_CORRUPT` for everything wrong (changed, cut, swapped, extended, wrong key/chat/file, bad padding, bad header); `UNSUPPORTED_VERSION` if byte 1 is not 0x01. A file is never partly shown.
- **Limits:** the core refuses files over 2^32 bytes; the app will set 50 MB (Q4-7).
- Tests: 40 in `media.test.ts` (round trips 0 B … 50 MB, every tamper case, Padmé rules, frozen sample).

## Locked photos in messages (Phase 4 Part B, step 4b, 2026-12-05)
- **Bucket `locked-media`** (private; migration 15): files are Media v1 locked files stored as `application/octet-stream` under the name
  `<chat id>/<file id hex>` (32 hex characters). No user id, no real name, no extension. Upload: an activated member of that chat; read: members of
  that chat; delete: the uploader. No update (a retry sends the identical bytes; "already exists" counts as done).
- **Message payload field `m`** (inside the locked message, see `codec.ts` `MediaRef`): `{ p: path, k: file key (base64url, 32 bytes), s: real size, y: mime,
  w?: width, h?: height, pv?: preview }`. `pv` = a tiny JPEG (longest side <= 32 px) as plain base64, <= 4000 characters. The reader validates every
  field and **drops** a bad reference; it also ignores a reference whose path starts with another chat's id.
- `messages.media_url` stays EMPTY for locked photos. On the phone the reference becomes a local id `https://locked.sweet.invalid/<chat id>/<file id>` (only a name for the
  on-device unlocked copy; `.invalid` can never be reached, and no code loads it) plus `media_ref` stored beside the local message copy (owner Q4B-1).
- **Size limit:** 44,000,000 real bytes (a locked file is up to ~12% bigger; Supabase's free plan refuses objects over 50 MB).

### Voice notes and documents (Phase 4 Part B, step 4c, 2026-12-05)
Same locked files and same bucket as photos. Differences, all inside the locked message:
- `m.d` = length in seconds (voice notes; number 0..86400, 2 decimals) so the bubble shows it before the download. A bad value drops the whole reference.
- `m.y` = the real type with NO parameters, lower case ("audio/webm", not "audio/webm;codecs=opus"; empty becomes "application/octet-stream"); up to 127 characters after the slash (Word documents are 65).
- The real file name of a document is the payload's own `f` field (and `c`), inside the lock; storage only has `<chat id>/<random>`.
- Not cached on the phone (unlike photos): a voice note is downloaded + opened when played and kept only in memory; a document is downloaded + opened when tapped and saved as a file under its real name (reserved characters, folders and leading dots removed).

### Videos (Phase 4 Part B, step 4d, 2026-12-05)
Same locked files and bucket. Inside the locked message: `m.d` = length in seconds, `m.w`/`m.h` = size, `m.pv` = tiny preview (a frame near the start), `m.y` = type without parameters ("video/webm", "video/mp4"). A video recorded in the browser (webm) says its length is "infinite": the phone measures it by jumping to the end before writing `m.d`. Not cached on the phone (a big file would fill it); opened in memory, at most 2 videos kept open at once. Download is read as a stream (progress + cancel) from `.../storage/v1/object/authenticated/locked-media/<path>` with the user's own sign-in.
