// "Where am I?" for location messages (Phase 4 Part A, step A1).
// Asks the phone's own GPS. Errors are explained, never silently replaced
// by a default place (the old picker quietly started in London).
import { PermissionManager } from '../../services/PermissionManager';
import type { GeoPoint } from './geo';
import { phoneLocationOn } from '../native/location';

export type GpsProblem = 'off' | 'denied' | 'unavailable' | 'timeout' | 'unsupported';

export class GpsError extends Error {
  constructor(public problem: GpsProblem) {
    super(problem);
  }
}

export const GPS_PROBLEM_TEXT: Record<GpsProblem, string> = {
  off: 'Your phone’s Location is turned off. Turn it on (button below or quick settings), then tap “Use my location”. Or move the map and tap to place the pin.',
  denied: 'Sweet isn’t allowed to use your location. Allow it in your settings, or move the map and tap to place the pin.',
  unavailable: 'Couldn’t find your location (no GPS signal). Move the map and tap to place the pin.',
  timeout: 'Finding your location took too long. Try again, or move the map and tap to place the pin.',
  unsupported: 'This device can’t share its location. Move the map and tap to place the pin.',
};

export async function currentPoint(): Promise<GeoPoint> {
  if (!('geolocation' in navigator)) throw new GpsError('unsupported');
  // Already refused for good → say so without asking again. Otherwise asking for
  // the position below is what shows the "Allow location?" prompt (first time).
  const status = await PermissionManager.checkPermission('location').catch(() => 'prompt');
  if (status === 'denied') throw new GpsError('denied');
  // Android: with the Location switch off, asking would just run out of time (found 2026-11-28).
  if ((await phoneLocationOn()) === false) throw new GpsError('off');
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => reject(new GpsError(err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}
