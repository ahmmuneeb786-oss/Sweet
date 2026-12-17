import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { formatSize, type ReleaseState } from '../../lib/appRelease';

// Shared by Settings' AppDownloadCard and the web activation screen, so the
// button states (checking / not published / ready) and the install hint are
// written once. Colours come from the active theme (th-*).

/** Text under the title: version + size, or why there is nothing to download. */
export function releaseDetail(state: ReleaseState): string {
  if (state.status === 'loading') return 'Checking for the latest version…';
  if (state.status === 'unavailable') return 'The Android app isn’t published yet.';
  return `Version ${state.release.version} · ${formatSize(state.release.sizeBytes)}`;
}

/** Download button (disabled with a reason when nothing is published) + the "allow installs" hint. */
export function AndroidDownloadButton({ state }: { state: ReleaseState }) {
  const [started, setStarted] = useState(false);
  const ready = state.status === 'ready';
  return (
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
  );
}

/** "Copy page address": for sending the link to your phone. */
export function CopyAddressButton() {
  const [copied, setCopied] = useState(false);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked: the text above still tells them what to do */ }
  };
  return (
    <button
      onClick={copyLink}
      className="mt-3 w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-th-border bg-th-secondary text-th-on-secondary hover:bg-th-card-hover transition-colors font-medium"
    >
      {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
      {copied ? 'Address copied' : 'Copy page address'}
    </button>
  );
}
