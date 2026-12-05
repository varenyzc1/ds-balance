import { defineConfig } from '@playwright/test';
const port = process.env.E2E_PORT || '3101';
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: process.env.E2E_URL || `http://127.0.0.1:${port}`,
    headless: true,
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  // A fresh demo server (own database under .data/e2e) unless E2E_URL points at one already running.
  webServer: process.env.E2E_URL
    ? undefined
    : {
        command: 'node scripts/e2e-server.mjs',
        url: `http://127.0.0.1:${port}/health`,
        reuseExistingServer: false,
        timeout: 30000,
        stdout: 'pipe',
        env: { E2E_PORT: port },
      },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
});
