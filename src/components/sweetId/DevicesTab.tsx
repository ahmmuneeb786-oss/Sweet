// Settings → Devices (Sweet ID): your phones and computers (max 2 + 2).
// Names are encrypted; this device decrypts them with the account key.
import { useCallback, useEffect, useState } from 'react';
import { pinErrorText, usePinPrompt } from './PinPrompt';
import { Laptop, Smartphone, Trash2, Fingerprint } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { biometricErrorCode, biometricSign, biometricSupported } from '../../lib/native/biometric';
import { listDevices, removeDevice, setDeviceLabel, SweetIdError, type DeviceRow } from '../../lib/sweetId/client';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { loadArkFromDevice } from '../../lib/sweetId/accountKeys';
import { openLabel, sealLabel, thisDeviceName } from '../../lib/sweetId/candyMatch';
import { wipeThisDevice } from '../../lib/sweetId/localWipe';
import { deriveKey, initCrypto, wipe } from '../../lib/crypto';

interface Row extends DeviceRow {
  name: string | null;
}

async function token() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new SweetIdError('unauthorized');
  return data.session.access_token;
}

export function DevicesTab() {
  const { user, signOut } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [limits, setLimits] = useState({ phone: 2, computer: 2 });
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const pin = usePinPrompt();

  const me = user ? deviceRecordForUser(user.id) : null;
  const canRemove = biometricSupported() && !!me?.alias;

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const t = await token();
      const r = await listDevices(t);
      await initCrypto();
      const ark = await loadArkFromDevice(user.id);
      const labelKey = ark ? deriveKey(ark, 'device-labels') : null;
      // This device has no name yet (e.g. activated before names existed): name it now.
      const mine = r.devices.find((d) => d.id === me?.deviceId);
      if (ark && mine && !mine.label) {
        const label = sealLabel(ark, user.id, thisDeviceName());
        await setDeviceLabel(t, mine.id, label);
        mine.label = label;
      }
      setRows(r.devices.map((d) => ({ ...d, name: labelKey ? openLabel(labelKey, user.id, d.label) : null })));
      setLimits(r.limits);
      if (labelKey) wipe(labelKey);
      if (ark) wipe(ark);
    } catch {
      setError('Couldn’t load your devices. Check your connection.');
    }
  }, [user, me?.deviceId]);

  // Loads once each time the tab opens (no background polling: too heavy).
  useEffect(() => {
    load();
  }, [load]);

  if (!user) return null;

  async function doRemove(row: Row) {
    if (!me?.alias || !user) return;
    setBusy(true);
    setError('');
    try {
      const t = await token();
      const pinKey = await pin.ask(t);
      await removeDevice(t, row.id, {
        deviceId: me.deviceId,
        sign: (msg) => biometricSign(me.alias, msg, { title: 'Remove device', subtitle: row.name ? `Remove “${row.name}”` : 'Remove this device' }),
      }, pinKey);
      setConfirm(null);
      if (row.id === me.deviceId) {
        await wipeThisDevice(user.id);
        await signOut();
        return;
      }
      await load();
    } catch (e) {
      const bio = biometricErrorCode(e);
      setError(pinErrorText(e) ?? (bio === 'CANCELLED' ? 'Cancelled. Nothing was removed.' : 'Couldn’t remove it. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  const group = (kind: 'phone' | 'computer') => {
    const list = (rows ?? []).filter((r) => r.kind === kind);
    const Icon = kind === 'phone' ? Smartphone : Laptop;
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-bold text-th-ink-soft">
          {kind === 'phone' ? 'Phones' : 'Computers'} · {list.length} of {limits[kind]}
        </h3>
        {list.length === 0 && <p className="text-sm text-th-ink-faint">None yet.</p>}
        {list.map((r) => (
          <div key={r.id} className="flex items-center gap-3 p-3 rounded-2xl bg-th-card border border-th-border">
            <div className="p-2 rounded-xl bg-th-secondary"><Icon className="w-5 h-5 text-th-primary" /></div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-sm truncate">
                {r.name ?? `${kind === 'phone' ? 'Phone' : 'Computer'}`}
                {r.id === me?.deviceId && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-th-primary/15 text-th-link font-bold">This device</span>}
              </p>
              <p className="text-xs text-th-ink-faint flex items-center gap-1">
                {r.status === 'active' ? 'Active' : 'Logged out'} · added {new Date(r.addedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                {r.hasFingerprint && <Fingerprint className="w-3 h-3" aria-label="Fingerprint" />}
              </p>
            </div>
            {canRemove && (
              <button onClick={() => setConfirm(r)} className="p-2 rounded-xl text-th-danger hover:bg-th-card-hover" aria-label="Remove device">
                <Trash2 className="w-5 h-5" />
              </button>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <p className="text-sm text-th-ink-soft">
        Every device that can open your account. Removing one signs it out. New devices join only when you approve them from your phone.
      </p>
      {!canRemove && <p className="text-xs text-th-ink-faint">To remove a device, use your phone (it confirms with your fingerprint).</p>}
      {rows === null && !error && <p className="text-sm text-th-ink-faint">Loading…</p>}
      {rows && group('phone')}
      {rows && group('computer')}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {pin.element}

      {confirm && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-th-card text-th-ink border border-th-border shadow-2xl p-6 space-y-4">
            <h3 className="font-bold">Remove {confirm.name ?? 'this device'}?</h3>
            <p className="text-sm text-th-ink-soft">
              {confirm.id === me?.deviceId
                ? 'This phone will be signed out and its Sweet keys deleted. To use it again, it needs approval from another device or your Candy Key.'
                : 'It will be signed out. To come back, it needs your approval again.'}
              {confirm.kind === 'phone' && rows && rows.filter((r) => r.kind === 'phone').length === 1 &&
                ' This is your only phone: after removing it, new sign-ins need your Candy Key.'}
            </p>
            <button disabled={busy} onClick={() => doRemove(confirm)} className="w-full py-3 rounded-xl font-medium bg-th-danger text-white disabled:opacity-50">
              {busy ? 'Confirm with fingerprint…' : 'Remove'}
            </button>
            <button disabled={busy} onClick={() => setConfirm(null)} className="w-full text-sm text-th-ink-soft">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
