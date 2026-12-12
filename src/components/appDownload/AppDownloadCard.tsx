import { useState } from 'react';
import { Check, Copy, Download, Smartphone } from 'lucide-react';
import { usePerformance } from '../../contexts/PerformanceContext';
import {
  canOfferDownload, formatSize, isAndroidBrowser, isIosBrowser, useAndroidRelease,
} from '../../lib/appRelease';

// "Get the Android app" card for Settings. Website only: renders nothing
// inside the installed apps. Colours come from the active theme (th-*).
export function AppDownloadCard() {
  const state = useAndroidRelease();
  const { isLowPerfMode } = usePerformance();
  const [started, setStarted] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!canOfferDownload()) return null;

  const onAndroid = isAndroidBrowser();
  const onIos = isIosBrowser();
  const ready = state.status === 'ready';

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked: the hint text still tells them what to do */ }
  };

  let detail: string;
  if (state.status === 'loading') detail = 'Checking for the latest version…';
  else if (state.status === 'unavailable') detail = 'The Android app isn’t published yet.';
  else detail = `Version ${state.release.version} · ${formatSize(state.release.sizeBytes)}`;

  return (
    <div className="rounded-xl border-2 border-th-border bg-th-card p-4">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center bg-th-secondary border border-th-border">
          <Smartphone className="w-5 h-5 text-th-ink-soft" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-medium text-th-ink">Get the Android app</h3>
          <p className={`text-xs mt-0.5 text-th-ink-soft ${state.status === 'loading' && !isLowPerfMode ? 'animate-pulse' : ''}`}>
            {detail}
          </p>
        </div>
      </div>

      {onIos ? (
        <p className="mt-3 text-xs text-th-ink-soft">
          Sweet for iPhone isn&apos;t available yet. You can keep using Sweet right here in the browser.
        </p>
      ) : onAndroid ? (
        <>
          {ready ? (
            <a
              href={state.release.url}
              download
              onClick={() => setStarted(true)}
              className="mt-3 w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine hover:opacity-90 transition-opacity font-medium"
            >
              <Download className="w-4 h-4" />
              Download app
            </a>
          ) : (
            <button
              disabled
              aria-disabled="true"
              className="mt-3 w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-th-secondary text-th-on-secondary border border-th-border opacity-60 cursor-not-allowed font-medium"
            >
              <Download className="w-4 h-4" />
              {state.status === 'loading' ? 'Checking…' : 'Not available yet'}
            </button>
          )}
          {started && ready && (
            <p className="mt-3 text-xs text-th-ink-soft">
              When the download finishes, open the file. If Android asks, allow installs from this browser (you can turn it off again afterwards).
            </p>
          )}
        </>
      ) : (
        <>
          <p className="mt-3 text-xs text-th-ink-soft">
            Open this page on your Android phone to install the app. Copy the address and send it to yourself.
          </p>
          <button
            onClick={copyLink}
            className="mt-3 w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-th-border bg-th-secondary text-th-on-secondary hover:bg-th-card-hover transition-colors font-medium"
          >
            {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Address copied' : 'Copy page address'}
          </button>
        </>
      )}
    </div>
  );
}
