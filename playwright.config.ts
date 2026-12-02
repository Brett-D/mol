import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// MOL_E2E_PORT lets two checkouts run the suite at the same time (each port gets its own data folder).
const port = (process.env.MOL_E2E_PORT ??= '8090');
process.env.MOL_E2E_DATA ??= path.join(os.tmpdir(), port === '8090' ? 'mol-e2e' : `mol-e2e-${port}`);

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    // Locally use the installed Edge; CI installs Playwright's Chromium.
    ...(process.env.CI ? {} : { channel: 'msedge' }),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], ...(process.env.CI ? {} : { channel: 'msedge' }) } }],
  webServer: {
    command: 'node e2e/serve.mjs',
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
