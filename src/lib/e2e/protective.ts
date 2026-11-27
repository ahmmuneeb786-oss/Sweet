// Protective mode (3e-d-1): on while Sweet's own checks find this phone rooted
// or modified (src/lib/native/integrity.ts switches it). It stays on even after
// the user turns on the "Rooted device" switch (owner, PHASE3_PLAN §12.4 A).
//
// While on:
//   - fresh chat keys every hour, only in hours this device locks something
//     (messages, reactions, read markers). Saved with the normal `time` reason,
//     never `protective`, so the server can't tell the phone is rooted (Q-3e-d-4).
//   - unlocked chat keys / key bundles are kept 10 s instead of 60 s, and wiped
//     by a timer (not only on the next use).
//   - the send chain is wiped ~30 s after the last send.
//   - keys are wiped when the app pauses / the screen turns off (App.tsx).
// The OTHER person is told nothing.

let on = false;
const listeners = new Set<(on: boolean) => void>();

export const PROTECTIVE_KEY_TTL_MS = 10_000;
export const PROTECTIVE_CHAIN_IDLE_MS = 30_000;

export function protectiveMode(): boolean {
  return on;
}

export function setProtectiveMode(value: boolean): void {
  if (value === on) return;
  on = value;
  for (const fn of listeners) {
    try {
      fn(on);
    } catch {
      /* keep notifying the rest */
    }
  }
}

export function onProtectiveChange(fn: (on: boolean) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** How long an unlocked key may stay in memory. */
export function keyTtl(normalMs: number): number {
  return on ? Math.min(normalMs, PROTECTIVE_KEY_TTL_MS) : normalMs;
}
