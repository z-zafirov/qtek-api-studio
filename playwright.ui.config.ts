import { defineConfig } from '@playwright/test';
import { randomBytes } from 'node:crypto';

// Synthetic FALLBACK credential, generated per config load and shared by the studio and the fallback server.
// A reused fallback on :4010 must have been started with the same credentials, so run this after the API suite has stopped.
// Playwright loads this config again in every worker: values already in the environment win, so all loads agree.
process.env['FALLBACK_AUTH_USERNAME'] ??= `u-${randomBytes(4).toString('hex')}`;
process.env['FALLBACK_AUTH_PASSWORD'] ??= randomBytes(16).toString('hex');
const fallbackAuthEnv = {
  FALLBACK_AUTH_USERNAME: process.env['FALLBACK_AUTH_USERNAME'],
  FALLBACK_AUTH_PASSWORD: process.env['FALLBACK_AUTH_PASSWORD'],
};

export default defineConfig({
  testDir: 'tests/ui',
  outputDir: 'test-results-ui',
  forbidOnly: !!process.env['CI'],
  retries: 0,
  workers: 1,
  reporter: 'list',
  timeout: 90_000,
  use: { baseURL: 'http://127.0.0.1:5175', viewport: { width: 1440, height: 900 } },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: [
    {
      command: 'npx tsx apps/server/src/index.ts',
      env: { PORT: '3102', HOST: '127.0.0.1', AI_MODE: 'mock', STUDIO_AUTH_CONFIG: 'fixtures/fallback/auth-config.fallback.json', ...fallbackAuthEnv },
      url: 'http://127.0.0.1:3102/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // The registry pins the fallback origin to :4010, so it cannot move. A foreign holder is reused, never killed.
      command: 'npx tsx apps/server/src/fallback/index.ts',
      env: { ...fallbackAuthEnv, FALLBACK_EXPOSE_ISSUED_TOKENS: 'true' },
      url: 'http://127.0.0.1:4010/fallback/openapi.json',
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: 'npx vite apps/web --port 5175 --strictPort',
      env: { STUDIO_API_ORIGIN: 'http://127.0.0.1:3102' },
      url: 'http://127.0.0.1:5175/',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
