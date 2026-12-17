// Sweet ID activation (encryption Phase 2, step 2c):
//   1. this phone's fingerprint key (or Candy Key / screen-lock mode)
//   2. Candy Key: 12 words, written down, 3 retyped
//   3. the account's keys are made, saved on this phone (chip-locked) and the
//      Candy Key lock goes to the server
import { useEffect, useState } from 'react';
import { PinSetupSheet } from './PinSetupSheet';
import { Fingerprint, ShieldCheck, Smartphone, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { usePerformance } from '../../contexts/PerformanceContext';
import { biometricErrorCode, biometricSign, biometricStatus, biometricSupported, createBiometricKey, hasBiometricKey } from '../../lib/native/biometric';
import { activateAccount, registerPhone, setDeviceLabel, SweetIdError } from '../../lib/sweetId/client';
import { sealLabel, thisDeviceName } from '../../lib/sweetId/candyMatch';
import { chipKeyAlias, deviceRecordForUser, saveDeviceRecord } from '../../lib/sweetId/device';
import { generateCandyKey } from '../../lib/sweetId/candyKey';
import { createAccountKeys, saveArkOnDevice, verifyArk } from '../../lib/sweetId/accountKeys';
import { wipe } from '../../lib/crypto';
import { CandyKeySteps } from './CandyKeySteps';
import { usePhoneTrust } from './PhoneTrust';
import { FinishInApp } from './FinishInApp';
import { ACTIVATION_DAYS } from '../../../supabase/functions/sweet-id/logic';

type Mode = 'biometric' | 'candy_key' | 'screen_lock';
type Step = 'intro' | 'phone' | 'phone-help' | 'words' | 'saving' | 'done';


async function accessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new SweetIdError('unauthorized');
  return data.session.access_token;
}

function friendlyError(e: unknown): string {
  const bio = biometricErrorCode(e);
  if (bio === 'CANCELLED') return 'Cancelled. Tap the button to try again.';
  if (bio === 'LOCKOUT') return 'Too many tries. Wait 30 seconds, then try again.';
  if (bio === 'LOCKOUT_PERMANENT') return 'Unlock your phone with its PIN first, then try again.';
  if (e instanceof SweetIdError) {
    if (e.code === 'slots_full') return 'This account already has 2 phones. Remove one first.';
    if (e.code === 'rate_limited') return 'Too many tries. Please wait a little.';
    if (e.code === 'network') return 'No connection. Check your internet and try again.';
  }
  return 'Something went wrong. Please try again.';
}

