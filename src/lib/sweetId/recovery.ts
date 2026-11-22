// "I lost my devices": Candy Key recovery with a 24-hour safety wait
// (encryption Phase 2, step 2e-1). The recovering device keeps everything it
// needs locally (encrypted) so the wait survives closing the app.
import { ctx, fromBase64Url, initCrypto, openData, wipe } from '../crypto';
import { call, type SweetSession } from './client';
import { saveArkOnDevice } from './accountKeys';
import { forgetSecret, loadSecret, storeSecret } from './secureStore';
import { thisDeviceKind, NEW_PASSWORD_SECRET } from './candyMatch';

const STATE_KEY = 'sweet_id_recovery_v1';
const CANDY_LOCK_SECRET = 'recovery-candy';

export interface RecoveryState {
  v: 1;
  username: string;
  recoveryId: string;
  secret: string;
  readyAt: string;
  forgotPassword: boolean;
}

export function savedRecovery(): RecoveryState | null {
  try {
    const r = JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null');
    return r && r.v === 1 ? r : null;
  } catch {
    return null;
  }
}

export async function holdRecovery(state: RecoveryState, candyLockKey: Uint8Array) {
  await storeSecret(CANDY_LOCK_SECRET, candyLockKey);
  localStorage.setItem(STATE_KEY, JSON.stringify(state));
}

/** "Stop recovery": cancel it on the server too, then forget it here. */
export async function abortRecovery(r: RecoveryState) {
  try {
    await call('recover-abort', { recoveryId: r.recoveryId, secret: r.secret });
  } catch {
    /* offline: it still expires */
  }
  await clearRecovery();
}

export async function clearRecovery() {
  localStorage.removeItem(STATE_KEY);
  await forgetSecret(CANDY_LOCK_SECRET);
  await forgetSecret(NEW_PASSWORD_SECRET);
}

export type RecoveryProgress =
  | { status: 'waiting'; readyAt: string }
  | { status: 'cancelled' | 'expired' | 'gone' }
  | { status: 'done'; session: SweetSession; userId: string; deviceId: string; kind: 'phone' | 'computer' };

/** One step: check the wait; once it's over, finish the recovery. */
export async function stepRecovery(r: RecoveryState): Promise<RecoveryProgress> {
  const auth = { recoveryId: r.recoveryId, secret: r.secret };
  const poll = await call<{ status: string; readyAt?: string }>('recover-poll', auth);
  if (poll.status === 'cancelled' || poll.status === 'expired' || poll.status === 'gone' || poll.status === 'claimed') {
    return { status: poll.status === 'claimed' ? 'gone' : poll.status };
  }
  const readyAt = poll.readyAt ?? r.readyAt;
  if (new Date(readyAt) > new Date()) return { status: 'waiting', readyAt };

  let newPassword: { newLoginKey?: string; newPasswordParams?: string } = {};
  let held: Uint8Array | null = null;
  if (r.forgotPassword) {
    held = await loadSecret(NEW_PASSWORD_SECRET);
    if (!held || held.length !== 57) throw new Error('This device lost the new password. Start recovery again.');
    const { toBase64Url } = await import('../crypto');
    newPassword = { newLoginKey: toBase64Url(held.slice(0, 32)), newPasswordParams: toBase64Url(held.slice(32)) };
  }
  try {
    const c = await call<{ status: string; session?: SweetSession; candyKeyLock?: string; userId?: string; deviceId?: string; readyAt?: string }>(
      'recover-claim',
      { ...auth, ...newPassword },
    );
    if (c.status === 'waiting') return { status: 'waiting', readyAt: c.readyAt ?? readyAt };
    if (c.status !== 'claimed' || !c.session || !c.candyKeyLock || !c.userId || !c.deviceId) {
      return { status: c.status === 'cancelled' ? 'cancelled' : c.status === 'expired' ? 'expired' : 'gone' };
    }
    // Open the account's master key with the Candy Key's lock key.
    const lockKey = await loadSecret(CANDY_LOCK_SECRET);
    if (!lockKey) throw new Error('This device lost its recovery key. Start recovery again.');
    await initCrypto();
    const ark = openData(lockKey, fromBase64Url(c.candyKeyLock), ctx('ark.candy-lock', c.userId));
    try {
      await saveArkOnDevice(c.userId, ark);
    } finally {
      wipe(ark, lockKey);
    }
    await clearRecovery();
    return { status: 'done', session: c.session, userId: c.userId, deviceId: c.deviceId, kind: thisDeviceKind() };
  } finally {
    if (held) wipe(held);
  }
}
