import { useEffect, useState } from 'react';
import { isInstalledApp } from './platform';
import { supabaseUrl } from './supabase';

// The Android app that the website offers for download.
//
// Source: the public Supabase bucket `app-downloads` holds `latest.json` and
// `sweet-<version>.apk`, written only by scripts/publish-apk.mjs.
// See docs/app-download/PROGRESS.md and LATER_UPDATES.md.

export interface AndroidRelease {
  version: string;
  versionCode: number;
  url: string;
  sizeBytes: number;
  releasedAt: string; // ISO date
}

export type ReleaseState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; release: AndroidRelease };

const BUCKET = 'app-downloads';
const DEMO_KEY = 'sweet-appdl-demo';
const CACHE_KEY = 'sweet-appdl-release';
const FETCH_TIMEOUT_MS = 8000;
const MAX_APK_BYTES = 100 * 1024 * 1024;
const FILE_RE = /^sweet-[0-9A-Za-z._-]{1,32}\.apk$/;
const VERSION_RE = /^[0-9A-Za-z._-]{1,32}$/;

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

function bucketBase(base: string): string {
  return `${base.replace(/\/+$/, '')}/storage/v1/object/public/${BUCKET}`;
}

/**
 * Turns the raw latest.json into a release, or null if ANYTHING is off.
 * The download address is never taken from the file: it is built here from
 * the app's own Supabase address and a strictly checked file name, so a
 * changed json can never send users somewhere else.
 */
export function parseLatest(raw: unknown, base: string): AndroidRelease | null {
  if (!base || typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.schema !== 1) return null;
  const a = r.android as Record<string, unknown> | undefined;
  if (typeof a !== 'object' || a === null) return null;
  const { version, versionCode, file, sizeBytes, releasedAt } = a;
  if (typeof version !== 'string' || !VERSION_RE.test(version)) return null;
  if (typeof versionCode !== 'number' || !Number.isInteger(versionCode) || versionCode < 1) return null;
  if (typeof file !== 'string' || !FILE_RE.test(file)) return null;
  if (typeof sizeBytes !== 'number' || !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_APK_BYTES) return null;
  if (typeof releasedAt !== 'string' || Number.isNaN(Date.parse(releasedAt))) return null;
  if (typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) return null;
  return {
    version,
    versionCode,
    sizeBytes,
    releasedAt,
    // ?download=<name> makes Supabase send the file as a download.
    url: `${bucketBase(base)}/${file}?download=${encodeURIComponent(file)}`,
  };
}

function readCache(base: string): AndroidRelease | null {
  try {
    const s = localStorage.getItem(CACHE_KEY);
    return s ? parseLatest(JSON.parse(s), base) : null;
  } catch { return null; }
}

// Re-checked on every read, so a stale or edited copy can't slip through.
function writeCache(rawJson: unknown) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(rawJson)); } catch { /* storage full/blocked */ }
}
function clearCache() {
  try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
}

function demoState(): ReleaseState | null {
  // Developer preview only (never in a production build).
  if (!import.meta.env.DEV) return null;
  const demo = localStorage.getItem(DEMO_KEY);
  if (demo === 'loading') return { status: 'loading' };
  if (demo === 'ready') {
    return {
      status: 'ready',
      release: { version: '1.0', versionCode: 1, url: '#demo', sizeBytes: 14221372, releasedAt: '2026-12-12' },
    };
  }
  return null;
}

/** Stored copy first (offline-first rule), or null. */
function storedState(): ReleaseState | null {
  const demo = demoState();
  if (demo) return demo;
  const cached = readCache(supabaseUrl);
  return cached ? { status: 'ready', release: cached } : null;
}

async function refreshFromServer(): Promise<ReleaseState> {
  const demo = demoState();
  if (demo) return demo;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${bucketBase(supabaseUrl)}/latest.json`, { cache: 'no-cache', signal: ctl.signal });
    if (res.status === 404 || res.status === 400) { clearCache(); return { status: 'unavailable' }; } // not published (or withdrawn)
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    const release = parseLatest(raw, supabaseUrl);
    if (!release) { clearCache(); return { status: 'unavailable' }; }
    writeCache(raw);
    return { status: 'ready', release };
  } finally {
    clearTimeout(timer);
  }
}

export function useAndroidRelease(): ReleaseState {
  const [state, setState] = useState<ReleaseState>(() => storedState() ?? { status: 'loading' });
  useEffect(() => {
    // Only the website offers downloads: don't even ask the server elsewhere.
    if (!canOfferDownload()) return;
    let alive = true;
    refreshFromServer()
      .then((s) => { if (alive) setState(s); })
      .catch(() => {
        // Offline / server trouble: keep the stored copy if there is one.
        if (alive) setState((cur) => (cur.status === 'loading' ? { status: 'unavailable' } : cur));
      });
    return () => { alive = false; };
  }, []);
  return state;
}
