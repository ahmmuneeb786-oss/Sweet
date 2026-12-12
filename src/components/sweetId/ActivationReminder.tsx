// "Activate your account" reminder: shown on every app open until a Sweet ID
// account is activated (owner's rule: warn on each open, delete after 7 days).
// It also notices when this account no longer exists on the server (deleted,
// or the test-data wipe at switch-over) and signs this device out cleanly.
import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { getStatus, SweetIdError, type SweetStatus } from '../../lib/sweetId/client';
import { ActivationFlow } from './ActivationFlow';
import { useAuth } from '../../contexts/AuthContext';
import { useNotify } from '../../contexts/NotificationContext';
import { deviceRecordForUser, saveDeviceRecord } from '../../lib/sweetId/device';
import { wipeThisDevice } from '../../lib/sweetId/localWipe';
import { relockMyOldMessages } from '../../lib/e2e/relockOld';
import { packOldKeys } from '../../lib/e2e/keyArchive';
import { usePerformance } from '../../contexts/PerformanceContext';
import { resetE2eCaches } from '../../lib/e2e/messages';
import { finishInterruptedReset } from '../../lib/sweetId/keyReset';

/** True only when the auth server itself says this session's account is gone
 * (never on a network problem), so a bad connection can't wipe a device. */
async function accountIsGone(): Promise<boolean> {
  const { error } = await supabase.auth.getUser();
  return !!error && [401, 403, 404].includes(Number((error as { status?: number }).status));
}

export function ActivationReminder({ userId, username }: { userId: string; username: string | null | undefined }) {
  const [status, setStatus] = useState<SweetStatus | null>(null);
  const [view, setView] = useState<'reminder' | 'flow' | 'hidden'>('reminder');
  const { signOut } = useAuth();
  const { showInfo } = useNotify();
  const { perfLevel } = usePerformance();

  useEffect(() => {
    let cancelled = false;
    const signOutGone = async () => {
      await wipeThisDevice(userId);
      showInfo('This account no longer exists, so this device has been signed out.');
      await signOut();
    };
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      try {
        const rec = deviceRecordForUser(userId);
        const s = await getStatus(data.session.access_token, rec?.deviceId);
        if (cancelled) return;
        // Every account is a Sweet ID account now: none on the server = it's gone.
        if (!s.sweetId && await accountIsGone()) {
          await signOutGone();
          return;
        }
        // The session knows which device this is: fix a stale remembered id.
        if (rec && s.sessionDeviceId && s.sessionDeviceId !== rec.deviceId) {
          saveDeviceRecord(username ?? '', { ...rec, deviceId: s.sessionDeviceId });
        }
        // Removed from another device: delete this device's keys and sign out.
        if (rec && s.deviceStatus === 'removed' && !s.sessionDeviceId) {
          await wipeThisDevice(userId);
          showInfo('This device was removed from your account, so it has been signed out.');
          await signOut();
          return;
        }
        setStatus(s);
        // 3c-d: messages sent before activation get encrypted (background; stops for good once done).
        if (s.sweetId && s.activated) {
          // 3e-e: a "Reset my keys" cut short (crash / lost connection) is finished here.
          void finishInterruptedReset(userId);
          void relockMyOldMessages(userId);
          // 3e-c: pack old key copies into one bundle per chat (idle time, at most once a day).
          void packOldKeys(userId, { minimal: perfLevel === 'minimal' });
        }
      } catch (e) {
        if (!cancelled && e instanceof SweetIdError && e.code === 'unauthorized' && await accountIsGone()) {
          await signOutGone();
        }
        /* otherwise offline: try again next open */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (!status?.sweetId || status.activated || view === 'hidden' || !username) return null;

  if (view === 'flow') {
    return (
      <ActivationFlow
        userId={userId}
        username={username}
        daysLeft={status.daysLeft}
        onDone={() => {
          setStatus({ ...status, activated: true });
          resetE2eCaches(); // "not activated" was cached before this moment
          void relockMyOldMessages(userId, { justActivated: true });
          window.dispatchEvent(new Event('sweet-activated')); // open chats drop the "not activated" bar
          setView('hidden');
        }}
        onClose={() => setView('hidden')}
      />
    );
  }

  const days = status.daysLeft ?? 0;
  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/30 p-4">
      <div className="w-full max-w-sm rounded-3xl bg-th-card text-th-ink border border-th-border shadow-2xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-th-secondary"><ShieldAlert className="w-6 h-6 text-th-primary" /></div>
          <div>
            <h3 className="font-bold">Activate your account</h3>
            <p className="text-sm text-th-ink-soft">{days} day{days === 1 ? '' : 's'} left</p>
          </div>
        </div>
        <p className="text-sm text-th-ink-soft">
          Until it’s activated, your account can have 1 friend and send 10 messages a day, and it’s deleted after 7 days. It takes about a minute.
        </p>
        <button
          onClick={() => setView('flow')}
          className="w-full py-3 px-4 font-medium rounded-xl bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine"
        >
          Activate now
        </button>
        <button onClick={() => setView('hidden')} className="w-full text-sm text-th-ink-soft">Later</button>
      </div>
    </div>
  );
}
