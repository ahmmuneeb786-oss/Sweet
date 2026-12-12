import { useEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { acquireMediaUrl, peekMediaUrl, releaseMediaUrl } from '../lib/mediaCache';
import { resolveMediaUrl } from '../lib/signedMedia';
import { isLockedSrc } from '../lib/e2e/lockedSrc';
import { usePerformance } from '../contexts/PerformanceContext';

interface ChatImageProps {
  src: string;
  alt: string;
  className?: string;
  // Size of the box shown while the image is being read/downloaded, so the
  // bubble doesn't start tiny and then jump when the image arrives.
  placeholderClassName?: string;
  // Load right away instead of waiting until it's near the screen (viewer).
  eager?: boolean;
  onClick?: React.MouseEventHandler<HTMLElement>;
  // false = showing it doesn't count as the user viewing it (storage
  // manager grids), so it doesn't change what cleanup removes first.
  countAsView?: boolean;
  // A tiny picture (data: link) of a locked photo, shown blurred in the box until the real one is ready.
  preview?: string | null;
}

/**
 * A chat image that's shown from the on-device copy (lib/mediaCache), so it's
 * downloaded at most once and works offline. It only starts loading when it's
 * near the screen, so opening a chat with many photos doesn't read or
 * download all of them at once.
 */
export function ChatImage(props: ChatImageProps) {
  // Keyed by src: when a just-sent photo's local preview is swapped for its
  // uploaded URL, start fresh instead of carrying over the old state.
  return <ChatImageInner key={props.src} {...props} />;
}

function ChatImageInner({ src, alt, className, placeholderClassName = 'h-48 w-full', eager = false, onClick, countAsView = true, preview = null }: ChatImageProps) {
  const { perfLevel } = usePerformance();
  // data:/blob: previews of a photo being sent are already local.
  const isRemote = /^https?:/.test(src);
  const [url, setUrl] = useState<string | null>(() => (isRemote ? peekMediaUrl(src) : src));
  const [near, setNear] = useState(eager || url !== null);
  const [failed, setFailed] = useState(false);
  const holderRef = useRef<HTMLDivElement>(null);
  const triedNetworkRef = useRef(false);

  useEffect(() => {
    if (near || !isRemote) return;
    const el = holderRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: '800px 0px' } // start a little before it scrolls into view
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near, isRemote]);

  useEffect(() => {
    if (!isRemote || !near) return;
    let cancelled = false;
    let acquired = false;
    acquireMediaUrl(src, { touch: countAsView }).then((resolved) => {
      if (cancelled) {
        releaseMediaUrl(src);
        return;
      }
      acquired = true;
      setUrl(resolved);
    }).catch(() => {
      // A locked photo that can't be opened (offline and never saved, or changed on the server).
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      if (acquired) releaseMediaUrl(src);
    };
  }, [src, near, isRemote, countAsView]);

  if (failed) {
    return (
      <div onClick={onClick} className={`${placeholderClassName} flex flex-col items-center justify-center gap-1 bg-th-primary/10 text-th-ink-faint`}>
        <ImageOff className="w-6 h-6" />
        <span className="text-[10px] font-bold">{navigator.onLine ? 'Image unavailable' : 'Not saved for offline'}</span>
      </div>
    );
  }

  if (!url) {
    return (
      <div ref={holderRef} onClick={onClick} role="img" aria-label={alt} className={`${placeholderClassName} bg-th-primary/10 relative overflow-hidden`}>
        {/* Blurred preview only at the full effects level (a blur costs the screen's chip); otherwise a plain colour. */}
        {preview && perfLevel === 'full' && (
          <img src={preview} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover scale-125" style={{ filter: 'blur(10px)' }} />
        )}
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      decoding="async"
      className={className}
      onClick={onClick}
      // The saved copy failed to display → try the network (signed) URL once, then give up.
      onError={() => {
        if (triedNetworkRef.current || isLockedSrc(src)) {
          setFailed(true); // a locked photo has no web address to retry
          return;
        }
        triedNetworkRef.current = true;
        resolveMediaUrl(src).then(setUrl);
      }}
    />
  );
}
