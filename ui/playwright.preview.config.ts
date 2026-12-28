import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './preview-e2e',
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'line',
  use: { contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', channel: process.env.PLAYWRIGHT_CHANNEL } },
    { name: 'webkit', use: { browserName: 'webkit' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
})
