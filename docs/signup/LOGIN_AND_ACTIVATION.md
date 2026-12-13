# After sign-up: activation, and how login works

## Activation

A new account has no phone registered, no identity keys and no Candy Key. `status` returns
`activated: false` and `daysLeft` (counts down from `ACTIVATION_DAYS` in `logic.ts`).

`src/components/sweetId/ActivationFlow.tsx` offers three modes (`Mode` type):

| Mode | Meaning |
|---|---|
| `biometric` | Fingerprint key in the phone chip, registered with `register-phone` |
| `screen_lock` | Screen-lock variant of the above (when allowed) |
| `candy_key` | 12-word Candy Key, for phones without a strong fingerprint |

Server `activate`:
- Needs mode + Candy Key params/lock/verifier + identity keys (sign pub, hybrid pub, secrets).
- For non-`candy_key` modes it needs an **active phone** already registered (`no_phone` otherwise).
- Refuses if already activated; updates only where `activated_at is null`, so keys are never overwritten.
- Stores the mode, Candy Key data, identity keys, and sets `activated_at`.

`register-phone` (signed in): a challenge is signed by the new chip key to prove it lives in this
phone and the fingerprint works. Max phones: `MAX_PHONES`.

## Login (`logIn` in client.ts, `login-start` / `login-finish` on the server)

1. `login-start`: server returns the account's Argon2 settings (fake but believable ones for unknown
   usernames) and a one-time challenge.
2. The phone derives the login key, and if it has a registered chip key, signs the challenge with the
   fingerprint.
3. `login-finish`: server computes the verifier (same timing for unknown names), then:
   - **Candy Key mode account:** asks for the 12 words (`needs_candy_key`), checks them.
   - `decideLogin` combines: account exists, locked?, password ok, has phone, signature ok.
   - Wrong -> `invalid`, counts a failure; enough failures -> locked for `LOGIN_LOCK_MINUTES` (message
     in the app says 15 minutes).
   - **Right password, unknown device** -> `needs_device`: a Candy Match request goes to the user's
     phone via the official "Sweet" chat. Reasons: `not_activated`, `no_devices`.
   - **ok** -> session minted; the device row is marked active with its session id.
   - An activated account never falls back to password-only, even with no phone left.
4. Login is throttled to 30 tries per 10 minutes per network.

## Other doors (only outlined)

- **Candy Match:** a new device waits while an existing phone approves it.
- **Recovery (Candy Key):** approval from a phone you still have, or a 24-hour safety wait if all
  devices are lost (alert sent to the other devices).
- **Devices:** list, label, remove (needs a fresh fingerprint), log out, forget self.

Detail for these lives in `docs/encryption/` (PHASE2_PLAN etc.).
