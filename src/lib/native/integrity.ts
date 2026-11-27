// Rooted / modified phone check, runtime (3e-d-1). Native side:
// android/app/src/main/java/com/sweet/app/SweetIntegrityPlugin.java.
// Rules (pure, tested): integrityRules.ts. Plan: PHASE3_PLAN §15.5.
//
// - Runs on every app open and when Sweet comes back to the front (cheap, a
//   few ms, background thread, no network).
// - Offline first: the last result is kept on this phone and applied at once
//   on start, before the new check finishes.
// - The "Rooted device" switch is stored ONLY on this phone (the server never
//   learns the phone is rooted). It remembers which findings it was turned on
//   for; a new kind of finding brings the warning back.
// - Phone app only. The website / PC have no such checks.
// - Test switch: Local Storage `sweet.dev.fakeRoot` = "su" (or a comma list of
//   kinds, e.g. "su,hooking") fakes findings on any platform. Remove it after testing.
import { registerPlugin } from '@capacitor/core';
import { isNativeApp, nativePlatform } from '../platform';
import { setProtectiveMode } from '../e2e/protective';
import { ackAfterCheck, cleanKinds, integrityView, type FindingKind, type IntegrityView } from './integrityRules';

interface SweetIntegrityPlugin {
  check(): Promise<{ kinds: string[] }>;
  /** 3e-d-2: the chip's certificate chain for a fresh key holding `challenge` (standard base64). */
  attest(o: { challenge: string }): Promise<{ chain: string[] }>;
}

/** 3e-d-2: hardware attestation chain (standard base64 DER, leaf first), or
 * [] when this phone can't make one (old phone, no chip support, not a phone). */
export async function attestationChain(challenge: Uint8Array): Promise<string[]> {
  if (!integrityChecksAvailable()) return [];
  try {
    let s = '';
    for (const b of challenge) s += String.fromCharCode(b);
    return (await Native.attest({ challenge: btoa(s) })).chain ?? [];
  } catch {
    return [];
  }
}
const Native = registerPlugin<SweetIntegrityPlugin>('SweetIntegrity');

const FOUND_KEY = 'sweet.integrity.found'; // {kinds, at}
const ACK_KEY = 'sweet.integrity.ack'; // {kinds, at}
const FAKE_KEY = 'sweet.dev.fakeRoot';

export function integrityChecksAvailable(): boolean {
  return isNativeApp() && nativePlatform() === 'android';
}

function readKinds(key: string): FindingKind[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? cleanKinds(JSON.parse(raw)?.kinds) : [];
  } catch {
    return [];
  }
}
function writeKinds(key: string, kinds: FindingKind[]): void {
  try {
    if (kinds.length) localStorage.setItem(key, JSON.stringify({ kinds, at: Date.now() }));
    else localStorage.removeItem(key);
  } catch {
    /* storage blocked: still works for this session */
  }
}
function fakeKinds(): FindingKind[] {
  try {
    const raw = localStorage.getItem(FAKE_KEY);
    return raw ? cleanKinds(raw.split(',').map((s) => s.trim())) : [];
  } catch {
    return [];
  }
}

let found: FindingKind[] = readKinds(FOUND_KEY);
let acked: FindingKind[] = readKinds(ACK_KEY);
let view: IntegrityView = integrityView(found, acked);
const listeners = new Set<(v: IntegrityView) => void>();

function publish(): void {
  view = integrityView(found, acked);
  setProtectiveMode(view.protective);
  for (const fn of listeners) {
    try {
      fn(view);
    } catch {
      /* keep notifying */
    }
  }
}
// Apply the saved result at once (offline first): protective mode is on from the first moment.
setProtectiveMode(view.protective);

export function integrityState(): IntegrityView {
  return view;
}

export function onIntegrityChange(fn: (v: IntegrityView) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let running: Promise<IntegrityView> | null = null;
let lastRun = 0;

/** Runs the checks (at most once every 5 s) and updates the saved result. */
export function checkIntegrity(force = false): Promise<IntegrityView> {
  if (running) return running;
  if (!force && Date.now() - lastRun < 5_000) return Promise.resolve(view);
  running = (async () => {
    let kinds: FindingKind[] = [];
    let ok = true;
    if (integrityChecksAvailable()) {
      try {
        kinds = cleanKinds((await Native.check()).kinds);
      } catch {
        ok = false; // the check itself failed: keep the last saved result
      }
    }
    if (ok) {
      found = cleanKinds([...kinds, ...fakeKinds()]);
      acked = ackAfterCheck(found, acked);
      writeKinds(FOUND_KEY, found);
      writeKinds(ACK_KEY, acked);
    }
    lastRun = Date.now();
    publish();
    return view;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** The "Rooted device" switch. On = covers everything found right now. */
export function setRootedSwitch(value: boolean): void {
  acked = value ? [...found] : [];
  writeKinds(ACK_KEY, acked);
  publish();
}
