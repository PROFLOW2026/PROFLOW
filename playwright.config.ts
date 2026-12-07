import { defineConfig, devices } from '@playwright/test';
import {
  ANON_KEY,
  APP_URL,
  AUTH_PORT,
  AUTH_URL,
  DATABASE_PORT,
  DATABASE_URL as PGLITE_DATABASE_URL,
  E2E_STORAGE_TOKEN_ENCRYPTION_KEY,
  E2E_SUPABASE_SERVICE_ROLE_KEY,
  E2E_EMPLOYEE_AUTH_PASSWORD_PEPPER,
} from './tests/e2e/harness/config';
import { e2eDatabaseMode, isPostgresHarnessMode, resolveHarnessDatabaseUrl } from './tests/e2e/harness/database-mode';

const harnessDatabaseUrl = resolveHarnessDatabaseUrl(PGLITE_DATABASE_URL);

const harnessEnv: Record<string, string> = {
  APP_ENV: 'local',
  DATABASE_URL: harnessDatabaseUrl,
  DIRECT_DATABASE_URL: harnessDatabaseUrl,
  E2E_DATABASE_MODE: e2eDatabaseMode(),
  NEXT_PUBLIC_SUPABASE_URL: AUTH_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  NEXT_PUBLIC_APP_URL: APP_URL,
  OCR_INGESTION_ENABLED: 'true',
  OCR_PROVIDER: 'azure',
  OCR_PROVIDER_API_KEY: 'e2e-mock-key',
  OCR_PROVIDER_ENDPOINT: 'https://example.cognitiveservices.azure.com/',
  OCR_AZURE_TIER: 'F0',
  OCR_AZURE_QUERY_FIELDS: 'false',
  OCR_E2E_MOCK_PROVIDER: 'true',
  E2E_INMEMORY_STORAGE: 'true',
  STORAGE_TOKEN_ENCRYPTION_KEY: E2E_STORAGE_TOKEN_ENCRYPTION_KEY,
  SUPABASE_SERVICE_ROLE_KEY: E2E_SUPABASE_SERVICE_ROLE_KEY,
  EMPLOYEE_AUTH_PASSWORD_PEPPER: E2E_EMPLOYEE_AUTH_PASSWORD_PEPPER,
  PF_DESIGN_SPECIMEN: '1',
  ...(process.env.PF_TAB_PROFILE === '1' ? { PF_TAB_PROFILE: '1' } : {}),
  /** Local DS acceptance — never Production. Empty disables A/B/C sheets. */
  NEXT_PUBLIC_ENABLED_DS: process.env.NEXT_PUBLIC_ENABLED_DS ?? '1',
  TAKEOFF_USE_FAKE_WORKER:
    process.env.TAKEOFF_E2E_REAL === '1' ? '0' : (process.env.TAKEOFF_USE_FAKE_WORKER ?? '1'),
  TAKEOFF_WORKER_URL: process.env.TAKEOFF_WORKER_URL ?? '',
  TAKEOFF_FILE_STORE: process.env.TAKEOFF_FILE_STORE ?? 'memory',
  TAKEOFF_WORKER_SECRET: process.env.TAKEOFF_WORKER_SECRET ?? 'e2e-takeoff-worker-secret-32chars!!',
  TAKEOFF_E2E_CORPUS_7155_LIGHT_G: process.env.TAKEOFF_E2E_CORPUS_7155_LIGHT_G ?? '',
};

// PGlite socket backend: single wire connection. Real Postgres smoke uses app default pool (5).
if (!isPostgresHarnessMode()) {
  harnessEnv.DATABASE_POOL_MAX = '1';
}

const harnessServerEnv: Record<string, string> = {
  E2E_DATABASE_MODE: e2eDatabaseMode(),
  E2E_DATABASE_PORT: String(DATABASE_PORT),
  E2E_AUTH_PORT: String(Number(process.env.E2E_AUTH_PORT ?? AUTH_PORT)),
  E2E_AUTH_HEALTH_URL: `${AUTH_URL}/health`,
  DATABASE_URL: harnessDatabaseUrl,
  DIRECT_DATABASE_URL: harnessDatabaseUrl,
  STORAGE_TOKEN_ENCRYPTION_KEY: E2E_STORAGE_TOKEN_ENCRYPTION_KEY,
  SUPABASE_SERVICE_ROLE_KEY: E2E_SUPABASE_SERVICE_ROLE_KEY,
  EMPLOYEE_AUTH_PASSWORD_PEPPER: E2E_EMPLOYEE_AUTH_PASSWORD_PEPPER,
  APP_ENV: 'local',
};

