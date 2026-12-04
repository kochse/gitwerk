import { defineConfig } from '@playwright/test'

// End-to-end tests drive the built Electron app (`npm run build` first; `npm run test:e2e` does both).
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: process.env.CI ? 1 : 2,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
  // screenshots of failed tests (see e2e/fixtures.ts)
  outputDir: 'test-results',
})
