// Pure rules for the sweet-id function: no database, no Deno-only APIs, so
// the same file runs in the edge function AND in the app's unit tests
// (supabase/functions/sweet-id/logic.test.ts) and the app can import the
// shared rules (username format, limits).

export const USERNAME_RE = /^[a-z0-9_-]{3,24}$/;
export const LOGIN_KEY_BYTES = 32;
export const CHALLENGE_BYTES = 32;
export const CHALLENGE_TTL_SECONDS = 120;
export const ARGON2_PARAMS_BYTES = 25;
export const MAX_PHONES = 2;
export const MAX_COMPUTERS = 2;
export const LOGIN_MAX_FAILURES = 10;
export const LOGIN_LOCK_MINUTES = 15;
export const DISPLAY_NAME_MAX = 40;
/** Unactivated accounts are deleted after this many days (owner's rule). */
export const ACTIVATION_DAYS = 7;
/** Encoded hybrid public key size (src/lib/crypto/hybrid.ts). */
export const HYBRID_PUBLIC_KEY_BYTES = 1219;
/** Hidden internal address domain. ".invalid" is reserved: mail can never be delivered. */
export const HIDDEN_EMAIL_DOMAIN = 'sweet-id.invalid';

export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const u = raw.trim().toLowerCase();
  return USERNAME_RE.test(u) ? u : null;
}

export function cleanDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return s.length >= 1 && s.length <= DISPLAY_NAME_MAX ? s : null;
}

// ---- bytes ---------------------------------------------------------------

const enc = new TextEncoder();
export const utf8 = (s: string) => enc.encode(s);

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toB64url(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  if (bytes.length - i === 1) {
    const n = bytes[i] << 16;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
  } else if (bytes.length - i === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63];
  }
  return out;
}

/** Strict: null for anything toB64url couldn't have produced. */
export function fromB64url(text: unknown, maxBytes = 8192): Uint8Array | null {
  if (typeof text !== 'string' || text.length % 4 === 1 || text.length > Math.ceil((maxBytes * 4) / 3)) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let o = 0;
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < text.length; i++) {
    const v = B64.indexOf(text[i]);
    if (v < 0) return null;
    buf = ((buf << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buf >> bits) & 0xff;
    }
  }
  if (bits > 0 && (buf & ((1 << bits) - 1)) !== 0) return null;
  return out;
}

// ---- secrets from the pepper ----------------------------------------------

export async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data as BufferSource));
}

export interface Peppers {
  lookup: Uint8Array; // username -> blind index
  verifier: Uint8Array; // login key -> stored verifier
  fake: Uint8Array; // fake answers for unknown usernames
  network: Uint8Array; // IP -> daily hash for rate limits
}

/** One secret (SWEET_ID_PEPPER) -> separate keys for separate jobs. */
export async function derivePeppers(pepper: Uint8Array): Promise<Peppers> {
  if (pepper.length < 32) throw new Error('SWEET_ID_PEPPER must be at least 32 bytes');
  const [lookup, verifier, fake, network] = await Promise.all(
    ['lookup', 'verifier', 'fake', 'network'].map((n) => hmac(pepper, utf8(`sweet-id/v1/${n}`))),
  );
  return { lookup, verifier, fake, network };
}

export async function loginLookup(p: Peppers, username: string): Promise<string> {
  return toB64url(await hmac(p.lookup, utf8(username)));
}

export async function loginVerifier(p: Peppers, loginKey: Uint8Array): Promise<string> {
  return toB64url(await hmac(p.verifier, loginKey));
}

/** Candy Key login key -> stored verifier. Separate label from the password
 * verifier, so the two can never be swapped. */
export async function candyVerifier(p: Peppers, candyLoginKey: Uint8Array): Promise<string> {
  return toB64url(await hmac(p.verifier, concat(utf8('candy-key/'), candyLoginKey)));
}

/** Rate-limit bucket: the network address is never stored, only a hash that
 * changes every day. */
export async function networkBucket(p: Peppers, kind: string, ip: string, now = new Date()): Promise<string> {
  const day = now.toISOString().slice(0, 10);
  return `${kind}:${toB64url((await hmac(p.network, utf8(`${day}|${ip}`))).subarray(0, 16))}`;
}

// ---- Argon2 settings (same rules as src/lib/crypto/kdf.ts) -----------------

export function validArgon2Params(b: Uint8Array | null): boolean {
  if (!b || b.length !== ARGON2_PARAMS_BYTES || b[0] !== 1) return false;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ops = dv.getUint32(1);
  const memKiB = dv.getUint32(5);
  return ops >= 2 && ops <= 10 && memKiB >= 19 * 1024 && memKiB <= 256 * 1024;
}

