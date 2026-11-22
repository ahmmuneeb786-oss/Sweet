// Settings → Account → "Sweet ID security": shared phone protection, a new
// Candy Key, and changing the password. Sweet ID accounts only.
import { useEffect, useState } from 'react';
import { ChevronRight, KeyRound, Lock, Users } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { biometricSupported } from '../../lib/native/biometric';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { getPinStatus } from '../../lib/sweetId/security';
import { PinSetupSheet } from './PinSetupSheet';
import { NewCandyKeyFlow } from './NewCandyKeyFlow';
import { ChangePasswordSheet } from './ChangePasswordSheet';

export function SecuritySection({ userId }: { userId: string }) {
  const [hasPin, setHasPin] = useState<boolean | null>(null);
  const [open, setOpen] = useState<'pin' | 'candy' | 'password' | null>(null);
  const isPhone = biometricSupported() && !!deviceRecordForUser(userId)?.alias;

  useEffect(() => {
    (async () => {
      try {
        const t = (await supabase.auth.getSession()).data.session?.access_token ?? '';
        setHasPin((await getPinStatus(t)).hasPin);
      } catch {
        setHasPin(null);
      }
    })();
  }, [userId]);

  const row = (icon: JSX.Element, title: string, sub: string, onClick: (() => void) | null) => (
    <button
      disabled={!onClick}
      onClick={onClick ?? undefined}
      className="w-full p-4 flex items-center justify-between rounded-xl bg-th-card border border-th-border text-left disabled:opacity-60"
    >
      <span className="flex items-center gap-3">
        {icon}
        <span>
          <span className="block font-medium text-th-ink">{title}</span>
          <span className="block text-xs text-th-ink-soft">{sub}</span>
        </span>
      </span>
      {onClick && <ChevronRight className="w-5 h-5 text-th-link" />}
    </button>
  );

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-bold text-th-ink-soft px-1">Sweet ID security</h3>
      {row(
        <Users className="w-5 h-5 text-th-ink-soft" />,
        'Shared phone protection',
        hasPin === null ? 'Checking…' : isPhone ? (hasPin ? 'On: a PIN guards important actions' : 'Off. Recommended if family fingerprints are on this phone') : 'Set it up on your phone',
        isPhone && hasPin !== null ? () => setOpen('pin') : null,
      )}
      {row(
        <KeyRound className="w-5 h-5 text-th-ink-soft" />,
        'Make a new Candy Key',
        isPhone ? 'Old words stop working' : 'Do this on your phone',
        isPhone ? () => setOpen('candy') : null,
      )}
      {row(<Lock className="w-5 h-5 text-th-ink-soft" />, 'Change password', 'Current password + Candy Key or approval', () => setOpen('password'))}

      {open === 'pin' && hasPin !== null && (
        <PinSetupSheet userId={userId} hasPin={hasPin} onClose={() => setOpen(null)} onChanged={setHasPin} />
      )}
      {open === 'candy' && <NewCandyKeyFlow userId={userId} onClose={() => setOpen(null)} />}
      {open === 'password' && <ChangePasswordSheet userId={userId} onClose={() => setOpen(null)} />}
    </div>
  );
}
