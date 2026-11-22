import { useEffect } from 'react';
import { Lock, X, KeyRound, ShieldCheck } from 'lucide-react';
import { usePerformance } from '../contexts/PerformanceContext';

interface E2eInfoSheetProps {
  /** The other person's name; ignored for Saved Messages. */
  name: string;
  /** Saved Messages (a chat with yourself). */
  isSelf: boolean;
  onClose: () => void;
  /** Opens Candy Check (3e-b); omitted where there's nobody to check with. */
  onCandyCheck?: () => void;
}

/**
 * "Messages are end-to-end encrypted" explanation (3e-a). Wording approved by
 * the owner on 2026-11-22 (the "what the server still sees" part was removed
 * on purpose). Rendered inside the chat, so it uses the chat's theme colours.
 * Performance levels: no animation and no blur on reduced/minimal.
 */
export function E2eInfoSheet({ name, isSelf, onClose, onCandyCheck }: E2eInfoSheetProps) {
  const { isLowPerfMode } = usePerformance();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const who = name || 'this person';

  return (
    <div className="fixed inset-0 z-[90] flex items-end md:items-center justify-center" role="dialog" aria-modal="true" aria-labelledby="e2e-info-title">
      <div className={`absolute inset-0 bg-black/50 ${isLowPerfMode ? '' : 'backdrop-blur-sm'}`} onClick={onClose} />
      <div
        className={`relative w-full md:max-w-md max-h-[85vh] overflow-y-auto rounded-t-3xl md:rounded-3xl p-5 pb-6 shadow-2xl border bg-th-card border-th-border text-th-ink ${
          isLowPerfMode ? '' : 'animate-in slide-in-from-bottom-4 md:zoom-in-95 duration-200'
        }`}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-full bg-th-secondary flex items-center justify-center flex-shrink-0">
              <Lock className="w-4 h-4 text-th-link" />
            </div>
            <h3 id="e2e-info-title" className="font-bold text-lg">End-to-end encrypted</h3>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-full hover:bg-th-card-hover text-th-ink-soft">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 text-sm leading-relaxed">
          <section className="flex gap-3">
            <ShieldCheck className="w-5 h-5 mt-0.5 text-th-link flex-shrink-0" />
            <div>
              <p className="font-semibold">{isSelf ? 'Only you can read your Saved Messages.' : `Only you and ${who} can read this chat.`}</p>
              <p className="text-th-ink-soft mt-1">
                Messages, replies, reactions, GIFs and read ticks are locked on your phone before they leave, and only{' '}
                {isSelf ? 'your own devices' : `${who}’s devices`} can unlock them. Not even Sweet can read them.
              </p>
            </div>
          </section>

          <section className="flex gap-3">
            <KeyRound className="w-5 h-5 mt-0.5 text-th-link flex-shrink-0" />
            <div>
              <p className="font-semibold">Keys change by themselves</p>
              <p className="text-th-ink-soft mt-1">
                Keys change by themselves every day in active chats. If you think someone may have stolen today’s key for
                this chat, tap <b className="text-th-ink">Refresh keys</b> in the chat menu (⋮) to make a new one.
              </p>
            </div>
          </section>

          {!isSelf && onCandyCheck && (
            <section className="flex gap-3">
              <span className="w-5 text-center text-base leading-5 flex-shrink-0" aria-hidden>🍬</span>
              <div>
                <p className="font-semibold">Candy Check</p>
                <p className="text-th-ink-soft mt-1">
                  Compare a short code of candies with {who} in person or on a call, to be sure nobody is in the middle.
                </p>
                <button onClick={onCandyCheck} className="mt-2 text-sm font-bold text-th-link">
                  Open Candy Check →
                </button>
              </div>
            </section>
          )}
        </div>

        <button
          onClick={onClose}
          className="mt-5 w-full py-3 rounded-2xl font-bold bg-th-primary text-th-on-primary active:scale-[0.98] transition-transform"
        >
          Got it
        </button>
      </div>
    </div>
  );
}