/** Believable settings for a username that doesn't exist. Same username ->
 * same fake salt every time, so asking twice can't reveal it's fake. */
export async function fakeArgon2Params(p: Peppers, username: string): Promise<string> {
  const salt = (await hmac(p.fake, utf8(username))).subarray(0, 16);
  const out = new Uint8Array(ARGON2_PARAMS_BYTES);
  const dv = new DataView(out.buffer);
  out[0] = 1;
  dv.setUint32(1, 3); // = 'standard' profile
  dv.setUint32(5, 64 * 1024);
  out.set(salt, 9);
  return toB64url(out);
}

// ---- phone chip signatures (EC P-256, DER) ----------------------------------

/** DER ECDSA -> raw r||s (64 bytes), or null if malformed. */
export function derToRawP256(der: Uint8Array): Uint8Array | null {
  if (der.length < 8 || der.length > 72 || der[0] !== 0x30 || der[1] !== der.length - 2) return null;
  let off = 2;
  const out = new Uint8Array(64);
  for (let part = 0; part < 2; part++) {
    if (der[off] !== 0x02) return null;
    const len = der[off + 1];
    off += 2;
    if (len < 1 || len > 33 || off + len > der.length) return null;
    let int = der.subarray(off, off + len);
    off += len;
    if (int[0] & 0x80) return null;
    if (int.length > 1 && int[0] === 0 && !(int[1] & 0x80)) return null;
    if (int[0] === 0 && int.length > 1) int = int.subarray(1);
    if (int.length > 32) return null;
    out.set(int, part * 32 + (32 - int.length));
  }
  return off === der.length ? out : null;
}

export async function verifyChipSignature(spki: Uint8Array, data: Uint8Array, der: Uint8Array): Promise<boolean> {
  const raw = derToRawP256(der);
  if (!raw) return false;
  try {
    const key = await crypto.subtle.importKey('spki', spki as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw as BufferSource, data as BufferSource);
  } catch {
    return false;
  }
}

/** A real P-256 public key in SPKI form? */
export async function validP256PublicKey(spki: Uint8Array | null): Promise<boolean> {
  if (!spki || spki.length < 80 || spki.length > 100) return false;
  try {
    await crypto.subtle.importKey('spki', spki as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return true;
  } catch {
    return false;
  }
}

// ---- Candy Match -------------------------------------------------------------
//
// Commit-then-reveal, so a dishonest server can't fake matching candies:
//   1. new device sends commit = H(its key, its nonce)       (key still hidden)
//   2. approving phone sends its own random nonce
//   3. new device reveals key + nonce; anyone can check the commit
//   candies = H(key, device nonce, phone nonce) -> 4 of 32 candies (20 bits)
// The server would have to pick its fake values before seeing the other
// side's nonce, so each fake attempt matches only 1 time in a million, and a
// mismatch is visible to the user.

export const CANDIES = [
  '🍬', '🍭', '🍫', '🍩', '🍪', '🧁', '🍰', '🎂', '🍦', '🍨', '🍧', '🍮', '🍯', '🥧', '🍓', '🍒',
  '🍑', '🍉', '🍇', '🍋', '🍊', '🍎', '🍍', '🥝', '🍌', '🫐', '🥥', '🍿', '🥨', '🧇', '🥞', '🍡',
] as const;
export const CANDY_COUNT = 4;
export const PENDING_HOURS = 3;
export const NONCE_BYTES = 32;

function lp(...parts: Uint8Array[]): Uint8Array {
  const out: Uint8Array[] = [];
  for (const p of parts) {
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, p.length);
    out.push(len, p);
  }
  return concat(...out);
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
}

export async function candyCommit(devicePub: Uint8Array, deviceNonce: Uint8Array): Promise<string> {
  return toB64url(await sha256(lp(utf8('sweet/candy-commit/v1'), devicePub, deviceNonce)));
}

/** The 4 candies both screens show. */
export async function candiesFor(devicePub: Uint8Array, deviceNonce: Uint8Array, phoneNonce: Uint8Array): Promise<string[]> {
  const h = await sha256(lp(utf8('sweet/candy-match/v1'), devicePub, deviceNonce, phoneNonce));
  const out: string[] = [];
  for (let i = 0; i < CANDY_COUNT; i++) out.push(CANDIES[h[i] & 31]);
  return out;
}

