// "Reset my keys" (encryption Phase 3, step 3e-e). Plan: PHASE3_PLAN §15.6.
// Owner's answers: 1a new Candy Key, 2a every other device signed out + removed
// (they re-join with Candy Match approved from THIS phone), 3a offered after
// recovery alerts, plus the current password; blocked on a 🔴 phone (3e-d-2).
//
// Order (so nothing can lock this phone out):
//   1. open the current identity (all generations) and make the new keys locally,
//      proving the new ARK opens them
//   2. save the new ARK on this phone as "pending"
//   3. chip check pass, password key, fingerprint over the exact new keys, PIN
//   4. the server switches everything in ONE transaction
//   5. the pending ARK becomes the real one; local caches follow
// If 4 succeeds but 5 never runs (crash), settlePendingArk() finishes it on the
// next open. The new Candy Key (shown and confirmed before step 1) is the second net.
import { decodeArgon2Params, fromBase64Url, initCrypto, toBase64Url, wipe } from '../crypto';
import { concat, sha256 } from '../../../supabase/functions/sweet-id/logic';
import { call, passwordKeys } from './client';
import {
  createResetKeys,
  dropPendingArk,
  holdPendingArk,
  saveArkOnDevice,
  settlePendingArk,
} from './accountKeys';
import { sealLabel, thisDeviceName } from './candyMatch';
import { deviceRecordForUser, updateDeviceIdForUser } from './device';
import { passwordInfo, signAction } from './security';
import { attestPassForAction } from './attest';
import { forgetCachedIdentity, openMyIdentity, rememberResetIdentity, wipeIdentity } from '../e2e/keyring';
import { resetE2eCaches } from '../e2e/messages';
import { acceptPin, keyFingerprint, loadPins, savePins } from '../e2e/pins';
import { supabase } from '../supabase';

export const KEY_RESET_COOLDOWN_MS = 72 * 3600_000;

export interface ResetInfo {
  lastReset: string | null;
  nextAt: string | null;
  generation: number;
}

const infoKey = (userId: string) => `sweet.e2e.resetInfo.${userId}`;

/** Last reset + when the next one is allowed. Offline first: the saved copy. */
export function cachedResetInfo(userId: string): ResetInfo | null {
  try {
    return JSON.parse(localStorage.getItem(infoKey(userId)) ?? 'null');
  } catch {
    return null;
  }
}

export async function resetInfo(accessToken: string, userId: string): Promise<ResetInfo> {
  const r = await call<ResetInfo>('keys-reset-info', {}, accessToken);
  try {
    localStorage.setItem(infoKey(userId), JSON.stringify(r));
  } catch {
    /* fine */
  }
  return r;
}

/** Runs the whole reset. `words` = the NEW Candy Key the user already wrote down
 * and confirmed. Throws SweetIdError with the server's code on refusal
 * (wrong_password, locked, bad_signature, pin_*, reset_cooldown, attest_required,
 * phone_unsafe, not_a_phone). */
export async function resetMyKeys(o: { accessToken: string; userId: string; password: string; words: string[]; pinKey?: string }): Promise<{ deviceId: string; resetAt: string }> {
  await initCrypto();
  const { accessToken, userId } = o;
  const rec = deviceRecordForUser(userId);
  if (!rec?.alias) throw new Error('Use your phone (the one with your fingerprint) for this.');

  // 1. new keys, made and checked locally
  const old = await openMyIdentity(userId);
  let made: Awaited<ReturnType<typeof createResetKeys>>;
  try {
    made = await createResetKeys(userId, old, o.words);
  } finally {
    wipeIdentity(old);
  }
  const { ark, payload } = made;
  let switched = false;
  try {
    // 2. keep the new ARK safe on this phone before anything changes on the server
    await holdPendingArk(userId, ark);

    // 3. the checks the server will ask for
    const attestPass = await attestPassForAction();
    const info = await passwordInfo(accessToken);
    const pk = await passwordKeys(o.password, decodeArgon2Params(fromBase64Url(info.passwordParams)));
    wipe(pk.lockKey);
    const currentLoginKey = toBase64Url(pk.loginKey);
    wipe(pk.loginKey);
    const detail = await sha256(concat(
      fromBase64Url(payload.identitySignPub),
      fromBase64Url(payload.identityHybridPub),
      await sha256(fromBase64Url(payload.identitySecrets)),
      await sha256(fromBase64Url(payload.candyKeyLock)),
      fromBase64Url(payload.vouch),
    ));
    const signed = await signAction(accessToken, userId, 'keys-reset', detail, {
      title: 'Reset my keys',
      subtitle: 'Your other devices will be signed out',
    });

    // 4. the server switches (all or nothing)
    const r = await call<{ deviceId: string; resetAt: string }>('keys-reset', {
      ...payload,
      ...signed,
      attestPass,
      currentLoginKey,
      pinKey: o.pinKey,
      deviceLabel: sealLabel(ark, userId, thisDeviceName()),
    }, accessToken);
    switched = true;

    // 5. this phone follows
    await saveArkOnDevice(userId, ark);
    await dropPendingArk(userId);
    updateDeviceIdForUser(userId, r.deviceId);
    rememberResetIdentity(userId, payload.identitySecrets);
    try {
      localStorage.setItem(`sweet.e2e.resetAt.${userId}`, String(Date.parse(r.resetAt)));
      localStorage.setItem(infoKey(userId), JSON.stringify({
        lastReset: r.resetAt,
        nextAt: new Date(Date.parse(r.resetAt) + KEY_RESET_COOLDOWN_MS).toISOString(),
        generation: made.generation,
      } satisfies ResetInfo));
    } catch {
      /* the server still knows */
    }
    // My own new keys are the ones to pin (no "your keys changed" warning about myself).
    savePins(userId, acceptPin(loadPins(userId), userId, keyFingerprint(fromBase64Url(payload.identitySignPub), fromBase64Url(payload.identityHybridPub))));
    resetE2eCaches();
    return r;
  } finally {
    if (!switched) await dropPendingArk(userId).catch(() => {});
    wipe(ark);
  }
}

/** On every app open (signed in): finishes a reset that was cut short between
 * the server switching and this phone saving the new ARK. */
export async function finishInterruptedReset(userId: string): Promise<void> {
  try {
    const { data, error } = await supabase.rpc('e2e_my_identity');
    if (error || typeof data !== 'string') return;
    if (await settlePendingArk(userId, data)) {
      forgetCachedIdentity(userId);
      resetE2eCaches();
    }
  } catch {
    /* offline: next open */
  }
}

