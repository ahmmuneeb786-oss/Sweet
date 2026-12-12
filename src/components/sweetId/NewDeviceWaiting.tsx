// The NEW device's side of Candy Match: "approve me from your phone".
// Resumes after the app is closed (requests live up to 3 hours).
import { useEffect, useRef, useState } from 'react';
import { Smartphone, ShieldX, Clock } from 'lucide-react';
import { usePerformance } from '../../contexts/PerformanceContext';
import { cancelPendingLogin, pollPendingLogin, type PendingLogin, type PendingProgress } from '../../lib/sweetId/candyMatch';
import { finishNewDevice } from '../../lib/sweetId/finishLogin';

function timeLeft(expiresAt: string): string {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return 'expired';
  const m = Math.ceil(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

export function NewDeviceWaiting({ pending, onExit }: { pending: PendingLogin; onExit: () => void }) {
  const { isLowPerfMode } = usePerformance();
  const [progress, setProgress] = useState<PendingProgress>({ status: 'asking' });
  const [note, setNote] = useState('');
  const [, setTick] = useState(0); // re-render the countdown
  const finishing = useRef(false);
  const lastStatus = useRef<PendingProgress['status']>('asking');

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;

    async function finish(done: Extract<PendingProgress, { status: 'done' }>) {
      finishing.current = true;
      await finishNewDevice({ username: pending.username, ...done });
    }

    async function step() {
      if (stopped || finishing.current) return;
      try {
        const p = await pollPendingLogin(pending);
        if (stopped) return;
        setProgress(p);
        lastStatus.current = p.status;
        setNote('');
        if (p.status === 'done') {
          await finish(p);
          return;
        }
        if (p.status === 'denied' || p.status === 'expired' || p.status === 'gone') return;
      } catch {
        setNote('Connection trouble. Still trying…');
      }
      // Faster while candies are being compared; slower in the background and on low-end phones.
      const base = lastStatus.current === 'matching' ? 2500 : 4000;
      const delay = document.hidden ? 15000 : isLowPerfMode ? base * 1.75 : base;
      timer = window.setTimeout(step, delay);
    }
    step();
    const clock = window.setInterval(() => setTick((t) => t + 1), 30_000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearInterval(clock);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.pendingId]);

  const card = `rounded-3xl shadow-2xl p-6 space-y-5 bg-th-card/95 text-th-ink border border-th-border ${isLowPerfMode ? '' : 'backdrop-blur-sm'}`;
  const primary = 'w-full py-3 px-4 font-medium rounded-xl bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine';

  async function cancel() {
    await cancelPendingLogin(pending);
    onExit();
  }

  return (
    <div className="fixed inset-0 z-[90] flex justify-center bg-gradient-to-br from-th-bg via-th-panel to-th-secondary overflow-y-auto">
      {/* my-auto: centred when it fits, scrolls from the top when taller than the screen (never cut off) */}
      <div className="w-full max-w-md px-4 py-8 my-auto">
        <div className={card}>
          {(progress.status === 'asking' || progress.status === 'done') && (
            <>
              <Head icon={<Smartphone className="w-8 h-8 text-th-primary" />} title="Approve from your phone" />
              <p className="text-sm text-th-ink-soft text-center">
                Open Sweet on your phone. You’ll find a sign-in request in your chat with <b>Sweet</b>. Tap <b>“This was me”</b> there.
              </p>
              <div className="flex items-center justify-center gap-2 text-xs text-th-ink-faint">
                <Clock className="w-4 h-4" /> Request expires in {timeLeft(pending.expiresAt)}
              </div>
              <p className="text-xs text-th-ink-faint text-center">You can close Sweet; this request waits for you.</p>
            </>
          )}

          {progress.status === 'matching' && (
            <>
              <Head icon={<span className="text-3xl">🍬</span>} title="Do the candies match?" />
              {progress.candies ? (
                <>
                  <div className="flex justify-center gap-3 text-5xl py-2" aria-label="Your candies">
                    {progress.candies.map((c, i) => <span key={i}>{c}</span>)}
                  </div>
                  <p className="text-sm text-th-ink-soft text-center">
                    Your phone shows 4 candies too. If they’re the <b>same, in the same order</b>, approve on your phone. If not, deny it there.
                  </p>
                </>
              ) : (
                <p className="text-sm text-th-ink-soft text-center">Getting the candies ready…</p>
              )}
            </>
          )}

          {progress.status === 'denied' && (
            <>
              <Head icon={<ShieldX className="w-8 h-8 text-red-500" />} title="Sign-in denied" />
              <p className="text-sm text-th-ink-soft text-center">This sign-in was denied on your phone, or the request was cancelled.</p>
              <button className={primary} onClick={cancel}>Back to login</button>
            </>
          )}

          {(progress.status === 'expired' || progress.status === 'gone') && (
            <>
              <Head icon={<Clock className="w-8 h-8 text-th-ink-faint" />} title="Request expired" />
              <p className="text-sm text-th-ink-soft text-center">Requests last 3 hours. Log in again to send a new one.</p>
              <button className={primary} onClick={cancel}>Back to login</button>
            </>
          )}

          {(progress.status === 'asking' || progress.status === 'matching') && (
            <button className="w-full text-sm text-th-ink-soft" onClick={cancel}>Cancel request</button>
          )}
          {note && <p className="text-xs text-center text-th-ink-faint">{note}</p>}
        </div>
      </div>
    </div>
  );
}

function Head({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className="p-4 rounded-[24px] bg-th-card border border-th-border shadow-lg">{icon}</div>
      <h2 className="text-xl font-extrabold tracking-tight">{title}</h2>
    </div>
  );
}
