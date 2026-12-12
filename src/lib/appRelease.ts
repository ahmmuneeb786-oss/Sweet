import { useEffect, useState } from 'react';
import { isInstalledApp } from './platform';

// The Android app that the website offers for download.
//
// UI FIRST: the real source (Supabase Storage bucket + latest.json) is not
// built yet, so loadAndroidRelease() reports "not published". When the
// system exists, only that one function changes; the screens stay as they are.
// See docs/app-download/PROGRESS.md.

export interface AndroidRelease {
  version: string;
  url: string;
  sizeBytes: number;
  releasedAt: string; // ISO date
}

export type ReleaseState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; release: AndroidRelease };

const DEMO_KEY = 'sweet-appdl-demo';

/** Phone/tablet running Android in a browser (not inside the app). */
export function isAndroidBrowser(): boolean {
  return typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent) && !isInstalledApp();
}

export function isIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Only the website shows the download UI; the installed apps never do. */
export function canOfferDownload(): boolean {
  return !isInstalledApp();
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 100 * 1024 * 1024 ? 1 : 0)} MB`;
}

async function loadAndroidRelease(): Promise<ReleaseState> {
  // Developer preview only (never in a production build): localStorage
  // 'sweet-appdl-demo' = 'ready' | 'loading' lets the screens be reviewed.
  if (import.meta.env.DEV) {
    const demo = localStorage.getItem(DEMO_KEY);
    if (demo === 'loading') return new Promise(() => {});
    if (demo === 'ready') {
      return {
        status: 'ready',
        release: { version: '1.0', url: '#demo', sizeBytes: 14221372, releasedAt: '2026-12-12' },
      };
    }
  }
  return { status: 'unavailable' };
}

export function useAndroidRelease(): ReleaseState {
  const [state, setState] = useState<ReleaseState>({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    loadAndroidRelease()
      .then((s) => { if (alive) setState(s); })
      .catch(() => { if (alive) setState({ status: 'unavailable' }); });
    return () => { alive = false; };
  }, []);
  return state;
}
