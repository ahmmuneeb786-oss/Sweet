// Shown instead of the activation steps when this place cannot activate (any
// browser, the desktop app). Activation needs the fingerprint key in the phone
// chip, which only the Android app has. The honest message depends on where
// the user is (pickActivationPlace). Plan: docs/signup/TASK_WEB_ACTIVATION.md.
// Only "Not now" closes it: no Log out button here (owner's decision, 2026-12-16).
import { Smartphone } from 'lucide-react';
import { useAndroidRelease } from '../../lib/appRelease';
import { activationPlaceHere } from '../../lib/activationHint';
import { ACTIVATION_DAYS } from '../../../supabase/functions/sweet-id/logic';
import { AndroidDownloadButton, CopyAddressButton, releaseDetail } from '../appDownload/AndroidDownload';

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="space-y-2">
      {items.map((t, i) => (
        <li key={t} className="flex items-start gap-3 text-sm text-th-ink-soft">
          <span className="w-6 h-6 shrink-0 rounded-full bg-th-secondary border border-th-border text-th-ink text-xs font-bold flex items-center justify-center">{i + 1}</span>
          <span className="pt-0.5">{t}</span>
        </li>
      ))}
    </ol>
  );
}

/** "N days left before an unactivated account is deleted", shown above the action button. */
function DaysLeft({ daysLeft }: { daysLeft?: number | null }) {
  if (daysLeft == null) return null;
  return (
    <p className="text-xs text-center text-th-ink-faint">
      {daysLeft} day{daysLeft === 1 ? '' : 's'} left before an unactivated account is deleted.
    </p>
  );
}

/** Android browser: its own component so the release lookup (a hook) only runs here. */
function AndroidBrowserBody({ daysLeft }: { daysLeft?: number | null }) {
  const state = useAndroidRelease();
  return (
    <>
      <Steps items={[
        'Download and install the Sweet app.',
        'Open it and log in with the same username and password.',
        'Follow the activation steps: it takes about a minute.',
      ]} />
      <DaysLeft daysLeft={daysLeft} />
      <div className="rounded-xl border border-th-border bg-th-secondary/40 p-3">
        <p className="text-xs text-th-ink-soft">{releaseDetail(state)}</p>
        <AndroidDownloadButton state={state} />
      </div>
    </>
  );
}

export function FinishInApp({ daysLeft, onNotNow, secondaryClass }: {
  daysLeft?: number | null;
  onNotNow: () => void;
  secondaryClass: string;
}) {
  const place = activationPlaceHere();

  return (
    <>
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="p-4 rounded-[24px] bg-th-card border border-th-border shadow-lg"><Smartphone className="w-8 h-8 text-th-primary" /></div>
        <h2 className="text-xl font-extrabold tracking-tight">
          {place === 'iphone_browser' ? 'Sweet for iPhone isn’t ready yet' : 'Finish setting up in the Sweet app'}
        </h2>
        <p className="text-sm text-th-ink-soft">
          {place === 'iphone_browser'
            ? 'Your account is saved, but it can’t be activated on an iPhone yet.'
            : 'Your account is saved. Activation uses your phone’s fingerprint, so it happens in the app.'}
        </p>
      </div>

      {place === 'android_browser' && <AndroidBrowserBody daysLeft={daysLeft} />}

      {place === 'iphone_browser' && (
        <>
          <div className="rounded-xl border border-th-border bg-th-secondary/40 p-3 space-y-2 text-sm text-th-ink-soft">
            <p>There is no Sweet app for iPhone yet, and we don’t have a date.</p>
            <p>You can keep using Sweet in this browser with the limits shown earlier. Accounts that aren’t activated are deleted after {ACTIVATION_DAYS} days.</p>
          </div>
          <DaysLeft daysLeft={daysLeft} />
        </>
      )}

      {(place === 'desktop_browser' || place === 'installed_other') && (
        <>
          <Steps items={[
            'Install Sweet on your Android phone and log in there.',
            'Activate your account on the phone.',
            'Then link this computer from your phone.',
          ]} />
          {place === 'desktop_browser' && (
            <p className="text-xs text-th-ink-soft">Open this page on your phone to install the app. Copy the address and send it to yourself.</p>
          )}
          <DaysLeft daysLeft={daysLeft} />
          {place === 'desktop_browser' && <CopyAddressButton />}
        </>
      )}

      {/* Its own block with a divider, so it never touches the buttons above. */}
        <button className={secondaryClass} onClick={onNotNow}>Not now</button>
    </>
  );
}
