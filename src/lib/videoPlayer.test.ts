import { describe, expect, it, vi } from 'vitest';
import {
  SPEEDS,
  bubbleSize,
  bufferedFraction,
  createVideoManager,
  formatTime,
  keyAction,
  nextSpeed,
  playedFraction,
  seekFromPointer,
  skipBy,
  speedLabel,
  tapZone,
} from './videoPlayer';

describe('time', () => {
  it('formats seconds like a player', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(7.9)).toBe('0:07');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(603)).toBe('10:03');
    expect(formatTime(3723)).toBe('1:02:03');
  });
  it('never shows NaN or negative for an unknown length', () => {
    for (const bad of [NaN, Infinity, -Infinity, -5, undefined as unknown as number]) expect(formatTime(bad)).toBe('0:00');
  });
});

describe('speed', () => {
  it('cycles through the list and starts again', () => {
    let s: number = SPEEDS[0];
    const seen = [s];
    for (let i = 0; i < SPEEDS.length; i++) {
      s = nextSpeed(s);
      seen.push(s);
    }
    expect(seen).toEqual([0.5, 0.75, 1, 1.25, 1.5, 2, 0.5]);
  });
  it('an odd value goes back to normal speed; label reads well', () => {
    expect(nextSpeed(3.3)).toBe(1);
    expect(speedLabel(1.5)).toBe('1.5x');
    expect(speedLabel(1)).toBe('1x');
  });
});

describe('seeking', () => {
  it('a tap on the bar lands at the right time, inside the video', () => {
    expect(seekFromPointer(150, 100, 200, 60)).toBe(15); // 25%
    expect(seekFromPointer(50, 100, 200, 60)).toBe(0); // left of the bar
    expect(seekFromPointer(999, 100, 200, 60)).toBe(60); // right of the bar
  });
  it('an unknown length or a bar of no width gives 0, never NaN', () => {
    expect(seekFromPointer(150, 100, 200, NaN)).toBe(0);
    expect(seekFromPointer(150, 100, 200, Infinity)).toBe(0);
    expect(seekFromPointer(150, 100, 0, 60)).toBe(0);
  });
  it('skip stays inside the video', () => {
    expect(skipBy(5, -10, 60)).toBe(0);
    expect(skipBy(55, 10, 60)).toBe(60);
    expect(skipBy(30, 10, 60)).toBe(40);
  });
  it('skip works while the length is still unknown (a recorded webm)', () => {
    expect(skipBy(5, 10, NaN)).toBe(15);
    expect(skipBy(5, -10, Infinity)).toBe(0);
  });
  it('played and buffered shares', () => {
    expect(playedFraction(15, 60)).toBe(0.25);
    expect(playedFraction(70, 60)).toBe(1);
    expect(playedFraction(5, NaN)).toBe(0);
    expect(bufferedFraction([[0, 30]], 10, 60)).toBe(0.5);
    expect(bufferedFraction([[0, 5], [40, 50]], 10, 60)).toBeCloseTo(5 / 60);
    expect(bufferedFraction([[40, 50]], 10, 60)).toBe(0); // the part we are in isn't buffered
    expect(bufferedFraction([], 0, 60)).toBe(0);
  });
});

describe('keyboard', () => {
  it('maps the keys people expect', () => {
    expect(keyAction(' ')).toEqual({ type: 'toggle' });
    expect(keyAction('k')).toEqual({ type: 'toggle' });
    expect(keyAction('ArrowLeft')).toEqual({ type: 'seekBy', seconds: -5 });
    expect(keyAction('ArrowRight')).toEqual({ type: 'seekBy', seconds: 5 });
    expect(keyAction('j')).toEqual({ type: 'seekBy', seconds: -10 });
    expect(keyAction('l')).toEqual({ type: 'seekBy', seconds: 10 });
    expect(keyAction('ArrowUp')).toEqual({ type: 'volumeBy', delta: 0.1 });
    expect(keyAction('ArrowDown')).toEqual({ type: 'volumeBy', delta: -0.1 });
    expect(keyAction('m')).toEqual({ type: 'mute' });
    expect(keyAction('F')).toEqual({ type: 'fullscreen' });
    expect(keyAction('>')).toEqual({ type: 'speedUp' });
    expect(keyAction('<')).toEqual({ type: 'speedDown' });
    expect(keyAction('0')).toEqual({ type: 'seekToFraction', fraction: 0 });
    expect(keyAction('5')).toEqual({ type: 'seekToFraction', fraction: 0.5 });
    expect(keyAction('9')).toEqual({ type: 'seekToFraction', fraction: 0.9 });
  });
  it('ignores every other key (typing in the chat must not trigger the player)', () => {
    for (const k of ['a', 'Enter', 'Tab', 'Escape', 'Shift', '10', '']) expect(keyAction(k)).toBeNull();
  });
});

