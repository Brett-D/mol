import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

process.env.MOL_E2E_DATA ??= path.join(os.tmpdir(), 'mol-e2e');

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:8090',
    // Locally use the installed Edge; CI installs Playwright's Chromium.
    ...(process.env.CI ? {} : { channel: 'msedge' }),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], ...(process.env.CI ? {} : { channel: 'msedge' }) } }],
  webServer: {
    command: 'node e2e/serve.mjs',
    url: 'http://localhost:8090/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
