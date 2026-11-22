// Key pinning: the first time this device sees a contact's account keys, it
// remembers a fingerprint of them. If the server ever hands out different
// keys for that person, the chat shows a warning (a hacked server swapping
// keys to read messages would be caught here, and by Candy Check).
import { hashParts, toHex } from '../crypto';

/** One-way fingerprint of someone's public account keys. */
export function keyFingerprint(identitySignPub: Uint8Array, identityHybridPub: Uint8Array): string {
  return toHex(hashParts('id.pin', identitySignPub, identityHybridPub));
}

export type Pins = Record<string, string>; // userId -> fingerprint

/** Compares fresh fingerprints with the pinned ones. New contacts get pinned
 * (trust on first use); a CHANGED fingerprint is reported and NOT replaced
 * until the user accepts it (accepting is a later UI step). */
export function checkPins(pins: Pins, seen: Record<string, string>): { pins: Pins; changed: string[] } {
  const next: Pins = { ...pins };
  const changed: string[] = [];
  for (const [userId, fp] of Object.entries(seen)) {
    if (!next[userId]) next[userId] = fp;
    else if (next[userId] !== fp) changed.push(userId);
  }
  return { pins: next, changed };
}

/** The user accepted someone's new keys (after Candy Check / talking to them). */
export function acceptPin(pins: Pins, userId: string, fp: string): Pins {
  return { ...pins, [userId]: fp };
}

const pinsKey = (me: string) => `sweet.e2e.pins.${me}`;

export function loadPins(me: string): Pins {
  try {
    const raw = JSON.parse(localStorage.getItem(pinsKey(me)) ?? '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function savePins(me: string, pins: Pins): void {
  try {
    localStorage.setItem(pinsKey(me), JSON.stringify(pins));
  } catch {
    /* storage full / blocked: pins are re-learned next time */
  }
}
