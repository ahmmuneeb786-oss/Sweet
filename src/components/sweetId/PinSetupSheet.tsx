// Shared phone protection: turn on / change / turn off the PIN.
// Offered at activation and in Settings → Account → Sweet ID security.
import { useState } from 'react';
import { Users } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { biometricErrorCode } from '../../lib/native/biometric';
import { removePin, setPin } from '../../lib/sweetId/security';
import { PIN_MIN_LENGTH } from '../../../supabase/functions/sweet-id/logic';
import { pinErrorText, usePinPrompt } from './PinPrompt';

async function token() {
  return (await supabase.auth.getSession()).data.session?.access_token ?? '';
}

export function PinSetupSheet({ userId, hasPin, onClose, onChanged }: {
  userId: string;
  hasPin: boolean;
  onClose: () => void;
  onChanged: (hasPin: boolean) => void;
}) {
  const [pin, setPinText] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const prompt = usePinPrompt();

  const tooShort = pin.length > 0 && pin.length < PIN_MIN_LENGTH;
  const mismatch = again.length > 0 && again !== pin;
  const ok = pin.length >= PIN_MIN_LENGTH && pin === again;

  function explain(e: unknown) {
    const p = pinErrorText(e);
    if (p) return p;
    const bio = biometricErrorCode(e);
    if (bio === 'CANCELLED') return 'Fingerprint cancelled. Nothing changed.';
    return e instanceof Error && !e.message.match(/^[a-z_]+$/) ? e.message : 'Something went wrong. Try again.';
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const t = await token();
      const oldKey = hasPin ? await prompt.ask(t) : undefined; // changing needs the current PIN
      const r = await setPin(t, userId, pin, oldKey);
      onChanged(r.hasPin);
      onClose();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
      setPinText('');
      setAgain('');
    }
  }

  async function turnOff() {
    setBusy(true);
    setError('');
    try {
      const t = await token();
      const key = await prompt.ask(t);
      if (!key) return;
      const r = await removePin(t, userId, key);
      onChanged(r.hasPin);
      onClose();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  const input = 'w-full px-4 py-3 border rounded-xl outline-none bg-th-input text-th-ink border-th-border focus:ring-2 focus:ring-th-primary/50';
  return (
    <div className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/30 p-4">
      <div className="w-full max-w-sm rounded-3xl bg-th-card text-th-ink border border-th-border shadow-2xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-th-secondary"><Users className="w-6 h-6 text-th-primary" /></div>
          <h3 className="font-bold">Shared phone protection</h3>
        </div>
        <p className="text-sm text-th-ink-soft">
          Your phone accepts <b>every fingerprint saved on it</b>. If family members’ fingerprints are on this phone, they could pass Sweet’s fingerprint check too.
          A PIN that only you know stops that. It’s asked only for important things: approving a new device, removing a device, changing your password and making a new Candy Key. Never for App Lock.
        </p>
        <input type="password" value={pin} onChange={(e) => setPinText(e.target.value)} placeholder={hasPin ? 'New PIN or password' : 'PIN or password'} className={`${input} ${tooShort ? 'border-red-500' : ''}`} />
        {tooShort && <p className="-mt-2 text-xs text-red-600">At least {PIN_MIN_LENGTH} characters.</p>}
        <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} placeholder="Type it again" className={`${input} ${mismatch ? 'border-red-500' : ''}`} />
        {mismatch && <p className="-mt-2 text-xs text-red-600">They don’t match.</p>}
        <button disabled={!ok || busy} onClick={save} className="w-full py-3 rounded-xl font-medium disabled:opacity-50 bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine">
          {busy ? 'Saving…' : hasPin ? 'Change PIN' : 'Turn on'}
        </button>
        {!ok && !tooShort && !mismatch && <p className="-mt-2 text-xs text-center text-th-ink-faint">Type the same PIN twice to continue. Saving asks for your fingerprint.</p>}
        {hasPin && (
          <button disabled={busy} onClick={turnOff} className="w-full py-2 rounded-xl text-sm font-medium text-th-danger">Turn off shared phone protection</button>
        )}
        {error && <p className="text-sm text-center text-red-600">{error}</p>}
        <button disabled={busy} onClick={onClose} className="w-full text-sm text-th-ink-soft">{hasPin ? 'Close' : 'Not now'}</button>
      </div>
      {prompt.element}
    </div>
  );
}
