import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/api',
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:3101' },
  webServer: {
    command: 'npx tsx apps/server/src/index.ts',
    env: { PORT: '3101', HOST: '127.0.0.1', AI_MODE: 'disabled' },
    url: 'http://127.0.0.1:3101/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
