// 3e-d-1: "This phone looks rooted or modified" warning. Shown on every app
// open (and when something new is found) until the "Rooted device" switch is
// on for everything found. Protective mode is on either way (it stays on after
// the switch). Plan: PHASE3_PLAN §15.5. Runtime: src/lib/native/integrity.ts.
import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { checkIntegrity, integrityState, onIntegrityChange, setRootedSwitch } from '../../lib/native/integrity';
import { FINDING_TEXT, type FindingKind } from '../../lib/native/integrityRules';
import { useNotify } from '../../contexts/NotificationContext';

// "Remind me next time" hides these kinds until the next app open (module
// memory = this run of the app only).
const dismissedThisOpen = new Set<FindingKind>();

export function RootedDeviceWarning() {
  const [view, setView] = useState(integrityState);
  const [, force] = useState(0);
  const { showSuccess } = useNotify();

  useEffect(() => {
    const off = onIntegrityChange(setView);
    void checkIntegrity(true);
    return () => {
      off();
    };
  }, []);

  const showing = view.unacked.filter((k) => !dismissedThisOpen.has(k));
  if (!showing.length) return null;

  // Something was already accepted before → this is a NEW finding.
  const isNew = view.kinds.length > view.unacked.length;

  const later = () => {
    for (const k of view.unacked) dismissedThisOpen.add(k);
    force((n) => n + 1);
  };
  const turnOn = () => {
    setRootedSwitch(true);
    showSuccess('"Rooted device" is on. Protective mode stays on while this phone is rooted.');
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-3xl bg-th-card text-th-ink border border-th-border shadow-2xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-th-danger/10"><ShieldAlert className="w-6 h-6 text-th-danger" /></div>
          <h3 className="font-bold">{isNew ? 'Sweet found something new on this phone' : 'This phone looks rooted or modified'}</h3>
        </div>

        <ul className="space-y-2">
          {view.unacked.map((k) => (
            <li key={k} className="rounded-xl border border-th-border p-3">
              <span className="block text-sm font-medium">{FINDING_TEXT[k].title}</span>
              <span className="block text-xs text-th-ink-soft">{FINDING_TEXT[k].detail}</span>
            </li>
          ))}
        </ul>

        <div className="space-y-2 text-sm text-th-ink-soft">
          <p>
            <b className="text-th-ink">What this means:</b> on a normal phone, every app is kept in its own locked box. On a rooted or
            modified phone, other apps (or spyware) can look inside Sweet while it’s open, including the keys that unlock your chats.
          </p>
          <p>
            <b className="text-th-ink">What Sweet does:</b> protective mode is on. Your chat keys change every hour while you chat and
            are wiped from memory within seconds. Nobody else is told.
          </p>
          <p>
            If you changed this phone yourself and understand the risk, turn on “Rooted device”. This warning stops; protective mode
            stays on. You can change it in Settings → Account → Sweet ID security.
          </p>
        </div>

        <button
          onClick={turnOn}
          className="w-full py-3 px-4 font-medium rounded-xl bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine"
        >
          I understand, turn on “Rooted device”
        </button>
        <button onClick={later} className="w-full text-sm text-th-ink-soft">Remind me next time</button>
      </div>
    </div>
  );
}
