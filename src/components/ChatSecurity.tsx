import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, X, ShieldCheck, ShieldAlert } from 'lucide-react';
import { usePerformance } from '../contexts/PerformanceContext';
import type { ContactSecurity } from '../lib/e2e/contactSecurity';

// Candy Check + key-change warning screens (3e-b). Rendered inside the chat,
// so they use the chat's theme colours. Performance levels: no animation and
// no blur on reduced/minimal.

function Sheet({ title, icon, onClose, children }: { title: string; icon: ReactNode; onClose: () => void; children: ReactNode }) {
  const { isLowPerfMode } = usePerformance();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[90] flex items-end md:items-center justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`absolute inset-0 bg-black/50 ${isLowPerfMode ? '' : 'backdrop-blur-sm'}`} onClick={onClose} />
      <div
        className={`relative w-full md:max-w-md max-h-[88vh] overflow-y-auto rounded-t-3xl md:rounded-3xl p-5 pb-6 shadow-2xl border bg-th-card border-th-border text-th-ink ${
          isLowPerfMode ? '' : 'animate-in slide-in-from-bottom-4 md:zoom-in-95 duration-200'
        }`}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-full bg-th-secondary flex items-center justify-center flex-shrink-0">{icon}</div>
            <h3 className="font-bold text-lg leading-tight">{title}</h3>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-full hover:bg-th-card-hover text-th-ink-soft flex-shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const btnPrimary = 'w-full py-3 rounded-2xl font-bold bg-th-primary text-th-on-primary active:scale-[0.98] transition-transform';
const btnSecondary = 'w-full py-3 rounded-2xl font-bold bg-th-secondary text-th-on-secondary border border-th-border active:scale-[0.98] transition-transform';
const btnDanger = 'w-full py-3 rounded-2xl font-bold text-th-danger border border-th-danger/40 active:scale-[0.98] transition-transform';

// ── Warning bar under the chat header ───────────────────────────────────────

/** Stays in the chat until the new keys are accepted or checked (owner,
 * Q-3e-b-1). Smaller on the phone. Tapping the text explains it. */
export function KeyChangeBar({ name, onExplain, onCheck, onAccept }: {
  name: string;
  onExplain: () => void;
  onCheck: () => void;
  onAccept: () => void;
}) {
  return (
    <div className="px-3 md:px-6 py-1.5 md:py-2.5 border-b border-th-danger/30 bg-th-danger/10 text-th-ink z-10" role="alert">
      <div className="max-w-6xl mx-auto flex items-center gap-2 md:gap-3">
        <button type="button" onClick={onExplain} className="flex items-center gap-2 min-w-0 flex-1 text-left">
          <AlertTriangle className="w-4 h-4 md:w-5 md:h-5 text-th-danger flex-shrink-0" />
          <span className="min-w-0">
            <span className="block text-xs md:text-sm font-bold truncate">{name}’s security keys changed</span>
            <span className="hidden md:block text-xs text-th-ink-soft truncate">
              They may have reset their keys, or someone may be trying to listen in. Tap to learn more.
            </span>
            <span className="md:hidden block text-[10px] text-th-ink-soft truncate">Tap to learn more</span>
          </span>
        </button>
        <button
          type="button"
          onClick={onCheck}
          className="flex-shrink-0 px-2.5 md:px-3.5 py-1 md:py-1.5 rounded-full text-[11px] md:text-xs font-bold bg-th-primary text-th-on-primary active:scale-95 transition-transform"
        >
          Check candies
        </button>
        <button
          type="button"
          onClick={onAccept}
          className="flex-shrink-0 px-2.5 md:px-3.5 py-1 md:py-1.5 rounded-full text-[11px] md:text-xs font-bold border border-th-border bg-th-card text-th-ink active:scale-95 transition-transform"
        >
          Accept
        </button>
      </div>
    </div>
  );
}

// ── "What does this mean?" ──────────────────────────────────────────────────

export function KeyChangeExplainSheet({ name, onCheck, onAccept, onClose }: {
  name: string;
  onCheck: () => void;
  onAccept: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={`${name}’s security keys changed`} icon={<ShieldAlert className="w-4 h-4 text-th-danger" />} onClose={onClose}>
      <div className="space-y-3 text-sm leading-relaxed">
        <p>
          <b>Most likely:</b> {name} pressed <b>Reset my keys</b>, for example after losing a phone or worrying about a hack.
          That’s safe.
        </p>
        <p>
          <b>Less likely, but possible:</b> someone, for example a hacker who broke into Sweet’s server, put their own key in
          place of {name}’s to read your messages.
        </p>
        <p>
          <b>How to be sure:</b> do a <b>Candy Check</b>. Compare the candies with {name} in person or on a call. If they match,
          everything is fine and this warning goes away.
        </p>
        <p className="text-th-ink-soft">Until then you can keep chatting, but don’t send anything private.</p>
      </div>
      <div className="mt-5 space-y-2">
        <button onClick={onCheck} className={btnPrimary}>Check candies</button>
        <button onClick={onAccept} className={btnSecondary}>Accept the new keys</button>
      </div>
    </Sheet>
  );
}

