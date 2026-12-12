// Location messages (Phase 4 Part A, step A1).
//
// A location is a message of type 'location' whose content is a standard
// geo URI (RFC 5870): `geo:<lat>,<lng>` or `geo:<lat>,<lng>;u=<metres>`.
// It goes inside the lock like any text (encrypted chats), so the server
// never sees it. It is NEVER a website link: the app draws its own map and
// builds any link itself from the numbers.
//
// Old location messages (before 2026-11-27) were plain text with a Google
// link; they are still shown as a location, but ONLY when they match that
// exact old format (no "any text with 'maps' in it" any more).

export interface GeoPoint {
  lat: number;
  lng: number;
  /** How exact the point is, in metres (GPS accuracy). */
  accuracy?: number;
}

const NUM = '(-?\\d{1,3}(?:\\.\\d{1,8})?)';
const GEO_RE = new RegExp(`^geo:${NUM},${NUM}(?:;u=(\\d{1,7}(?:\\.\\d{1,2})?))?$`);
const LEGACY_RE = new RegExp(`^📍 My Location: https://maps\\.google\\.com/\\?q=${NUM},${NUM}$`);

function valid(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/** Builds the content of a location message. 5 decimals ≈ 1 m. */
export function formatGeo({ lat, lng, accuracy }: GeoPoint): string {
  if (!valid(lat, lng)) throw new Error('Bad location');
  const acc = accuracy != null && Number.isFinite(accuracy) && accuracy > 0 ? `;u=${Math.min(9_999_999, Math.round(accuracy))}` : '';
  return `geo:${lat.toFixed(5)},${lng.toFixed(5)}${acc}`;
}

/** Reads a location message's content. Anything else → null. */
export function parseGeo(content: string | null | undefined): GeoPoint | null {
  const m = content ? GEO_RE.exec(content.trim()) : null;
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  if (!valid(lat, lng)) return null;
  return m[3] != null ? { lat, lng, accuracy: Number(m[3]) } : { lat, lng };
}

/** Old-format location (plain text with a Google link). Exact match only. */
export function parseLegacyLocation(content: string | null | undefined): GeoPoint | null {
  const m = content ? LEGACY_RE.exec(content.trim()) : null;
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return valid(lat, lng) ? { lat, lng } : null;
}

/** The point of a message, if it is a location (new type, or the exact old format). */
export function locationOf(message: { type?: string | null; content?: string | null }): GeoPoint | null {
  if (message.type === 'location') return parseGeo(message.content);
  if (!message.type || message.type === 'text') return parseLegacyLocation(message.content);
  return null;
}

/** Distance in metres between two points (haversine). */
export function distanceMetres(a: GeoPoint, b: GeoPoint): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "850 m", "3.4 km", "120 km". */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.max(1, Math.round(m / 10) * 10)} m`;
  if (m < 10_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000).toLocaleString()} km`;
}

/** "51.50740, -0.12780" — for showing and copying. */
export function formatCoords({ lat, lng }: GeoPoint): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}
