// Candy Match (encryption Phase 2, step 2d): a new device gets the account's
// master key from one of the user's phones, through the server, without the
// server ever being able to read it or slip in its own key.
//
// New device                         server                 approving phone
//  hello: commit = H(key, nonceD) ──▶ request in Sweet chat ──▶ opens request
//                                  ◀── nonceP ◀──────────────── "check candies"
//  reveal: key, nonceD ───────────▶ (checks commit) ─────────▶ checks commit
//  candies = H(key, nonceD, nonceP)  both screens show 4 candies   same?
//                                  ◀── ARK sealed to key ◀───── fingerprint ✓
//  claim: session + sealed ARK ◀──
import {
  ctx,
  decodeHybridPublicKey,
  deriveKey,
  encodeHybridPublicKey,
  encodeHybridSecretKey,
  decodeHybridSecretKey,
  fromBase64Url,
  fromUtf8,
  generateHybridKeyPair,
  initCrypto,
  openData,
  openSealed,
  randomBytes,
  sealData,
  sealTo,
  toBase64Url,
  utf8,
  wipe,
} from '../crypto';
import { approvalMessage, candiesFor, candyCommit, sha256, NONCE_BYTES } from '../../../supabase/functions/sweet-id/logic';
import { call, resetPassword, type SweetSession } from './client';
import { loadArkFromDevice, openIdentitySecrets, saveArkOnDevice } from './accountKeys';
import { wipeGens } from '../e2e/identityGen';
import { storeSecret, loadSecret, forgetSecret } from './secureStore';
import { biometricSign, biometricSupported } from '../native/biometric';
import { deviceRecordForUser } from './device';

/** "Sweet app · Android · 23106RN0DA" / "Chrome on Windows" */
export function thisDeviceName(): string {
  const ua = navigator.userAgent;
  if (biometricSupported()) {
    const model = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(ua)?.[1]?.trim();
    return model ? `Sweet app · Android · ${model}` : 'Sweet app · Android';
  }
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'device';
  return `${browser} on ${os}`;
}

export const thisDeviceKind = (): 'phone' | 'computer' => (biometricSupported() ? 'phone' : 'computer');

// =====================================================================
// NEW DEVICE side
// =====================================================================

const PENDING_KEY = 'sweet_id_pending_v1';
const PENDING_SECRET = 'pending';
/** New password's keys (login key 32 + Argon2 settings 25) during a "forgot password" request. */
export const NEW_PASSWORD_SECRET = 'new-password';

/** Keeps the new password's keys until the request is approved (never the password itself). */
export async function holdNewPassword(loginKey: Uint8Array, params: Uint8Array) {
  const b = new Uint8Array(32 + 25);
  b.set(loginKey, 0);
  b.set(params, 32);
  await storeSecret(NEW_PASSWORD_SECRET, b);
  wipe(b);
}

/** What the waiting screen needs to resume after the app is closed (up to 3 h). */
export interface PendingLogin {
  v: 1;
  username: string;
  pendingId: string;
  pendingSecret: string;
  expiresAt: string;
  devicePub: string;
  deviceNonce: string;
  revealed: boolean;
}

export function savedPendingLogin(): PendingLogin | null {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null');
    if (!p || p.v !== 1) return null;
    if (new Date(p.expiresAt) < new Date()) return null;
    return p;
  } catch {
    return null;
  }
}

/** "Cancel request" on the waiting screen. */
export async function cancelPendingLogin(p: PendingLogin) {
  try {
    await call('pending-cancel', { pendingId: p.pendingId, secret: p.pendingSecret });
  } catch {
    /* offline: it still expires on its own */
  }
  await clearPendingLogin();
}

export async function clearPendingLogin() {
  localStorage.removeItem(PENDING_KEY);
  await forgetSecret(PENDING_SECRET);
  await forgetSecret(NEW_PASSWORD_SECRET);
}

