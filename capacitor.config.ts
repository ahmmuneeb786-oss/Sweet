import type { CapacitorConfig } from '@capacitor/cli';

// Native app shell (Android now, iOS later). The app inside is the same
// Vite build the website uses — `npm run build` → dist/ → copied into the
// native project by `npx cap sync`.
const config: CapacitorConfig = {
  // Permanent Play Store id. Can still change before the first upload.
  appId: 'com.sweet.app',
  appName: 'Sweet',
  webDir: 'dist',
  // Sweet's own background, shown for the split second before the page paints.
  backgroundColor: '#FFF0F5',
  android: {
    // Never load http:// content inside the app.
    allowMixedContent: false,
    // No remote debugging in release builds (debug builds still allow it).
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SystemBars: {
      // Keep Sweet's layout exactly as on the web: the page sits between the
      // phone's status bar and navigation bar (no edge-to-edge redesign).
      // The bar areas are painted with the theme colour by SweetChrome
      // (android/.../SweetChromePlugin.java).
      insetsHandling: 'native',
      initialViewportFitValueHint: 'auto',
    },
    SplashScreen: {
      // Hand over to Sweet's own in-app splash almost immediately.
      launchShowDuration: 300,
      launchAutoHide: true,
      backgroundColor: '#FFF0F5',
      showSpinner: false,
    },
  },
};

export default config;
