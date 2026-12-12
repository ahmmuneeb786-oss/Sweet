// Phase 4 A1: the phone's Location switch (Android only; see SweetLocationPlugin.java).
// On the website / PC there's no such switch to read: these answer "unknown".
import { registerPlugin } from '@capacitor/core';
import { nativePlatform } from '../platform';

interface SweetLocationPlugin {
  isEnabled(): Promise<{ enabled: boolean }>;
  openSettings(): Promise<void>;
}

const Native = registerPlugin<SweetLocationPlugin>('SweetLocation');

/** true / false on Android, null where it can't be known. */
export async function phoneLocationOn(): Promise<boolean | null> {
  if (nativePlatform() !== 'android') return null;
  try {
    return (await Native.isEnabled()).enabled;
  } catch {
    return null;
  }
}

/** Opens Android's Location settings. false = not possible here. */
export async function openLocationSettings(): Promise<boolean> {
  if (nativePlatform() !== 'android') return false;
  try {
    await Native.openSettings();
    return true;
  } catch {
    return false;
  }
}
