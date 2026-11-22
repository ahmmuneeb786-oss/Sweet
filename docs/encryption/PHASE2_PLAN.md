# Phase 2: Sweet ID (plan, waiting for approval)

Date: 2026-11-17. Nothing in here is built. Questions are marked **[P2-#]**.
Builds on: [PHASE0_DESIGN.md](PHASE0_DESIGN.md) decisions, Phase 1 crypto core (`src/lib/crypto/`).

## 1. What Phase 2 delivers
- **No email at all.** Accounts are created with a username and password only. The email box, the email check, OTP codes, the password-reset email and the trusted email domain list are all removed.
- **The server never sees the real password.** The phone turns it into two keys (section 3).
- **Login needs password AND fingerprint/face**, and the server checks both, so a modified app can't skip the fingerprint.
- **Every account gets its own master key (ARK)**, which only the user's devices can open.
- **Candy Match:** a new device waits on a screen until an existing phone approves it through the official Sweet account.
- **Candy Key:** 12 recovery words for when every device is lost.
- **Shared phone protection:** an optional PIN, asked only for important actions.
- **Unactivated accounts:** a warning on every app open, 1 friend and 10 messages a day (enforced on the server), and deletion after 7 days.
- **A Devices screen:** up to 2 phones and 2 computers, each removable.

Messages, media and profiles are **not encrypted yet**. That's Phases 3–5. Phase 2 builds the key system they'll use.

## 2. Problem found: passkeys need a domain
Real passkeys (WebAuthn) only work inside an app when the app is linked to a website domain that hosts a verification file. You said a domain may not be affordable. Also, today's fingerprint lock (`src/lib/fingerprint.ts`) never checks a signature. It only reads one flag on the phone, so it isn't real security yet.

**Solution: native biometric keys on the phone. No domain needed.**
- Sweet creates a key pair inside the phone's secure chip (Android Keystore), set to **work only after your fingerprint/face** (BiometricPrompt, "strong" class).
- The private half can never leave the chip, not even to Sweet.
- At login, the server sends a random challenge. The chip signs it after your fingerprint, and the server checks the signature with the public half. That's exactly what a passkey does, built directly on the phone. A small local Android plugin (`SweetBiometric`, like the SweetChrome plugin) does this.
- **Computers and the website** don't need fingerprints. They're **linked by approving them from your phone** with Candy Match, like WhatsApp Web. This also answers the open "keep the web version?" question: the website stays, as a linked companion. **[P2-1]**

## 3. How the password works (the server never learns it)
1. You type your username and password.
2. The phone runs **Argon2id** (Phase 1) on the password, in a background worker so the screen never freezes, and splits the result into:
   - a **login key**, sent to the server (only its hash is stored there)
   - a **lock key**, which never leaves the device
3. The username is never stored as text for login. The server stores `HMAC(secret pepper, username)` (a "blind index"). The pepper sits in edge function secrets, not in the database.
4. Asking about a username that doesn't exist returns fake-but-consistent answers, so nobody can test which usernames exist.

## 4. How a session is created (the server checks both proofs)
A new edge function, **`sweet-id`**, is the only door. Supabase's normal email sign-in and sign-up get switched off (you'll do 2 clicks in the dashboard, and I'll guide you).

**Known phone:**
1. `login-start (username)` returns the password salt and a one-time challenge.
2. `login-finish (login key + fingerprint signature)`: the server checks both.
3. Only then does it create the Supabase session.

**New device:**
1. The password is correct, so the server creates a *pending login*.
2. The new device shows a waiting screen with a 🍬 **Candy Match** row (3 candies made from its key).
3. Your phone gets a message from the **official Sweet account**: "Someone wants to sign in on *Chrome on Windows*". You check that the candies match, then confirm with your fingerprint (plus the shared-phone PIN if it's on).
4. Your phone **seals the master key to the new device** (quantum-safe sealing from Phase 1) and signs the new device list.
5. The new device opens the sealed key and gets its session.

The server only ever relays junk. The candies stop the server from swapping in its own key.

**Candy Key recovery (all devices lost):** username + password + Candy Key opens the account on a fresh phone, which then registers its own fingerprint.

**Session handling:** sessions are created through Supabase's admin tools inside the function, so the Supabase password itself is random and unknown to everyone. I'll confirm this works early in the build. If it doesn't, the fallback is a server-secret-derived password, which is equally safe.

## 5. The key tree (as created at activation)
```
ARK (master key, random 32 bytes, made on your first phone)
 ├─ Identity keys: signing (Ed25519) + sealing (X25519 + ML-KEM-768)
 │    public halves on the server; secret halves on the server locked by the ARK
 └─ (later phases: profile key, personal key, chat keys)

Locks on the ARK:
 ├─ on each phone: wrapped by a Keystore key inside the chip (local only)
 ├─ Candy Key lock: on the server, Argon2id(12 words) → key → sealed ARK
 └─ password lock: ONLY for "no biometric hardware" accounts (your rare-case rule)
```
- The **device list** (which devices belong to you) is signed by your identity key. A device the server adds on its own won't be trusted by your other devices.
- Limits: **2 phones + 2 computers**, enforced on the server. When full, you remove one first.

## 6. Candy Key
- **12 words** from the EFF large word list (7,776 everyday English words, free licence) ≈ 155 bits of strength. Nobody can guess that.
- Shown at activation as candy-styled cards. You write them down, then retype 3 random ones to prove you saved them.
- **Never stored anywhere.** If you lose it, you can make a new one from a signed-in phone (old words stop working).

## 7. Shared phone protection (your decision)
- Offered the first time you set up fingerprint/face, with a plain explanation. Highly recommended if family fingerprints are on the phone. It's a PIN or any password you like.
- When on, it's asked **only** when:
  - signing in on a new device
  - approving a device
  - changing the password or devices
  - making a new Candy Key
  - deleting the account
- **Never** for App Lock.
- The server checks it with a rate limit: 5 wrong tries, then a cooldown. It's stored as a peppered Argon2 hash, so a database leak alone can't guess it.

## 8. Unactivated accounts (your rule)
- "Activated" = a phone with a strong biometric key is registered and the Candy Key is confirmed.
- Before that, a banner shows on every app open: "Activate within N days".
- **1 friend and 10 messages a day**, enforced in the database (not just the app).
- A daily job deletes accounts left unactivated for 7 days.
- This replaces today's email domain list + IP block hook as the anti-scam measure. Sign-ups are also rate-limited per network: the IP is stored only as a daily-rotating hash and deleted after 24 h.

## 9. Database changes (new migration)
**New tables** (clients can't write to them; only `sweet-id` writes):
- `sweet_accounts`: login blind index, login-key hash, password Argon2 settings, mode (biometric / password-only), activated_at, Candy Key lock, password lock (rare case), shared-PIN hash and lockout, identity public keys, identity secrets (locked by the ARK), signed device list
- `sweet_devices`: kind (phone/computer), biometric public key (phones), sealing public key, label (encrypted), added_at
- `sweet_pending_logins`: for Candy Match (expires after 10 min)
- `sweet_challenges`: single-use, expires after 2 min
- `sweet_signup_throttle`: hashed IP counts, cleared daily

**Removed:**
- the `is_email_registered` RPC
- `hook_restrict_signup`, `signup_email_domains` and `signup_block_attempts`
- `cleanup_unconfirmed_users`, replaced by the 7-day unactivated cleanup

**Official Sweet account:** a system profile ("Sweet 🍬") that sends Candy Match requests into a special chat.

## 10. App changes
- **Auth screen:** rebuilt with Sign up (username, display name, password) and Log in (username, password). The username field keeps its live "available?" check, routed through `sweet-id`.
- **New screens:** Activation (fingerprint, then Candy Key, then shared-phone PIN offer), New-device waiting screen with candies, Candy Key recovery.
- **Candy Match request card** inside the official Sweet chat.
- **Settings → Devices:** list and remove devices.
- **App Lock fingerprint** switches to the native biometric plugin, so it works in the app. Face lock is unchanged. The Locked Chats/vault hashes stay as they are until Phase 5.
- **Log out** clears local data. Whether it also removes the phone: **[P2-4]**.
- **Performance:** Argon2 runs in a Web Worker. New screens follow full/reduced/minimal.

## 11. Build order (each step tested on your Redmi before the next)
- **2a.** SweetBiometric Android plugin + Argon2 worker
- **2b.** Database migration + `sweet-id` edge function (sign-up, login, challenges), with tests
- **2c.** New auth screens, activation, Candy Key
- **2d.** Candy Match (pending logins, official Sweet chat, approval card), Devices screen
- **2e.** Shared phone PIN, unactivated limits + 7-day cleanup, Candy Key recovery
- **2f.** Switch-over: turn off email sign-in, remove old email code, wipe test accounts **[P2-5]**

## 12. Resolutions (round 2, 2026-11-17): all CONFIRMED by the owner
⚠️ Wiping test data: the owner must be asked AGAIN right before it happens.
- **P2-1:** OK. Phones use native chip keys; computers and the website are linked by phone approval.
- **P2-2 (confirm?):** On phones with no strong biometric, login = **password + Candy Key**. The phone's screen-lock PIN/pattern stays as an optional easier choice the user can pick.
- **P2-3 (confirm?):**
  - Normal: Candy Key + approval from another device.
  - "I lost my devices": Candy Key alone, after a **24-hour safety wait**. Every registered device gets a "Not you? Cancel" alert during the wait.
  - No devices registered at all: no wait.
- **P2-4:** Option (a). Log out offers "Log out" (keeps the phone registered; it still uses a slot) or "Log out and remove this phone" (frees the slot). The Devices screen shows active and logged-out devices, removable from any device. When slots are full, the waiting screen asks which device to remove, with approval.
- **P2-5 (confirm?):** "Switch-over" = step 2f, when the new login replaces email login. Proposal: delete all current test accounts and data at that moment.

### Round 3 (2026-11-17), step 2e
- 2e is split: **2e-1** Candy Key recovery (lost phone, forgot password, Candy-Key-mode login) and **2e-2** (shared phone PIN, change password, unactivated limits + 7-day cleanup).
- Shared phone PIN is typed on the **approving phone**.
- Change password = **current password** + (**Candy Key**, or, if the user doesn't have it, **approval from an existing device**). No fingerprint on the device making the change; the approving phone asks for the shared-phone PIN if that's on.
- Unactivated accounts: 10 messages per **rolling 24 hours**, and **exactly one friend request ever** (whether or not it's accepted).

## Questions (round 1, with owner answers)
- **[P2-1]** Phones use native fingerprint keys (no domain needed). Computers and the website are linked only by approval from a phone (Candy Match). OK? ---- ok
- **[P2-2]** Many cheap phones' **face unlock isn't "strong"** (it's camera-based, not a secure 3D sensor), so Android won't let it guard a secure-chip key. If a phone has only weak face unlock and no fingerprint:
  - (a) allow the phone's own screen-lock PIN/pattern instead (recommended, and suggest the shared-phone PIN), or
  - (b) treat it as "no biometric", which means password-only mode. ---- candy key can help here too. if no then option a
- **[P2-3]** Forgot password:
  - (a) Candy Key alone can set a new password (recommended; 12 words is far stronger than any password), or
  - (b) Candy Key + approval from another device. ---- B but in exception case like the phone is stolen or something then candy key alone. 
- **[P2-4]** Log out:
  - (a) keep the phone registered, so logging back in is password + fingerprint (recommended), with a separate "Remove this device" button, or
  - (b) log out removes the phone, so logging back in needs another device or the Candy Key. ---- if we go with option 1 then how will user manage the devices count? (2 mobiles and 2 pc). if there is no answer then option b
- **[P2-5]** At switch-over, **wipe all current test accounts and data** for a fresh start (recommended; otherwise I'd have to build a converter for test data)? ---- what is switch-over?
