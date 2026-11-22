import { registerPlugin, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core';
import { isNativeApp } from '../platform';
import { isDarkColor } from '../../theme/color';

// Phone status bar + navigation bar colours inside the native app.
// On the website the theme-color meta tag does this (theme/apply.ts);
// app WebViews ignore that tag, so the native SweetChrome plugin
// (android/app/src/main/java/com/sweet/app/SweetChromePlugin.java) paints
// the strips instead, and SystemBars picks light or dark icons.

interface SweetChromePlugin {
  setBarColors(options: { top: string; bottom: string }): Promise<void>;
}

const SweetChrome = registerPlugin<SweetChromePlugin>('SweetChrome');

let last = '';

export function setNativeBarColors(top: string, bottom: string) {
  if (!isNativeApp()) return;
  const key = `${top}|${bottom}`;
  if (key === last) return; // theme changes are rare; skip repeat bridge calls
  last = key;
  // Light icons on dark strips and vice versa, so the clock stays readable.
  // Icons on the top and bottom bars follow their own strip.
  SweetChrome.setBarColors({ top, bottom }).catch(() => {});
  SystemBars.setStyle({ style: isDarkColor(top) ? SystemBarsStyle.Dark : SystemBarsStyle.Light, bar: SystemBarType.StatusBar }).catch(() => {});
  SystemBars.setStyle({ style: isDarkColor(bottom) ? SystemBarsStyle.Dark : SystemBarsStyle.Light, bar: SystemBarType.NavigationBar }).catch(() => {});
}
