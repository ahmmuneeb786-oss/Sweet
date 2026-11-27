// 3e-d-2: the chip check before important actions, with its two sheets.
//   guard('block', …): Candy Key actions (new Candy Key, recovery). A 🔴 phone
//     gets an explanation and the action stops (owner, 2026-11-26).
//   guard('warn', …): activation, approving a device, changing the password.
//     A 🔴 phone gets a warning and may continue.
// Usage: const trust = usePhoneTrust(); if (!await trust.guard('block', 'making a new Candy Key')) return; … {trust.element}
import { useCallback, useState } from 'react';
import { ShieldAlert, ShieldX } from 'lucide-react';
import { checkThisPhone, TRUST_REASON_TEXT } from '../../lib/sweetId/attest';

type Mode = 'block' | 'warn';
interface Open {
  mode: Mode;
  action: string;
  note?: string;
  reasons: string[];
  resolve: (ok: boolean) => void;
}

export function reasonList(reasons: string[]): string {
  const t = reasons.map((r) => TRUST_REASON_TEXT[r]).filter(Boolean);
  return t.length ? t.join('; ') : 'its security chip reports a problem';
}

export function usePhoneTrust() {
  const [open, setOpen] = useState<Open | null>(null);
  const [checking, setChecking] = useState(false);

  /** true = go ahead. 'warn': a failed check (offline, server error) never stops
   * you. 'block': a failed check stops you too, because the Candy Key would be
   * shown or typed on a phone nobody could check (fixed 2026-11-27). */
  const guard = useCallback(async (mode: Mode, action: string, o: { note?: string; signedIn?: boolean } = {}): Promise<boolean> => {
    setChecking(true);
    let reasons: string[] | null = null;
    try {
      const r = await checkThisPhone({ wantPass: false, signedIn: o.signedIn });
      if (r.level === 'red') reasons = r.reasons;
    } catch (e) {
      console.warn('[Sweet] phone chip check failed', (e as { code?: string })?.code ?? e);
      if (mode === 'block') reasons = ['check_failed'];
    } finally {
      setChecking(false);
    }
    if (!reasons) return true;
    const ok = await new Promise<boolean>((resolve) => setOpen({ mode, action, note: o.note, reasons: reasons!, resolve }));
    setOpen(null);
    return ok;
  }, []);

  const element = (
    <>
      {checking && (
        <div className="fixed inset-0 z-[96] flex items-center justify-center bg-black/30 p-4">
          <div className="rounded-2xl bg-th-card text-th-ink border border-th-border px-5 py-4 text-sm shadow-xl">Checking this phone’s security chip…</div>
        </div>
      )}
      {open && <TrustSheet {...open} />}
    </>
  );
  return { guard, element };
}

function TrustSheet({ mode, action, note, reasons, resolve }: Open) {
  const block = mode === 'block';
  if (reasons.includes('check_failed')) {
    return (
      <div className="fixed inset-0 z-[96] flex items-end sm:items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-sm rounded-3xl bg-th-card text-th-ink border border-th-border shadow-2xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-2xl bg-th-secondary"><ShieldAlert className="w-6 h-6 text-th-primary" /></div>
            <h3 className="font-bold">Couldn’t check this phone</h3>
          </div>
          <p className="text-sm text-th-ink-soft">
            Before <b className="text-th-ink">{action}</b>, Sweet asks this phone’s security chip whether the phone is safe for your
            Candy Key. That check didn’t work right now. Check your internet connection and try again.
          </p>
          <button onClick={() => resolve(false)} className="w-full py-3 px-4 font-medium rounded-xl bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine">
            OK
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-[96] flex items-end sm:items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-3xl bg-th-card text-th-ink border border-th-border shadow-2xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-th-danger/10">
            {block ? <ShieldX className="w-6 h-6 text-th-danger" /> : <ShieldAlert className="w-6 h-6 text-th-danger" />}
          </div>
          <h3 className="font-bold">{block ? 'Not on this phone' : 'This phone may not be safe'}</h3>
        </div>
        <p className="text-sm text-th-ink-soft">
          This phone’s security chip shows that <b className="text-th-ink">{reasonList(reasons)}</b>. On a phone like this, spyware could
          watch the screen and copy what you type.
        </p>
        {block ? (
          <p className="text-sm text-th-ink-soft">
            To keep your account safe, <b className="text-th-ink">{action}</b> is blocked on this phone, because it shows or asks for your
            Candy Key. Do it on another phone, or after this phone’s bootloader is locked again and its original system is back.
          </p>
        ) : (
          <p className="text-sm text-th-ink-soft">
            {note ?? `Continue with ${action} only if you trust this phone.`}
          </p>
        )}
        {block ? (
          <button onClick={() => resolve(false)} className="w-full py-3 px-4 font-medium rounded-xl bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine">
            OK
          </button>
        ) : (
          <>
            <button onClick={() => resolve(false)} className="w-full py-3 px-4 font-medium rounded-xl bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine">
              Cancel
            </button>
            <button onClick={() => resolve(true)} className="w-full text-sm text-th-danger">Continue anyway</button>
          </>
        )}
      </div>
    </div>
  );
}
