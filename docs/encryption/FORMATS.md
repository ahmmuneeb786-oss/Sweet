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
