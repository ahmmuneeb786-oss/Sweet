import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerSW } from 'virtual:pwa-register';
import { isInstalledApp } from './lib/platform';

// The only service worker registration (src/sw/sw.ts, built by
// vite-plugin-pwa). A second register('/sw.js') used to race this one.
// Website only: the installed apps already carry every file inside the app
// package, and their notifications will come through the native push
// services instead of web push.
if (!isInstalledApp()) registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
