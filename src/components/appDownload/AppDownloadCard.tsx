import { Smartphone } from 'lucide-react';
import { usePerformance } from '../../contexts/PerformanceContext';
import {
  canOfferDownload, isAndroidBrowser, isIosBrowser, useAndroidRelease,
} from '../../lib/appRelease';
import { AndroidDownloadButton, CopyAddressButton, releaseDetail } from './AndroidDownload';

// "Get the Android app" card for Settings. Website only: renders nothing
// inside the installed apps. Colours come from the active theme (th-*).
// The button + hint are shared with the web activation screen (AndroidDownload.tsx).
export function AppDownloadCard() {
  const state = useAndroidRelease();
  const { isLowPerfMode } = usePerformance();

  if (!canOfferDownload()) return null;

  const onAndroid = isAndroidBrowser();
  const onIos = isIosBrowser();

  return (
    <div className="rounded-xl border-2 border-th-border bg-th-card p-4">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center bg-th-secondary border border-th-border">
          <Smartphone className="w-5 h-5 text-th-ink-soft" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-medium text-th-ink">Get the Android app</h3>
          <p className={`text-xs mt-0.5 text-th-ink-soft ${state.status === 'loading' && !isLowPerfMode ? 'animate-pulse' : ''}`}>
            {releaseDetail(state)}
          </p>
        </div>
      </div>

      {onIos ? (
        <p className="mt-3 text-xs text-th-ink-soft">
          Sweet for iPhone isn&apos;t available yet. You can keep using Sweet right here in the browser.
        </p>
      ) : onAndroid ? (
        <AndroidDownloadButton state={state} />
      ) : (
        <>
          <p className="mt-3 text-xs text-th-ink-soft">
            Open this page on your Android phone to install the app. Copy the address and send it to yourself.
          </p>
          <CopyAddressButton />
        </>
      )}
    </div>
  );
}