/** Starts a request after login-finish answered "needs_device". */
export async function startPendingLogin(o: {
  username: string;
  pendingId: string;
  pendingSecret: string;
  identityHybridPub: string;
  expiresAt: string;
}): Promise<PendingLogin> {
  await initCrypto();
  const kp = generateHybridKeyPair();
  const devicePub = encodeHybridPublicKey(kp.publicKey);
  const deviceNonce = randomBytes(NONCE_BYTES);
  // The device's secret key waits in the secure store (it receives the master key).
  await storeSecret(PENDING_SECRET, encodeHybridSecretKey(kp.secretKey));
  wipe(kp.secretKey.x25519, kp.secretKey.mlkemSeed);

  const hello = utf8(JSON.stringify({ name: thisDeviceName(), kind: thisDeviceKind(), at: new Date().toISOString() }));
  const sealedInfo = sealTo(decodeHybridPublicKey(fromBase64Url(o.identityHybridPub)), hello, ctx('candy-match.hello', o.pendingId));

  const state: PendingLogin = {
    v: 1,
    username: o.username,
    pendingId: o.pendingId,
    pendingSecret: o.pendingSecret,
    expiresAt: o.expiresAt,
    devicePub: toBase64Url(devicePub),
    deviceNonce: toBase64Url(deviceNonce),
    revealed: false,
  };
  localStorage.setItem(PENDING_KEY, JSON.stringify(state));
  await call('pending-hello', {
    pendingId: o.pendingId,
    secret: o.pendingSecret,
    commit: toBase64Url(fromBase64Url(await candyCommit(devicePub, deviceNonce))),
    sealedInfo: toBase64Url(sealedInfo),
  });
  return state;
}

export type PendingProgress =
  | { status: 'asking' }
  | { status: 'matching'; candies: string[] | null }
  | { status: 'denied' | 'expired' | 'gone' }
  | { status: 'done'; session: SweetSession; userId: string; deviceId: string; kind: 'phone' | 'computer' };

/** One polling step for the waiting screen. */
export async function pollPendingLogin(p: PendingLogin): Promise<PendingProgress> {
  const auth = { pendingId: p.pendingId, secret: p.pendingSecret };
  let r: { status: string; phoneNonce?: string | null };
  try {
    r = await call('pending-poll', auth);
  } catch (e) {
    if ((e as { code?: string }).code === 'not_found') return { status: 'gone' };
    throw e;
  }
  if (r.status === 'denied' || r.status === 'expired') return { status: r.status };
  if (r.status === 'waiting' || r.status === 'asking') return { status: 'asking' };

  if (r.status === 'matching' && r.phoneNonce) {
    if (!p.revealed) {
      await call('pending-reveal', { ...auth, devicePub: p.devicePub, deviceNonce: p.deviceNonce });
      p.revealed = true;
      localStorage.setItem(PENDING_KEY, JSON.stringify(p));
    }
    const candies = await candiesFor(fromBase64Url(p.devicePub), fromBase64Url(p.deviceNonce), fromBase64Url(r.phoneNonce));
    return { status: 'matching', candies };
  }

  if (r.status === 'approved') {
    const c = await call<{ status: string; session?: SweetSession; sealedArk?: string; deviceId?: string; userId?: string; resetToken?: string }>('pending-claim', auth);
    if (c.status !== 'claimed' || !c.session || !c.sealedArk || !c.userId || !c.deviceId) return { status: 'gone' };
    const skBytes = await loadSecret(PENDING_SECRET);
    if (!skBytes) throw new Error('This device lost its waiting key. Please log in again.');
    await initCrypto();
    const ark = openSealed(decodeHybridSecretKey(skBytes), fromBase64Url(c.sealedArk), ctx('ark.device-transfer', c.userId, p.pendingId));
    try {
      await saveArkOnDevice(c.userId, ark);
    } finally {
      wipe(ark, skBytes);
    }
    // "Forgot password": set the new password chosen at the start (its keys waited in the secure store).
    if (c.resetToken) {
      const keys = await loadSecret(NEW_PASSWORD_SECRET);
      if (keys && keys.length === 32 + 25) {
        await resetPassword(c.session.access_token, p.pendingId, c.resetToken, keys.slice(0, 32), keys.slice(32));
      }
      if (keys) wipe(keys);
      await forgetSecret(NEW_PASSWORD_SECRET);
    }
    await clearPendingLogin();
    return { status: 'done', session: c.session, userId: c.userId, deviceId: c.deviceId, kind: thisDeviceKind() };
  }
  return { status: 'asking' };
}

