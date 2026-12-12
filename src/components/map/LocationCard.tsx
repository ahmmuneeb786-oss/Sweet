import { memo, useEffect, useRef, useState } from 'react';
import { Heart, MapPin } from 'lucide-react';
import { usePerformance } from '../../contexts/PerformanceContext';
import { cardPicture, paletteFrom } from '../../lib/map/mapClient';
import { formatCoords, type GeoPoint } from '../../lib/map/geo';

const CARD_W = 260;
const CARD_H = 144;
const CARD_ZOOM = 9; // city level

interface LocationCardProps {
  point: GeoPoint;
  isOwn: boolean;
  onOpen: () => void;
}

/**
 * A location message (Phase 4 Part A, step A1). The map picture is drawn by
 * Sweet on this device (built-in map, no Yandex/Google) once, then kept on the
 * device: it works offline and scrolling costs nothing. If the phone can't
 * draw in the background, the card shows the place's numbers instead (never
 * a frozen chat). Performance levels: the pin doesn't bounce on reduced/minimal.
 */
export const LocationCard = memo(function LocationCard({ point, isOwn, onOpen }: LocationCardProps) {
  const { isLowPerfMode } = usePerformance();
  const box = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    cardPicture(point.lat, point.lng, CARD_ZOOM, CARD_W, CARD_H, scale, paletteFrom(box.current)).then((url) => {
      if (!live) return;
      if (url) setSrc(url);
      else setFailed(true);
    });
    return () => { live = false; };
  }, [point.lat, point.lng]);

  return (
    // Fills the whole bubble: the negative margins cancel the bubble's padding (px-4 py-2.5) and a fixed
    // width (not w-full) lets the card really grow into that space; corners = bubble (32 px) minus its 1 px border.
    <div className="flex flex-col w-[260px] -mx-4 -my-2.5 overflow-hidden rounded-[31px]">
      <button
        type="button"
        ref={box}
        onClick={(e) => { e.stopPropagation(); onOpen(); }}
        aria-label="Open this location on the map"
        className="h-36 w-full relative overflow-hidden border-b border-white/20 bg-th-primary/10 block"
        style={{ isolation: 'isolate' }}
      >
        {src ? (
          <img src={src} alt="" decoding="async" className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-th-ink-soft">
            {failed ? (
              <>
                <MapPin className="w-6 h-6 text-th-primary" />
                <span className="text-[11px] font-bold">{formatCoords(point)}</span>
              </>
            ) : null}
          </div>
        )}
        <div className="absolute bottom-2 left-2 right-2 bg-th-card/80 py-1 px-2 rounded-lg text-[9px] text-center font-black text-th-link uppercase tracking-widest shadow-sm border border-white/40">
          Sweet Spot 📍
        </div>
        {/* The heart's tip points at the spot (the city name next to it stays readable). */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[90%] pointer-events-none drop-shadow-lg">
          <Heart className={`w-7 h-7 text-th-primary ${isLowPerfMode ? '' : 'animate-bounce'}`} fill="currentColor" />
        </div>
      </button>
      <div className={`p-2.5 ${isOwn ? 'bg-th-on-bubble-mine/10' : 'bg-th-primary/5'}`}>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpen(); }}
          className={`w-full py-2.5 rounded-xl font-black text-[10px] uppercase tracking-[2px] transition-all active:scale-95 shadow-md
            ${isOwn
              ? 'bg-th-on-bubble-mine text-th-bubble-mine-to hover:shadow-lg'
              : 'bg-th-primary text-th-on-primary hover:opacity-90'
            }`}
        >
          Open map
        </button>
      </div>
    </div>
  );
});
