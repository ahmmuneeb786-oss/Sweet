// "Reset my keys" (encryption Phase 3, step 3e-e). Settings → Account → Sweet ID
// security, and the recommended action in security alerts (owner 3a).
// Steps: explain → your devices → phone chip check (🔴 = blocked) → password →
// 12 new Candy Key words (write down + retype 3) → PIN (if on) → fingerprint → done.
// The work itself: src/lib/sweetId/keyReset.ts. Plan: PHASE3_PLAN §15.6.
import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Laptop, Lock, ShieldCheck, Smartphone, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { usePerformance } from '../../contexts/PerformanceContext';
import { biometricErrorCode } from '../../lib/native/biometric';
import { generateCandyKey } from '../../lib/sweetId/candyKey';
import { listDevices, SweetIdError, type DeviceRow } from '../../lib/sweetId/client';
import { openLabel } from '../../lib/sweetId/candyMatch';
import { loadArkFromDevice } from '../../lib/sweetId/accountKeys';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { resetMyKeys } from '../../lib/sweetId/keyReset';
import { deriveKey, initCrypto, wipe } from '../../lib/crypto';
import { CandyKeySteps } from './CandyKeySteps';
import { pinErrorText, usePinPrompt } from './PinPrompt';
import { usePhoneTrust } from './PhoneTrust';

type Step = 'intro' | 'devices' | 'password' | 'words' | 'saving' | 'done';
type Row = DeviceRow & { name: string | null };

async function token(): Promise<string> {
  return (await supabase.auth.getSession()).data.session?.access_token ?? '';
}

function errorText(e: unknown): { text: string; back?: Step } {
  const pin = pinErrorText(e);
  if (pin) return { text: `${pin} Nothing was changed.` };
  if (biometricErrorCode(e) === 'CANCELLED') return { text: 'Fingerprint cancelled. Nothing was changed.' };
  const code = e instanceof SweetIdError ? e.code : '';
  switch (code) {
    case 'wrong_password': return { text: 'That password isn’t right. Nothing was changed.', back: 'password' };
    case 'locked': return { text: 'Too many wrong passwords. Please wait 15 minutes. Nothing was changed.' };
    case 'reset_cooldown': return { text: 'Your keys were reset less than 72 hours ago. Nothing was changed.' };
    case 'phone_unsafe': return { text: 'This phone’s security chip shows it isn’t safe for a reset. Do it on another phone. Nothing was changed.' };
    case 'attest_required': return { text: 'Sweet couldn’t check this phone’s security chip. Check your connection and try again. Nothing was changed.' };
    case 'not_a_phone': return { text: 'Do this on your phone (the one with your fingerprint). Nothing was changed.' };
    case 'network': return { text: 'No connection. Nothing was changed. Try again.' };
    default: return { text: 'Something went wrong. Nothing was changed. Try again.' };
  }
}

