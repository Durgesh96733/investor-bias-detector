import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
// Optional: point at a preinstalled Chromium (e.g. offline sandboxes). CI uses `npx playwright install`.
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'line',
  use: {
    baseURL: `http://localhost:${PORT}/investor-bias-detector/`,
    trace: 'retain-on-failure',
    acceptDownloads: true,
    launchOptions: { executablePath },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-360', use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/investor-bias-detector/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
