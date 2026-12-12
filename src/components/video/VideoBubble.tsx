// A video in a chat bubble (Phase 4 4d): preview with a play button, "Downloading 45%" with cancel,
// then the real player. Three kinds of source:
//  - locked   : a locked video from the private bucket (needs its key, downloaded + opened when played)
//  - local    : a video this phone just recorded or picked and is sending (plays at once)
//  - plain    : an OLD video from before encryption (signed link; goes away when old files are wiped)
import { useState } from 'react';
import { AlertCircle, Play, X } from 'lucide-react';
import type { MediaRef } from '../../lib/e2e/codec';
import { isLockedSrc } from '../../lib/e2e/lockedSrc';
import { previewDataUrl } from '../../lib/e2e/mediaFiles';
import { resolveMediaUrl } from '../../lib/signedMedia';
import { formatBytes } from '../../lib/storage/forecast';
import { bubbleSize, formatTime } from '../../lib/videoPlayer';
import { usePerformance } from '../../contexts/PerformanceContext';
import { useLockedVideo } from './useLockedVideo';
import { VideoSurface, VideoViewer } from './VideoPlayer';

type Kind = 'locked' | 'local' | 'plain';

export function videoKind(mediaUrl: string | null | undefined, mediaRef: MediaRef | null | undefined): Kind | null {
  if (mediaUrl && /^(blob|data):/.test(mediaUrl)) return 'local';
  if (isLockedSrc(mediaUrl) || (!mediaUrl && mediaRef)) return mediaRef ? 'locked' : null;
  if (mediaUrl) return 'plain';
  return null;
}

export function VideoBubble({ messageId, mediaUrl, mediaRef }: { messageId: string; mediaUrl: string | null; mediaRef?: MediaRef | null }) {
  const { perfLevel } = usePerformance();
  const kind = videoKind(mediaUrl, mediaRef);
  const locked = useLockedVideo(kind === 'locked' ? mediaRef ?? null : null, messageId, perfLevel === 'minimal' ? 2 : perfLevel === 'reduced' ? 8 : 16);
  const [plainUrl, setPlainUrl] = useState<string | null>(null);
  const [plainState, setPlainState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [wantPlay, setWantPlay] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);

  const ref = mediaRef ?? null;
  const preview = previewDataUrl(ref?.preview);
  const size = bubbleSize(ref?.width, ref?.height);

  if (!kind) {
    return <p className="text-sm font-bold opacity-80">🎬 Video unavailable</p>;
  }

  const url = kind === 'local' ? mediaUrl : kind === 'plain' ? plainUrl : locked.url;
  const status = kind === 'local' ? 'ready' : kind === 'plain' ? (plainUrl ? 'ready' : plainState === 'loading' ? 'downloading' : plainState === 'failed' ? 'failed' : 'idle') : locked.status;
  const error = kind === 'plain' ? 'Couldn’t open this video. Tap to try again.' : locked.error;

  const play = () => {
    setWantPlay(true);
    if (kind === 'locked') void locked.start();
    else if (kind === 'plain' && mediaUrl && plainState !== 'loading') {
      setPlainState('loading');
      resolveMediaUrl(mediaUrl).then((u) => { setPlainUrl(u); setPlainState('idle'); }).catch(() => setPlainState('failed'));
    }
  };

  const wrap = 'relative bg-black overflow-hidden';
  const boxStyle = { width: size.w, height: size.h, maxWidth: '100%' } as const;

  return (
    <div className="-mx-5 -my-3 overflow-hidden rounded-[28px]">
      {status === 'ready' && url ? (
        <VideoSurface
          url={url}
          poster={preview}
          autoPlay={wantPlay}
          knownDuration={ref?.duration}
          onExpand={(at) => setViewer(at)}
          className="block"
          style={boxStyle}
        />
      ) : (
        <div className={wrap} style={boxStyle}>
          {preview && perfLevel === 'full' && (
            <img src={preview} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover scale-125" style={{ filter: 'blur(10px)' }} />
          )}

          {status === 'downloading' ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 text-white px-6" role="status" aria-live="polite">
              <span className="text-xs font-black">{locked.progress === null || kind === 'plain' ? 'Downloading…' : `Downloading ${Math.round((locked.progress ?? 0) * 100)}%`}</span>
              <div className="w-full h-1.5 rounded-full bg-white/25 overflow-hidden" aria-hidden>
                <div className={`h-full bg-white ${perfLevel === 'minimal' ? '' : 'transition-[width] duration-150'}`} style={{ width: `${Math.round((locked.progress ?? 0.05) * 100)}%` }} />
              </div>
              {kind === 'locked' && (
                <button type="button" aria-label="Cancel download" onClick={locked.cancel} className="mt-1 flex items-center gap-1 rounded-full bg-black/55 px-3 py-1 text-[11px] font-bold active:scale-95">
                  <X className="w-3.5 h-3.5" /> Cancel
                </button>
              )}
            </div>
          ) : status === 'failed' ? (
            <button type="button" onClick={play} className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/60 px-5 text-center text-white">
              <AlertCircle className="w-6 h-6" />
              <span className="text-xs font-bold">{error}</span>
              <span className="rounded-full bg-white/20 px-3 py-1 text-[11px] font-black">Try again</span>
            </button>
          ) : (
            <>
              <button type="button" aria-label="Play video" onClick={play} className="absolute inset-0 flex items-center justify-center">
                <span className={`w-14 h-14 rounded-full bg-black/55 text-white flex items-center justify-center ${perfLevel === 'minimal' ? '' : 'active:scale-90 transition-transform'}`}>
                  <Play className="w-7 h-7 ml-0.5 fill-current" />
                </span>
              </button>
              <div className="absolute left-2 bottom-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white pointer-events-none">
                {ref?.duration !== undefined ? `${formatTime(ref.duration)} • ` : ''}
                {ref ? formatBytes(ref.size) : 'Video'}
              </div>
            </>
          )}
        </div>
      )}

      {viewer !== null && url && (
        <VideoViewer url={url} poster={preview} knownDuration={ref?.duration} startAt={viewer} onClose={() => setViewer(null)} />
      )}
    </div>
  );
}
