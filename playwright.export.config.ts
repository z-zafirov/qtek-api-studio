import { defineConfig } from '@playwright/test';

// Runs the suites that `npm run test:export` generates under .generated/playwright-export (gitignored).
// No webServer: the script starts the fixture and the studio in-process on ephemeral ports. No baseURL: a suite names its own approved target.
export default defineConfig({
  testDir: '.generated/playwright-export',
  testMatch: '*.spec.ts',
  retries: 0,
  workers: 1,
  // Deliberately hostile `use` options: the generated suite must not inherit them (the script fails if the target sees any).
  use: {
    extraHTTPHeaders: { 'x-export-config-leak': '1' },
    httpCredentials: { username: 'u', password: 'p', send: 'always' },
  },
  reporter: [['list'], ['json', { outputFile: '.generated/playwright-export/report.json' }]],
});
