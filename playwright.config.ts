import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: true,
  fullyParallel: false,
  workers: 1,
  // reports/playwright.json is in CI's `reports` artifact: AEOM's impact.py ci-check reads which specs failed.
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ['json', { outputFile: 'reports/playwright.json' }],
  ],
  // SPEC-petcare-003 5.12 "Test default": every spec runs with fades and instant exits; a motion spec opts out.
  use: { baseURL: 'http://localhost:4173', reducedMotion: 'reduce' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    {
      // AS-A-08, SPEC-petcare-002 P8: swipe, hidden scrollbars, layout and contrast in WebKit.
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      // SPEC-petcare-002 5.2 limits WebKit to layout-phone.spec.ts. The two matrices (QA-39, QA-40) also
      // run there only on request (WEBKIT_MATRICES=1): on CI they timed out at 15 minutes per cell and
      // failed on 390 px interactions (PR #28, run 43568476236), which is tracked as an open finding.
      // QA-46 (DIS-petcare-010) names chromium + webkit for emergency-link.spec.ts; QA-50 (DIS-petcare-013)
      // names them for emergency-board.spec.ts; QA-52 (DIS-petcare-015) for emergency-glance.spec.ts; QA-56 (DIS-petcare-016) for
      // health-links.spec.ts and passed-away.spec.ts (QA-57).
      testMatch: process.env.WEBKIT_MATRICES
        ? [
            'layout-phone.spec.ts',
            'emergency-link.spec.ts',
            'emergency-board.spec.ts',
            'emergency-glance.spec.ts',
            'pwa-reopen.spec.ts',
            'health-links.spec.ts',
            'passed-away.spec.ts',
            'motion-webkit.spec.ts',
            'swipe.spec.ts',
            'a11y-matrix.spec.ts',
            'pebble-layout.spec.ts',
          ]
        : [
            'layout-phone.spec.ts',
            'emergency-link.spec.ts',
            'emergency-board.spec.ts',
            'emergency-glance.spec.ts',
            'pwa-reopen.spec.ts',
            'health-links.spec.ts',
            'passed-away.spec.ts',
            'motion-webkit.spec.ts',
            'swipe.spec.ts',
          ],
    },
  ],
  webServer: [
    {
      command: 'npx tsx e2e/support/stack.ts',
      url: 'http://127.0.0.1:3100/api/health',
      timeout: 180_000,
      reuseExistingServer: false,
    },
    {
      command: 'pnpm --filter @petcare/web build && pnpm --filter @petcare/web preview',
      url: 'http://localhost:4173',
      timeout: 180_000,
      env: { API_TARGET: 'http://127.0.0.1:3100' },
      reuseExistingServer: false,
    },
  ],
});
