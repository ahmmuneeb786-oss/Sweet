import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { isAndroidBrowser, formatSize, useAndroidRelease } from '../../lib/appRelease';

const DISMISS_KEY = 'sweet-appdl-banner-dismissed';

// One-line "Get the Sweet app" strip at the top of the chat list. Only for an
// Android phone's browser, only when a release exists, and gone for good
// (on this browser) once dismissed.
export function AppDownloadBanner() {
  const state = useAndroidRelease();
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });

  if (dismissed || !isAndroidBrowser() || state.status !== 'ready') return null;

  const dismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* ignore */ }
  };

  return (
    <div className="mb-3 flex items-center gap-2 rounded-xl border border-th-border bg-th-secondary px-3 py-2">
      <Download className="w-4 h-4 shrink-0 text-th-ink-soft" />
      <p className="flex-1 min-w-0 text-xs text-th-ink truncate">
        Get the Sweet app <span className="text-th-ink-soft">· {formatSize(state.release.sizeBytes)}</span>
      </p>
      <a
        href={state.release.url}
        download
        className="shrink-0 px-3 py-1 rounded-lg text-xs font-medium bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine hover:opacity-90"
      >
        Download
      </a>
      <button onClick={dismiss} aria-label="Hide this message" className="shrink-0 p-1 rounded-full text-th-ink-soft hover:bg-th-card-hover">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
