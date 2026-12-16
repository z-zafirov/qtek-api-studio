import { defineConfig } from '@playwright/test';
import { randomBytes } from 'node:crypto';

// Synthetic FALLBACK credential, generated per config load and shared by both servers (no literal in the repository).
const fallbackAuthEnv = {
  FALLBACK_AUTH_USERNAME: `u-${randomBytes(4).toString('hex')}`,
  FALLBACK_AUTH_PASSWORD: randomBytes(16).toString('hex'),
};

export default defineConfig({
  testDir: 'tests/api',
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:3101' },
  webServer: [
    {
      command: 'npx tsx apps/server/src/index.ts',
      env: { PORT: '3101', HOST: '127.0.0.1', AI_MODE: 'disabled', STUDIO_AUTH_CONFIG: 'fixtures/fallback/auth-config.fallback.json', ...fallbackAuthEnv },
      url: 'http://127.0.0.1:3101/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // The W3 Golden Path executes against the synthetic FALLBACK API. Port 4010 must be free (stop `npm run dev` first).
      command: 'npx tsx apps/server/src/fallback/index.ts',
      env: { ...fallbackAuthEnv },
      url: 'http://127.0.0.1:4010/fallback/openapi.json',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
