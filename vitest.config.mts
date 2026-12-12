import { defineConfig } from 'vitest/config';

// Unit tests (crypto core). Separate from vite.config.ts so the PWA/app
// plugins don't load for tests. Run: npm test
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'supabase/functions/**/*.test.ts', 'scripts/**/*.test.mjs'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 60_000, // loading libsodium can be slow while all files run at once
  },
});
