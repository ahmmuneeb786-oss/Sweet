// Shared phone PIN prompt. Only appears when the account has Shared phone
// protection on, and only for important actions (owner's rule: never for
// App Lock). The PIN is turned into a key on this phone; the PIN itself
// never leaves it.
import { useCallback, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { getPinStatus, pinKeyFor } from '../../lib/sweetId/security';
import { SweetIdError } from '../../lib/sweetId/client';

export class PinCancelled extends Error {
  constructor() {
    super('pin_cancelled');
  }
}

/** Human text for PIN errors coming back from the server (or null if it isn't one). */
export function pinErrorText(e: unknown): string | null {
  if (e instanceof PinCancelled) return 'Cancelled.';
  if (e instanceof SweetIdError) {
    if (e.code === 'bad_pin') {
      const left = Number(e.data.triesLeft);
      return Number.isFinite(left) ? `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Wrong PIN.';
    }
    if (e.code === 'pin_locked') return 'Too many wrong PINs. Try again in 15 minutes.';
    if (e.code === 'pin_required') return 'Your PIN is needed for this.';
  }
  return null;
}

/**
 * const pin = usePinPrompt();
 * const pinKey = await pin.ask(token);   // undefined when no PIN is set
 * ...render {pin.element}
 */
export function usePinPrompt() {
  const [open, setOpen] = useState<{ params: string; resolve: (key: string | null) => void } | null>(null);

  const ask = useCallback(async (accessToken: string): Promise<string | undefined> => {
    const st = await getPinStatus(accessToken);
    if (!st.hasPin || !st.params) return undefined;
    if (st.lockedUntil) throw new SweetIdError('pin_locked');
    const params = st.params;
    const key = await new Promise<string | null>((resolve) => setOpen({ params, resolve }));
    setOpen(null);
    if (key === null) throw new PinCancelled();
    return key;
  }, []);

  const element = open ? <PinModal params={open.params} onDone={open.resolve} /> : null;
  return { ask, element };
}

function PinModal({ params, onDone }: { params: string; onDone: (key: string | null) => void }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (!pin) return;
    setBusy(true);
    try {
      onDone(await pinKeyFor(pin, params));
    } finally {
      setPin('');
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm rounded-3xl bg-th-card text-th-ink border border-th-border shadow-2xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-th-secondary"><KeyRound className="w-6 h-6 text-th-primary" /></div>
          <div>
            <h3 className="font-bold">Enter your PIN</h3>
            <p className="text-xs text-th-ink-soft">Shared phone protection is on for this account.</p>
          </div>
        </div>
        <input
          type="password"
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && confirm()}
          placeholder="PIN or password"
          className="w-full px-4 py-3 border rounded-xl outline-none bg-th-input text-th-ink border-th-border focus:ring-2 focus:ring-th-primary/50"
        />
        <button
          disabled={!pin || busy}
          onClick={confirm}
          className="w-full py-3 rounded-xl font-medium disabled:opacity-50 bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine"
        >
          {busy ? 'Checking…' : 'Confirm'}
        </button>
        <button disabled={busy} onClick={() => onDone(null)} className="w-full text-sm text-th-ink-soft">Cancel</button>
      </div>
    </div>
  );
}
