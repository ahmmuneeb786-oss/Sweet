// Important account actions (encryption Phase 2, step 2e-2):
//  - shared phone PIN (asked only for important actions, typed on the approving phone)
//  - make a new Candy Key
//  - change password (current password + Candy Key, or approval from another device)
// Each one is signed by a phone's fingerprint where the owner's rules say so.
import {
  ctx,
  decodeArgon2Params,
  encodeArgon2Params,
  fromBase64Url,
  initCrypto,
  newArgon2Params,
  sealData,
  toBase64Url,
  wipe,
} from '../crypto';
import { stretchSecretAsync } from '../crypto/argon2';
import { actionMessage, sha256 } from '../../../supabase/functions/sweet-id/logic';
import { call, newPasswordKeys, passwordKeys } from './client';
import { candyKeys } from './candyKey';
import { loadArkFromDevice } from './accountKeys';
import { sealLabel } from './candyMatch';
import { deviceRecordForUser } from './device';
import { biometricSign } from '../native/biometric';

// ---- PIN ------------------------------------------------------------------------

export interface PinStatus {
  hasPin: boolean;
  params: string | null;
  lockedUntil: string | null;
}

export async function getPinStatus(accessToken: string): Promise<PinStatus> {
  return call('pin-status', {}, accessToken);
}

/** PIN -> PIN key (Argon2 in the background worker). The PIN itself never leaves the phone. */
export async function pinKeyFor(pin: string, paramsB64: string): Promise<string> {
  await initCrypto();
  const key = await stretchSecretAsync(pin, decodeArgon2Params(fromBase64Url(paramsB64)), 32);
  try {
    return toBase64Url(key);
  } finally {
    wipe(key);
  }
}

/** A fresh one-time challenge signed by THIS phone's fingerprint for one action. */
export async function signAction(accessToken: string, userId: string, purpose: string, detail: Uint8Array, prompt: { title: string; subtitle: string }) {
  const rec = deviceRecordForUser(userId);
  if (!rec?.alias) throw new Error('Use your phone (the one with your fingerprint) for this.');
  const ch = await call<{ challengeId: string; challenge: string }>('device-challenge', {}, accessToken);
  const msg = await actionMessage(purpose, fromBase64Url(ch.challenge), detail);
  const signature = await biometricSign(rec.alias, msg, prompt);
  return { challengeId: ch.challengeId, approverDeviceId: rec.deviceId, signature: toBase64Url(signature) };
}

/** Turn on or change the PIN. `oldPinKey` is needed when a PIN already exists. */
export async function setPin(accessToken: string, userId: string, newPin: string, oldPinKey?: string) {
  await initCrypto();
  const params = newArgon2Params('standard');
  const paramsB64 = toBase64Url(encodeArgon2Params(params));
  const newPinKey = await pinKeyFor(newPin, paramsB64);
  const signed = await signAction(accessToken, userId, 'pin-set', new TextEncoder().encode(newPinKey), {
    title: 'Shared phone protection',
    subtitle: 'Confirm with your fingerprint',
  });
  return call<{ hasPin: boolean }>('pin-set', { ...signed, newPinParams: paramsB64, newPinKey, pinKey: oldPinKey }, accessToken);
}

export async function removePin(accessToken: string, userId: string, pinKey: string) {
  const signed = await signAction(accessToken, userId, 'pin-set', new TextEncoder().encode('remove'), {
    title: 'Turn off shared phone protection',
    subtitle: 'Confirm with your fingerprint',
  });
  return call<{ hasPin: boolean }>('pin-set', { ...signed, remove: true, pinKey }, accessToken);
}

// ---- New Candy Key ---------------------------------------------------------------

