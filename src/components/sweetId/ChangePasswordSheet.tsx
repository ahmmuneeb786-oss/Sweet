// Change password (owner's rule): CURRENT password + either the Candy Key or
// approval from another device. No fingerprint on the device making the change;
// the approving phone asks for its fingerprint (+ PIN if that's on).
import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { SweetIdError } from '../../lib/sweetId/client';
import { biometricSupported } from '../../lib/native/biometric';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { changePasswordWithCandyKey, getApproval, passwordInfo, requestPasswordChange } from '../../lib/sweetId/security';
import { thisDeviceName } from '../../lib/sweetId/candyMatch';
import { CandyKeyInput } from './CandyKeyInput';
import { usePhoneTrust } from './PhoneTrust';

function strength(p: string): 'weak' | 'medium' | 'strong' {
  const score = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((r) => r.test(p)).length + (p.length >= 8 ? 1 : 0);
  return score <= 2 ? 'weak' : score <= 4 ? 'medium' : 'strong';
}

async function token() {
  return (await supabase.auth.getSession()).data.session?.access_token ?? '';
}

export function ChangePasswordSheet({ userId, onClose }: { userId: string; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [method, setMethod] = useState<'candy' | 'approve' | null>(null);
  const trust = usePhoneTrust();
  // 3e-d-2: the Candy Key would be typed here, so a 🔴 phone may not pick that way.
  async function pickCandy() {
    if (method === 'candy') return;
    if (await trust.guard('block', 'changing your password with your Candy Key')) setMethod('candy');
  }
  const [candyText, setCandyText] = useState('');
  const [words, setWords] = useState<string[] | null>(null);
  const [otherPhones, setOtherPhones] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState<string | null>(null); // approval id
  const [done, setDone] = useState<'changed' | 'denied' | 'expired' | null>(null);
  const alive = useRef(true);

  // How many OTHER phones could approve (this phone can't approve itself).
  useEffect(() => {
    (async () => {
      try {
        const info = await passwordInfo(await token());
        const thisIsPhone = biometricSupported() && !!deviceRecordForUser(userId)?.alias;
        setOtherPhones(Math.max(0, info.phones - (thisIsPhone ? 1 : 0)));
      } catch {
        setOtherPhones(0);
      }
    })();
    return () => {
      alive.current = false;
    };
  }, [userId]);

  // While waiting for the other device: REALTIME. The server broadcasts the
  // decision on this request's own channel the moment it happens. One slow
  // safety check every 30 s covers a missed broadcast (only while this is open).
  useEffect(() => {
    if (!waiting) return;
    const apply = (status: string) => {
      if (!alive.current) return;
      if (status === 'approved') setDone('changed');
      else if (status === 'denied') setDone('denied');
      else if (status === 'expired' || status === 'gone') setDone('expired');
    };
    const channel = supabase
      .channel(`sweet-approval-${waiting}`)
      .on('broadcast', { event: 'status' }, (msg) => apply(String((msg.payload as { status?: string })?.status ?? '')))
      .subscribe();
    const check = async () => {
      try {
        apply((await getApproval(await token(), waiting)).status);
      } catch {
        /* next check */
      }
    };
    const timer = window.setInterval(check, 30_000);
    return () => {
      window.clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [waiting]);

  // The server only ever sees a salted Argon2 key (fresh salt per password), so it
  // can't tell "same as before". The app has both typed passwords, so it checks here.
  const sameAsCurrent = !!next && next === current;
  const nextOk = next.length > 0 && !sameAsCurrent && next === again && strength(next) !== 'weak';
  const ready = !!current && nextOk && (method === 'candy' ? !!words : method === 'approve');
  const why = !current ? 'Enter your current password.'
    : !next ? 'Choose a new password.'
      : sameAsCurrent ? 'The new password must be different from your current one.'
      : strength(next) === 'weak' ? 'Make the new password stronger.'
        : next !== again ? 'The two new passwords don’t match.'
          : !method ? 'Choose how to confirm it’s you.'
            : method === 'candy' && !words ? 'Enter all 12 Candy Key words.' : '';

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const t = await token();
      if (method === 'candy' && words) {
        await changePasswordWithCandyKey(t, { current, words, next });
        setDone('changed');
      } else {
        if (!await trust.guard('warn', 'changing your password')) return;
        const r = await requestPasswordChange(t, userId, { current, next, deviceName: thisDeviceName() });
        setWaiting(r.approvalId);
      }
    } catch (e) {
      const code = e instanceof SweetIdError ? e.code : '';
      setError(
        code === 'wrong_password' ? 'Your current password is wrong.'
          : code === 'wrong_candy_key' ? 'That Candy Key isn’t right.'
            : code === 'locked' ? 'Too many wrong tries. Please wait 15 minutes.'
              : code === 'network' ? 'No connection. Try again.' : 'Something went wrong. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  const input = 'w-full pl-10 pr-4 py-3 border rounded-xl outline-none bg-th-input text-th-ink border-th-border focus:ring-2 focus:ring-th-primary/50';
  const choice = (on: boolean, disabled = false) =>
    `w-full p-3 rounded-2xl border-2 text-left ${disabled ? 'opacity-50' : ''} ${on ? 'border-th-primary bg-th-primary/10' : 'border-th-border bg-th-card'}`;
  const primary = 'w-full py-3 rounded-xl font-medium disabled:opacity-50 bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine';

  return (
    <div className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/30 p-4 overflow-y-auto">
      <div className="w-full max-w-sm rounded-3xl bg-th-card text-th-ink border border-th-border shadow-2xl p-6 space-y-4 my-auto">
        <h3 className="font-bold text-lg">Change password</h3>

        {done ? (
          <>
            <p className="text-sm text-th-ink-soft">
              {done === 'changed' ? '✅ Your password is changed. Use the new one next time you log in.'
                : done === 'denied' ? 'The change was denied on your other device. Your password stays the same.'
                  : 'The request expired. Your password stays the same.'}
            </p>
            <button className={primary} onClick={onClose}>Done</button>
          </>
        ) : waiting ? (
          <>
            <p className="text-sm text-th-ink-soft">
              Open Sweet on your <b>other phone</b>. In your chat with <b>Sweet</b>, approve the password change.
            </p>
            <div className="flex justify-center py-2"><div className="w-8 h-8 border-4 border-th-primary border-t-transparent rounded-full animate-spin" /></div>
            <button className="w-full text-sm text-th-ink-soft" onClick={onClose}>Close (the request stays in the Sweet chat for 3 hours)</button>
          </>
        ) : (
          <>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-th-ink-faint" />
              <input type={show ? 'text' : 'password'} value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" className={input} />
              <button type="button" onClick={() => setShow(!show)} className="absolute right-3 top-1/2 -translate-y-1/2 text-th-ink-faint">{show ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}</button>
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-th-ink-faint" />
              <input type={show ? 'text' : 'password'} value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password" className={`${input} ${sameAsCurrent ? 'border-red-500' : ''}`} />
            </div>
            {sameAsCurrent ? (
              <p className="-mt-2 text-xs text-red-600">Both fields must be different.</p>
            ) : next && <p className={`-mt-2 text-xs ${strength(next) === 'weak' ? 'text-red-600' : strength(next) === 'medium' ? 'text-yellow-600' : 'text-green-600'}`}>Strength: {strength(next)}</p>}
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-th-ink-faint" />
              <input type={show ? 'text' : 'password'} value={again} onChange={(e) => setAgain(e.target.value)} placeholder="New password again" className={`${input} ${again && again !== next ? 'border-red-500' : ''}`} />
            </div>

            <p className="text-sm font-medium text-th-ink-soft">Confirm it’s you with:</p>
            <button type="button" className={choice(method === 'candy')} onClick={pickCandy}>
              <span className="block font-semibold text-sm">My Candy Key</span>
              <span className="block text-xs text-th-ink-soft">Type your 12 words. The change happens right away.</span>
            </button>
            {method === 'candy' && <CandyKeyInput value={candyText} onChange={setCandyText} onWords={setWords} />}
            <button
              type="button"
              disabled={!otherPhones}
              className={choice(method === 'approve', !otherPhones)}
              onClick={() => otherPhones && setMethod('approve')}
            >
              <span className="block font-semibold text-sm">Approval from my other phone</span>
              <span className="block text-xs text-th-ink-soft">
                {otherPhones === null ? 'Checking…' : otherPhones ? 'Your other phone approves it with its fingerprint.' : 'No other phone on your account can approve this. Use your Candy Key.'}
              </span>
            </button>

            <button disabled={!ready || busy} onClick={submit} className={primary}>{busy ? 'Checking… (a few seconds)' : 'Change password'}</button>
            {!ready && why && <p className="-mt-2 text-xs text-center text-th-ink-faint">{why}</p>}
            {error && <p className="text-sm text-center text-red-600">{error}</p>}
            <button disabled={busy} onClick={onClose} className="w-full text-sm text-th-ink-soft">Cancel</button>
          </>
        )}
      </div>
      {trust.element}
    </div>
  );
}
