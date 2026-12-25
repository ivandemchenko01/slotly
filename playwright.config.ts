import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'test',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:3020',
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node test/ui-server.mjs',
    url: 'http://127.0.0.1:3020/api/health',
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
