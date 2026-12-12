// A locked photo has no web address the phone may open: it lives in the private
// `locked-media` bucket and is opened with the file key. But the rest of the app
// (bubbles, gallery viewer, storage tab, clean-up, keepsakes) works with a "src"
// string per image. So a locked photo gets a STABLE LOCAL id that looks like a
// link ("https://locked.sweet.invalid/<chat id>/<file id>"), which is only a
// name for the on-device copy. The `.invalid` ending can never be reached on
// the internet; no code may ever load it (mediaCache turns it into a download +
// unlock; everything else treats a failure as "unavailable").
import type { MediaRef } from './codec';

const HOST = 'locked.sweet.invalid';
const PREFIX = `https://${HOST}/`;

export function lockedSrc(path: string): string {
  return PREFIX + path;
}

export function isLockedSrc(src: string | null | undefined): src is string {
  return typeof src === 'string' && src.startsWith(PREFIX);
}

/** "<chat id>/<file id>" of a locked src, or null. */
export function lockedPathOf(src: string): string | null {
  return isLockedSrc(src) ? src.slice(PREFIX.length) : null;
}

// What the phone needs to open each locked photo again later (its key lives only
// in memory here and in the local copy of the message, see PHASE4_PLAN Q4B-1).
const refs = new Map<string, MediaRef>();

export function registerMediaRef(src: string, ref: MediaRef): void {
  if (isLockedSrc(src)) refs.set(src, ref);
}

export function getMediaRef(src: string): MediaRef | null {
  return refs.get(src) ?? null;
}

/** For tests and log-out. */
export function clearMediaRefs(): void {
  refs.clear();
}
