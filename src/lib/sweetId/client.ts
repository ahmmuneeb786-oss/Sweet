// App side of Sweet ID (encryption Phase 2). Talks to the sweet-id edge
// function (supabase/functions/sweet-id). The password never leaves the
// phone: Argon2id turns it into a login key (sent) and a lock key (kept).
import { supabase } from '../supabase';
import { isNativeApp } from '../platform';
import { decodeArgon2Params, deriveKey, encodeArgon2Params, fromBase64Url, initCrypto, newArgon2Params, toBase64Url, wipe, type Argon2Profile } from '../crypto';
import type { Argon2Params } from '../crypto';
import { stretchSecretAsync } from '../crypto/argon2';
import { normalizeUsername } from '../../../supabase/functions/sweet-id/logic';

export { normalizeUsername };

/** 'app' = the native phone app, 'web' = any browser (also the desktop app).
 * Sent at sign-up/login so an unactivated account gets 1 web + 1 app session. */
export const sessionPlatformHere = (): 'web' | 'app' => (isNativeApp() ? 'app' : 'web');

export interface SweetSession {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at?: number;
  token_type: string;
}

export class SweetIdError extends Error {
  readonly code: string;
  /** extra details the server sent with the error (e.g. triesLeft for a wrong PIN) */
  readonly data: Record<string, unknown>;
  constructor(code: string, data: Record<string, unknown> = {}) {
    super(code);
    this.name = 'SweetIdError';
    this.code = code;
    this.data = data;
  }
}

/** Calls one sweet-id action. Errors come back as SweetIdError(code). */
export async function call<T>(action: string, body: Record<string, unknown> = {}, accessToken?: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('sweet-id', {
    body: { action, ...body },
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
  });
  if (error) {
    let code = 'network';
    let extra: Record<string, unknown> = {};
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx ? await ctx.json() : null;
      if (j?.error) code = String(j.error);
      if (j && typeof j === 'object') extra = j;
    } catch {
      /* not JSON */
    }
    throw new SweetIdError(code, extra);
  }
  return data as T;
}

/** Password -> { loginKey (sent to the server), lockKey (never leaves the device) }. */
export async function passwordKeys(password: string, params: Argon2Params) {
  await initCrypto();
  const master = await stretchSecretAsync(password, params, 32);
  try {
    return { loginKey: deriveKey(master, 'login-key'), lockKey: deriveKey(master, 'lock-key') };
  } finally {
    wipe(master);
  }
}

export async function checkUsername(username: string): Promise<{ available: boolean; reason?: string }> {
  return call('check-username', { username });
}

/** Creates the account. Returns its first session (not yet activated). */
export async function signUp(o: { username: string; displayName: string; password: string; profile?: Argon2Profile }) {
  await initCrypto();
  const params = newArgon2Params(o.profile ?? 'standard');
  const { loginKey, lockKey } = await passwordKeys(o.password, params);
  try {
    const r = await call<{ session: SweetSession }>('signup', {
      username: o.username,
      displayName: o.displayName,
      loginKey: toBase64Url(loginKey),
      passwordParams: toBase64Url(encodeArgon2Params(params)),
      platform: sessionPlatformHere(),
    });
    return { session: r.session, lockKey };
  } finally {
    wipe(loginKey);
  }
}

export interface PendingStart {
  pendingId: string;
  pendingSecret: string;
  identityHybridPub: string;
  expiresAt: string;
}

export type LoginResult =
  | { status: 'ok'; session: SweetSession; activated: boolean; hasPhone: boolean; lockKey: Uint8Array }
  | { status: 'needs_device'; pending: PendingStart | null; reason?: 'not_activated' | 'no_devices' }
  | { status: 'needs_candy_key'; candyParams: string }
  | { status: 'invalid' | 'locked' | 'invalid_candy_key' };

/**
 * Logs in. `device` = this phone's registered chip key, if it has one: the
 * server then requires its fingerprint signature over a fresh challenge.
 */
