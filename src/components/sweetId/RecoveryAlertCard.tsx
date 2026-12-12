// "Someone is recovering your account with your Candy Key" (official Sweet
// chat). Shown on every device of the account during the 24-hour wait, with
// a one-tap cancel: the way a thief holding the Candy Key gets stopped.
import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck, ShieldX, Clock } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { cancelRecovery, getRecovery } from '../../lib/sweetId/client';
import { biometricSupported } from '../../lib/native/biometric';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { useAuth } from '../../contexts/AuthContext';
import { ResetKeysFlow } from './ResetKeysFlow';

type Info = Awaited<ReturnType<typeof getRecovery>>;

async function token() {
  return (await supabase.auth.getSession()).data.session?.access_token ?? '';
}

export function RecoveryAlertCard({ recoveryId }: { recoveryId: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [resetting, setResetting] = useState(false);
  const { user } = useAuth();
  const onPhone = !!user && biometricSupported() && !!deviceRecordForUser(user.id)?.alias;

  // Owner 3a: when someone used your Candy Key, "Reset my keys" is the recommended
  // next step (new Candy Key + new keys; it also cancels a waiting recovery). Never automatic.
  const resetOffer = (
    <>
      <button
        className="w-full py-2.5 rounded-xl text-sm font-semibold border border-th-danger text-th-danger disabled:opacity-50"
        disabled={!onPhone}
        onClick={() => setResetting(true)}
      >
        Reset my keys (recommended)
      </button>
      {!onPhone && <p className="text-xs opacity-70">Do this on your phone: Settings → Account → Reset my keys.</p>}
      {resetting && user && <ResetKeysFlow userId={user.id} onClose={() => { setResetting(false); void load(); }} />}
    </>
  );

  const load = useCallback(async () => {
    try {
      setInfo(await getRecovery(await token(), recoveryId));
    } catch {
      setError('Couldn’t load this alert. Check your connection.');
    }
  }, [recoveryId]);

  useEffect(() => {
    load();
  }, [load]);

  async function cancel() {
    setBusy(true);
    setError('');
    try {
      await cancelRecovery(await token(), recoveryId);
      await load();
      setConfirming(false);
    } catch {
      setError('Couldn’t cancel. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!info) return <div className="w-full py-3 text-sm opacity-70">{error || 'Loading security alert…'}</div>;

  const when = info.readyAt ? new Date(info.readyAt) : null;
  const whenText = when ? when.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';

  if (info.status === 'cancelled') {
    return (
      <div className="w-full space-y-1">
        <div className="flex items-center gap-2 font-semibold text-sm"><ShieldCheck className="w-5 h-5 text-green-500" /> Recovery cancelled</div>
        <p className="text-sm opacity-80">Nobody got in. If it wasn’t you, someone has your Candy Key: reset your keys now (you get a new Candy Key too).</p>
        {resetOffer}
      </div>
    );
  }
  if (info.status === 'claimed') {
    return (
      <div className="w-full space-y-1">
        <div className="flex items-center gap-2 font-semibold text-sm"><ShieldX className="w-5 h-5 text-th-danger" /> Account recovered</div>
        <p className="text-sm opacity-80">Your account was recovered with the Candy Key, and the old devices were removed.</p>
      </div>
    );
  }
  if (info.status !== 'waiting') {
    return (
      <div className="w-full space-y-1">
        <div className="flex items-center gap-2 font-semibold text-sm"><Clock className="w-5 h-5 opacity-60" /> Recovery ended</div>
        <p className="text-sm opacity-80">This recovery request is no longer active.</p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-3">
      <div className="flex items-center gap-2 font-semibold text-sm text-th-danger"><ShieldAlert className="w-5 h-5" /> Someone is recovering your account</div>
      <p className="text-sm">
        Your <b>Candy Key</b> was used to start recovering this account on another device{info.forgotPassword ? ', with a new password' : ''}.
        If nobody cancels, it finishes <b>{whenText}</b> and this device will be removed.
      </p>
      <p className="text-xs opacity-70">Was it you, after losing your devices? Then do nothing. If not, cancel it now.</p>
      {!confirming ? (
        <button
          className="w-full py-2.5 rounded-xl text-sm font-semibold bg-th-danger text-white disabled:opacity-50"
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          It wasn’t me, cancel it
        </button>
      ) : (
        <div className="flex gap-2">
          <button className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-th-secondary text-th-ink" disabled={busy} onClick={() => setConfirming(false)}>Back</button>
          <button className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-th-danger text-white disabled:opacity-50" disabled={busy} onClick={cancel}>
            {busy ? 'Cancelling…' : 'Yes, cancel'}
          </button>
        </div>
      )}
      <p className="text-xs opacity-70">Resetting your keys also stops this recovery: the Candy Key it uses stops working.</p>
      {resetOffer}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
