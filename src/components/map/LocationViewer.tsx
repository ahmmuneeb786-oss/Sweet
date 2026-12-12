import { useEffect, useState } from 'react';
import { X, MapPin, Copy, Navigation, ExternalLink, Loader2 } from 'lucide-react';
import { usePerformance } from '../../contexts/PerformanceContext';
import { useNotify } from '../../contexts/NotificationContext';
import { SweetMap } from './SweetMap';
import { formatCoords, distanceMetres, formatDistance, type GeoPoint } from '../../lib/map/geo';
import { currentPoint, GpsError, GPS_PROBLEM_TEXT } from '../../lib/map/gps';
import { nativePlatform } from '../../lib/platform';
import { openLocationSettings } from '../../lib/native/location';

interface LocationViewerProps {
  point: GeoPoint;
  /** "Your spot" or "<name>'s spot". */
  title: string;
  onClose: () => void;
}

/**
 * Full-screen location (Phase 4 Part A, step A1; owner's Q4-A2: Sweet's own
 * map, not an outside website). Zoom to city level, 💗 pin, distance from you
 * (only when asked: GPS is never started by just opening), Copy.
 * Android only: "Open in another map app" hands the place to an app the USER
 * picks (a geo: link, the phone asks which app); Sweet itself sends nothing.
 */
export default function LocationViewer({ point, title, onClose }: LocationViewerProps) {
  const { isLowPerfMode } = usePerformance();
  const { showSuccess, showError } = useNotify();
  const [distance, setDistance] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [locationOff, setLocationOff] = useState(false);
  const onAndroid = nativePlatform() === 'android';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatCoords(point));
      showSuccess('Copied the place’s numbers');
    } catch {
      showError('Couldn’t copy. Select the numbers and copy them by hand.');
    }
  };

  const howFar = async () => {
    setMeasuring(true);
    setProblem(null);
    setLocationOff(false);
    try {
      const me = await currentPoint();
      setDistance(`${formatDistance(distanceMetres(me, point))} from you`);
    } catch (e) {
      setLocationOff(e instanceof GpsError && e.problem === 'off');
      setProblem(GPS_PROBLEM_TEXT[e instanceof GpsError ? e.problem : 'unavailable'].split('. ')[0] + '.');
    } finally {
      setMeasuring(false);
    }
  };

  const openElsewhere = () => {
    // geo: link → Android shows the "open with" list. Only on the user's tap.
    window.location.href = `geo:${point.lat},${point.lng}?q=${point.lat},${point.lng}`;
  };

  return (
    <div className="fixed inset-0 z-[9999] flex flex-col bg-th-card text-th-ink" role="dialog" aria-modal="true" aria-label={title}>
      <div className="bg-th-primary text-th-on-primary px-4 py-3 flex items-center justify-between shadow-md">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-5 h-5 shrink-0" />
          <div className="min-w-0">
            <p className="font-black uppercase tracking-wider text-sm truncate">{title}</p>
            <p className="text-[11px] opacity-80 truncate">{formatCoords(point)}{point.accuracy ? ` · ± ${Math.round(point.accuracy)} m` : ''}</p>
          </div>
        </div>
        <button onClick={onClose} aria-label="Close" className="p-1.5 hover:bg-white/10 active:scale-95 rounded-full transition-all">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 relative min-h-0">
        <SweetMap center={point} zoom={11} pin={point} lowPerf={isLowPerfMode} />
      </div>

      <div className="p-4 border-t border-th-border bg-th-card space-y-3" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
        {(distance || problem) && (
          <p role={problem ? 'alert' : undefined} className={`text-center text-xs font-bold ${problem ? 'text-th-danger' : 'text-th-ink'}`}>
            {problem ?? distance}
            {locationOff && (
              <button onClick={() => void openLocationSettings()} className="ml-2 underline font-black">Turn on Location</button>
            )}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => void copy()} className="flex items-center justify-center gap-1.5 py-3 rounded-2xl bg-th-secondary text-th-ink font-bold text-xs active:scale-95 transition-transform">
            <Copy className="w-4 h-4" /> Copy numbers
          </button>
          <button onClick={() => void howFar()} disabled={measuring} className="flex items-center justify-center gap-1.5 py-3 rounded-2xl bg-th-secondary text-th-ink font-bold text-xs disabled:opacity-50 active:scale-95 transition-transform">
            {measuring ? <Loader2 className="w-4 h-4 animate-spin" /> : <Navigation className="w-4 h-4" />} How far is it?
          </button>
        </div>
        {onAndroid && (
          <>
            <button onClick={openElsewhere} className="w-full flex items-center justify-center gap-1.5 py-3 rounded-2xl bg-th-primary text-th-on-primary font-black text-xs uppercase tracking-wider active:scale-[0.98] transition-transform">
              <ExternalLink className="w-4 h-4" /> Open in my map app
            </button>
            <p className="text-center text-[10px] text-th-ink-soft -mt-1">For streets and directions. If you have more than one map app, your phone asks which. That app’s company will see this place.</p>
          </>
        )}
        <p className="text-center text-[10px] text-th-ink-soft">Sweet’s own map, drawn on this device. It shows cities, not streets; the pin is exact.</p>
      </div>
    </div>
  );
}
