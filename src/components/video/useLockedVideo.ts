// Opens a locked video (Phase 4 4d): downloads it with progress (and a cancel), unlocks it, and hands back a
// local playable address. The unlocked video lives only in memory: a few at a time (videoManager), released
// when the bubble goes away. A video is never cached on the device (a big file would fill it).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaRef } from '../../lib/e2e/codec';
import { downloadAndUnlock } from '../../lib/e2e/mediaFiles';
import { isCryptoError } from '../../lib/crypto/errors';
import { videoManager } from '../../lib/videoPlayer';

export type VideoStatus = 'idle' | 'downloading' | 'ready' | 'failed';

export function videoErrorText(e: unknown): string {
  if (isCryptoError(e, 'MEDIA_CORRUPT')) return "This video was changed on the way, so it can't be opened.";
  if (e instanceof Error && /not found/i.test(e.message)) return 'This video is no longer available.';
  return typeof navigator !== 'undefined' && navigator.onLine === false
    ? 'No internet. Connect to watch this video.'
    : "Couldn't download this video. Tap to try again.";
}

export function useLockedVideo(ref: MediaRef | null, id: string, yieldEvery = 8) {
  const [status, setStatus] = useState<VideoStatus>('idle');
  /** 0..1, or null while the size is unknown */
  const [progress, setProgress] = useState<number | null>(0);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);

  const free = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setUrl(null);
    setStatus((s) => (s === 'ready' ? 'idle' : s));
    videoManager.unregister(id);
  }, [id]);

  const start = useCallback(async () => {
    if (!ref || abortRef.current || urlRef.current) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    setProgress(0);
    setStatus('downloading');
    try {
      const file = await downloadAndUnlock(ref, {
        yieldEvery,
        signal: ctrl.signal,
        onProgress: (done, total) => setProgress(total > 0 ? Math.min(1, done / total) : null),
      });
      const blobUrl = URL.createObjectURL(file);
      urlRef.current = blobUrl;
      setUrl(blobUrl);
      setStatus('ready');
      videoManager.registerLoaded({ id, pause: () => {}, release: free });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        setStatus('idle');
      } else {
        setError(videoErrorText(e));
        setStatus('failed');
      }
    } finally {
      abortRef.current = null;
    }
  }, [ref, id, yieldEvery, free]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      videoManager.unregister(id);
    },
    [id],
  );

  return { status, progress, url, error, start, cancel };
}
