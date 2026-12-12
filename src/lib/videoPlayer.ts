// The video player's logic, kept free of screens so it can be tested (Phase 4 4d).

/** 0:07, 12:03, 1:02:03. Never "NaN": an unknown length shows 0:00. */
export function formatTime(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/** The next speed in the list, back to the first after the last; an odd value goes to 1x. */
export function nextSpeed(current: number): number {
  const i = SPEEDS.indexOf(current as (typeof SPEEDS)[number]);
  return i < 0 ? 1 : SPEEDS[(i + 1) % SPEEDS.length];
}

export function speedLabel(speed: number): string {
  return `${speed}x`;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Where a tap or drag at `clientX` on the seek bar lands, in seconds. */
export function seekFromPointer(clientX: number, barLeft: number, barWidth: number, duration: number): number {
  if (!(barWidth > 0) || !Number.isFinite(duration) || duration <= 0) return 0;
  return clamp((clientX - barLeft) / barWidth, 0, 1) * duration;
}

/** Jump forwards or backwards, staying inside the video. */
export function skipBy(current: number, delta: number, duration: number): number {
  const end = Number.isFinite(duration) && duration > 0 ? duration : Math.max(0, current + Math.max(0, delta));
  return clamp(current + delta, 0, end);
}

/** Share of the video played, 0..1 (0 for an unknown length). */
export function playedFraction(current: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return clamp(current / duration, 0, 1);
}

/** How far the download/buffer reaches, 0..1, from a list of buffered [start, end] ranges. */
export function bufferedFraction(ranges: ReadonlyArray<readonly [number, number]>, current: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  let end = 0;
  for (const [a, b] of ranges) if (a <= current + 0.25 && b > end) end = b;
  return clamp(end / duration, 0, 1);
}

export type PlayerAction =
  | { type: 'toggle' }
  | { type: 'seekBy'; seconds: number }
  | { type: 'seekToFraction'; fraction: number }
  | { type: 'volumeBy'; delta: number }
  | { type: 'mute' }
  | { type: 'fullscreen' }
  | { type: 'speedUp' }
  | { type: 'speedDown' };

/** What a key on the keyboard does (PC): space/K play, arrows seek and volume, J/L ±10 s, M mute, F full-screen, < > speed, 0-9 jump. */
export function keyAction(key: string): PlayerAction | null {
  switch (key) {
    case ' ':
    case 'k':
    case 'K':
      return { type: 'toggle' };
    case 'ArrowLeft':
      return { type: 'seekBy', seconds: -5 };
    case 'ArrowRight':
      return { type: 'seekBy', seconds: 5 };
    case 'j':
    case 'J':
      return { type: 'seekBy', seconds: -10 };
    case 'l':
    case 'L':
      return { type: 'seekBy', seconds: 10 };
    case 'ArrowUp':
      return { type: 'volumeBy', delta: 0.1 };
    case 'ArrowDown':
      return { type: 'volumeBy', delta: -0.1 };
    case 'm':
    case 'M':
      return { type: 'mute' };
    case 'f':
    case 'F':
      return { type: 'fullscreen' };
    case '>':
      return { type: 'speedUp' };
    case '<':
      return { type: 'speedDown' };
    default:
      if (/^[0-9]$/.test(key)) return { type: 'seekToFraction', fraction: Number(key) / 10 };
      return null;
  }
}

/** Which third of the screen a tap was in (double-tap on the sides skips, in the middle plays/pauses). */
export function tapZone(x: number, width: number): 'left' | 'center' | 'right' {
  if (!(width > 0)) return 'center';
  const f = x / width;
  return f < 1 / 3 ? 'left' : f > 2 / 3 ? 'right' : 'center';
}

/** Two taps within this time count as a double-tap. */
export const DOUBLE_TAP_MS = 300;
/** A double-tap on the left/right side skips this many seconds. */
export const DOUBLE_TAP_SKIP_SECONDS = 10;

/** The size a video bubble takes: keeps the real shape, never taller than `maxH` or wider than `maxW`, and a sane shape if the size is unknown. */
export function bubbleSize(width: number | undefined, height: number | undefined, maxW = 256, maxH = 320): { w: number; h: number } {
  if (!width || !height || width <= 0 || height <= 0) return { w: maxW, h: Math.round((maxW * 9) / 16) };
  const scale = Math.min(maxW / width, maxH / height);
  return { w: Math.max(96, Math.round(width * scale)), h: Math.max(64, Math.round(height * scale)) };
}

// ---- one video at a time, and a small number kept in memory ----

type Entry = { id: string; pause: () => void; release: () => void };

/** Keeps track of which videos are playing / loaded: starting one pauses the others, and only a few opened videos stay in memory. */
export function createVideoManager(maxLoaded = 2) {
  let playing: Entry | null = null;
  const loaded: Entry[] = []; // oldest first

  return {
    /** A video is about to play: the one that was playing is paused. */
    claimPlayback(entry: Entry) {
      if (playing && playing.id !== entry.id) playing.pause();
      playing = entry;
    },
    /** Playing stopped (paused or ended). */
    releasePlayback(id: string) {
      if (playing?.id === id) playing = null;
    },
    /** A video's file is now open in memory. Opened videos beyond the limit that are NOT playing are released (oldest first). */
    registerLoaded(entry: Entry) {
      const at = loaded.findIndex((e) => e.id === entry.id);
      if (at >= 0) loaded.splice(at, 1);
      loaded.push(entry);
      while (loaded.length > maxLoaded) {
        const victim = loaded.find((e) => e.id !== playing?.id && e.id !== entry.id);
        if (!victim) break;
        loaded.splice(loaded.indexOf(victim), 1);
        victim.release();
      }
    },
    unregister(id: string) {
      const at = loaded.findIndex((e) => e.id === id);
      if (at >= 0) loaded.splice(at, 1);
      if (playing?.id === id) playing = null;
    },
    isPlaying(id: string) {
      return playing?.id === id;
    },
    loadedCount() {
      return loaded.length;
    },
  };
}

/** The app-wide manager. */
export const videoManager = createVideoManager(2);