const harnessEnvWithPort: Record<string, string> = {
  ...harnessEnv,
  E2E_DATABASE_PORT: String(DATABASE_PORT),
  E2E_AUTH_PORT: String(Number(process.env.E2E_AUTH_PORT ?? AUTH_PORT)),
  E2E_AUTH_HEALTH_URL: `${AUTH_URL}/health`,
  ...(process.env.E2E_USE_NEXT_DEV === '1'
    ? {
        E2E_USE_NEXT_DEV: '1',
        NEXT_DIST_DIR: process.env.NEXT_DIST_DIR ?? '.next-e2e-ds',
      }
    : {}),
};

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? APP_URL;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  timeout: process.env.CAPTURE_MARKETING === '1' ? 900_000 : 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
  },
  projects: [
    {
      name: 'setup-owner',
      testMatch: /auth\/owner\.setup\.ts/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'setup-worker',
      testMatch: /auth\/worker\.setup\.ts/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'desktop-he',
      // Public shell + regression (overflow/locale). Authenticated specs run below.
      testIgnore: [/auth\//, /authenticated\//, /mobile\.spec\.ts/, /demo\//],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'desktop-he-authenticated',
      testMatch: /authenticated\/(owner|regression|performance-verify|performance-signoff|jobs-flows|master-completion-journeys|pwa-startup|ocr-review|boq-happy-path|capture-marketing-screenshots|branding|hebrew-runtime-closure|overnight-surfaces|billing-plan|project-time-mobile-gate|project-centric-money-chain|release-smoke|locale-profile-persistence|electrical-takeoff|electrical-takeoff-real|exlfy-w5-isolated-3096|exlfy-w6-library-verify|exlfy-master-paths-abc|exlfy-focused-ui|exlfy-boq-ui-acceptance|exlfy-boq-visual-xref|ds-product-six-designs|ds-product-surfaces|ds-product-evidence|ds-product-interactions|notification-badge-acceptance)\.spec\.ts/,
      dependencies:
        process.env.E2E_SKIP_OWNER_SETUP === '1'
          ? []
          : process.env.CAPTURE_MARKETING === '1'
            ? ['setup-owner', 'setup-worker']
            : ['setup-owner'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        storageState: 'tests/e2e/.auth/owner.json',
      },
    },
    {
      name: 'desktop-he-worker',
      testMatch: /authenticated\/worker\.spec\.ts/,
      dependencies: ['setup-worker'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        storageState: 'tests/e2e/.auth/worker.json',
      },
    },
    {
      name: 'desktop-he-personas',
      testMatch: /authenticated\/persona-matrix\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile-he',
      testMatch: /mobile\.spec\.ts|mobile-shell-audit\.spec\.ts|authenticated\/workforce-discoverability\.spec\.ts|authenticated\/ocr-review\.spec\.ts|authenticated\/hebrew-runtime-closure\.spec\.ts|authenticated\/overnight-surfaces\.spec\.ts|authenticated\/billing-plan\.spec\.ts|authenticated\/mobile-money-journeys\.spec\.ts/,
      dependencies: ['setup-owner'],
      use: {
        ...devices['Pixel 7'],
        storageState: 'tests/e2e/.auth/owner.json',
      },
    },
    {
      name: 'audit-verification',
      testMatch: /audit\/verification.*\.spec\.ts/,
      dependencies: ['setup-owner'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        storageState: 'tests/e2e/.auth/owner.json',
      },
    },
    {
      name: 'design-v2-specimen',
      testDir: './tests/design-v2/e2e',
      testMatch: /.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : [
        {
          command: 'node --import ./tests/e2e/harness/alias-server-only.mjs --import tsx tests/e2e/harness/server.ts',
          url: `${AUTH_URL}/health`,
          reuseExistingServer: !process.env.CI && !process.env.E2E_FORCE_FRESH_SERVER,
          timeout: 240_000,
          env: harnessServerEnv,
        },
        {
          command:
            process.env.CAPTURE_MARKETING === '1' || process.env.E2E_SKIP_BUILD === '1'
              ? 'node tests/e2e/harness/wait-and-start-app.mjs'
              : 'node tests/e2e/harness/build-for-playwright.mjs && node tests/e2e/harness/wait-and-start-app.mjs',
          url: baseURL,
          reuseExistingServer: !process.env.CI && !process.env.E2E_FORCE_FRESH_SERVER,
          timeout: 720_000,
          env: harnessEnvWithPort,
        },
      ],
});
