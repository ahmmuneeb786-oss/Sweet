# Sweet - Build Summary and Architecture

How Sweet is built, what it uses, and where everything lives. Last verified against the code: **2026-12-13**.

Related: [README.md](README.md) (start here) · [FEATURES.md](FEATURES.md) (what it does) · [SETUP_GUIDE.md](SETUP_GUIDE.md) (run it) · [PROJECT_RULES.md](PROJECT_RULES.md) (rules you must not break).

> Sweet is **not finished**. End-to-end encryption Phase 3 is built but not fully tested, Phase 4 is partly built, and Phases 5-8 have not started. Live status is in [docs/encryption/PROGRESS.md](docs/encryption/PROGRESS.md) and [docs/OPEN_PROBLEMS.md](docs/OPEN_PROBLEMS.md).

---

## 1. What Sweet is

A private messaging app (chats, friends, photos, voice notes, documents, videos, locations) whose goal is that **the server and any third party can never read user data**. Everything sensitive is encrypted on the phone; nothing is sent to outside companies (no outside map tiles, GIF services, analytics or Google Play Integrity). It looks sweet (pink "Sweet" theme with candy-style names for features) and is built to run well on cheap Android phones.

- Accounts are **Sweet ID** only: username + password + the phone's fingerprint chip. There is no email.
- One codebase produces three apps: a **website/PWA**, an **Android app** (Capacitor), and a **desktop app** (Tauri, minimal scaffold).
- "Mobile" always means Android **and** iPhone, but there is **no iOS app yet** (no `ios/` folder; several native features are Android-only).

## 2. Technology

| Layer | What | Notes |
|---|---|---|
| UI | React 18 + TypeScript 5.5 | No router. Screens are conditional rendering plus panel state. |
| Build | Vite 5, `vite-plugin-pwa` | Custom service worker (`injectManifest`). |
| Styling | Tailwind 3 + CSS variables | All colours are `th-*` tokens from the theme system. |
| Backend | Supabase (Postgres, Auth, Realtime, Storage, Edge Functions, pg_cron) | No custom server. |
| Local data | Dexie (IndexedDB) + localStorage + Cache Storage | Offline-first. |
| Crypto | libsodium (WASM), `@noble/post-quantum` (ML-KEM-768), noble curves/ciphers/hashes | XChaCha20-Poly1305, Ed25519, X25519 + ML-KEM hybrid, Argon2id, BLAKE2b. |
| Android | Capacitor 8, app id `com.sweet.app` | 4 custom Java plugins. |
| Desktop | Tauri 2 (Rust) | Only opens the web build in a window; no custom commands. |
| Face lock | face-api.js + TensorFlow.js | Lazy-loaded chunk, models in `public/models`. |
| Maps | Own offline map (Natural Earth data in `public/map`) drawn in a worker; Leaflet for the pan/zoom shell | No outside tile servers. |
| Tests | Vitest 3 (about 279 tests as of 2026-12-06) | Crypto, edge function logic, scripts. |

Note: `package.json` still carries the starter-template name `vite-react-typescript-starter` and a probably accidental `git` dependency. Do not rely on either.

## 3. Folder map

```
Sweet/
├─ index.html              Entry page. Inline script paints the cached theme before React loads.
├─ src/                    The app (web + Android + desktop all use it)
│  ├─ main.tsx, App.tsx    Boot, providers, splash and lock gating
│  ├─ db.ts                Dexie local database (WhatsAppOfflineDB)
│  ├─ pages/               Auth, Dashboard, Settings
│  ├─ components/          UI (see section 6)
│  ├─ contexts/            Auth, Performance, Notification (toasts), Confirm, VisitTracking
│  ├─ hooks/               Sync, presence, call, notification routing, vault, etc.
│  ├─ lib/                 Logic: crypto/, e2e/, sweetId/, native/, storage/, map/, vault, media cache...
│  ├─ theme/               Theme engine (28 tokens)
│  ├─ services/            PermissionManager (permissions + push registration)
│  ├─ sw/sw.ts             Service worker (offline shell, push display, click routing)
│  ├─ assets/dictionary.json   Word list for on-device word prediction
│  └─ predictionService.ts On-device autocomplete
├─ supabase/
│  ├─ migrations/          22 SQL files (baseline + 21). Pasted by the owner into the SQL Editor.
│  ├─ migrations_archive/  Old pre-baseline files, history only
│  ├─ functions/           Edge functions: sweet-id, send-sweet-push
│  └─ scripts/             wipe_test_data.sql (manual, NOT a migration)
├─ android/                Capacitor Android project + custom Java plugins
├─ src-tauri/              Tauri desktop shell (Rust)
├─ scripts/                build-map-data, publish-apk, check-theme-sync (+ lib/apk.mjs)
├─ public/                 manifest.json, icons, map/ (offline map data), models/ (face models)
├─ docs/                   Working docs (see section 11)
├─ dist/, dev-dist/        GENERATED build output, git-ignored. Never edit.
└─ config                  vite.config.ts, vitest.config.mts, tailwind.config.js, tsconfig*.json, eslint.config.mjs, capacitor.config.ts
```

