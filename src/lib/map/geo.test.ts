import { describe, it, expect } from 'vitest';
import { formatGeo, parseGeo, parseLegacyLocation, locationOf, distanceMetres, formatDistance } from './geo';

describe('location format (geo URI)', () => {
  it('round-trips a point with and without accuracy', () => {
    expect(formatGeo({ lat: 51.5074, lng: -0.1278 })).toBe('geo:51.50740,-0.12780');
    expect(formatGeo({ lat: -33.868819, lng: 151.20930, accuracy: 18.4 })).toBe('geo:-33.86882,151.20930;u=18');
    expect(parseGeo('geo:-33.86882,151.20930;u=18')).toEqual({ lat: -33.86882, lng: 151.2093, accuracy: 18 });
    expect(parseGeo('geo:51.50740,-0.12780')).toEqual({ lat: 51.5074, lng: -0.1278 });
  });

  it('refuses anything that is not exactly a geo URI', () => {
    for (const bad of [
      'I hate google maps', '1,2', 'geo:91,0', 'geo:0,181', 'geo:1,2;u=-5', 'geo:1,2 https://bad.site',
      'https://maps.google.com/?q=1,2', 'geo:1,2;crs=wgs84', '', null, undefined,
    ]) expect(parseGeo(bad as string)).toBeNull();
    expect(() => formatGeo({ lat: 100, lng: 0 })).toThrow();
  });

  it('reads ONLY the exact old Google-link format', () => {
    expect(parseLegacyLocation('📍 My Location: https://maps.google.com/?q=24.8607,67.0011')).toEqual({ lat: 24.8607, lng: 67.0011 });
    expect(parseLegacyLocation('📍 My Location: https://maps.google.com/?q=24.8607,67.0011 https://bad.site')).toBeNull();
    expect(parseLegacyLocation('see maps https://bad.site 1,2')).toBeNull();
  });

  it('locationOf: new type, old text format, never other types', () => {
    expect(locationOf({ type: 'location', content: 'geo:1.00000,2.00000' })).toEqual({ lat: 1, lng: 2 });
    expect(locationOf({ type: 'location', content: 'nonsense' })).toBeNull();
    expect(locationOf({ type: 'text', content: '📍 My Location: https://maps.google.com/?q=1,2' })).toEqual({ lat: 1, lng: 2 });
    expect(locationOf({ type: 'text', content: 'google maps is great 1,2' })).toBeNull();
    expect(locationOf({ type: 'image', content: 'geo:1,2' })).toBeNull();
  });

  it('distance', () => {
    const london = { lat: 51.5074, lng: -0.1278 }, paris = { lat: 48.8566, lng: 2.3522 };
    expect(Math.round(distanceMetres(london, paris) / 1000)).toBe(344);
    expect(formatDistance(843)).toBe('840 m');
    expect(formatDistance(3420)).toBe('3.4 km');
  });
});
