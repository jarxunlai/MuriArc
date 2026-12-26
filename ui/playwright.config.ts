import { defineConfig, devices } from '@playwright/test'

const isCi = Boolean(process.env.CI)
const browserChannel = process.env.PLAYWRIGHT_CHANNEL as 'chrome' | undefined
const engine = process.env.MURIARC_E2E_ENGINE ?? 'chromium'
if (engine !== 'chromium' && engine !== 'firefox' && engine !== 'webkit') {
  throw new Error('MURIARC_E2E_ENGINE must be chromium, firefox or webkit')
}
const desktop = devices[engine === 'webkit' ? 'Desktop Safari' : engine === 'firefox' ? 'Desktop Firefox' : 'Desktop Chrome']
// Firefox supports touch/viewport emulation, but not Playwright's isMobile flag.
const phone = engine === 'webkit' ? devices['iPhone 13'] : engine === 'firefox'
  ? { ...desktop, hasTouch: true, viewport: { width: 390, height: 844 } }
  : devices['Pixel 7']


export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 2 : 0,
  workers: isCi ? 1 : 3,
  reporter: isCi
    ? [['line'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: engine,
    channel: engine === 'chromium' ? browserChannel : undefined,
    contextOptions: { reducedMotion: 'reduce' },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm run build && pnpm run preview -- --host 127.0.0.1',
    env: {
      ...process.env,
      VITE_MURIARC_GATEWAY: 'demo',
    },
    port: 4173,
    reuseExistingServer: !isCi,
    timeout: 300_000,
  },
  projects: [
    {
      name: `desktop-${engine}`,
      use: { ...desktop, viewport: { width: 1440, height: 960 } },
    },
    {
      name: `tablet-${engine}`,
      use: {
        ...desktop,
        viewport: { width: 768, height: 1024 },
        deviceScaleFactor: 2,
        hasTouch: true,
      },
    },
    {
      name: `mobile-${engine}`,
      use: { ...phone },
    },
  ],
})
