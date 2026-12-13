# Sweet - Feature List

What Sweet does today, and which files implement each feature. Last verified against the code: **2026-12-13**.

Status words: **Working** (built and used), **Built, tests pending** (code exists; some manual tests are still open, see [docs/OPEN_PROBLEMS.md](docs/OPEN_PROBLEMS.md)), **Not built**.

Related: [README.md](README.md) · [BUILD_SUMMARY.md](BUILD_SUMMARY.md) (architecture) · [PROJECT_RULES.md](PROJECT_RULES.md)

---

## 1. Accounts: Sweet ID
There is **no email**. An account is a username + display name + password. The password never leaves the phone (Argon2id turns it into keys on the device).

| Feature | Status | Where |
|---|---|---|
| Sign up (username check, password strength meter) | Working | `pages/Auth.tsx`, `lib/sweetId/client.ts`, edge function `sweet-id` |
| Log in with username + password + phone fingerprint chip | Working | `lib/sweetId/client.ts`, `finishLogin.ts`, `native/biometric.ts` |
| Activation on an Android phone (fingerprint or screen lock, then 12-word **Candy Key**) | Working | `components/sweetId/ActivationFlow.tsx`, `lib/sweetId/accountKeys.ts`, `candyKey.ts` |
| Reminder until activated; unactivated accounts are **deleted after 7 days** | Working | `ActivationReminder.tsx`, SQL cron `sweet-delete-unactivated` |
| **Candy Match**: approve a new device from an activated phone by comparing 4 candies | Working | `lib/sweetId/candyMatch.ts`, `NewDeviceWaiting.tsx`, `DeviceRequestCard.tsx` |
| **Recovery** ("lost my devices / forgot password") with Candy Key and a 24-hour wait | Working | `lib/sweetId/recovery.ts`, `RecoveryFlow.tsx`, `RecoveryWaiting.tsx` |
| Devices tab (max 2 phones + 2 computers), rename, remove, log out | Working | `components/sweetId/DevicesTab.tsx`, `LogoutSheet.tsx` |
| Shared phone PIN, new Candy Key, change password (with Candy Key or approval from another device) | Working | `lib/sweetId/security.ts`, `PinSetupSheet.tsx`, `ChangePasswordSheet.tsx`, `NewCandyKeyFlow.tsx` |
| **Reset my keys** (72-hour cooldown) | Built, tests pending (#29) | `lib/sweetId/keyReset.ts`, `ResetKeysFlow.tsx` |
| Phone hardware-key attestation and rooted-phone detection (warnings, protective mode) | Working | `lib/sweetId/attest.ts`, `lib/native/integrity.ts`, `PhoneTrust.tsx`, `RootedDeviceWarning.tsx` |
| Limits for unactivated accounts (10 messages/24 h, 1 friend request ever, 1 friend, 50 characters, no media) | Working | DB triggers (migration `sweet_id_limits_pin`), `lib/e2e/messages.ts` |
| Official "Sweet" chat that carries approval cards | Working | `lib/sweetId/official.ts`, `components/sweetId/*Card.tsx` |
| Sign-up on the **web** cannot finish activation (needs a phone) | Task planned, not built | [docs/signup/](docs/signup/) |

## 2. Friends and chats
| Feature | Status | Where |
|---|---|---|
| Friend requests: send, accept, reject, remove | Working | `components/FriendList.tsx` |
| Chat list with search, unread counts, mute (8 h / 1 week / forever) | Working | `ChatList.tsx`, `lib/chatMute.ts` |
| One-to-one chats (id is the two user ids sorted and joined, 73 characters) | Working | `lib/directChat.ts`, `CreateChat.tsx` |
| **Saved Messages** (chat with yourself, id `self-<uid>`) | Working | `lib/selfChat.ts` |
| Group chats | Not built | |
| Typing indicator, online dot, last seen | Working, with known issues (#36) | `ChatWindow.tsx`, `hooks/usePresence.ts`, `hooks/useHeartbeat.ts` |
| Profile: avatar, photo gallery, bio, display name | Working | `ProfileSidebar.tsx`, `UserProfileView.tsx` |
| Search inside a chat | Working | `ChatWindow.tsx` |
| Clear chat | **Broken** (#15) | `ChatMenu.tsx` |
| Forward messages | Not built (#11) | |
| Privacy settings (who can add you, last-seen and photo visibility) | Partly working; real Privacy tab is Phase 8 | `Settings.tsx`, table `privacy_settings` |

## 3. Messages
| Feature | Status | Where |
|---|---|---|
| **End-to-end encrypted text** (server stores only ciphertext) | Working, Phase 3 not fully tested | `lib/e2e/messages.ts`, `codec.ts`, `keyring.ts` |
| Reply, edit marker, delete for me, **delete for everyone** (erases the stored bytes) | Working | `Message.tsx`, `lib/hiddenMessages.ts`, `ChatWindow.tsx` |
| Encrypted **reactions** (one encrypted row per person per chat) | Working | `lib/e2e/reactions.ts`, `reactionCodec.ts` |
| Encrypted **read ticks** (one tick = sent, two = read; there is no "delivered") | Working | `lib/e2e/receipts.ts`, `receiptCodec.ts` |
| Offline sending: messages wait in an outbox ("Saved" icon) and send in order when online | Working | `hooks/useOfflineSync.ts`, `db.ts` (`pendingMessages`) |
| Photos, voice notes, documents, videos, video notes: **locked in 64 KiB pieces** (max about 44 MB), stored in the private bucket | Built, partly tested (Phase 4 B) | `lib/e2e/mediaFiles.ts`, `lib/crypto/media.ts`, `ChatImage.tsx`, `video/VideoBubble.tsx` |
| Video player (seek, speed, double-tap skip, PiP, fullscreen) | Working | `components/video/VideoPlayer.tsx`, `lib/videoPlayer.ts` |
| Location messages on Sweet's **own offline map** | Working (#35 done) | `LocationPicker.tsx`, `map/*`, `lib/map/*` |
| Offline copies of videos, voice notes, documents | Not built (planned #45, #41, #43) | |
| Documents cannot be opened inside the phone app | Open decision (#47) | |
| GIFs | **Removed on purpose** (privacy); own GIF system maybe later (#33) | |
| Own on-screen keyboard with word prediction (learns only from your own sent messages) | Working | `SweetKeyboard.tsx`, `predictionService.ts` |
| Voice/video **calls** | **Not working**; own call server planned (#34) | `CallOverlay.tsx`, `hooks/useCall.ts` (WebRTC, STUN only) |
| Disappearing messages | Not built (Phase 8) | |

## 4. Encryption and trust
| Feature | Status | Where |
|---|---|---|
| Per-chat epoch keys and per-device message chains | Working | `lib/e2e/keys.ts`, `keyring.ts` |
| **Refresh keys** button (1 h cooldown per chat) | Built, test pending (#21) | `lib/e2e/refresh.ts`, `ChatMenu.tsx` |
| **Key-change warning** and **Candy Check** (compare a 6-emoji + 10-character code with your friend) | Built, tests pending (#31) | `lib/e2e/pins.ts`, `contactSecurity.ts`, `candyCheck.ts`, `ChatSecurity.tsx` |
| Key archive packing (old key copies packed into one sealed bundle) | Built, test pending (#23) | `lib/e2e/keyArchive.ts`, `keyBundle.ts` |
| Re-lock of old plaintext messages after activation | Built, test pending (#30) | `lib/e2e/relockOld.ts` |
| "Messages are end-to-end encrypted" explainer (owner-approved wording) | Working | `E2eInfoSheet.tsx` |
| Real deletion of stored locked files (4e) | Postponed (#46) | |
| Dropping the old `messages.media_url` and wiping old plaintext files (4f) | Draft only | `docs/encryption/PHASE4F_DRAFT_migration16.sql` |
| Encrypted profiles/usernames (Phase 5), native push (Phase 6), Privacy tab (Phase 8) | Not started | |

## 5. Locks
| Feature | Status | Where |
|---|---|---|
| **App Lock**: fingerprint, face, or an app password (password is always available) | Working | `AppLockGate.tsx`, `AppLockSettings.tsx`, `lib/appLock.ts` |
| **Locked Chats vault**: PIN, password, face or fingerprint; locked chats leave the main list and are hidden from notifications | Working | `VaultGate.tsx`, `LockedChatsPanel.tsx`, `LockedChatsSettings.tsx`, `lib/vault.ts` |
| Face scan (on-device, face-api.js) | Working | `StrictLock.tsx`, `lib/faceModels.ts` |
| Wrong-try limiter (5 free tries, then 30 s up to 1 h; device-side only) | Working | `lib/vaultAttempts.ts` |
| Screenshot/screen-recording blocking | Not built (#25) | |

## 6. Notifications ("Sweet Whispers")
| Feature | Status | Where |
|---|---|---|
| Web Push for messages and friend requests (one row per device; service worker shows them) | Working | `sw/sw.ts`, `services/PermissionManager.ts`, edge function `send-sweet-push` |
| Categories, **peek privacy** (full / sender only / secret), muted chats | Working | `components/notifications/NotificationsTab.tsx`, `lib/notificationPrefs.ts` |
| **Bedtime Jars** (quiet hours that hold messages from chosen people and deliver a digest) | Working | `JarsView.tsx`, `lib/jars.ts`, cron `sweet-jar-digest` |
| **Heartbeat Tap** (a vibration pattern per person) | Working | `HeartbeatView.tsx`, `lib/heartbeat.ts` |
| **Sweet Pulse** ("send me a test candy": checks every step of the pipeline and repairs it) | Working | `PulseCard.tsx`, `lib/sweetPulse.ts` |
| "Your devices" list for push | Postponed | |
| Native (non-web) push for the Android app | Not started (Phase 6) | |

## 7. Look and feel
| Feature | Status | Where |
|---|---|---|
| **Theme system**: 28 tokens from 4 colours, 7 app presets (sweet, light, midnight, cotton-candy, mint-choc, honey-milk, blueberry-night), up to 20 custom themes synced to the account | Working | `src/theme/*`, `components/theme/*` |
| Per-chat theme: "Just me" or "Both of us" (posts a note in the chat); chat presets love / best_friend / friend | Working | `ChatThemeSheet.tsx`, `theme/useChatTheme.ts`, `theme/sharedChatTheme.ts` |
| The **Sweet** theme (hand-made, pinned, never auto-changed); floating hearts only on Sweet | Working | `theme/presets.ts`, `FloatingHearts.tsx` |
| Android status/navigation bar colours follow the theme | **Not applying on the phone yet** (#4) | `lib/native/systemBars.ts` |
| **Performance levels** full / reduced / minimal, automatic by device and frame rate, manual override and FPS overlay | Working | `contexts/PerformanceContext.tsx`, `hooks/usePerformanceMonitor.ts`, Settings → Performance |
| Toasts and confirm dialogs (replace `alert`) | Working | `contexts/NotificationContext.tsx`, `ConfirmContext.tsx` |

## 8. Storage ("Candy Jar") and offline
| Feature | Status | Where |
|---|---|---|
| Works offline (cached chats, messages, profile, lock settings, themes) with an "Offline Mode" badge | Working; older parts not fully offline-first (#19); phone badge missing (#16) | `db.ts`, `OfflineBadge.tsx` |
| **Storage & Media** tab: forecast of when storage fills, clean-up with preview, keepsakes (protected photos), per-chat view, "Sugar Diet" auto-download and retention rules | Working | `components/storage/*`, `lib/storage/*`, `lib/mediaCache.ts` |
| The local message cache holds readable (plaintext) copies by owner decision | Known (#24) | `db.ts` |

## 9. Apps and distribution
| Feature | Status | Where |
|---|---|---|
| Website / installable PWA | Working | `vite.config.ts`, `public/manifest.json` |
| **Android app** (Capacitor): fingerprint chip, hardware attestation, root checks, location settings | Working on Android | `android/`, `lib/native/*` |
| **Website "Get the Android app"** banner (on Android browsers) and card in Settings; APK is served from the public `app-downloads` bucket | Built, **not published yet**; UI not yet seen in a browser | `components/appDownload/*`, `lib/appRelease.ts`, `scripts/publish-apk.mjs`, [docs/app-download/](docs/app-download/) |
| **Desktop app** (Tauri) | Minimal scaffold only | `src-tauri/` |
| **iPhone app** | Not built (no `ios/` folder). The download banner/card are Android-only; native bridges are Android-only | |
| Anonymous visit statistics (random visitor id; linked to a user only when signed in) | Working; privacy questions open (#36) | `contexts/VisitTrackingContext.tsx`, tables `visits`, `visit_events` |

## 10. Not built yet (summary)
Group chats · forwarding · working calls · disappearing messages · encrypted usernames/profiles (Phase 5) · native push (Phase 6) · Privacy tab (Phase 8) · screenshot blocking · iPhone app · own GIF packs · offline copies of videos/voice/documents.
