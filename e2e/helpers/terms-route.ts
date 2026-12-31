import type { Page } from '@playwright/test';

/** A version that the server does not accept. */
export const OLD_TERMS_VERSION = '2026-01-01';

/**
 * Makes the page load Terms with an old version, until the returned function runs.
 * The real response stays the base, so the CORS headers stay.
 *
 * ```
 * Browser -> route : GET /auth/terms
 * route -> API : route.fetch()
 * alt old version is on
 *   route --> Browser : same response with version OLD_TERMS_VERSION
 * else
 *   route --> Browser : the real response
 * end
 * ```
 */
export async function serveOldTermsVersion(page: Page): Promise<() => void> {
  let isOld = true;
  await page.route('**/auth/terms', async (route) => {
    const response = await route.fetch();
    if (!isOld) {
      await route.fulfill({ response });
      return;
    }
    const terms = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...terms, version: OLD_TERMS_VERSION } });
  });
  return () => {
    isOld = false;
  };
}
