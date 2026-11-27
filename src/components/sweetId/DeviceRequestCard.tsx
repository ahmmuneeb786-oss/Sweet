// A sign-in request inside the official Sweet chat (Candy Match, approving
// phone's side). The message itself only holds the request id; everything
// shown here is loaded live and decrypted on this phone.
import { useCallback, useEffect, useRef, useState } from 'react';
import { pinErrorText, usePinPrompt } from './PinPrompt';
import { usePhoneTrust } from './PhoneTrust';
import { ShieldCheck, ShieldQuestion, ShieldX, Clock } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { biometricErrorCode, biometricSupported } from '../../lib/native/biometric';
import { approveRequest, denyRequest, loadDeviceRequest, startMatching, startedHere, type DeviceRequest } from '../../lib/sweetId/candyMatch';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { SweetIdError } from '../../lib/sweetId/client';

async function token(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new SweetIdError('unauthorized');
  return data.session.access_token;
}

function ago(iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : new Date(iso).toLocaleDateString();
}

function errorText(e: unknown): string {
  const bio = biometricErrorCode(e);
  if (bio === 'CANCELLED') return 'Fingerprint cancelled. Nothing was approved.';
  if (bio === 'LOCKOUT' || bio === 'LOCKOUT_PERMANENT') return 'Too many fingerprint tries. Wait a moment.';
  if (bio === 'KEY_INVALIDATED') return 'A fingerprint was added or removed on this phone, so it can’t approve sign-ins any more.';
  if ((e as Error)?.message === 'other_phone') return 'Your other phone is already checking this request.';
  const p = pinErrorText(e);
  if (p) return p;
  if (e instanceof SweetIdError) {
    if (e.code === 'slots_full') return 'Pick a device to remove first.';
    if (e.code === 'gone') return 'This request expired.';
    if (e.code === 'network') return 'No connection. Try again.';
  }
  return e instanceof Error && !(e instanceof SweetIdError) ? e.message : 'Something went wrong. Try again.';
}

