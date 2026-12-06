import { test } from '@playwright/test';

/** The CI config's app origin. A run reads its own from the project's baseURL, so this is only the fallback. */
const CI_APP_ORIGIN = 'http://localhost:4173';

/**
 * The origin of the app under test: the `baseURL` of the running Playwright project (CI serves on 4173,
 * the local config on 4273). Call it inside a test or hook; specs and helpers never write a port (DEF-018).
 */
export function appBaseURL(): string {
  return new URL(test.info().project.use.baseURL ?? CI_APP_ORIGIN).origin;
}
