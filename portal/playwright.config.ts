import { defineConfig } from '@playwright/test';

// The built pages with the CSP of Terraform (dev/plugin.ts), in the Chrome that is installed.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  retries: process.env['CI'] === undefined ? 0 : 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5175',
    channel: 'chrome',
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run build && npm run preview',
      url: 'http://localhost:5175',
      reuseExistingServer: false,
    },
    {
      command: 'npm run build:demo && npm run preview:demo',
      url: 'http://localhost:5176/ShiftGuard/',
      reuseExistingServer: false,
    },
    // The views inside Azure DevOps, from their local harness.
    { command: 'npm run dev -w @shiftguard/ui --prefix ..', url: 'http://localhost:5173' },
  ],
});
