import { defineConfig, devices } from '@playwright/test';

// AEOM build binding (build.json#smoke): runs specs against the stack scripts/aeom-init.mjs already started,
// so it starts no server of its own. The port is the init script's: AEOM_WEB_PORT (a worktree slot's own).
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: true,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${process.env.AEOM_WEB_PORT ?? 4373}` },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