/** What the approving phone's fingerprint signs: exactly this request, these values. */
export async function approvalMessage(
  requestId: string,
  commit: string,
  phoneNonce: string,
  sealedArkHash: Uint8Array,
  removeDeviceId: string,
): Promise<Uint8Array> {
  return sha256(lp(utf8('sweet/approve/v1'), utf8(requestId), utf8(commit), utf8(phoneNonce), sealedArkHash, utf8(removeDeviceId)));
}

/** Supabase session id from an access token (to sign one device out later). */
export function sessionIdFromJwt(jwt: string): string | null {
  try {
    const part = jwt.split('.')[1];
    const json = JSON.parse(new TextDecoder().decode(fromB64url(part.replace(/=+$/, ''), 4096) ?? new Uint8Array()));
    return typeof json.session_id === 'string' ? json.session_id : null;
  } catch {
    return null;
  }
}

// ---- the login decision ----------------------------------------------------

export type LoginOutcome = 'ok' | 'invalid' | 'locked' | 'needs_device';

/**
 * Both proofs, decided in one place:
 *  - unknown account or wrong password  -> 'invalid' (same answer for both)
 *  - too many failures                  -> 'locked'
 *  - account with a registered phone    -> the chip signature is REQUIRED;
 *    without it -> 'needs_device' (new device: Candy Match / Candy Key, 2d-2e)
 *  - account with no phone yet (not activated) -> password is enough
 */
export function decideLogin(x: {
  accountExists: boolean;
  lockedUntil: Date | null;
  now: Date;
  passwordOk: boolean;
  hasActivePhone: boolean;
  signatureOk: boolean;
}): LoginOutcome {
  if (!x.accountExists) return 'invalid';
  if (x.lockedUntil && x.lockedUntil > x.now) return 'locked';
  if (!x.passwordOk) return 'invalid';
  if (x.hasActivePhone && !x.signatureOk) return 'needs_device';
  return 'ok';
}

/**
 * Does this login need the phone's fingerprint (`hasActivePhone` for decideLogin)?
 *  - NOT activated -> never. The account has no keys and no encrypted data yet,
 *    so a fingerprint would protect nothing, and demanding it is a dead end:
 *    activation registers the phone BEFORE the Candy Key step, so an abandoned
 *    activation leaves a phone row, and nobody could ever approve a new device
 *    (no keys exist to hand over). OPEN_PROBLEMS #52, fixed 2026-12-16.
 *  - activated, a phone is registered -> yes.
 *  - activated in Candy Key mode with no phone -> no (password + Candy Key instead).
 *  - activated in any other mode with no phone left -> still yes: never falls
 *    back to password-only (it then needs another device or the Candy Key).
 */
export function phoneRequiredForLogin(x: { activated: boolean; mode: string | null | undefined; hasPhone: boolean }): boolean {
  if (!x.activated) return false;
  return x.hasPhone || x.mode !== 'candy_key';
}

/**
 * Unactivated accounts get ONE web session and ONE app session (owner's rule,
 * 2026-12-15). The client says which one it is; a missing or unknown value
 * counts as 'web' (the stricter, more common case). A modified client could
 * lie: accepted for temporary, tightly limited accounts.
 */
export type SessionPlatform = 'web' | 'app';
export function sessionPlatform(raw: unknown): SessionPlatform {
  return raw === 'app' ? 'app' : 'web';
}

/** What a phone's fingerprint signs to remove a device: this challenge, this device. */
export async function removalMessage(challenge: Uint8Array, deviceId: string): Promise<Uint8Array> {
  return sha256(lp(utf8('sweet/remove-device/v1'), challenge, utf8(deviceId)));
}

/** "Bearer <token>" -> "<token>" (case-insensitive), or "" if missing/malformed. */
export function bearerToken(header: string | null | undefined): string {
  const h = (header ?? '').trim();
  const m = /^bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : '';
}

// ---- Important actions (2e-2) ---------------------------------------------------

export const PIN_MAX_FAILURES = 5;
export const PIN_LOCK_MINUTES = 15;
export const PIN_MIN_LENGTH = 4;

/** What a phone's fingerprint signs for an important action: this purpose,
 * this one-time challenge, this exact change. */
export async function actionMessage(purpose: string, challenge: Uint8Array, detail: Uint8Array): Promise<Uint8Array> {
  return sha256(lp(utf8('sweet/action/v1'), utf8(purpose), challenge, detail));
}

/** PIN key (Argon2 of the PIN, made on the phone) -> stored verifier. */
export async function pinVerifier(p: Peppers, pinKey: Uint8Array): Promise<string> {
  return toB64url(await hmac(p.verifier, concat(utf8('pin/'), pinKey)));
}
