// "Lost your phone or forgot your password?" (encryption Phase 2, step 2e-1).
// Candy Key (+ password, unless forgotten). Then either a device you still
// have approves (Candy Match), or, if all devices are lost, a 24-hour safety
// wait that every device on the account can cancel.
import { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Lock, User, LifeBuoy } from 'lucide-react';
import { usePerformance } from '../../contexts/PerformanceContext';
import { CandyKeyInput } from './CandyKeyInput';
import { newPasswordKeys, normalizeUsername, startRecovery, SweetIdError } from '../../lib/sweetId/client';
import { holdNewPassword, startPendingLogin, thisDeviceKind, type PendingLogin } from '../../lib/sweetId/candyMatch';
import { holdRecovery, type RecoveryState } from '../../lib/sweetId/recovery';
import { wipe } from '../../lib/crypto';
import { usePhoneTrust } from './PhoneTrust';
import { attestPassForAction } from '../../lib/sweetId/attest';

function strength(p: string): 'weak' | 'medium' | 'strong' {
  const score = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((r) => r.test(p)).length + (p.length >= 8 ? 1 : 0);
  return score <= 2 ? 'weak' : score <= 4 ? 'medium' : 'strong';
}

export function RecoveryFlow({ onBack, onApproval, onWait }: {
  onBack: () => void;
  onApproval: (p: PendingLogin) => void;
  onWait: (r: RecoveryState) => void;
}) {
  const { isLowPerfMode } = usePerformance();
  const [username, setUsername] = useState('');
  const [candyText, setCandyText] = useState('');
  const [words, setWords] = useState<string[] | null>(null);
  const [forgot, setForgot] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [lost, setLost] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const trust = usePhoneTrust();

  // 3e-d-2: the Candy Key is typed on this screen. On a 🔴 phone, stop BEFORE
  // anything is typed (a check at "Continue" would come too late).
  useEffect(() => {
    let gone = false;
    void (async () => {
      const ok = await trust.guard('block', 'recovering your account', { signedIn: false });
      if (!ok && !gone) onBack();
    })();
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const u = normalizeUsername(username);
  const passOk = forgot ? password.length > 0 && password === confirm && strength(password) !== 'weak' : password.length > 0;
  const ready = !!u && !!words && passOk && lost !== null;

  const why = !u
    ? 'Enter your username.'
    : !words
      ? 'Enter all 12 Candy Key words.'
      : !password
        ? forgot ? 'Choose a new password.' : 'Enter your password.'
        : forgot && password !== confirm
          ? 'The two new passwords don’t match.'
          : forgot && strength(password) === 'weak'
            ? 'Make the new password stronger.'
            : lost === null
              ? 'Choose how to confirm it’s you.'
              : '';

  async function submit() {
    if (!ready || !u || !words) return;
    setBusy(true);
    setError('');
    try {
      const attestPass = await attestPassForAction({ signedIn: false });
      const r = await startRecovery({ username: u, words, password: forgot ? undefined : password, lost: !!lost, deviceKind: thisDeviceKind(), attestPass });
      if (r.status === 'attest_required') {
        setError('Sweet couldn’t check this phone’s security chip. Check your connection and try again.');
        return;
      }
      if (r.status === 'invalid') {
        setError(forgot ? 'Username or Candy Key is wrong.' : 'Username, password or Candy Key is wrong.');
        return;
      }
      if (r.status === 'locked') {
        setError('Too many wrong tries. Please wait 15 minutes.');
        return;
      }
      // The new password's keys wait (encrypted) until the request is approved.
      if (forgot) {
        const k = await newPasswordKeys(password);
        await holdNewPassword(k.loginKey, k.params);
        wipe(k.loginKey);
      }
      if (r.status === 'approval') {
        onApproval(await startPendingLogin({ username: u, ...r.pending }));
      } else if (r.status === 'wait') {
        const state: RecoveryState = { v: 1, username: u, recoveryId: r.recoveryId, secret: r.recoverySecret, readyAt: r.readyAt, forgotPassword: forgot };
        await holdRecovery(state, r.candyLockKey);
        wipe(r.candyLockKey);
        onWait(state);
      }
    } catch (e) {
      setError(
        e instanceof SweetIdError && e.code === 'phone_unsafe'
          ? 'This phone’s security chip shows it isn’t safe for your Candy Key. Recover on another phone, or on a computer.'
          : e instanceof SweetIdError && e.code === 'network' ? 'No connection. Try again.' : e instanceof SweetIdError && e.code === 'rate_limited' ? 'Too many tries. Please wait a little.' : 'Something went wrong. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  const input = 'w-full pl-10 pr-4 py-3 border rounded-xl outline-none bg-th-input text-th-ink placeholder:text-th-ink-faint border-th-border focus:ring-2 focus:ring-th-primary/50';
  const choice = (on: boolean) => `w-full p-3 rounded-2xl border-2 text-left ${on ? 'border-th-primary bg-th-primary/10' : 'border-th-border bg-th-card'}`;

  return (
    <div className="fixed inset-0 z-[90] flex justify-center bg-gradient-to-br from-th-bg via-th-panel to-th-secondary overflow-y-auto">
      <div className="w-full max-w-md px-4 py-8">
        <div className={`rounded-3xl shadow-2xl p-6 space-y-5 bg-th-card/95 text-th-ink border border-th-border ${isLowPerfMode ? '' : 'backdrop-blur-sm'}`}>
          <button onClick={onBack} className="flex items-center gap-1 text-sm text-th-ink-soft"><ArrowLeft className="w-4 h-4" /> Back to login</button>
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="p-4 rounded-[24px] bg-th-card border border-th-border shadow-lg"><LifeBuoy className="w-8 h-8 text-th-primary" /></div>
            <h2 className="text-xl font-extrabold tracking-tight">Recover your account</h2>
            <p className="text-sm text-th-ink-soft">Lost your phone, or forgot your password? Your Candy Key gets you back in.</p>
          </div>

          <div>
            <label className="block text-sm font-medium mb-2 text-th-ink-soft">Username</label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-th-ink-faint" />
              <input value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="sweet_alex" className={input} />
            </div>
          </div>

          <CandyKeyInput value={candyText} onChange={setCandyText} onWords={setWords} />

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={forgot} onChange={(e) => { setForgot(e.target.checked); setPassword(''); setConfirm(''); }} className="w-4 h-4" />
              I forgot my password
            </label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-th-ink-faint" />
              <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={forgot ? 'New password' : 'Your password'} className={input} />
              <button type="button" onClick={() => setShow(!show)} className="absolute right-3 top-1/2 -translate-y-1/2 text-th-ink-faint">{show ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}</button>
            </div>
            {forgot && (
              <>
                {password && <p className={`text-xs ${strength(password) === 'weak' ? 'text-red-600' : strength(password) === 'medium' ? 'text-yellow-600' : 'text-green-600'}`}>Strength: {strength(password)}</p>}
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-th-ink-faint" />
                  <input type={show ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="New password again" className={`${input} ${confirm && confirm !== password ? 'border-red-500' : ''}`} />
                </div>
              </>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-th-ink-soft">How should we confirm it’s you?</p>
            <button type="button" className={choice(lost === false)} onClick={() => setLost(false)}>
              <span className="block font-semibold text-sm">I still have one of my phones</span>
              <span className="block text-xs text-th-ink-soft">Approve from it with candies, like a normal new sign-in. Fastest.</span>
            </button>
            <button type="button" className={choice(lost === true)} onClick={() => setLost(true)}>
              <span className="block font-semibold text-sm">I lost all my devices</span>
              <span className="block text-xs text-th-ink-soft">For your safety this takes 24 hours. Every device on your account is told and can cancel it, so a thief with your Candy Key can be stopped.</span>
            </button>
          </div>

          <button
            disabled={!ready || busy}
            onClick={submit}
            className="w-full py-3 px-4 font-medium rounded-xl disabled:opacity-50 bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine"
          >
            {busy ? 'Checking… (a few seconds)' : 'Continue'}
          </button>
          {!ready && why && <p className="text-xs text-center text-th-ink-faint">{why}</p>}
          {error && <p className="text-sm text-center text-red-600">{error}</p>}
        </div>
      </div>
      {trust.element}
    </div>
  );
}