## 4. How the app boots (`src/main.tsx`, `src/App.tsx`)

1. `main.tsx` renders `<App/>` and registers the PWA service worker, **only when not running as an installed app** (Capacitor/Tauri skip it).
2. Provider nesting, outside to inside: `ErrorBoundary > PerformanceProvider > ThemeProvider > NotificationProvider > ConfirmProvider > AuthProvider > VisitTrackingProvider > AppContent`.
3. `AppContent` starts the always-on hooks: `useHeartbeat`, `usePresence`, `useOfflineSync`, `useMessageSync`. Each is a **singleton: mount once at the root**.
4. It shows a **splash** until the session and profile are known, then:
   - no user: the `Auth` screen, always in the Sweet theme;
   - user: `Dashboard`. If App Lock is on, `AppLockGate` is drawn as an **overlay** on top while the dashboard mounts underneath.
5. `Dashboard` chooses `MobileDashboard` or `DesktopDashboard` by **window width < 768 px** (`useIsMobile`). It is a layout choice, not a platform check.
6. When the page goes to the background, all in-memory chat keys are wiped (`wipeAllKeys`); on Android also on the app `pause` event.

## 5. Data and sync (offline-first)

**Principle:** every value read from the server is also stored on the device. The UI reads the local copy first, then refreshes from the server.