/** Locks the account's master key with NEW words. The old words stop working. */
export async function replaceCandyKey(accessToken: string, userId: string, words: string[], pinKey?: string, attestPass?: string) {
  await initCrypto();
  const ark = await loadArkFromDevice(userId);
  if (!ark) throw new Error('This phone doesn’t have your account key.');
  const params = newArgon2Params('standard');
  const ck = await candyKeys(words, params);
  try {
    const lock = sealData(ck.lockKey, ark, ctx('ark.candy-lock', userId));
    const signed = await signAction(accessToken, userId, 'candy-key', await sha256(lock), {
      title: 'Make a new Candy Key',
      subtitle: 'Your old words will stop working',
    });
    return await call<{ replaced: boolean }>('candy-key-replace', {
      ...signed,
      pinKey,
      attestPass, // 3e-d-2: this phone passed the chip check a moment ago
      candyKeyParams: toBase64Url(encodeArgon2Params(params)),
      candyKeyLock: toBase64Url(lock),
      candyKeyVerifier: toBase64Url(ck.loginKey),
    }, accessToken);
  } finally {
    wipe(ark, ck.lockKey, ck.loginKey);
  }
}

// ---- Change password ----------------------------------------------------------------

export async function passwordInfo(accessToken: string) {
  return call<{ passwordParams: string; candyParams: string | null; phones: number }>('password-info', {}, accessToken);
}

async function currentLoginKey(current: string, passwordParams: string) {
  const k = await passwordKeys(current, decodeArgon2Params(fromBase64Url(passwordParams)));
  wipe(k.lockKey);
  return k.loginKey;
}

/** Current password + Candy Key -> new password, right away. */
export async function changePasswordWithCandyKey(accessToken: string, o: { current: string; words: string[]; next: string }) {
  const info = await passwordInfo(accessToken);
  if (!info.candyParams) throw new Error('This account has no Candy Key yet.');
  const cur = await currentLoginKey(o.current, info.passwordParams);
  const ck = await candyKeys(o.words, decodeArgon2Params(fromBase64Url(info.candyParams)));
  const nk = await newPasswordKeys(o.next);
  try {
    return await call<{ changed: boolean }>('password-change', {
      currentLoginKey: toBase64Url(cur),
      candyKey: toBase64Url(ck.loginKey),
      newLoginKey: toBase64Url(nk.loginKey),
      newPasswordParams: toBase64Url(nk.params),
    }, accessToken);
  } finally {
    wipe(cur, ck.lockKey, ck.loginKey, nk.loginKey);
  }
}

/** Current password, then a request your other device approves in the Sweet chat. */
export async function requestPasswordChange(accessToken: string, userId: string, o: { current: string; next: string; deviceName: string }) {
  const info = await passwordInfo(accessToken);
  const cur = await currentLoginKey(o.current, info.passwordParams);
  const nk = await newPasswordKeys(o.next);
  const ark = await loadArkFromDevice(userId);
  try {
    return await call<{ approvalId: string; expiresAt: string }>('password-change-request', {
      currentLoginKey: toBase64Url(cur),
      newLoginKey: toBase64Url(nk.loginKey),
      newPasswordParams: toBase64Url(nk.params),
      label: ark ? sealLabel(ark, userId, o.deviceName) : undefined,
    }, accessToken);
  } finally {
    wipe(cur, nk.loginKey);
    if (ark) wipe(ark);
  }
}

export interface ApprovalInfo {
  status: 'asking' | 'approved' | 'denied' | 'expired' | 'gone';
  purpose?: 'password_change';
  label?: string | null;
  createdAt?: string;
  expiresAt?: string;
  isRequester?: boolean;
}

export async function getApproval(accessToken: string, approvalId: string): Promise<ApprovalInfo> {
  return call('approval-get', { approvalId }, accessToken);
}

/** Approve (fingerprint + PIN if on) or deny a password change from another device. */
export async function decideApproval(accessToken: string, userId: string, approvalId: string, approve: boolean, pinKey?: string) {
  if (!approve) return call<{ status: string }>('approval-decide', { approvalId, approve: false }, accessToken);
  const signed = await signAction(accessToken, userId, 'approve-password', new TextEncoder().encode(approvalId), {
    title: 'Approve password change',
    subtitle: 'Confirm with your fingerprint',
  });
  return call<{ status: string }>('approval-decide', { approvalId, approve: true, pinKey, ...signed }, accessToken);
}
