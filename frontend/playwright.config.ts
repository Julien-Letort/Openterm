import { defineConfig, devices } from '@playwright/test'

// Interface construite + serveur de données simulées. Lancer « npm run build » avant.
const CI = !!process.env.CI
const chromium = { browserName: 'chromium' } as const

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts', // « .test.ts » et « .spec.ts » sont pour vitest
  forbidOnly: CI,
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173', locale: 'fr-FR', trace: 'off' },
  webServer: [
    {
      command: `${process.platform === 'win32' ? 'python' : 'python3'} -m uvicorn app:app --port 8000`,
      cwd: '../backend',
      env: { TERMINAL_DATA: 'mock' },
      url: 'http://localhost:8000/api/status',
      reuseExistingServer: !CI,
    },
    { command: 'npm run preview -- --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: !CI },
  ],
  projects: [
    { name: 'phone', use: { ...devices['iPhone 13'], ...chromium } },
    { name: 'phone-landscape', use: { ...devices['iPhone 13 landscape'], ...chromium } },
    { name: 'tablet', use: { ...devices['iPad Mini'], ...chromium } },
    { name: 'tablet-landscape', use: { ...devices['iPad Mini landscape'], ...chromium } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
})