export function ResetKeysFlow({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { isLowPerfMode } = usePerformance();
  const [step, setStep] = useState<Step>('intro');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [words, setWords] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const prompt = usePinPrompt();
  const trust = usePhoneTrust();
  const me = deviceRecordForUser(userId)?.deviceId;

  // Never keep the words or the password around after this screen goes away.
  useEffect(() => () => {
    setWords([]);
    setPassword('');
  }, []);

  async function showDevices() {
    setError('');
    setStep('devices');
    try {
      await initCrypto();
      const r = await listDevices(await token());
      const ark = await loadArkFromDevice(userId);
      const labelKey = ark ? deriveKey(ark, 'device-labels') : null;
      if (ark) wipe(ark);
      setRows(r.devices.map((d) => ({ ...d, name: labelKey ? openLabel(labelKey, userId, d.label) : null })));
      if (labelKey) wipe(labelKey);
    } catch {
      setRows([]); // offline: the list is only for information
    }
  }

  async function toPassword() {
    setError('');
    // 3e-d-2: the new Candy Key will be shown here, so a 🔴 phone stops now.
    if (!await trust.guard('block', 'resetting your keys')) return;
    setStep('password');
  }

  async function toWords() {
    setError('');
    // Back here after a wrong password: keep the words already written down.
    if (!words.length) setWords(await generateCandyKey());
    setStep('words');
  }

  async function run() {
    setBusy(true);
    setError('');
    try {
      const t = await token();
      const pinKey = await prompt.ask(t);
      setStep('saving');
      await resetMyKeys({ accessToken: t, userId, password, words, pinKey });
      setWords([]);
      setPassword('');
      setStep('done');
    } catch (e) {
      console.warn('[Sweet] reset my keys failed', (e as { code?: string })?.code ?? (e as Error)?.message ?? e);
      const { text, back } = errorText(e);
      setError(text);
      setStep(back ?? 'words');
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    setWords([]);
    setPassword('');
    onClose();
  };

  const others = (rows ?? []).filter((r) => r.id !== me);
  const primary = 'w-full py-3 px-4 font-medium rounded-xl disabled:opacity-50 bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine';
  const input = 'w-full pl-10 pr-10 py-3 border rounded-xl outline-none bg-th-input text-th-ink placeholder:text-th-ink-faint border-th-border focus:ring-2 focus:ring-th-primary/50';

  return (
    <div className="fixed inset-0 z-[90] flex justify-center bg-gradient-to-br from-th-bg via-th-panel to-th-secondary overflow-y-auto">
      {/* my-auto: centred when it fits, scrolls from the top when taller than the screen (never cut off) */}
      <div className="w-full max-w-md px-4 py-8 my-auto">
        <div className={`rounded-3xl shadow-2xl p-6 space-y-5 bg-th-card/95 text-th-ink border border-th-border ${isLowPerfMode ? '' : 'backdrop-blur-sm'}`}>
          {step !== 'saving' && step !== 'done' && (
            <div className="flex justify-end -mb-3">
              <button onClick={close} aria-label="Close" className="text-th-ink-faint hover:text-th-ink"><X className="w-5 h-5" /></button>
            </div>
          )}

          {step === 'intro' && (
            <>
              <div className="flex flex-col items-center gap-3 text-center">
                <div className="p-4 rounded-[24px] bg-th-card border border-th-border shadow-lg"><KeyRound className="w-8 h-8 text-th-danger" /></div>
                <h2 className="text-xl font-extrabold tracking-tight">Reset my keys</h2>
              </div>
              <p className="text-sm text-th-ink-soft">Do this if you think someone stole your account’s keys or your Candy Key. Sweet will:</p>
              <ul className="text-sm text-th-ink-soft space-y-1.5 list-disc pl-5">
                <li>make <b className="text-th-ink">new account keys</b>, so whatever was stolen can’t read anything new;</li>
                <li>give you a <b className="text-th-ink">new Candy Key</b> (12 new words); the old words stop working;</li>
                <li><b className="text-th-ink">sign out every other device</b>. Log in on them again afterwards and approve them from this phone;</li>
                <li>tell the people you chat with that your keys changed, so they can do a Candy Check with you.</li>
              </ul>
              <p className="text-xs text-th-ink-faint">Your old messages stay readable. You can do this once every 72 hours. You’ll need your password, your fingerprint and your PIN (if it’s on).</p>
              <button className={primary} onClick={showDevices}>Continue</button>
            </>
          )}

          {step === 'devices' && (
            <>
              <h2 className="text-lg font-bold">These devices will be signed out</h2>
              {rows === null ? (
                <p className="text-sm text-th-ink-soft">Loading your devices…</p>
              ) : others.length === 0 ? (
                <p className="text-sm text-th-ink-soft">No other devices are on your account. Only this phone stays signed in.</p>
              ) : (
                <ul className="space-y-2">
                  {others.map((d) => (
                    <li key={d.id} className="flex items-center gap-3 rounded-xl border border-th-border p-3 text-sm">
                      {d.kind === 'phone' ? <Smartphone className="w-5 h-5 text-th-ink-soft" /> : <Laptop className="w-5 h-5 text-th-ink-soft" />}
                      <span className="flex-1">{d.name ?? (d.kind === 'phone' ? 'Phone' : 'Computer')}</span>
                      <span className="text-xs text-th-ink-faint">{d.status === 'active' ? 'signed in' : 'signed out'}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-th-ink-faint">If you don’t recognise one of them, that’s a good reason to reset. It will be removed along with the others.</p>
              <button className={primary} onClick={toPassword}>Continue</button>
            </>
          )}

          {step === 'password' && (
            <>
              <h2 className="text-lg font-bold">Your current password</h2>
              <p className="text-sm text-th-ink-soft">So that someone holding your phone can’t reset your keys.</p>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-th-ink-faint" />
                <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password"
                  className={`${input} ${error && password ? 'border-red-500' : ''}`} autoComplete="current-password" />
                <button type="button" onClick={() => setShow(!show)} className="absolute right-3 top-1/2 -translate-y-1/2 text-th-ink-faint" aria-label={show ? 'Hide password' : 'Show password'}>
                  {show ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              <button className={primary} disabled={!password} onClick={toWords}>Continue</button>
              {!password && <p className="text-xs text-center text-th-ink-faint">Enter your password to continue.</p>}
            </>
          )}

          {step === 'words' && (
            <>
              <p className="text-sm text-th-ink-soft">Your <b className="text-th-ink">new Candy Key</b>. Write it down; the old words stop working once the reset is done.</p>
              <CandyKeySteps
                words={words}
                actionLabel="Reset my keys"
                busy={busy}
                onConfirmed={run}
                onCopyError={() => setError('Couldn’t copy. Please write the words down instead.')}
              />
            </>
          )}

          {step === 'saving' && (
            <div className="flex flex-col items-center gap-3 text-center">
              <div className={`w-8 h-8 border-4 border-th-primary border-t-transparent rounded-full ${isLowPerfMode ? '' : 'animate-spin'}`} />
              <p className="text-sm text-th-ink-soft">Making your new keys… (a few seconds; keep Sweet open)</p>
            </div>
          )}

          {step === 'done' && (
            <>
              <div className="flex flex-col items-center gap-3 text-center">
                <ShieldCheck className="w-10 h-10 text-green-500" />
                <h2 className="text-xl font-extrabold">Your keys were reset</h2>
              </div>
              <ul className="text-sm text-th-ink-soft space-y-1.5 list-disc pl-5">
                <li>Your new Candy Key is the one you just wrote down.</li>
                <li>Your other devices were signed out. Log in on them again and approve them here.</li>
                <li>Each chat gets a fresh key with your next message. Your contacts will see that your keys changed.</li>
              </ul>
              <button className={primary} onClick={close}>Done</button>
            </>
          )}

          {error && <p className="text-sm text-center text-red-600">{error}</p>}
        </div>
      </div>
      {prompt.element}
      {trust.element}
    </div>
  );
}
