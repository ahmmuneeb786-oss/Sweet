// Log out (Sweet ID): keep this phone registered (quick return: password +
// fingerprint) or remove it (frees the slot; e.g. selling the phone).
// Computers have no fingerprint, so logging out always removes them.
import { useState } from 'react';
import { LogOut, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { forgetThisDevice, markLoggedOut } from '../../lib/sweetId/client';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { wipeThisDevice } from '../../lib/sweetId/localWipe';
import { biometricSupported } from '../../lib/native/biometric';

export function LogoutSheet({ userId, onCancel, signOut }: { userId: string; onCancel: () => void; signOut: () => Promise<void> }) {
  const [busy, setBusy] = useState<'keep' | 'remove' | null>(null);
  const [note, setNote] = useState('');
  const rec = deviceRecordForUser(userId);
  const isPhone = biometricSupported() && !!rec?.alias;

  async function token() {
    return (await supabase.auth.getSession()).data.session?.access_token ?? '';
  }

  async function keep() {
    setBusy('keep');
    try {
      if (rec) await markLoggedOut(await token(), rec.deviceId);
    } catch {
      /* offline: the server still treats it as registered, which is what "keep" means */
    }
    await signOut();
  }

  async function remove() {
    setBusy('remove');
    let serverOk = true;
    let reason = '';
    try {
      const r = await forgetThisDevice(await token(), rec?.deviceId ?? '');
      serverOk = r.removed;
      reason = r.reason ?? '';
    } catch (e) {
      serverOk = false;
      reason = (e as { code?: string })?.code ?? 'network';
    }
    await wipeThisDevice(userId);
    if (!serverOk) {
      console.warn('[Sweet ID] device not removed on logout:', reason);
      setNote(`Logged out, but the server still lists this device (${reason}). Remove it under Settings → Devices on your phone.`);
      await new Promise((r) => setTimeout(r, 4000));
    }
    await signOut();
  }

  const opt = 'w-full p-4 flex items-start gap-3 rounded-2xl border border-th-border bg-th-card text-left disabled:opacity-50';
  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/30 p-4">
      <div className="w-full max-w-sm rounded-3xl bg-th-panel text-th-ink border border-th-border shadow-2xl p-5 space-y-3">
        <h3 className="font-bold text-lg px-1">Log out</h3>
        {isPhone ? (
          <>
            <button className={opt} disabled={!!busy} onClick={keep}>
              <LogOut className="w-5 h-5 mt-0.5 text-th-link" />
              <span>
                <span className="block font-semibold">{busy === 'keep' ? <><span className="inline-block w-4 h-4 mr-2 align-[-2px] border-2 border-current border-t-transparent rounded-full animate-spin" />Logging out…</> : 'Log out'}</span>
                <span className="block text-xs text-th-ink-soft">This phone stays yours: come back with your password + fingerprint. It still uses 1 of your 2 phone slots.</span>
              </span>
            </button>
            <button className={opt} disabled={!!busy} onClick={remove}>
              <Trash2 className="w-5 h-5 mt-0.5 text-th-danger" />
              <span>
                <span className="block font-semibold text-th-danger">{busy === 'remove' ? <><span className="inline-block w-4 h-4 mr-2 align-[-2px] border-2 border-current border-t-transparent rounded-full animate-spin" />Removing…</> : 'Log out and remove this phone'}</span>
                <span className="block text-xs text-th-ink-soft">Frees the slot and deletes this phone’s Sweet keys. Use it when selling or giving the phone away.</span>
              </span>
            </button>
          </>
        ) : (
          <button className={opt} disabled={!!busy} onClick={remove}>
            <LogOut className="w-5 h-5 mt-0.5 text-th-link" />
            <span>
              <span className="block font-semibold">{busy ? <><span className="inline-block w-4 h-4 mr-2 align-[-2px] border-2 border-current border-t-transparent rounded-full animate-spin" />Logging out…</> : 'Log out'}</span>
              <span className="block text-xs text-th-ink-soft">This device is removed from your account. To come back, approve it again from your phone.</span>
            </span>
          </button>
        )}
        {note && <p className="text-xs text-th-ink-soft px-1">{note}</p>}
        <button className="w-full text-sm text-th-ink-soft py-2" disabled={!!busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
