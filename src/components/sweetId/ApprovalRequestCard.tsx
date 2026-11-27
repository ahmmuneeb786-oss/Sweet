// "Approve a password change" in the official Sweet chat. The device that
// asked sees "waiting"; your other phones can approve (fingerprint + PIN if on)
// or deny.
import { useCallback, useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, ShieldX, Clock } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { biometricErrorCode, biometricSupported } from '../../lib/native/biometric';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { decideApproval, getApproval, type ApprovalInfo } from '../../lib/sweetId/security';
import { loadArkFromDevice } from '../../lib/sweetId/accountKeys';
import { openLabel } from '../../lib/sweetId/candyMatch';
import { deriveKey, initCrypto, wipe } from '../../lib/crypto';
import { pinErrorText, usePinPrompt } from './PinPrompt';
import { usePhoneTrust } from './PhoneTrust';

async function token() {
  return (await supabase.auth.getSession()).data.session?.access_token ?? '';
}

export function ApprovalRequestCard({ approvalId, userId }: { approvalId: string; userId: string }) {
  const [info, setInfo] = useState<ApprovalInfo | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const prompt = usePinPrompt();
  const trust = usePhoneTrust();

  const load = useCallback(async () => {
    try {
      const a = await getApproval(await token(), approvalId);
      setInfo(a);
      if (a.label) {
        await initCrypto();
        const ark = await loadArkFromDevice(userId);
        if (ark) {
          const k = deriveKey(ark, 'device-labels');
          setName(openLabel(k, userId, a.label));
          wipe(k, ark);
        }
      }
    } catch {
      setError('Couldn’t load this request.');
    }
  }, [approvalId, userId]);

  useEffect(() => {
    load();
  }, [load]);

  async function decide(approve: boolean) {
    setBusy(true);
    setError('');
    try {
      if (approve && !await trust.guard('warn', 'approving this password change')) return;
      const t = await token();
      const pinKey = approve ? await prompt.ask(t) : undefined;
      await decideApproval(t, userId, approvalId, approve, pinKey);
      await load();
    } catch (e) {
      const bio = biometricErrorCode(e);
      setError(pinErrorText(e) ?? (bio === 'CANCELLED' ? 'Fingerprint cancelled. Nothing was approved.' : 'Something went wrong. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  if (!info) return <div className="w-full py-3 text-sm opacity-70">{error || 'Loading request…'}</div>;
  const who = name ?? 'another device';
  const canApprove = biometricSupported() && !!deviceRecordForUser(userId)?.alias && !info.isRequester;

  if (info.status === 'approved') {
    return <Line icon={<ShieldCheck className="w-5 h-5 text-green-500" />} title="Password changed" text={`Approved: the password change from ${who} is done.`} />;
  }
  if (info.status === 'denied') {
    return <Line icon={<ShieldX className="w-5 h-5 text-th-danger" />} title="Password change denied" text="The password stays the same." />;
  }
  if (info.status !== 'asking') {
    return <Line icon={<Clock className="w-5 h-5 opacity-60" />} title="Request ended" text="This password change request is no longer active." />;
  }

  return (
    <div className="w-full space-y-3">
      <div className="flex items-center gap-2 font-semibold text-sm"><KeyRound className="w-5 h-5 text-th-primary" /> Password change</div>
      <p className="text-sm">
        {info.isRequester ? 'You asked to change your password from this device. Approve it on your other phone.' : <><b>{who}</b> wants to change your account password.</>}
      </p>
      {info.expiresAt && <p className="text-[11px] opacity-60">Expires {new Date(info.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>}
      {canApprove ? (
        <>
          <div className="flex gap-2">
            <button className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-th-secondary text-th-ink disabled:opacity-50" disabled={busy} onClick={() => decide(false)}>Not me</button>
            <button className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine disabled:opacity-50" disabled={busy} onClick={() => decide(true)}>
              {busy ? 'Confirm…' : 'Approve'}
            </button>
          </div>
          <p className="text-[11px] opacity-60">Approving asks for your fingerprint.</p>
        </>
      ) : !info.isRequester ? (
        <p className="text-xs opacity-80">Approve this from your phone (the one with your fingerprint).</p>
      ) : null}
      {error && <p className="text-xs text-red-600">{error}</p>}
      {prompt.element}
      {trust.element}
    </div>
  );
}

function Line({ icon, title, text }: { icon: JSX.Element; title: string; text: string }) {
  return (
    <div className="w-full space-y-1">
      <div className="flex items-center gap-2 font-semibold text-sm">{icon} {title}</div>
      <p className="text-sm opacity-80">{text}</p>
    </div>
  );
}
