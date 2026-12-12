// Make a new Candy Key (Settings → Account → Sweet ID security). The old words
// stop working, and any recovery started with them is cancelled.
// Phone only: needs this phone's fingerprint (+ PIN if shared phone protection is on).
import { useState } from 'react';
import { KeyRound, ShieldCheck, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { usePerformance } from '../../contexts/PerformanceContext';
import { biometricErrorCode } from '../../lib/native/biometric';
import { generateCandyKey } from '../../lib/sweetId/candyKey';
import { replaceCandyKey } from '../../lib/sweetId/security';
import { CandyKeySteps } from './CandyKeySteps';
import { pinErrorText, usePinPrompt } from './PinPrompt';
import { usePhoneTrust } from './PhoneTrust';
import { attestPassForAction } from '../../lib/sweetId/attest';
import { SweetIdError } from '../../lib/sweetId/client';

export function NewCandyKeyFlow({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { isLowPerfMode } = usePerformance();
  const [step, setStep] = useState<'intro' | 'words' | 'saving' | 'done'>('intro');
  const [words, setWords] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const prompt = usePinPrompt();
  const trust = usePhoneTrust();

  async function start() {
    setError('');
    // 3e-d-2: the new words would be shown on this phone. A 🔴 phone stops here.
    if (!await trust.guard('block', 'making a new Candy Key')) {
      onClose();
      return;
    }
    setWords(await generateCandyKey());
    setStep('words');
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const t = (await supabase.auth.getSession()).data.session?.access_token ?? '';
      const pass = await attestPassForAction();
      const pinKey = await prompt.ask(t);
      setStep('saving');
      await replaceCandyKey(t, userId, words, pinKey, pass);
      setWords([]);
      setStep('done');
    } catch (e) {
      setStep('words');
      const bio = biometricErrorCode(e);
      const code = e instanceof SweetIdError ? e.code : '';
      if (code === 'phone_unsafe' || code === 'attest_required') {
        setError(code === 'phone_unsafe'
          ? 'This phone’s security chip shows it isn’t safe for a new Candy Key. Your old Candy Key still works.'
          : 'Sweet couldn’t check this phone’s security chip. Check your connection and try again. Your old Candy Key still works.');
        return;
      }
      if (code === 'network') {
        setError('No connection. Your old Candy Key still works. Try again.');
        return;
      }
      setError(pinErrorText(e) ?? (bio === 'CANCELLED' ? 'Fingerprint cancelled. Your old Candy Key still works.' : e instanceof Error && !/^[a-z_]+$/.test(e.message) ? e.message : 'Couldn’t save it. Your old Candy Key still works.'));
    } finally {
      setBusy(false);
    }
  }

  const primary = 'w-full py-3 px-4 font-medium rounded-xl disabled:opacity-50 bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine';
  return (
    <div className="fixed inset-0 z-[90] flex justify-center bg-gradient-to-br from-th-bg via-th-panel to-th-secondary overflow-y-auto">
      {/* my-auto: centred when it fits, scrolls from the top when taller than the screen (never cut off) */}
      <div className="w-full max-w-md px-4 py-8 my-auto">
        <div className={`rounded-3xl shadow-2xl p-6 space-y-5 bg-th-card/95 text-th-ink border border-th-border ${isLowPerfMode ? '' : 'backdrop-blur-sm'}`}>
          {step !== 'saving' && step !== 'done' && (
            <div className="flex justify-end -mb-3">
              <button onClick={() => { setWords([]); onClose(); }} aria-label="Close" className="text-th-ink-faint hover:text-th-ink"><X className="w-5 h-5" /></button>
            </div>
          )}
          {step === 'intro' && (
            <>
              <div className="flex flex-col items-center gap-3 text-center">
                <div className="p-4 rounded-[24px] bg-th-card border border-th-border shadow-lg"><KeyRound className="w-8 h-8 text-th-primary" /></div>
                <h2 className="text-xl font-extrabold tracking-tight">Make a new Candy Key</h2>
              </div>
              <p className="text-sm text-th-ink-soft text-center">
                You’ll get 12 new words. Your <b>old words stop working</b> right away, and any recovery someone started with them is cancelled.
                Do this if you lost your paper or think someone saw your words.
              </p>
              <button className={primary} onClick={start}>Make new words</button>
            </>
          )}
          {step === 'words' && (
            <CandyKeySteps
              words={words}
              actionLabel="Save new Candy Key"
              busy={busy}
              onConfirmed={save}
              onCopyError={() => setError('Couldn’t copy. Please write the words down instead.')}
            />
          )}
          {step === 'saving' && (
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="w-8 h-8 border-4 border-th-primary border-t-transparent rounded-full animate-spin" />
              <p className="text-sm text-th-ink-soft">Locking your account with the new words…</p>
            </div>
          )}
          {step === 'done' && (
            <>
              <div className="flex flex-col items-center gap-3 text-center">
                <ShieldCheck className="w-10 h-10 text-green-500" />
                <h2 className="text-xl font-extrabold">New Candy Key saved</h2>
                <p className="text-sm text-th-ink-soft">Only the new words work now. Throw away the old paper.</p>
              </div>
              <button className={primary} onClick={onClose}>Done</button>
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
