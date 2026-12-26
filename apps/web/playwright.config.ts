import { existsSync } from 'node:fs'
import { databaseUrls } from '@app/db'
import { defineConfig, devices } from '@playwright/test'

/** Runs against its own database and ports, so it never touches your demo data. */
const urls = databaseUrls('partner_platform_e2e')
const browser = '/opt/pw-browsers/chromium'
export default defineConfig({
  testDir: 'e2e', testIgnore: process.env.STORIES ? undefined : '**/stories/**', timeout: 120_000, workers: 3, reporter: 'list', outputDir: 'test-results',
  use: { screenshot: 'only-on-failure', baseURL: 'http://localhost:3100', actionTimeout: 10_000, ...devices['Desktop Chrome'], ...(existsSync(browser) && { launchOptions: { executablePath: browser } }) },
  webServer: [
    { command: 'pnpm --filter @app/db reset && pnpm --filter @app/api seed && pnpm --filter @app/api start', url: 'http://localhost:4100/health', timeout: 120_000, env: { DATABASE_ADMIN_URL: urls.admin, DATABASE_URL: urls.app, PORT: '4100', SWEEP: 'off', RATE_LIMITS: 'off' } },
    { command: 'pnpm exec next start -p 3100', url: 'http://localhost:3100/login', timeout: 60_000, env: { API_URL: 'http://localhost:4100', INSECURE_COOKIES: 'yes' } },
  ],
})
