// The video player (Phase 4 4d): one player for the chat bubble and the full-screen viewer.
// Controls: play/pause, seek bar (drag, tap, keys) with played + buffered, time, mute + volume, speed,
// double-tap on the sides to skip 10 s, picture-in-picture, full-screen, keyboard keys on the PC.
// Performance levels: minimal = always-visible controls, no transitions, no blur; reduced = no blur.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Minimize2, Pause, PictureInPicture2, Play, RotateCcw, Volume2, VolumeX, X } from 'lucide-react';
import { usePerformance } from '../../contexts/PerformanceContext';
import {
  DOUBLE_TAP_MS,
  DOUBLE_TAP_SKIP_SECONDS,
  bufferedFraction,
  formatTime,
  keyAction,
  nextSpeed,
  playedFraction,
  seekFromPointer,
  skipBy,
  speedLabel,
  tapZone,
  videoManager,
  type PlayerAction,
} from '../../lib/videoPlayer';

interface SurfaceProps {
  url: string;
  /** Tiny picture shown before the first frame (data: link). */
  poster?: string | null;
  autoPlay?: boolean;
  /** The length the sender wrote in the message, used until the browser knows it (a recorded webm says "infinite"). */
  knownDuration?: number;
  /** Bubble: shows an "expand" button that opens the full-screen viewer. Viewer: shows full-screen + volume. */
  onExpand?: (at: number) => void;
  large?: boolean;
  startAt?: number;
  className?: string;
  style?: React.CSSProperties;
}

const HIDE_CONTROLS_MS = 2600;