// ── Accept without checking ─────────────────────────────────────────────────

export function KeyChangeAcceptSheet({ name, onCheck, onAcceptAnyway, onClose }: {
  name: string;
  onCheck: () => void;
  onAcceptAnyway: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet title="Accept without checking?" icon={<AlertTriangle className="w-4 h-4 text-th-danger" />} onClose={onClose}>
      <div className="space-y-3 text-sm leading-relaxed">
        <p>
          If a hacker swapped {name}’s keys, accepting them lets the hacker read what you send in this chat from now on.
        </p>
        <p>
          A <b>Candy Check</b> takes a minute and makes sure: compare the candies with {name} in person or on a call.
        </p>
      </div>
      <div className="mt-5 space-y-2">
        <button onClick={onCheck} className={btnPrimary}>Check candies</button>
        <button onClick={onAcceptAnyway} className={btnDanger}>Accept anyway, I take the risk</button>
        <button onClick={onClose} className="w-full py-2 text-sm text-th-ink-soft">Cancel</button>
      </div>
    </Sheet>
  );
}

// ── Candy Check ─────────────────────────────────────────────────────────────

export function CandyCheckSheet({ name, security, onMatch, onClose }: {
  name: string;
  security: ContactSecurity;
  onMatch: () => void;
  onClose: () => void;
}) {
  const [mismatch, setMismatch] = useState(false);

  if (mismatch) {
    return (
      <Sheet title="The candies don’t match" icon={<ShieldAlert className="w-4 h-4 text-th-danger" />} onClose={onClose}>
        <div className="space-y-3 text-sm leading-relaxed">
          <p>The keys your phone has for {name} aren’t the ones on {name}’s phone.</p>
          <p>
            <b>Maybe one of you just reset keys</b> and a phone hasn’t caught up yet. Close this chat on both phones, open it
            again and compare once more.
          </p>
          <p>
            <b>If they still don’t match,</b> someone may be in the middle. Don’t send anything private in this chat, and talk to{' '}
            {name} in person.
          </p>
        </div>
        <div className="mt-5 space-y-2">
          <button onClick={() => setMismatch(false)} className={btnPrimary}>Compare again</button>
          <button onClick={onClose} className={btnSecondary}>Close</button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={`Candy Check with ${name}`} icon={<ShieldCheck className="w-4 h-4 text-th-link" />} onClose={onClose}>
      <div className="rounded-2xl bg-th-secondary border border-th-border px-3 py-4 text-center">
        <div className="text-3xl md:text-4xl tracking-wider leading-relaxed" aria-label="Candies">
          {security.code.emoji.join(' ')}
        </div>
        {/* Monospace so 0/o and 1/l look different when read out loud. */}
        <div className="mt-2 text-xl md:text-2xl font-bold font-mono tracking-[0.15em] select-all" aria-label="Characters">
          {security.code.text}
        </div>
      </div>
      <div className="mt-4 space-y-2 text-sm leading-relaxed">
        <p>
          Open <b>Candy Check</b> on {name}’s phone too (chat menu ⋮ → Candy Check). Both phones must show exactly the same
          candies and characters.
        </p>
        <ul className="list-disc pl-5 space-y-1 text-th-ink-soft">
          <li><b className="text-th-ink">Together:</b> look at both screens side by side.</li>
          <li><b className="text-th-ink">Far apart:</b> on a voice or video call, read your code out loud while {name} checks their screen.</li>
          <li>Or send a screenshot through <b className="text-th-ink">another app</b> (not this chat), like SMS or email.</li>
        </ul>
        <p className="text-th-ink-soft text-xs">
          The code is made only from your two public keys. It can’t reveal anything secret, so it’s safe to read it out loud.
        </p>
        {security.checked && security.checkedAt && (
          <p className="text-xs font-semibold text-th-link flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" /> You checked these on {new Date(security.checkedAt).toLocaleDateString()}.
          </p>
        )}
      </div>
      <div className="mt-5 space-y-2">
        <button onClick={onMatch} className={btnPrimary}>It matches ✅</button>
        <button onClick={() => setMismatch(true)} className={btnSecondary}>It doesn’t match</button>
      </div>
    </Sheet>
  );
}