export async function logIn(o: {
  username: string;
  password: string;
  device?: { id: string; sign: (challenge: Uint8Array) => Promise<Uint8Array> };
  deviceKind?: 'phone' | 'computer';
  /** Candy Key mode: the 12 words + the settings the server sent with "needs_candy_key". */
  candy?: { words: string[]; params: string };
}): Promise<LoginResult> {
  const start = await call<{ params: string; challengeId: string; challenge: string }>('login-start', { username: o.username });
  const { loginKey, lockKey } = await passwordKeys(o.password, decodeArgon2Params(fromBase64Url(start.params)));
  try {
    let signature: string | undefined;
    if (o.device) signature = toBase64Url(await o.device.sign(fromBase64Url(start.challenge)));
    let candyKey: string | undefined;
    if (o.candy) {
      const { candyKeys } = await import('./candyKey');
      const ck = await candyKeys(o.candy.words, decodeArgon2Params(fromBase64Url(o.candy.params)));
      candyKey = toBase64Url(ck.loginKey);
      wipe(ck.lockKey, ck.loginKey);
    }
    const r = await call<{ status: string; session?: SweetSession; activated?: boolean; hasPhone?: boolean; reason?: string; candyParams?: string } & Partial<PendingStart>>('login-finish', {
      username: o.username,
      loginKey: toBase64Url(loginKey),
      challengeId: start.challengeId,
      deviceId: o.device?.id,
      signature,
      deviceKind: o.deviceKind,
      candyKey,
      platform: sessionPlatformHere(),
    });
    if (r.status === 'needs_candy_key' && typeof r.candyParams === 'string') {
      wipe(lockKey);
      return { status: 'needs_candy_key', candyParams: r.candyParams };
    }
    if (r.status === 'needs_device') {
      wipe(lockKey);
      const pending = r.pendingId && r.pendingSecret && r.identityHybridPub && r.expiresAt
        ? { pendingId: r.pendingId, pendingSecret: r.pendingSecret, identityHybridPub: r.identityHybridPub, expiresAt: r.expiresAt }
        : null;
      const reason = r.reason === 'not_activated' || r.reason === 'no_devices' ? r.reason : undefined;
      return { status: 'needs_device', pending, reason };
    }
    if (r.status === 'ok' && r.session) {
      return { status: 'ok', session: r.session, activated: !!r.activated, hasPhone: !!r.hasPhone, lockKey };
    }
    wipe(lockKey);
    return { status: r.status === 'locked' ? 'locked' : r.status === 'invalid_candy_key' ? 'invalid_candy_key' : 'invalid' };
  } finally {
    wipe(loginKey);
  }
}

/** Registers this phone's chip key (signed in). `sign` must show the fingerprint prompt. */
export async function registerPhone(accessToken: string, publicKey: Uint8Array, sign: (challenge: Uint8Array) => Promise<Uint8Array>, existingDeviceId?: string) {
  const ch = await call<{ challengeId: string; challenge: string }>('device-challenge', {}, accessToken);
  const signature = await sign(fromBase64Url(ch.challenge));
  const r = await call<{ deviceId: string }>('register-phone', {
    challengeId: ch.challengeId,
    publicKey: toBase64Url(publicKey),
    signature: toBase64Url(signature),
    deviceId: existingDeviceId,
  }, accessToken);
  return r.deviceId;
}

export interface SweetStatus {
  sweetId: boolean;
  activated?: boolean;
  hasPhone?: boolean;
  mode?: 'biometric' | 'candy_key' | 'screen_lock';
  daysLeft?: number | null;
  /** this device's row: 'removed' = removed from another device -> wipe local data */
  deviceStatus?: 'active' | 'logged_out' | 'removed' | null;
  /** the device row tied to THIS session (the truth about "which device am I") */
  sessionDeviceId?: string | null;
}

export async function getStatus(accessToken: string, deviceId?: string): Promise<SweetStatus> {
  return call('status', { deviceId }, accessToken);
}

export async function activateAccount(
  accessToken: string,
  mode: 'biometric' | 'candy_key' | 'screen_lock',
  payload: import('./accountKeys').ActivationPayload,
) {
  return call<{ activated: true }>('activate', { mode, ...payload }, accessToken);
}

// ---- Devices ----------------------------------------------------------------

export interface DeviceRow {
  id: string;
  kind: 'phone' | 'computer';
  status: 'active' | 'logged_out';
  label: string | null;
  addedAt: string;
  hasFingerprint: boolean;
}

export async function listDevices(accessToken: string) {
  return call<{ devices: DeviceRow[]; limits: { phone: number; computer: number } }>('devices-list', {}, accessToken);
}

export async function setDeviceLabel(accessToken: string, deviceId: string, label: string) {
  await call('device-label', { deviceId, label }, accessToken);
}

/** Remove a device: one of YOUR phones signs this exact removal with a fingerprint. */
export async function removeDevice(
  accessToken: string,
  deviceId: string,
  approver: { deviceId: string; sign: (msg: Uint8Array) => Promise<Uint8Array> },
  pinKey?: string,
) {
  const ch = await call<{ challengeId: string; challenge: string }>('device-challenge', {}, accessToken);
  const { removalMessage } = await import('../../../supabase/functions/sweet-id/logic');
  const msg = await removalMessage(fromBase64Url(ch.challenge), deviceId);
  const signature = await approver.sign(msg);
  return call<{ removed: boolean }>('device-remove', {
    challengeId: ch.challengeId,
    deviceId,
    approverDeviceId: approver.deviceId,
    signature: toBase64Url(signature),
    pinKey,
  }, accessToken);
}

