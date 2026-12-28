import { defineConfig, devices } from '@playwright/test'

const mobile = process.env.MURIARC_NATIVE_E2E_PHASE === 'mobile'
const engine = mobile ? process.env.MURIARC_NATIVE_E2E_ENGINE : 'chromium'
if (engine !== 'chromium' && engine !== 'firefox' && engine !== 'webkit') throw new Error('Unexpected browser engine')
const profile = !mobile ? { viewport: { width: 1440, height: 940 } }
  : engine === 'webkit' ? devices['iPhone 13']
    : engine === 'chromium' ? devices['Pixel 7']
      : { ...devices['Desktop Firefox'], hasTouch: true, viewport: { width: 390, height: 844 } }

// A disposable real PostgreSQL deployment created by scripts/check_native_web.py.
// Never collect passwords, cookies or headers in HTML reports, videos or traces.
export default defineConfig({
  testDir: './native-e2e',
  timeout: 180_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'line',
  use: {
    ...profile,
    browserName: engine,
    channel: engine === 'chromium' ? process.env.PLAYWRIGHT_CHANNEL : undefined,
    contextOptions: { reducedMotion: 'no-preference' },
    actionTimeout: 12_000,
    screenshot: 'off', trace: 'off', video: 'off',
  },
})
