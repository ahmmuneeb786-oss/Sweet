import { Capacitor } from '@capacitor/core';

// Where Sweet is running. The same build ships as the website and inside
// the native app shells (Capacitor on Android/iOS, Tauri on desktop).

/** Inside the Android/iOS app (Capacitor), not a browser. */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** 'android' | 'ios' | 'web' */
export function nativePlatform(): string {
  return Capacitor.getPlatform();
}

/** Inside the Tauri desktop app. */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Any installed app (phone or desktop) rather than the website. */
export function isInstalledApp(): boolean {
  return isNativeApp() || isDesktopApp();
}