describe('touch', () => {
  it('splits the screen in thirds', () => {
    expect(tapZone(10, 300)).toBe('left');
    expect(tapZone(150, 300)).toBe('center');
    expect(tapZone(290, 300)).toBe('right');
    expect(tapZone(5, 0)).toBe('center');
  });
});

describe('bubble size', () => {
  it('keeps the shape of the video inside the limits', () => {
    expect(bubbleSize(1920, 1080)).toEqual({ w: 256, h: 144 });
    expect(bubbleSize(1080, 1920)).toEqual({ w: 180, h: 320 });
    expect(bubbleSize(640, 640)).toEqual({ w: 256, h: 256 });
  });
  it('unknown or silly sizes give a normal 16:9 box, never zero', () => {
    expect(bubbleSize(undefined, undefined)).toEqual({ w: 256, h: 144 });
    expect(bubbleSize(0, 0)).toEqual({ w: 256, h: 144 });
    const tall = bubbleSize(10, 4000);
    expect(tall.w).toBeGreaterThanOrEqual(96);
    expect(tall.h).toBeLessThanOrEqual(320);
  });
});

describe('one video at a time, few in memory', () => {
  const entry = (id: string) => ({ id, pause: vi.fn(), release: vi.fn() });

  it('starting a video pauses the one that was playing', () => {
    const m = createVideoManager();
    const a = entry('a');
    const b = entry('b');
    m.claimPlayback(a);
    m.claimPlayback(b);
    expect(a.pause).toHaveBeenCalledTimes(1);
    expect(b.pause).not.toHaveBeenCalled();
    expect(m.isPlaying('b')).toBe(true);
    m.claimPlayback(b); // same video again: nothing paused
    expect(b.pause).not.toHaveBeenCalled();
  });

  it('only the newest videos stay in memory; the oldest are released', () => {
    const m = createVideoManager(2);
    const [a, b, c] = [entry('a'), entry('b'), entry('c')];
    m.registerLoaded(a);
    m.registerLoaded(b);
    m.registerLoaded(c);
    expect(a.release).toHaveBeenCalledTimes(1);
    expect(b.release).not.toHaveBeenCalled();
    expect(m.loadedCount()).toBe(2);
  });

  it('a playing video is never released, even when it is the oldest', () => {
    const m = createVideoManager(2);
    const [a, b, c] = [entry('a'), entry('b'), entry('c')];
    m.registerLoaded(a);
    m.claimPlayback(a);
    m.registerLoaded(b);
    m.registerLoaded(c);
    expect(a.release).not.toHaveBeenCalled();
    expect(b.release).toHaveBeenCalledTimes(1);
  });

  it('when everything is playing or new, nothing is released and nothing loops forever', () => {
    const m = createVideoManager(1);
    const a = entry('a');
    m.registerLoaded(a);
    m.claimPlayback(a);
    m.registerLoaded(entry('b'));
    expect(a.release).not.toHaveBeenCalled();
  });

  it('unregister forgets a video (closed or removed)', () => {
    const m = createVideoManager(2);
    const a = entry('a');
    m.registerLoaded(a);
    m.claimPlayback(a);
    m.unregister('a');
    expect(m.loadedCount()).toBe(0);
    expect(m.isPlaying('a')).toBe(false);
  });
});
