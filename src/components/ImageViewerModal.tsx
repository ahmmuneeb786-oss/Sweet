import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ChevronLeft, ChevronRight, MoreVertical, Trash2, Download, Star, Heart } from 'lucide-react';
import { ChatImage } from './ChatImage';
import { openMediaInNewTab, resolveMediaUrl } from '../lib/signedMedia';
import { acquireMediaUrl, isKeepsake, releaseMediaUrl, setKeepsake } from '../lib/mediaCache';
import { isLockedSrc } from '../lib/e2e/lockedSrc';
import { useNotify } from '../contexts/NotificationContext';
import { usePanelThemeStyle } from '../theme/panelTheme';

interface ImageViewerModalProps {
  images: string[];
  initialIndex?: number;
  alt?: string;
  onClose: () => void;
  /** Only relevant to viewing your OWN profile photos — omit for chat media / other users' profiles */
  onRemove?: (index: number) => void;
  onSetMain?: (index: number) => void;
  /** Chat photos only: shows the 💝 keepsake heart for these URLs (not GIFs). */
  keepsake?: { chatId: string; urls: Set<string> };
}

export function ImageViewerModal({ images, initialIndex = 0, alt, onClose, onRemove, onSetMain, keepsake }: ImageViewerModalProps) {
  const [index, setIndex] = useState(initialIndex);
  const [showActions, setShowActions] = useState(false);
  // Opened from a chat: the action menu takes that chat's colours on a phone.
  const panelStyle = usePanelThemeStyle();
  const { showSuccess, showError } = useNotify();
  const currentUrl = images[index];
  const canKeep = !!keepsake && !!currentUrl && /^https?:/.test(currentUrl) && keepsake.urls.has(currentUrl);
  const [kept, setKept] = useState(false);
  const [keepBusy, setKeepBusy] = useState(false);

  useEffect(() => {
    if (!canKeep) return;
    let cancelled = false;
    setKept(false);
    isKeepsake(currentUrl).then((k) => !cancelled && setKept(k)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [canKeep, currentUrl]);

  const toggleKeep = async () => {
    if (!keepsake || keepBusy) return;
    setKeepBusy(true);
    const next = !kept;
    setKept(next);
    const ok = await setKeepsake(currentUrl, next, keepsake.chatId).catch(() => false);
    setKeepBusy(false);
    if (!ok) {
      setKept(!next);
      showError('Couldn\'t save this photo to your Keepsake Box. Try again when you\'re online.');
    } else if (next) {
      showSuccess('💝 Added to your Keepsake Box. It\'ll never be cleaned up.');
    }
  };

  // Keeps the viewer in sync as `images` shrinks (e.g. removing a photo) —
  // clamps to the last remaining one, or closes entirely if none are left.
  useEffect(() => {
    if (images.length === 0) { onClose(); return; }
    setIndex((i) => Math.min(i, images.length - 1));
  }, [images.length, onClose]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(images.length - 1, i + 1));
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [images.length, onClose]);

  if (images.length === 0) return null;

  const hasPrev = index > 0;
  const hasNext = index < images.length - 1;
  const hasActions = !!(onRemove || onSetMain);

  const handleDownload = async () => {
    const src = images[index];
    const locked = isLockedSrc(src);
    try {
      // A locked photo is saved from its on-device (unlocked) copy, never from the web.
      const res = await fetch(locked ? await acquireMediaUrl(src, { touch: false }) : await resolveMediaUrl(src));
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `photo-${index + 1}.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      if (locked) releaseMediaUrl(src);
    } catch {
      if (locked) { releaseMediaUrl(src); setShowActions(false); return; }
      // Cross-origin fetch blocked or failed — fall back to just opening it,
      // still lets the user save it manually.
      openMediaInNewTab(images[index]);
    }
    setShowActions(false);
  };

  // Rendered via a portal straight to <body> — this is a fixed inset-0
  // backdrop, and an ancestor with overflow-hidden (e.g. ChatWindow's own
  // pane) or a transform (e.g. the mobile slide-in animation) clips a
  // `position: fixed` descendant right along with everything else, which
  // was why the dimmed backdrop used to stop short of the real screen edges
  // instead of covering the whole viewport.
  return createPortal(
    <div
      className="fixed inset-0 z-[10000] bg-black/90 flex items-center justify-center p-4"
      style={panelStyle}
      onClick={onClose}
    >
      <button
        onClick={onClose}
        className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors z-10"
      >
        <X className="w-6 h-6 text-white" />
      </button>

      {canKeep && (
        <button
          onClick={(e) => { e.stopPropagation(); void toggleKeep(); }}
          disabled={keepBusy}
          aria-pressed={kept}
          aria-label={kept ? 'Remove from Keepsake Box' : 'Keep forever (Keepsake Box)'}
          title={kept ? 'In your Keepsake Box' : 'Keep forever'}
          className="absolute top-4 right-16 p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors z-10"
        >
          <Heart className={`w-6 h-6 transition-colors ${kept ? 'text-th-primary fill-th-primary' : 'text-white'}`} />
        </button>
      )}

      {hasActions && (
        <div className="absolute top-4 right-16 z-10" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => setShowActions((s) => !s)}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors"
          >
            <MoreVertical className="w-6 h-6 text-white" />
          </button>

          {showActions && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setShowActions(false)} />
              <div className="absolute top-full right-0 mt-2 w-44 bg-th-card border border-th-border rounded-2xl shadow-2xl overflow-hidden z-20 animate-in fade-in zoom-in-95 duration-150">
                {onSetMain && index !== 0 && (
                  <button
                    onClick={() => { onSetMain(index); setShowActions(false); }}
                    className="w-full px-4 py-3 flex items-center gap-2 text-sm font-medium text-th-ink hover:bg-th-card-hover transition-colors"
                  >
                    <Star className="w-4 h-4 text-th-primary" />
                    Set as Main
                  </button>
                )}
                <button
                  onClick={handleDownload}
                  className="w-full px-4 py-3 flex items-center gap-2 text-sm font-medium text-th-ink hover:bg-th-card-hover transition-colors"
                >
                  <Download className="w-4 h-4 text-th-ink-soft" />
                  Download
                </button>
                {onRemove && (
                  <button
                    onClick={() => { onRemove(index); setShowActions(false); }}
                    className="w-full px-4 py-3 flex items-center gap-2 text-sm font-medium text-red-600 hover:bg-red-50 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                    Remove
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {images.length > 1 && (
        <span className="absolute top-4 left-4 px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold">
          {index + 1} / {images.length}
        </span>
      )}

      {hasPrev && (
        <button
          onClick={(e) => { e.stopPropagation(); setIndex((i) => i - 1); }}
          className="absolute left-2 md:left-6 top-1/2 -translate-y-1/2 p-2 md:p-3 rounded-full bg-white/10 hover:bg-white/20 transition-colors z-10"
        >
          <ChevronLeft className="w-6 h-6 md:w-8 md:h-8 text-white" />
        </button>
      )}

      {hasNext && (
        <button
          onClick={(e) => { e.stopPropagation(); setIndex((i) => i + 1); }}
          className="absolute right-2 md:right-6 top-1/2 -translate-y-1/2 p-2 md:p-3 rounded-full bg-white/10 hover:bg-white/20 transition-colors z-10"
        >
          <ChevronRight className="w-6 h-6 md:w-8 md:h-8 text-white" />
        </button>
      )}

      <ChatImage
        src={images[index]}
        alt={alt || 'Photo'}
        eager
        onClick={(e) => e.stopPropagation()}
        className="max-w-full max-h-full rounded-2xl object-contain"
        placeholderClassName="w-64 h-64 rounded-2xl"
      />
    </div>,
    document.body
  );
}