// =====================================================================
// APPROVING PHONE side
// =====================================================================

export interface DeviceRequest {
  requestId: string;
  status: 'waiting' | 'asking' | 'matching' | 'approved' | 'denied' | 'claimed' | 'expired' | 'gone';
  kind: 'phone' | 'computer';
  name: string | null; // decrypted device name
  createdAt: string;
  expiresAt: string;
  slots: { full: boolean; devices: { id: string; label: string | null; addedAt: string; name: string | null; status: string }[] };
  candies: string[] | null;
  // internal
  commit?: string;
  phoneNonce?: string | null;
  devicePub?: string | null;
}

interface PendingGetResult {
  status: DeviceRequest['status'];
  kind: 'phone' | 'computer';
  sealedInfo: string | null;
  commit: string | null;
  phoneNonce: string | null;
  devicePub: string | null;
  deviceNonce: string | null;
  createdAt: string;
  expiresAt: string;
  slots: { full: boolean; devices: { id: string; label: string | null; added_at: string; status: string }[] };
  identitySecrets: string | null;
}

/** This phone's own nonce per request (never trust the server's copy of it).
 * Kept in localStorage so an app restart mid-check doesn't strand the request;
 * it isn't secret (the server sees it), it just must be OURS. */
const NONCE_STORE = 'sweet_id_my_nonces_v1';
const myNonces = {
  read(): Record<string, string> {
    try { return JSON.parse(localStorage.getItem(NONCE_STORE) ?? '{}') ?? {}; } catch { return {}; }
  },
  get(id: string): string | undefined { return this.read()[id]; },
  set(id: string, v: string) { const all = this.read(); all[id] = v; localStorage.setItem(NONCE_STORE, JSON.stringify(all)); },
  delete(id: string) { const all = this.read(); delete all[id]; localStorage.setItem(NONCE_STORE, JSON.stringify(all)); },
};

/** True if THIS phone started the candy check for the request. */
export const startedHere = (requestId: string) => !!myNonces.get(requestId);

export async function loadDeviceRequest(accessToken: string, userId: string, requestId: string): Promise<DeviceRequest> {
  const r = await call<PendingGetResult>('pending-get', { requestId }, accessToken);
  const base: DeviceRequest = {
    requestId,
    status: r.status,
    kind: r.kind,
    name: null,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    slots: { full: !!r.slots?.full, devices: [] },
    candies: null,
    commit: r.commit ?? undefined,
    phoneNonce: r.phoneNonce,
    devicePub: r.devicePub,
  };
  if (r.status === 'gone') return base;
  await initCrypto();
  const ark = await loadArkFromDevice(userId);
  if (!ark) return base;
  try {
    const labelKey = deriveKey(ark, 'device-labels');
    // This phone can't remove itself while approving, so it isn't offered.
    const me = deviceRecordForUser(userId)?.deviceId;
    base.slots.devices = (r.slots?.devices ?? []).filter((d) => d.id !== me).map((d) => ({ id: d.id, label: d.label, addedAt: d.added_at, status: d.status, name: openLabel(labelKey, userId, d.label) }));
    if (r.sealedInfo && r.identitySecrets) {
      const id = openIdentitySecrets(userId, ark, r.identitySecrets);
      try {
        const info = JSON.parse(fromUtf8(openSealed(id.hybrid, fromBase64Url(r.sealedInfo), ctx('candy-match.hello', requestId))));
        base.name = typeof info.name === 'string' ? info.name.slice(0, 80) : null;
      } catch {
        base.name = null; // couldn't open: never show server-made text
      } finally {
        wipeGens(id.all); // every generation (3e-e)
      }
    }
    // Candies only once the device revealed AND its reveal matches its earlier commit
    // AND the phone nonce is the one THIS phone sent.
    const mine = myNonces.get(requestId);
    if (r.status === 'matching' && r.devicePub && r.deviceNonce && r.commit && mine && r.phoneNonce === mine) {
      const pub = fromBase64Url(r.devicePub);
      const nonce = fromBase64Url(r.deviceNonce);
      if ((await candyCommit(pub, nonce)) === r.commit) base.candies = await candiesFor(pub, nonce, fromBase64Url(mine));
    }
  } finally {
    wipe(ark);
  }
  return base;
}