export function VideoSurface({ url, poster = null, autoPlay = false, knownDuration, onExpand, large = false, startAt = 0, className = '', style }: SurfaceProps) {
  const { perfLevel } = usePerformance();
  const minimal = perfLevel === 'minimal';
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [current, setCurrent] = useState(startAt);
  const [duration, setDuration] = useState<number>(knownDuration ?? 0);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [controls, setControls] = useState(true);
  const [dragging, setDragging] = useState<number | null>(null); // time under the finger while dragging the bar
  const [flash, setFlash] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [isFull, setIsFull] = useState(false);
  const [waiting, setWaiting] = useState(false);

  const hideTimer = useRef<number | undefined>(undefined);
  const tapTimer = useRef<number | undefined>(undefined);
  const lastTap = useRef<{ t: number; zone: string } | null>(null);
  const fixingDuration = useRef(false);

  const total = Number.isFinite(duration) && duration > 0 ? duration : knownDuration ?? 0;
  const pipOk = typeof document !== 'undefined' && !!document.pictureInPictureEnabled;

  // ---- showing / hiding the controls ----
  const poke = useCallback(() => {
    setControls(true);
    window.clearTimeout(hideTimer.current);
    if (!minimal) hideTimer.current = window.setTimeout(() => setControls(false), HIDE_CONTROLS_MS);
  }, [minimal]);

  useEffect(() => {
    if (!playing || minimal) {
      window.clearTimeout(hideTimer.current);
      setControls(true);
      return;
    }
    poke();
    return () => window.clearTimeout(hideTimer.current);
  }, [playing, minimal, poke]);

  // ---- the actions ----
  const toggle = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      void v.play().catch(() => setFailed(true));
    } else {
      v.pause();
    }
  }, []);

  const seekTo = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    const end = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : total || t;
    v.currentTime = Math.min(Math.max(0, t), end);
    setCurrent(v.currentTime);
    setEnded(false);
  }, [total]);

  const flashText = useCallback((text: string) => {
    setFlash(text);
    window.setTimeout(() => setFlash((f) => (f === text ? null : f)), 600);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const box = boxRef.current;
    if (!box) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.requestFullscreen?.().catch(() => {});
  }, []);

  const run = useCallback((a: PlayerAction) => {
    const v = videoRef.current;
    if (!v) return;
    switch (a.type) {
      case 'toggle': toggle(); break;
      case 'seekBy': seekTo(skipBy(v.currentTime, a.seconds, total)); flashText(`${a.seconds > 0 ? '+' : ''}${a.seconds}s`); break;
      case 'seekToFraction': if (total > 0) seekTo(a.fraction * total); break;
      case 'volumeBy': { const nv = Math.min(1, Math.max(0, v.volume + a.delta)); v.volume = nv; setVolume(nv); if (nv > 0) { v.muted = false; setMuted(false); } break; }
      case 'mute': v.muted = !v.muted; setMuted(v.muted); break;
      case 'fullscreen': if (large) toggleFullscreen(); else { const at = v.currentTime; v.pause(); onExpand?.(at); } break;
      case 'speedUp': { const s = nextSpeed(v.playbackRate); v.playbackRate = s; setSpeed(s); flashText(speedLabel(s)); break; }
      case 'speedDown': { const s = Math.max(0.5, v.playbackRate - 0.25); v.playbackRate = s; setSpeed(s); flashText(speedLabel(s)); break; }
    }
    poke();
  }, [toggle, seekTo, total, flashText, large, toggleFullscreen, onExpand, poke]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const a = keyAction(e.key);
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    run(a);
  };

  // ---- taps: one tap plays/pauses, a double-tap on the sides skips 10 s ----
  const onSurfacePointerUp = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-controls]')) return; // taps on the control bar are not surface taps
    const box = boxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const zone = tapZone(e.clientX - rect.left, rect.width);
    const now = Date.now();
    const prev = lastTap.current;
    if (prev && now - prev.t < DOUBLE_TAP_MS && prev.zone === zone && zone !== 'center') {
      window.clearTimeout(tapTimer.current);
      lastTap.current = null;
      const v = videoRef.current;
      if (v) {
        const d = zone === 'left' ? -DOUBLE_TAP_SKIP_SECONDS : DOUBLE_TAP_SKIP_SECONDS;
        seekTo(skipBy(v.currentTime, d, total));
        flashText(`${d > 0 ? '+' : ''}${d}s`);
      }
      poke();
      return;
    }
    lastTap.current = { t: now, zone };
    window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => {
      lastTap.current = null;
      toggle();
      poke();
    }, DOUBLE_TAP_MS - 40);
  };

  // ---- the seek bar ----
  const timeAt = (clientX: number) => {
    const r = barRef.current?.getBoundingClientRect();
    return r ? seekFromPointer(clientX, r.left, r.width, total) : 0;
  };
  const onBarDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(timeAt(e.clientX));
  };
  const onBarMove = (e: React.PointerEvent) => {
    if (dragging !== null) setDragging(timeAt(e.clientX));
  };
  const onBarUp = (e: React.PointerEvent) => {
    if (dragging === null) return;
    seekTo(timeAt(e.clientX));
    setDragging(null);
    poke();
  };
  const onBarKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); seekTo(0); }
    else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); seekTo(total); }
  };

  // ---- the <video> element's events ----
  const syncBuffered = (v: HTMLVideoElement) => {
    const r: [number, number][] = [];
    for (let i = 0; i < v.buffered.length; i++) r.push([v.buffered.start(i), v.buffered.end(i)]);
    setBuffered(bufferedFraction(r, v.currentTime, Number.isFinite(v.duration) ? v.duration : total));
  };

  const onLoadedMetadata = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    if (!Number.isFinite(v.duration)) {
      // A video recorded in the browser says its length is "infinite" until it has been to the end:
      // jump there once so seeking and the time bar work, then come back.
      fixingDuration.current = true;
      v.currentTime = 1e101;
      return;
    }
    setDuration(v.duration);
    if (startAt > 0) v.currentTime = startAt;
  };

  const onTimeUpdate = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    if (fixingDuration.current) {
      fixingDuration.current = false;
      if (Number.isFinite(v.duration)) setDuration(v.duration);
      v.currentTime = startAt > 0 ? startAt : 0;
      return;
    }
    if (dragging === null) setCurrent(v.currentTime);
    syncBuffered(v);
  };

  useEffect(() => {
    const v = videoRef.current;
    return () => {
      videoManager.releasePlayback(id);
      v?.pause();
    };
  }, [id]);

  // a bubble scrolled off the screen stops playing
  useEffect(() => {
    const box = boxRef.current;
    if (!box || large || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => !en.isIntersecting)) videoRef.current?.pause();
    }, { threshold: 0.1 });
    io.observe(box);
    return () => io.disconnect();
  }, [large]);

  useEffect(() => {
    const on = () => setIsFull(document.fullscreenElement === boxRef.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const played = dragging !== null ? (total > 0 ? dragging / total : 0) : playedFraction(current, total);
  const t = minimal ? '' : 'transition-opacity duration-200';
  const showControls = controls || !playing || dragging !== null;
  const btn = `w-9 h-9 flex items-center justify-center rounded-full text-white active:scale-90 ${minimal ? '' : 'transition-transform'} hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white`;

  return (
    <div
      ref={boxRef}
      tabIndex={0}
      role="group"
      aria-label="Video player"
      onKeyDown={onKeyDown}
      onPointerMove={() => { if (!minimal) poke(); }}
      onPointerUp={onSurfacePointerUp}
      className={`relative bg-black text-white select-none outline-none overflow-hidden ${large ? 'w-full h-full' : ''} ${className}`}
      style={style}
    >
      <video
        ref={videoRef}
        src={url}
        poster={poster ?? undefined}
        playsInline
        preload="metadata"
        autoPlay={autoPlay}
        className={`absolute inset-0 w-full h-full ${large ? 'object-contain' : 'object-cover'} bg-black`}
        onLoadedMetadata={onLoadedMetadata}
        onDurationChange={(e) => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration); }}
        onTimeUpdate={onTimeUpdate}
        onProgress={(e) => syncBuffered(e.currentTarget)}
        onPlay={() => {
          setPlaying(true); setStarted(true); setEnded(false); setFailed(false);
          const v = videoRef.current;
          videoManager.claimPlayback({ id, pause: () => v?.pause(), release: () => {} });
        }}
        onPause={() => { setPlaying(false); videoManager.releasePlayback(id); }}
        onEnded={() => { setPlaying(false); setEnded(true); videoManager.releasePlayback(id); }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onError={() => setFailed(true)}
      />

      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 px-4 text-center text-xs font-bold">
          <span>This video can't be played on this device.</span>
          <span className="opacity-70 font-normal">Some phones can't play this video format yet.</span>
        </div>
      )}

      {waiting && playing && !failed && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-live="polite">
          <span className="rounded-full bg-black/60 px-3 py-1 text-[11px] font-bold">Loading…</span>
        </div>
      )}

      {flash && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-live="polite">
          <span className="rounded-full bg-black/60 px-4 py-2 text-sm font-black">{flash}</span>
        </div>
      )}

      {/* The big button before the first play, and "replay" at the end */}
      {!failed && (!started || ended) && !playing && (
        <button
          type="button"
          aria-label={ended ? 'Play again' : 'Play video'}
          onClick={(e) => { e.stopPropagation(); toggle(); }}
          onPointerUp={(e) => e.stopPropagation()}
          className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-14 h-14 rounded-full bg-black/55 flex items-center justify-center ${minimal ? '' : 'active:scale-90 transition-transform'}`}
        >
          {ended ? <RotateCcw className="w-6 h-6" /> : <Play className="w-7 h-7 ml-0.5 fill-current" />}
        </button>
      )}

      {/* (The top-right full-screen button was removed: the control bar already has one, owner 2026-12-06.) */}

      {/* Bottom control bar */}
      <div
        data-controls
        className={`absolute inset-x-0 bottom-0 px-2 pt-6 pb-1.5 bg-gradient-to-t from-black/75 to-transparent ${t} ${showControls && !failed ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onPointerUp={(e) => e.stopPropagation()}
      >
        <div
          ref={barRef}
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(dragging ?? current)}
          aria-valuetext={`${formatTime(dragging ?? current)} of ${formatTime(total)}`}
          onPointerDown={onBarDown}
          onPointerMove={onBarMove}
          onPointerUp={onBarUp}
          onPointerCancel={() => setDragging(null)}
          onKeyDown={onBarKey}
          className="group relative h-5 flex items-center cursor-pointer touch-none"
        >
          <div className="relative w-full h-1 rounded-full bg-white/25 group-hover:h-1.5">
            <div className="absolute inset-y-0 left-0 rounded-full bg-white/35" style={{ width: `${buffered * 100}%` }} />
            <div className="absolute inset-y-0 left-0 rounded-full bg-th-primary" style={{ width: `${played * 100}%` }} />
            <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow" style={{ left: `${played * 100}%` }} />
          </div>
        </div>

        <div className="flex items-center gap-0.5">
          <button type="button" aria-label={playing ? 'Pause' : 'Play'} className={btn} onClick={toggle}>
            {playing ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 ml-0.5 fill-current" />}
          </button>
          <span className="px-1 text-[11px] font-mono font-bold tabular-nums">
            {formatTime(dragging ?? current)} / {formatTime(total)}
          </span>
          <span className="flex-1" />
          <button type="button" aria-label={muted ? 'Unmute' : 'Mute'} className={btn} onClick={() => run({ type: 'mute' })}>
            {muted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          </button>
          {large && (
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              aria-label="Volume"
              onChange={(e) => {
                const v = videoRef.current;
                const nv = Number(e.target.value);
                if (v) { v.volume = nv; v.muted = nv === 0; }
                setVolume(nv);
                setMuted(nv === 0);
              }}
              className="w-16 accent-white hidden sm:block"
            />
          )}
          <button type="button" aria-label={`Speed ${speedLabel(speed)}. Change speed`} className={`${btn} w-auto px-2 text-[11px] font-black`} onClick={() => run({ type: 'speedUp' })}>
            {speedLabel(speed)}
          </button>
          {pipOk && (
            <button type="button" aria-label="Picture in picture" className={btn} onClick={() => { void (document.pictureInPictureElement ? document.exitPictureInPicture() : videoRef.current?.requestPictureInPicture?.())?.catch?.(() => {}); }}>
              <PictureInPicture2 className="w-5 h-5" />
            </button>
          )}
          {(large || onExpand) && (
            <button type="button" aria-label={large ? (isFull ? 'Exit full screen' : 'Full screen') : 'Open full screen'} className={btn} onClick={() => { if (large) toggleFullscreen(); else { const v = videoRef.current; const at = v?.currentTime ?? 0; v?.pause(); onExpand?.(at); } }}>
              {large && isFull ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The full-screen viewer: a dark overlay with the same player, big. Esc or the close button leaves. */
export function VideoViewer({ url, poster, knownDuration, startAt, onClose }: { url: string; poster?: string | null; knownDuration?: number; startAt?: number; onClose: () => void }) {
  const { perfLevel } = usePerformance();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Video" className={`fixed inset-0 z-[400] bg-black ${perfLevel === 'minimal' ? '' : 'animate-in fade-in duration-200'}`}>
      <VideoSurface url={url} poster={poster} knownDuration={knownDuration} startAt={startAt} autoPlay large />
      <button
        type="button"
        aria-label="Close video"
        onClick={onClose}
        className="absolute top-3 left-3 w-10 h-10 rounded-full bg-black/55 text-white flex items-center justify-center active:scale-90"
        style={{ top: 'max(0.75rem, env(safe-area-inset-top))' }}
      >
        <X className="w-5 h-5" />
      </button>
    </div>,
    document.body,
  );
}