export function ActivationFlow({ userId, username, daysLeft, onDone, onClose }: {
  userId: string;
  username: string;
  daysLeft?: number | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const { isLowPerfMode } = usePerformance();
  const [step, setStep] = useState<Step>('intro');
  const [mode, setMode] = useState<Mode>('biometric');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [help, setHelp] = useState<{ reason: 'none_enrolled' | 'no_strong'; screenLock: boolean }>({ reason: 'no_strong', screenLock: false });
  const [words, setWords] = useState<string[]>([]);
  const [showPin, setShowPin] = useState(false);
  const [pinOffered, setPinOffered] = useState(false);

  // Never keep the words around after this screen goes away.
  useEffect(() => () => setWords([]), []);
  const trust = usePhoneTrust();

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function startWords(nextMode: Mode) {
    // 3e-d-2: activation happens on your first (only) phone, so it is never
    // blocked (that would lock you out); a 🔴 phone gets a clear warning.
    if (!await trust.guard('warn', 'activating your account here', {
      note: 'Your Candy Key will be shown on this phone and could be copied. You can still activate; afterwards, make a new Candy Key from a safe phone as soon as you can.',
    })) return;
    setMode(nextMode);
    setWords(await generateCandyKey());
    setStep('words');
  }

  /** Step 1: register this phone (skipped if it already is, e.g. a retry). */
  const registerThisPhone = (allowScreenLock: boolean) => run(async () => {
    const existing = deviceRecordForUser(userId);
    if (existing && (await hasBiometricKey(existing.alias))) {
      await startWords(allowScreenLock ? 'screen_lock' : 'biometric');
      return;
    }
    const alias = chipKeyAlias(userId);
    const key = await createBiometricKey(alias, { allowScreenLock, invalidateOnNewBiometric: true });
    const sign = (c: Uint8Array) => biometricSign(alias, c, { title: 'Activate Sweet', subtitle: 'Confirm it’s you 🍬' });
    const deviceId = await registerPhone(await accessToken(), key.publicKey, sign);
    saveDeviceRecord(username, { userId, deviceId, alias });
    await startWords(allowScreenLock ? 'screen_lock' : 'biometric');
  });

  const checkPhone = () => run(async () => {
    const s = await biometricStatus();
    if (s.strong === 'available') {
      setStep('phone');
      return;
    }
    setHelp({ reason: s.strong === 'none_enrolled' ? 'none_enrolled' : 'no_strong', screenLock: s.screenLockKeys });
    setStep('phone-help');
  });

  /** Step 3: make the keys, keep the master key on this phone, lock a copy with the Candy Key. */
  const finish = () => run(async () => {
    setStep('saving');
    let ark: Uint8Array | null = null;
    try {
      const made = await createAccountKeys(userId, words);
      ark = made.ark;
      await saveArkOnDevice(userId, ark);
      await activateAccount(await accessToken(), mode, made.payload);
      if (!(await verifyArk(userId, ark, made.payload.identitySecrets))) throw new Error('self-check failed');
      // Name this phone in the Devices list (encrypted). Best effort.
      const rec = deviceRecordForUser(userId);
      if (rec) setDeviceLabel(await accessToken(), rec.deviceId, sealLabel(ark, userId, thisDeviceName())).catch(() => {});
      setWords([]);
      setStep('done');
    } catch (e) {
      setStep('words');
      throw e;
    } finally {
      if (ark) wipe(ark);
    }
  });

  const card = `rounded-3xl shadow-2xl p-6 space-y-5 bg-th-card/95 text-th-ink border border-th-border ${isLowPerfMode ? '' : 'backdrop-blur-sm'}`;
  const primary = 'w-full py-3 px-4 font-medium rounded-xl disabled:opacity-50 bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine';
  const secondary = 'w-full py-3 px-4 font-medium rounded-xl bg-th-secondary text-th-ink';

  return (
    <div className="fixed inset-0 z-[90] flex justify-center bg-gradient-to-br from-th-bg via-th-panel to-th-secondary overflow-y-auto">
      {/* my-auto: centred when it fits, scrolls from the top when taller than the screen (never cut off) */}
      <div className="w-full max-w-md px-4 py-8 my-auto">
        <div className={card}>
          {step !== 'saving' && step !== 'done' && (
            <div className="flex justify-end -mb-3">
              <button onClick={onClose} aria-label="Later" className="text-th-ink-faint hover:text-th-ink"><X className="w-5 h-5" /></button>
            </div>
          )}

          {step === 'intro' && !biometricSupported() && (
            <FinishInApp daysLeft={daysLeft} onNotNow={onClose} secondaryClass={secondary} />
          )}

          {step === 'intro' && biometricSupported() && (
            <>
              <Header icon={<ShieldCheck className="w-8 h-8 text-th-primary" />} title="Activate your account" />
              <p className="text-sm text-th-ink-soft text-center">
                Two quick steps make this account truly yours: your <b>fingerprint</b> on this phone, and a <b>Candy Key</b>, 12 secret words that can rescue your account if you ever lose your phone.
              </p>
              {daysLeft != null && (
                <p className="text-xs text-center text-th-ink-faint">Accounts that aren’t activated within {ACTIVATION_DAYS} days are deleted. {daysLeft} day{daysLeft === 1 ? '' : 's'} left.</p>
              )}
              <button className={primary} disabled={busy} onClick={checkPhone}>Let’s go 🍬</button>
            </>
          )}

          {step === 'phone' && (
            <>
              <Header icon={<Fingerprint className="w-8 h-8 text-th-primary" />} title="Your fingerprint" />
              <p className="text-sm text-th-ink-soft text-center">
                Sweet makes a key inside your phone’s security chip that only opens with your fingerprint. It never leaves the chip, not even Sweet can read it.
              </p>
              <button className={primary} disabled={busy} onClick={() => registerThisPhone(false)}>
                {busy ? 'Waiting for your fingerprint…' : 'Add my fingerprint'}
              </button>
            </>
          )}

          {step === 'phone-help' && (
            <>
              <Header icon={<Smartphone className="w-8 h-8 text-th-primary" />} title={help.reason === 'none_enrolled' ? 'No fingerprint yet' : 'No secure fingerprint'} />
              <p className="text-sm text-th-ink-soft text-center">
                {help.reason === 'none_enrolled'
                  ? 'Your phone has a fingerprint sensor but no fingerprint saved. Add one in your phone’s Settings, then come back.'
                  : 'This phone has no fingerprint sensor strong enough to guard a security-chip key. You can still protect your account:'}
              </p>
              {help.reason === 'none_enrolled' && (
                <button className={primary} disabled={busy} onClick={checkPhone}>I added it, try again</button>
              )}
              <button className={help.reason === 'none_enrolled' ? secondary : primary} disabled={busy} onClick={() => run(() => startWords('candy_key'))}>
                Use my Candy Key at login (strongest)
              </button>
              {help.screenLock && (
                <button className={secondary} disabled={busy} onClick={() => registerThisPhone(true)}>Use my phone’s screen lock (easier)</button>
              )}
            </>
          )}

          {step === 'words' && (
            <CandyKeySteps
              words={words}
              actionLabel="Activate"
              busy={busy}
              onConfirmed={finish}
              onCopyError={() => setError('Couldn’t copy. Please write the words down instead.')}
            />
          )}

          {step === 'saving' && (
            <>
              <Header icon={<div className="w-8 h-8 border-4 border-th-primary border-t-transparent rounded-full animate-spin" />} title="Locking it all up…" />
              <p className="text-sm text-th-ink-soft text-center">Making your account’s keys. This takes a few seconds.</p>
            </>
          )}

          {step === 'done' && (
            <>
              <Header icon={<ShieldCheck className="w-8 h-8 text-green-500" />} title="You’re all set 🎉" />
              <p className="text-sm text-th-ink-soft text-center">
                {mode === 'candy_key'
                  ? 'Your account is activated. When you log in, you’ll need your password and your Candy Key.'
                  : 'Your account is activated. Logging in now needs your password and your fingerprint.'}
              </p>
              {mode !== 'candy_key' && !pinOffered && (
                <div className="rounded-2xl border border-th-border bg-th-secondary/60 p-4 space-y-2 text-left">
                  <p className="text-sm font-semibold">Do family members have fingerprints on this phone?</p>
                  <p className="text-xs text-th-ink-soft">
                    Your phone accepts every fingerprint saved on it. We highly recommend adding a PIN (or any password you like) for important actions. Never for App Lock.
                  </p>
                  <button className="w-full py-2.5 rounded-xl text-sm font-semibold bg-th-card border border-th-border" onClick={() => setShowPin(true)}>
                    Add shared phone protection
                  </button>
                </div>
              )}
              {pinOffered && <p className="text-xs text-center text-green-600">Shared phone protection is on.</p>}
              <button className={primary} onClick={onDone}>{pinOffered || mode === 'candy_key' ? 'Continue' : 'Not now, continue'}</button>
              {showPin && (
                <PinSetupSheet userId={userId} hasPin={false} onClose={() => setShowPin(false)} onChanged={(on) => setPinOffered(on)} />
              )}
            </>
          )}

          {error && <p className="text-sm text-red-600 text-center">{error}</p>}
        </div>
      </div>
      {trust.element}
    </div>
  );
}

function Header({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className="p-4 rounded-[24px] bg-th-card border border-th-border shadow-lg">{icon}</div>
      <h2 className="text-xl font-extrabold tracking-tight">{title}</h2>
    </div>
  );
}
