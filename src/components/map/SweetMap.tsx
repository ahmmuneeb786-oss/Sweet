import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { sweetMapLayer, SWEET_MAP_MAX_ZOOM } from '../../lib/map/sweetLayer';
import { paletteFrom } from '../../lib/map/mapClient';
import type { GeoPoint } from '../../lib/map/geo';

/**
 * Sweet's own zoomable map (Phase 4 Part A, step A1): Leaflet for moving and
 * zooming, Sweet's built-in map for the picture (no outside map company).
 * Used by the location picker and the full-screen location view.
 * Performance levels: on reduced/minimal there are no zoom/fade animations and
 * the pin doesn't pulse.
 */
export interface SweetMapHandle {
  /** Moves the map to a point (no animation on low-end phones). */
  show(point: GeoPoint, zoom?: number): void;
}

interface SweetMapProps {
  center: GeoPoint;
  zoom: number;
  /** The 💗 pin; null = no pin. */
  pin: GeoPoint | null;
  lowPerf: boolean;
  /** Tap on the map (the picker moves the pin there). */
  onTap?: (p: GeoPoint) => void;
  className?: string;
}

function pinIcon(lowPerf: boolean) {
  return L.divIcon({
    className: 'sweet-map-pin',
    html: `
      <div style="position:relative;width:40px;height:40px;display:flex;align-items:center;justify-content:center">
        ${lowPerf ? '' : '<div class="absolute w-10 h-10 bg-th-primary/30 rounded-full animate-ping"></div>'}
        <div class="relative bg-th-card p-1 rounded-full shadow-lg border-2 border-th-primary">
          <div class="bg-th-primary rounded-full p-1.5 text-th-on-primary flex items-center justify-center">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
          </div>
        </div>
      </div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });
}

export const SweetMap = forwardRef<SweetMapHandle, SweetMapProps>(function SweetMap({ center, zoom, pin, lowPerf, onTap, className }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const circle = useRef<L.Circle | null>(null);
  const tapRef = useRef(onTap);
  tapRef.current = onTap;

  // Create once. (center/zoom are the starting view; later moves use show().)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const pal = paletteFrom(el);
    el.style.background = pal.water;
    const m = L.map(el, {
      center: [center.lat, center.lng],
      zoom,
      minZoom: 2,
      maxZoom: SWEET_MAP_MAX_ZOOM,
      attributionControl: false,
      zoomAnimation: !lowPerf,
      fadeAnimation: !lowPerf,
      markerZoomAnimation: !lowPerf,
      worldCopyJump: true,
    });
    sweetMapLayer(() => paletteFrom(el)).addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => tapRef.current?.({ lat: e.latlng.lat, lng: L.Util.wrapNum(e.latlng.lng, [-180, 180], true) }));
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      marker.current = null;
      circle.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lowPerf]);

  // Pin + accuracy circle.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!pin) {
      marker.current?.remove(); marker.current = null;
      circle.current?.remove(); circle.current = null;
      return;
    }
    const at: L.LatLngExpression = [pin.lat, pin.lng];
    if (!marker.current) marker.current = L.marker(at, { icon: pinIcon(lowPerf), keyboard: false, interactive: false }).addTo(m);
    else marker.current.setLatLng(at);
    if (pin.accuracy && pin.accuracy > 0) {
      // Leaflet writes colours into SVG attributes, which can't read CSS variables: read it first.
      const parts = box.current ? getComputedStyle(box.current).getPropertyValue('--th-primary').trim().split(/[\s,]+/) : [];
      const colour = parts.length >= 3 ? `rgb(${parts.slice(0, 3).join(',')})` : '#ec4899';
      const style = { radius: pin.accuracy, color: colour, weight: 1, fillColor: colour, fillOpacity: 0.12, interactive: false };
      if (!circle.current) circle.current = L.circle(at, style).addTo(m);
      else circle.current.setLatLng(at).setRadius(pin.accuracy);
    } else {
      circle.current?.remove(); circle.current = null;
    }
  }, [pin, lowPerf]);

  useImperativeHandle(ref, () => ({
    show(point, z) {
      map.current?.setView([point.lat, point.lng], z ?? map.current.getZoom(), { animate: !lowPerf });
    },
  }), [lowPerf]);

  return <div ref={box} className={className} style={{ width: '100%', height: '100%' }} />;
});