export function DeviceRequestCard({ requestId, userId }: { requestId: string; userId: string }) {
  const [req, setReq] = useState<DeviceRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removeId, setRemoveId] = useState<string | null>(null);
  const pin = usePinPrompt();
  const trust = usePhoneTrust();
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const r = await loadDeviceRequest(await token(), userId, requestId);
      if (alive.current) setReq(r);
      return r;
    } catch {
      return null;
    }
  }, [requestId, userId]);

  // Live while the request is open; stops once it's finished.
  useEffect(() => {
    alive.current = true;
    let timer: number | undefined;
    const loop = async () => {
      const r = await refresh();
      if (!alive.current) return;
      const open = !r || r.status === 'waiting' || r.status === 'asking' || r.status === 'matching';
      if (open) timer = window.setTimeout(loop, r?.status === 'matching' ? 2500 : 6000);
    };
    loop();
    return () => {
      alive.current = false;
      window.clearTimeout(timer);
    };
  }, [refresh]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const canApprove = biometricSupported() && !!deviceRecordForUser(userId)?.alias;
  const name = req?.name ?? 'A new device';
  const btn = 'flex-1 py-2.5 px-3 rounded-xl text-sm font-semibold disabled:opacity-50';

  if (!req) {
    return <div className="w-full py-3 text-sm opacity-70">Loading sign-in request…</div>;
  }

  const finished: Record<string, { icon: JSX.Element; text: string }> = {
    approved: { icon: <ShieldCheck className="w-5 h-5 text-green-500" />, text: `Approved: ${name} can sign in.` },
    claimed: { icon: <ShieldCheck className="w-5 h-5 text-green-500" />, text: `Approved: ${name} is signed in.` },
    denied: { icon: <ShieldX className="w-5 h-5 text-red-500" />, text: 'Denied. If that wasn’t you, someone knows your password: change it soon.' },
    expired: { icon: <Clock className="w-5 h-5 opacity-60" />, text: 'This request expired.' },
    gone: { icon: <Clock className="w-5 h-5 opacity-60" />, text: 'This request is no longer available.' },
  };
  if (finished[req.status]) {
    const f = finished[req.status];
    return (
      <div className="w-full space-y-1">
        <div className="flex items-center gap-2 font-semibold text-sm">{f.icon} Sign-in request</div>
        <p className="text-sm opacity-80">{f.text}</p>
        <p className="text-[11px] opacity-60">{name} · {ago(req.createdAt)}</p>
      </div>
    );
  }

  const slotPicker = req.slots.full && (
    <div className="space-y-1.5 rounded-xl bg-th-secondary p-2">
      <p className="text-xs font-semibold">Your {req.kind === 'phone' ? 'phone' : 'computer'} slots are full. Pick one to remove:</p>
      {req.slots.devices.map((d) => (
        <label key={d.id} className="flex items-center gap-2 text-xs">
          <input type="radio" name={`rm-${requestId}`} checked={removeId === d.id} onChange={() => setRemoveId(d.id)} />
          <span>
            {d.name ?? (req.kind === 'phone' ? 'Phone' : 'Computer')}
            <span className="block opacity-60">added {new Date(d.addedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{d.status === 'logged_out' ? ' · logged out' : ''}</span>
          </span>
        </label>
      ))}
    </div>
  );

  return (
    <div className="w-full space-y-3">
      <div className="flex items-center gap-2 font-semibold text-sm">
        <ShieldQuestion className="w-5 h-5 text-th-primary" /> Sign-in request
      </div>
      <p className="text-sm">
        <b>{name}</b> wants to sign in to your account.
      </p>
      <p className="text-[11px] opacity-60">{ago(req.createdAt)} · expires {new Date(req.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>

      {!canApprove && (
        <p className="text-xs opacity-80">Approve this from your phone (the one with your fingerprint).</p>
      )}

      {canApprove && req.status === 'asking' && (
        <>
          {slotPicker}
          <div className="flex gap-2">
            <button className={`${btn} bg-th-secondary text-th-ink`} disabled={busy} onClick={() => act(async () => denyRequest(await token(), requestId))}>
              Not me
            </button>
            <button
              className={`${btn} bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine`}
              disabled={busy || (req.slots.full && !removeId)}
              onClick={() => act(async () => startMatching(await token(), requestId))}
            >
              This was me
            </button>
          </div>
          {req.slots.full && !removeId && <p className="text-[11px] opacity-70">Choose a device to remove to continue.</p>}
        </>
      )}

      {canApprove && req.status === 'matching' && !startedHere(requestId) && (
        <p className="text-xs opacity-80">Your other phone is checking this request.</p>
      )}

      {canApprove && req.status === 'matching' && startedHere(requestId) && !req.candies && (
        <p className="text-xs opacity-80">Waiting for the new device… keep it open on the waiting screen.</p>
      )}

      {canApprove && req.status === 'matching' && startedHere(requestId) && req.candies && (
        <>
          <p className="text-xs font-semibold">Do these match the new device’s screen?</p>
          <div className="flex justify-center gap-2 text-4xl py-1">
            {req.candies.map((c, i) => <span key={i}>{c}</span>)}
          </div>
          {slotPicker}
          <div className="flex gap-2">
            <button className={`${btn} bg-th-secondary text-th-ink`} disabled={busy} onClick={() => act(async () => denyRequest(await token(), requestId))}>
              No, deny
            </button>
            <button
              className={`${btn} bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine`}
              disabled={busy || (req.slots.full && !removeId)}
              onClick={() => act(async () => {
                if (!await trust.guard('warn', 'approving a new device')) return;
                const t = await token();
                const pinKey = await pin.ask(t);
                await approveRequest(t, userId, req, req.slots.full ? removeId ?? undefined : undefined, pinKey);
              })}
            >
              {busy ? 'Confirm…' : 'Yes, approve'}
            </button>
          </div>
          <p className="text-[11px] opacity-60">Approving asks for your fingerprint.</p>
        </>
      )}

      {error && <p className="text-xs text-red-600">{error}</p>}
      {pin.element}
      {trust.element}
    </div>
  );
}
