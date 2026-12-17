// Which "how do I activate?" message fits where Sweet is running right now.
// Activation (fingerprint key in the phone chip) only exists in the native
// Android app, so every other place needs a different, honest message.
// Used by the web activation screen and the sign-up note.
// Plan: docs/signup/TASK_WEB_ACTIVATION.md (options 1 + 2).
import { isIosBrowser, isAndroidBrowser } from './appRelease';
import { biometricSupported } from './native/biometric';
import { isInstalledApp } from './platform';

export type ActivationPlace =
  | 'app' // inside the Android app: activation works here
  | 'installed_other' // an installed app that cannot activate (iPhone app later, Tauri desktop app)
  | 'android_browser' // phone browser on Android: download the app
  | 'iphone_browser' // iPhone browser: no iPhone app yet
  | 'desktop_browser'; // computer browser: link from the phone

export interface PlaceFacts {
  canActivateHere: boolean;
  installedApp: boolean;
  androidBrowser: boolean;
  iosBrowser: boolean;
}

/** Pure: easy to test with every combination. Order matters (most specific first). */
export function pickActivationPlace(f: PlaceFacts): ActivationPlace {
  if (f.canActivateHere) return 'app';
  if (f.installedApp) return 'installed_other';
  if (f.iosBrowser) return 'iphone_browser';
  if (f.androidBrowser) return 'android_browser';
  return 'desktop_browser';
}

export function activationPlaceHere(): ActivationPlace {
  return pickActivationPlace({
    canActivateHere: biometricSupported(),
    installedApp: isInstalledApp(),
    androidBrowser: isAndroidBrowser(),
    iosBrowser: isIosBrowser(),
  });
}
