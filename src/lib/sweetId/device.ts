// Which Sweet ID accounts this phone is registered for (device id + chip
// key name). Not secret: the chip key itself never leaves the chip, and the
// server only accepts it with a fresh fingerprint signature.
import { biometricSign, biometricSupported, hasBiometricKey } from '../native/biometric';

const STORE = 'sweet_id_devices_v1';

export interface DeviceRecord {
  userId: string;
  deviceId: string;
  /** chip key name; empty for computers and phones without a strong fingerprint */
  alias: string;
}

type Records = Record<string, DeviceRecord>; // by normalised username

function read(): Records {
  try {
    const r = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return r && typeof r === 'object' ? r : {};
  } catch {
    return {};
  }
}

export const chipKeyAlias = (userId: string) => `sweet.id.${userId}`;

export function saveDeviceRecord(username: string, rec: DeviceRecord) {
  const all = read();
  all[username] = rec;
  localStorage.setItem(STORE, JSON.stringify(all));
}

export function deviceRecordFor(username: string): DeviceRecord | null {
  return read()[username] ?? null;
}

export function deviceRecordForUser(userId: string): DeviceRecord | null {
  return Object.values(read()).find((r) => r.userId === userId) ?? null;
}

export function forgetDeviceRecord(username: string) {
  const all = read();
  delete all[username];
  localStorage.setItem(STORE, JSON.stringify(all));
}

/** The login "device" for logIn(): signs the server's challenge after a fingerprint. */
export async function loginDeviceFor(username: string) {
  if (!biometricSupported()) return undefined;
  const rec = deviceRecordFor(username);
  if (!rec?.alias || !(await hasBiometricKey(rec.alias))) return undefined;
  return {
    id: rec.deviceId,
    sign: (challenge: Uint8Array) =>
      biometricSign(rec.alias, challenge, { title: 'Log in to Sweet', subtitle: 'Confirm it’s you 🍬', cancelText: 'Cancel' }),
  };
}

/** "Reset my keys" (3e-e): this phone continues under a new device id (same chip key). */
export function updateDeviceIdForUser(userId: string, deviceId: string) {
  const all = read();
  for (const [k, r] of Object.entries(all)) if (r.userId === userId) all[k] = { ...r, deviceId };
  localStorage.setItem(STORE, JSON.stringify(all));
}

export function forgetDeviceRecordForUser(userId: string) {
  const all = read();
  for (const [k, r] of Object.entries(all)) if (r.userId === userId) delete all[k];
  localStorage.setItem(STORE, JSON.stringify(all));
}
