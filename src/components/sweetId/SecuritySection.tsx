// Settings → Account → "Sweet ID security": shared phone protection, a new
// Candy Key, and changing the password. Sweet ID accounts only.
import { useEffect, useState } from 'react';
import { ChevronRight, KeyRound, Lock, RotateCcw, ShieldAlert, Users } from 'lucide-react';
import { ResetKeysFlow } from './ResetKeysFlow';
import { cachedResetInfo, resetInfo, type ResetInfo } from '../../lib/sweetId/keyReset';
import { shortDuration } from '../../lib/e2e/refresh';
import { integrityState, onIntegrityChange, setRootedSwitch } from '../../lib/native/integrity';
import { FINDING_TEXT } from '../../lib/native/integrityRules';
import { useConfirm } from '../../contexts/ConfirmContext';
import { supabase } from '../../lib/supabase';
import { biometricSupported } from '../../lib/native/biometric';
import { deviceRecordForUser } from '../../lib/sweetId/device';
import { getPinStatus } from '../../lib/sweetId/security';
import { PinSetupSheet } from './PinSetupSheet';
import { NewCandyKeyFlow } from './NewCandyKeyFlow';
import { ChangePasswordSheet } from './ChangePasswordSheet';

export function SecuritySection({ userId }: { userId: string }) {
  const [hasPin, setHasPin] = useState<boolean | null>(null);
  const [open, setOpen] = useState<'pin' | 'candy' | 'password' | 'reset' | null>(null);
  const isPhone = biometricSupported() && !!deviceRecordForUser(userId)?.alias;
  // 3e-e: last reset + the 72-hour wait (offline first: the saved copy, then the server)
  const [resetInfoState, setResetInfo] = useState<ResetInfo | null>(() => cachedResetInfo(userId));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    void (async () => {
      try {
        const t = (await supabase.auth.getSession()).data.session?.access_token ?? '';
        if (t) setResetInfo(await resetInfo(t, userId));
      } catch {
        /* offline: keep the saved copy */
      }
    })();
    const timer = window.setInterval(() => setNow(Date.now()), 60_000); // the "in 41 h" text stays right
    return () => window.clearInterval(timer);
  }, [userId]);
  const nextAt = resetInfoState?.nextAt ? Date.parse(resetInfoState.nextAt) : 0;
  const resetWait = nextAt > now ? nextAt - now : 0;
  const lastResetAt = resetInfoState?.lastReset ? Date.parse(resetInfoState.lastReset) : 0;
  const resetSubtitle = !isPhone
    ? 'Do this on your phone (the one with your fingerprint)'
    : resetWait
      ? `Last reset ${shortDuration(now - lastResetAt)} ago. You can reset again in ${shortDuration(resetWait)}`
      : lastResetAt
        ? `Last reset ${shortDuration(now - lastResetAt)} ago. New keys + new Candy Key if yours were stolen`
        : 'Never used. New keys + new Candy Key if yours were stolen';
  const [integrity, setIntegrity] = useState(integrityState);
  const confirm = useConfirm();
  useEffect(() => onIntegrityChange(setIntegrity), []);

  const toggleRooted = async () => {
    if (integrity.switchOn) {
      setRootedSwitch(false); // off = the warning comes back on the next open
      return;
    }
    const ok = await confirm({
      title: 'Turn on “Rooted device”?',
      message:
        'Other apps or spyware on a rooted or modified phone can look inside Sweet while it’s open. With this on, Sweet stops warning you on every open. Protective mode stays on: chat keys change every hour while you chat and are wiped from memory within seconds.',
      confirmLabel: 'I understand, turn on',
    });
    if (ok) setRootedSwitch(true);
  };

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
      {integrity.kinds.length > 0 && (
        // 3e-d-1: only shown when Sweet's own checks found something on this phone.
        <button
          onClick={toggleRooted}
          role="switch"
          aria-checked={integrity.switchOn}
          className="w-full p-4 flex items-center justify-between gap-3 rounded-xl bg-th-card border border-th-border text-left"
        >
          <span className="flex items-center gap-3">
            <ShieldAlert className="w-5 h-5 text-th-danger shrink-0" />
            <span>
              <span className="block font-medium text-th-ink">Rooted device</span>
              <span className="block text-xs text-th-ink-soft">
                {integrity.switchOn
                  ? 'On: no warning. Protective mode stays on while this phone is rooted.'
                  : integrity.kinds.length > integrity.unacked.length
                    ? `Something new was found (${integrity.unacked.map((k) => FINDING_TEXT[k].title).join(', ')}). Turn on again to accept it.`
                    : `Found: ${integrity.kinds.map((k) => FINDING_TEXT[k].title).join(', ')}. Off: you’re warned on every open.`}
              </span>
            </span>
          </span>
          <span className={`relative w-11 h-6 rounded-full shrink-0 ${integrity.switchOn ? 'bg-th-primary' : 'bg-th-border'}`}>
            <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow ${integrity.switchOn ? 'left-[22px]' : 'left-0.5'}`} />
          </span>
        </button>
      )}
      {row(
        <KeyRound className="w-5 h-5 text-th-ink-soft" />,
        'Make a new Candy Key',
        isPhone ? 'Old words stop working' : 'Do this on your phone',
        isPhone ? () => setOpen('candy') : null,
      )}
      {row(<Lock className="w-5 h-5 text-th-ink-soft" />, 'Change password', 'Current password + Candy Key or approval', () => setOpen('password'))}
      {row(
        <RotateCcw className="w-5 h-5 text-th-danger" />,
        'Reset my keys',
        resetSubtitle,
        isPhone && !resetWait ? () => setOpen('reset') : null,
      )}

      {open === 'pin' && hasPin !== null && (
        <PinSetupSheet userId={userId} hasPin={hasPin} onClose={() => setOpen(null)} onChanged={setHasPin} />
      )}
      {open === 'candy' && <NewCandyKeyFlow userId={userId} onClose={() => setOpen(null)} />}
      {open === 'password' && <ChangePasswordSheet userId={userId} onClose={() => setOpen(null)} />}
      {open === 'reset' && <ResetKeysFlow userId={userId} onClose={() => { setOpen(null); setResetInfo(cachedResetInfo(userId)); }} />}
    </div>
  );
}