export async function markLoggedOut(accessToken: string, deviceId: string) {
  await call('device-logout', { deviceId }, accessToken);
}

/** This device removes itself from the account (no fingerprint needed: it only gives up its own access). */
export async function forgetThisDevice(accessToken: string, deviceId: string) {
  return call<{ removed: boolean; reason?: string }>('device-forget-self', { deviceId }, accessToken);
}

// ---- Candy Key recovery (2e-1) ------------------------------------------------

export type RecoveryStart =
  | { status: 'approval'; pending: PendingStart }
  | { status: 'wait'; recoveryId: string; recoverySecret: string; readyAt: string; candyLockKey: Uint8Array }
  | { status: 'invalid' | 'locked' | 'attest_required' };

/**
 * Starts recovery with the Candy Key (+ the password, unless it was forgotten).
 * lost = "I lost my devices" (24-hour safety wait); otherwise a phone approves.
 */
export async function startRecovery(o: {
  username: string;
  words: string[];
  password?: string;
  lost: boolean;
  deviceKind: 'phone' | 'computer';
  /** 3e-d-2: a phone sends a one-time pass from the chip check (attest.ts) */
  attestPass?: string;
}): Promise<RecoveryStart> {
  await initCrypto();
  const { candyKeys } = await import('./candyKey');
  const pre = await call<{ passwordParams: string; candyParams: string; challengeId: string }>('recover-params', { username: o.username });
  const ck = await candyKeys(o.words, decodeArgon2Params(fromBase64Url(pre.candyParams)));
  let loginKey: Uint8Array | null = null;
  try {
    if (o.password) {
      const pk = await passwordKeys(o.password, decodeArgon2Params(fromBase64Url(pre.passwordParams)));
      loginKey = pk.loginKey;
      wipe(pk.lockKey);
    }
    const r = await call<{ status: string } & Partial<PendingStart> & { recoveryId?: string; recoverySecret?: string; readyAt?: string }>('recover-start', {
      username: o.username,
      challengeId: pre.challengeId,
      candyKey: toBase64Url(ck.loginKey),
      loginKey: loginKey ? toBase64Url(loginKey) : undefined,
      forgot: !o.password,
      lost: o.lost,
      deviceKind: o.deviceKind,
      attestPass: o.attestPass,
    });
    if (r.status === 'approval' && r.pendingId && r.pendingSecret && r.identityHybridPub && r.expiresAt) {
      wipe(ck.lockKey);
      return { status: 'approval', pending: { pendingId: r.pendingId, pendingSecret: r.pendingSecret, identityHybridPub: r.identityHybridPub, expiresAt: r.expiresAt } };
    }
    if (r.status === 'wait' && r.recoveryId && r.recoverySecret && r.readyAt) {
      return { status: 'wait', recoveryId: r.recoveryId, recoverySecret: r.recoverySecret, readyAt: r.readyAt, candyLockKey: ck.lockKey };
    }
    wipe(ck.lockKey);
    return { status: r.status === 'locked' ? 'locked' : r.status === 'attest_required' ? 'attest_required' : 'invalid' };
  } finally {
    wipe(ck.loginKey);
    if (loginKey) wipe(loginKey);
  }
}

/** A brand-new password's keys (Argon2 runs in the background worker). */
export async function newPasswordKeys(password: string) {
  await initCrypto();
  const params = newArgon2Params('standard');
  const { loginKey, lockKey } = await passwordKeys(password, params);
  wipe(lockKey);
  return { loginKey, params: encodeArgon2Params(params) };
}

export async function resetPassword(accessToken: string, pendingId: string, resetToken: string, loginKey: Uint8Array, params: Uint8Array) {
  await call('password-reset', {
    pendingId,
    resetToken,
    newLoginKey: toBase64Url(loginKey),
    newPasswordParams: toBase64Url(params),
  }, accessToken);
}

export async function getRecovery(accessToken: string, recoveryId: string) {
  return call<{ status: 'waiting' | 'cancelled' | 'claimed' | 'expired' | 'gone'; readyAt?: string; createdAt?: string; forgotPassword?: boolean }>('recover-get', { recoveryId }, accessToken);
}

export async function cancelRecovery(accessToken: string, recoveryId: string) {
  await call('recover-cancel', { recoveryId }, accessToken);
}
