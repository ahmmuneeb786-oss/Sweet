// The 24-hour safety wait of a Candy Key recovery. Resumes after restarts;
// finishes by itself once the wait is over (if nobody cancelled it).
import { useEffect, useRef, useState } from 'react';
import { Clock, ShieldX, Hourglass } from 'lucide-react';
import { usePerformance } from '../../contexts/PerformanceContext';
import { abortRecovery, clearRecovery, stepRecovery, type RecoveryProgress, type RecoveryState } from '../../lib/sweetId/recovery';
import { finishNewDevice } from '../../lib/sweetId/finishLogin';

function left(readyAt: string) {
  const ms = new Date(readyAt).getTime() - Date.now();
  if (ms <= 0) return null;
  const m = Math.ceil(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

export function RecoveryWaiting({ state, onExit }: { state: RecoveryState; onExit: () => void }) {
  const { isLowPerfMode } = usePerformance();
  const [p, setP] = useState<RecoveryProgress>({ status: 'waiting', readyAt: state.readyAt });
  const [note, setNote] = useState('');
  const [, tick] = useState(0);
  const done = useRef(false);

  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    async function step() {
      if (stop || done.current) return;
      try {
        const r = await stepRecovery(state);
        if (stop) return;
        setP(r);
        setNote('');
        if (r.status === 'done') {
          done.current = true;
          await finishNewDevice({ username: state.username, ...r });
          return;
        }
        if (r.status !== 'waiting') return;
        // Check once a minute; right on time when the wait is about to end.
        const msLeft = new Date(r.readyAt).getTime() - Date.now();
        timer = window.setTimeout(step, Math.max(3000, Math.min(60_000, msLeft + 1500)));
      } catch (e) {
        setNote(e instanceof Error && e.message.startsWith('This device') ? e.message : 'Connection trouble. Still trying…');
        timer = window.setTimeout(step, 20_000);
      }
    }
    step();
    const clock = window.setInterval(() => tick((t) => t + 1), 30_000);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      window.clearInterval(clock);
    };
  }, [state]);

  async function leave() {
    await clearRecovery();
    onExit();
  }

  const primary = 'w-full py-3 px-4 font-medium rounded-xl bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine';
  const remaining = p.status === 'waiting' ? left(p.readyAt) : null;

  return (
    <div className="fixed inset-0 z-[90] flex justify-center bg-gradient-to-br from-th-bg via-th-panel to-th-secondary overflow-y-auto">
      {/* my-auto: centred when it fits, scrolls from the top when taller than the screen (never cut off) */}
      <div className="w-full max-w-md px-4 py-8 my-auto">
        <div className={`rounded-3xl shadow-2xl p-6 space-y-5 bg-th-card/95 text-th-ink border border-th-border text-center ${isLowPerfMode ? '' : 'backdrop-blur-sm'}`}>
          {(p.status === 'waiting' || p.status === 'done') && (
            <>
              <Hourglass className="w-10 h-10 mx-auto text-th-primary" />
              <h2 className="text-xl font-extrabold">Safety wait</h2>
              {remaining ? (
                <>
                  <p className="text-3xl font-black">{remaining}</p>
                  <p className="text-sm text-th-ink-soft">
                    Every device on your account has been told. If nobody cancels, you’re back in automatically when the wait ends. You can close Sweet; just open it again later.
                  </p>
                </>
              ) : (
                <p className="text-sm text-th-ink-soft">Finishing your recovery…</p>
              )}
            </>
          )}
          {p.status === 'cancelled' && (
            <>
              <ShieldX className="w-10 h-10 mx-auto text-red-500" />
              <h2 className="text-xl font-extrabold">Recovery cancelled</h2>
              <p className="text-sm text-th-ink-soft">It was cancelled from one of the account’s devices.</p>
              <button className={primary} onClick={leave}>Back to login</button>
            </>
          )}
          {(p.status === 'expired' || p.status === 'gone') && (
            <>
              <Clock className="w-10 h-10 mx-auto text-th-ink-faint" />
              <h2 className="text-xl font-extrabold">Recovery ended</h2>
              <p className="text-sm text-th-ink-soft">This recovery is no longer available. You can start a new one.</p>
              <button className={primary} onClick={leave}>Back to login</button>
            </>
          )}
          {p.status === 'waiting' && <button className="w-full text-sm text-th-ink-soft" onClick={async () => { await abortRecovery(state); onExit(); }}>Stop recovery</button>}
          {note && <p className="text-xs text-th-ink-faint">{note}</p>}
        </div>
      </div>
    </div>
  );
}