- **Local database** (`src/db.ts`, Dexie, name `WhatsAppOfflineDB`, versions 2-6): `chats`, `messages` (readable, already-decrypted copies), `profiles`, `pendingMessages` (offline outbox), `vault` (cached lock settings), `mediaIndex` (index of photos saved in Cache Storage). Always use `upsertChat()` instead of `chats.put()`, or locked-chat flags and read markers are lost. `clearAllLocalData()` runs on sign-out.
- **Realtime** (`hooks/useMessageSync.ts`): one channel `global-message-sync` listens to INSERT/UPDATE on `messages`, decrypts each row, stores it locally, and tells open chats through a small in-memory message bus. A catch-up (using a stored `updated_at` watermark) runs on start, on reconnect and when the browser comes back online.
- **Outbox** (`hooks/useOfflineSync.ts`): sending offline stores the message in `pendingMessages`; when online it is locked/uploaded and inserted, in order. The same flusher also sends queued profile edits, deletes, reactions and read markers.
- **Presence:** `usePresence` (Realtime Presence channel `online-users`) and `useHeartbeat` (updates `profiles.last_seen` every 60 s while visible).
- **Other local stores:** localStorage (many `sweet.*` keys, security-relevant state such as device records and attempt counters), Cache Storage (`sweet-chat-media-v1` photos, `sweet-map-cards-v1` map pictures, service worker caches), IndexedDB `sweet-secure` (non-extractable WebCrypto keys).
- **Known gaps:** several older parts are not offline-first yet (open problem #19); the local message cache holds **plaintext** readable copies by owner decision (open problem #24).

## 6. UI structure (`src/components`)

- **Shell:** `MobileDashboard` (one stack) and `DesktopDashboard` (sidebar + chat). They are near-duplicates: **any new panel or prop must be added to both**, and wired to the back button via `useBackableState`.
- **Chat:** `ChatList`, `ChatWindow` (about 2,750 lines, the riskiest file), `Message` (memoized), `ChatMenu`, `ChatSecurity`, `ChatImage`, `CreateChat`, `FriendList`, `ProfileSidebar`, `UserProfileView`, `SweetKeyboard` (own keyboard), `E2eInfoSheet`.
- **Locks:** `AppLockGate`, `AppLockSettings`, `VaultGate`, `VaultVerify`, `LockedChatsPanel`, `LockedChatsSettings`, `StrictLock` (face scan), `lockScreenParts`.
- **Subfolders:** `sweetId/` (activation, devices, recovery, Candy Key/Match, PIN, key reset), `theme/` (editor, sheets), `notifications/`, `storage/` ("Candy Jar" storage manager), `map/`, `video/`, `appDownload/`.
- **Pages:** `Auth` (login/sign-up), `Dashboard`, `Settings` (tabs: main, account, devices, privacy, notifications, theme, storage, locked, lock, performance).
- `OfflineSyncEngine.tsx` is unused legacy code.

## 7. Library layer (`src/lib`, `src/hooks`)

- `lib/crypto/` - primitives only (AEAD, envelope, hybrid seal, KDF, Argon2id in a worker, Ed25519/ECDSA, 64 KiB media pieces with Padme padding). **Formats are frozen** (see [docs/encryption/FORMATS.md](docs/encryption/FORMATS.md)).
- `lib/e2e/` - chat encryption: key hierarchy, epochs, per-device message chains, encrypt/decrypt, reactions, read receipts, locked media, key pinning and Candy Check, key archive, protective mode.
- `lib/sweetId/` - the client of the `sweet-id` edge function: sign-up, login, activation, Candy Match, recovery, PIN, key reset, hardware attestation, device list, local wipe.
- `lib/native/` - bridges to the Android plugins (biometric chip, integrity checks, location settings, system bar colours). Android-only.
- `lib/storage/` - the storage manager and preferences. `lib/map/` - offline map renderer and GPS.
- Other: `vault.ts`, `appLock.ts`, `vaultAttempts.ts`, `secureHash.ts`, `fingerprint.ts`, `mediaCache.ts`, `signedMedia.ts` (legacy plaintext buckets), `directChat.ts`, `selfChat.ts`, `chatMute.ts`, `jars.ts`, `notificationPrefs.ts`, `heartbeat.ts`, `sweetPulse.ts`, `platform.ts`, `supabase.ts`.
- `lib/supabase.ts` contains a hand-written `Database` type that is stale; do not trust it for the schema.

## 8. Encryption in one page

- **Keys:** a 12-word *Candy Key* (never stored) and the password each derive keys with Argon2id. An **account root key (ARK)** is created at activation and kept on the device (Android Keystore, or a non-extractable WebCrypto key on web/desktop). The ARK locks the identity keys (Ed25519 signing + X25519/ML-KEM-768 sealing). Each device has its own signing key certified by the identity key.
- **Chats:** each chat has an *epoch key* (new every 24 h, or on member change/refresh/reset). A copy is sealed to each member's identity key. Each sending device runs its own one-way chain per epoch, so every message has its own key.
- **Messages on the server:** `content` is NULL, `type = 'e2e'`, with `enc`, `key_epoch`, `key_device`, `key_n`, `sig`. The sender's device signs every message.
- **Reactions and read markers:** one encrypted row per user per chat (`chat_reactions`, `chat_receipts`). There is no "delivered" state; one tick = sent, two = read.
- **Media:** locked on the phone in 64 KiB pieces into the private `locked-media` bucket; the key travels inside the encrypted message. Max about 44 MB.
- **New device / lost phone:** *Candy Match* (approve on an activated phone by comparing 4 candies), or *Candy Key recovery* with a 24-hour wait. *Reset my keys* has a 72-hour cooldown.
- **Unactivated accounts** may send plain text up to 50 characters and have hard limits (enforced in the database).
- **Rooted phones:** the app detects them and enters *protective mode* (hourly keys, short key cache).
- Full design: [docs/encryption/PHASE0_DESIGN.md](docs/encryption/PHASE0_DESIGN.md) and [docs/encryption/FORMATS.md](docs/encryption/FORMATS.md).

## 9. Backend (`supabase/`)

**Database** (all tables have Row Level Security; schema derived from the migrations):
- *People and chats:* `profiles`, `privacy_settings`, `profile_photos`, `friends`, `friend_requests`, `chats`, `chat_participants`, `messages`.
- *Encryption:* `e2e_device_keys`, `e2e_identity_history`, `chat_key_epochs`, `chat_key_copies`, `chat_key_bundles`, `chat_reactions`, `chat_receipts`.
- *Sweet ID (server-only, RLS with no policies, only the edge function can touch them):* `sweet_accounts`, `sweet_devices`, `sweet_challenges`, `sweet_throttle`, `sweet_pending_logins`, `sweet_recoveries`, `sweet_approvals`.
- *Settings and features:* `vault_settings`, `user_themes`, `user_theme_settings`, `chat_theme_overrides`, `notification_prefs`, `notification_jars`, `notification_jar_items`, `push_subscriptions` (one row per device, written only through RPCs), `visits`, `visit_events`.
- *Buckets:* `avatars` (public), `locked-media` (private, encrypted media), `app-downloads` (public, the APK and `latest.json`), and the legacy private `chat-media`, `chat-docs`, `voice-notes`, `message-media` (plaintext, to be wiped in Phase 4f).
- *Cron:* `cleanup-unconfirmed-signups`, `sweet-jar-digest` (5 min), `sweet-id-cleanup` (hourly), `sweet-delete-unactivated` (daily).
- *Legacy still present:* `messages.media_url` (until Phase 4f).
- Tables that no longer exist: `message_reactions`, `signup_email_domains`, `signup_block_attempts`.

**Migrations (22 files, in order):** baseline → custom themes → guard shared theme → notification center → push devices RPC-only → release push device → Sweet ID (+ activation, Candy Match, recovery, limits/PIN) → switch-over (Sweet ID only) → E2E keys → E2E messages → device-policy fix → reactions → receipts → key bundles → key reset → drop unused columns → locked media bucket → app-downloads bucket. They do **not** run automatically.

**Edge functions** (deployed with `--no-verify-jwt`):
- `sweet-id` - the only door to Sweet ID accounts: sign-up, login, devices, Candy Match, recovery, PIN, password change, hardware key attestation (own X.509 reader, Google roots pinned), key reset. The server never sees the password. Part of its `logic.ts` is imported by the client, so it must stay Deno/browser neutral.
- `send-sweet-push` - Web Push sender (messages, friend requests, jar digests, test pushes). Decides notification wording (peek privacy, categories, vibration, jars).
- Required secret **names** (never values): `SWEET_ID_PEPPER`, `SWEET_APP_CERT_SHA256`, `PUSH_WEBHOOK_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, plus the standard Supabase URL/keys.
- Manual dashboard items not in SQL: the Vault secret `push_webhook_secret`, and the Auth hook "Before User Created" pointing to `hook_restrict_signup`.

## 10. Platforms and builds

- **Web/PWA:** `npm run dev` / `npm run build` → `dist/`. A custom service worker gives the offline shell and push display.
- **Android:** Capacitor 8 wraps `dist/`. Custom plugins in `android/app/src/main/java/com/sweet/app/`: `SweetBiometricPlugin` (hardware-backed keys + fingerprint prompt), `SweetIntegrityPlugin` (root/hook detection and key attestation), `SweetLocationPlugin`, `SweetChromePlugin` (status/nav bar colours). Release signing reads a git-ignored `keystore.properties`. The signed release APK is published with `scripts/publish-apk.mjs` to the `app-downloads` bucket (not yet published as of 2026-12-13).
- **Desktop:** Tauri window (1200x800) showing the web build. No custom Rust commands; `security.csp` is `null`.
- **iOS:** does not exist. Custom plugins are Android-only; an iPhone would behave like a "computer" device (no chip key), so it could not approve new-device logins. This is a known gap.
- **Performance levels:** `full`, `reduced`, `minimal`, chosen automatically from device tier and live frame rate (override in Settings → Performance). Exposed as `<html data-perf>`. All UI must respect them.
- **Theme system:** a theme is 4 simple colours plus optional pinned overrides, expanded into 28 tokens (`src/theme/`). Presets: sweet, light, midnight, cotton-candy, mint-choc, honey-milk, blueberry-night; chat themes love, best_friend, friend. Users can make up to 20 themes, synced to Supabase. Per chat: "Just me" or "Both of us". `scripts/check-theme-sync.mjs` runs at the start of `npm run build` and checks that `tokens.ts`, `tailwind.config.js` and the `:root` block of `src/index.css` match the Sweet preset. The Sweet theme is pinned token by token (reference commit `fe3e1fb`) and must not be altered.

## 11. Documentation map

| File | Purpose |
|---|---|
| [README.md](README.md) | Entry point and reading order |
| [PROJECT_RULES.md](PROJECT_RULES.md) | Rules and danger zones |
| BUILD_SUMMARY.md (this file) | Architecture |
| [FEATURES.md](FEATURES.md) | Feature list with file pointers |
| [SETUP_GUIDE.md](SETUP_GUIDE.md) | Run, build, deploy |
| [docs/DEV_SETUP.md](docs/DEV_SETUP.md) | Owner's PC paths, Android build, signing, Supabase steps |
| [docs/TESTING.md](docs/TESTING.md) | Per-step test checklists and results |
| [docs/SESSION_LOG.md](docs/SESSION_LOG.md) | History of work sessions |
| [docs/OPEN_PROBLEMS.md](docs/OPEN_PROBLEMS.md) | Known unsolved bugs and pending tests |
| `docs/encryption/`, `docs/app-download/`, `docs/signup/` | Task folders: plans and progress for one piece of work each |

## 12. History in short

1. Original chat app (auth, friends, chats, settings).
2. **2026-11-13/14** custom theme system. **2026-11-15** notification system ("Sweet Whispers").
3. **2026-11-16 to 20** encryption design, crypto core, Sweet ID, switch-over (email sign-up removed).
4. **2026-11-20 to 27** Phase 3: encrypted messages, reactions, receipts, key management, rooted-phone checks, key reset. **Built, not finished** (tests pending).
5. **2026-11-27 to 12-06** Phase 4: offline map, GIFs removed for privacy, encrypted photos/voice/documents/video. Real deletion of stored files (4e) postponed; dropping `media_url` (4f) is only a draft.
6. **2026-12-12** app download feature (built, unpublished) and the sign-up/web-activation task (planned, not built).
7. Not started: Phase 5 (encrypted profiles/usernames), Phase 6 (native push), Phase 8 (Privacy tab, disappearing messages), calls (own call server).
