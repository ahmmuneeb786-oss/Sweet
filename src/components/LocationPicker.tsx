import { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, X, Loader2, LocateFixed, AlertCircle } from 'lucide-react';
import { usePerformance } from '../contexts/PerformanceContext';
import { SweetMap, type SweetMapHandle } from './map/SweetMap';
import { currentPoint, GpsError, GPS_PROBLEM_TEXT, type GpsProblem } from '../lib/map/gps';
import { openLocationSettings } from '../lib/native/location';
import { formatCoords, type GeoPoint } from '../lib/map/geo';

interface LocationPickerProps {
  onSelect: (point: GeoPoint) => void;
  onCancel: () => void;
}

const WORLD: GeoPoint = { lat: 20, lng: 0 };

/**
 * Pick a spot to send (Phase 4 Part A, step A1). Uses Sweet's own built-in map
 * (no OpenStreetMap / Google): nobody outside learns which area is looked at.
 * Starts at the whole world and moves to your GPS position when it's found;
 * if GPS fails it says why (it never silently picks a place for you).
 */
export default function LocationPicker({ onSelect, onCancel }: LocationPickerProps) {
  const { isLowPerfMode } = usePerformance();
  const mapRef = useRef<SweetMapHandle>(null);
  const [pin, setPin] = useState<GeoPoint | null>(null);
  const [fromGps, setFromGps] = useState(false);
  const [locating, setLocating] = useState(true);
  const [problem, setProblem] = useState<GpsProblem | null>(null);

  const locate = useCallback(async () => {
    setLocating(true);
    setProblem(null);
    try {
      const p = await currentPoint();
      setPin(p);
      setFromGps(true);
      mapRef.current?.show(p, 11);
    } catch (e) {
      setProblem(e instanceof GpsError ? e.problem : 'unavailable');
    } finally {
      setLocating(false);
    }
  }, []);

  useEffect(() => { void locate(); }, [locate]);

  // Back from the Location settings (problem was "Location is off"): try again by itself.
  useEffect(() => {
    if (problem !== 'off') return;
    const onBack = () => { if (document.visibilityState === 'visible') void locate(); };
    document.addEventListener('visibilitychange', onBack);
    return () => document.removeEventListener('visibilitychange', onBack);
  }, [problem, locate]);

  const onTap = useCallback((p: GeoPoint) => {
    setPin({ lat: p.lat, lng: p.lng }); // a tapped spot has no GPS accuracy
    setFromGps(false);
  }, []);

  return (
    <div className={`fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 ${isLowPerfMode ? '' : 'backdrop-blur-sm animate-in fade-in duration-200'}`}>
      <div className="w-full max-w-lg bg-th-card text-th-ink border border-th-border rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[calc(100vh-2rem)]">
        <div className="bg-th-primary text-th-on-primary p-5 flex items-center justify-between shadow-md">
          <div className="flex items-center gap-2">
            <MapPin className={`w-5 h-5 ${isLowPerfMode ? '' : 'animate-bounce'}`} />
            <span className="font-black uppercase tracking-wider text-sm">Pick Your Spot</span>
          </div>
          <button onClick={onCancel} aria-label="Close" className="p-1.5 hover:bg-white/10 active:scale-95 rounded-full transition-all">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="h-[340px] w-full relative">
          <SweetMap ref={mapRef} center={WORLD} zoom={2} pin={pin} lowPerf={isLowPerfMode} onTap={onTap} />

          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[1000] bg-th-card/90 px-4 py-1.5 rounded-full shadow-md text-[10px] text-th-link font-extrabold border border-th-border uppercase tracking-wider select-none whitespace-nowrap pointer-events-none">
            {locating ? (
              <span className="flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Finding your location…</span>
            ) : (
              'Tap the map to move the pin 📍'
            )}
          </div>
        </div>

        <div className="p-5 bg-th-card border-t border-th-border space-y-3 overflow-y-auto">
          {problem && (
            <div role="alert" className="flex items-start gap-2 rounded-2xl border border-th-danger/40 bg-th-danger/10 p-3 text-xs font-semibold text-th-danger">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-2">
                <span className="block">{GPS_PROBLEM_TEXT[problem]}</span>
                {problem === 'off' && (
                  <button
                    onClick={() => void openLocationSettings()}
                    className="px-3 py-1.5 rounded-xl bg-th-danger text-white font-bold active:scale-95 transition-transform"
                  >
                    Turn on Location
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 text-[11px] text-th-ink-soft">
            <span className="truncate">
              {pin ? (
                <>
                  <span className="font-bold text-th-ink">{formatCoords(pin)}</span>
                  {fromGps && pin.accuracy ? ` · ± ${Math.round(pin.accuracy)} m` : fromGps ? '' : ' · placed by hand'}
                </>
              ) : (
                'No spot chosen yet'
              )}
            </span>
            <button
              onClick={() => void locate()}
              disabled={locating}
              className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-th-secondary text-th-ink font-bold disabled:opacity-50 active:scale-95 transition-transform"
            >
              <LocateFixed className="w-3.5 h-3.5" /> Use my location
            </button>
          </div>

          <button
            onClick={() => pin && onSelect(fromGps ? pin : { lat: pin.lat, lng: pin.lng })}
            disabled={!pin}
            className="w-full py-4 bg-th-primary hover:opacity-90 disabled:bg-th-toggle-off text-th-on-primary font-black uppercase tracking-widest rounded-2xl shadow-lg transition-all active:scale-[0.98] disabled:scale-100 text-sm"
          >
            Send this spot 🌟
          </button>
          {!pin && !locating && (
            <p className="text-center text-[11px] text-th-ink-soft -mt-1">Tap the map to place the pin first.</p>
          )}
          <p className="text-center text-[10px] text-th-ink-soft">
            Sweet’s own map: drawn on this device, nobody else sees where you look. It shows cities, not streets; the pin itself is exact.
          </p>
        </div>
      </div>
    </div>
  );
}