export function openLabel(labelKey: Uint8Array, userId: string, label: string | null): string | null {
  if (!label) return null;
  try {
    return fromUtf8(openData(labelKey, fromBase64Url(label), ctx('device.label', userId)));
  } catch {
    return null;
  }
}

export function sealLabel(ark: Uint8Array, userId: string, name: string): string {
  const key = deriveKey(ark, 'device-labels');
  try {
    return toBase64Url(sealData(key, name.slice(0, 80), ctx('device.label', userId)));
  } finally {
    wipe(key);
  }
}

/** "Check candies": this phone sends its nonce; the device then reveals. */
export async function startMatching(accessToken: string, requestId: string) {
  await initCrypto();
  const nonce = toBase64Url(randomBytes(NONCE_BYTES));
  myNonces.set(requestId, nonce);
  const r = await call<{ status: string; already?: boolean }>('pending-nonce', { requestId, phoneNonce: nonce }, accessToken);
  if (r.already || r.status !== 'matching') {
    myNonces.delete(requestId);
    throw new Error('other_phone');
  }
}

/** Candies matched: fingerprint, then the master key goes sealed to the new device. */
export async function approveRequest(accessToken: string, userId: string, req: DeviceRequest, removeDeviceId?: string, pinKey?: string) {
  if (!req.candies || !req.devicePub || !req.commit) throw new Error('not ready');
  const mine = myNonces.get(req.requestId);
  if (!mine) throw new Error('not ready');
  const rec = deviceRecordForUser(userId);
  if (!rec) throw new Error('This phone isn’t registered for this account.');
  await initCrypto();
  const ark = await loadArkFromDevice(userId);
  if (!ark) throw new Error('This phone doesn’t have your account key.');
  try {
    const sealedArk = sealTo(decodeHybridPublicKey(fromBase64Url(req.devicePub)), ark, ctx('ark.device-transfer', userId, req.requestId));
    const label = req.name ? sealLabel(ark, userId, req.name) : undefined;
    const msg = await approvalMessage(req.requestId, req.commit, mine, await sha256(sealedArk), removeDeviceId ?? '');
    const signature = await biometricSign(rec.alias, msg, {
      title: 'Approve sign-in',
      subtitle: req.name ? `Let “${req.name}” into your account` : 'Let the new device into your account',
    });
    await call('pending-approve', {
      requestId: req.requestId,
      deviceId: rec.deviceId,
      signature: toBase64Url(signature),
      sealedArk: toBase64Url(sealedArk),
      deviceLabel: label,
      removeDeviceId,
      pinKey,
    }, accessToken);
    myNonces.delete(req.requestId);
  } finally {
    wipe(ark);
  }
}

export async function denyRequest(accessToken: string, requestId: string) {
  myNonces.delete(requestId);
  await call('pending-deny', { requestId }, accessToken);
}
