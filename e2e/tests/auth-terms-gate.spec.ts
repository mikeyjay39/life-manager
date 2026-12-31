import { expect, test, type Page } from '@playwright/test';

import { adminCredentials, apiBaseUrl, frontendUrl } from '../helpers/env';
import { fetchCurrentTermsVersion } from '../helpers/auth';
import { OLD_TERMS_VERSION, serveOldTermsVersion } from '../helpers/terms-route';
import { screenshotProof, visibleLabel } from '../helpers/ui';

/**
 * Login Terms gate with the seeded admin (NULL accepted Terms).
 *
 * The admin is the only e2e user with no accepted version: API and UI signups
 * must send the current version, and agents do not write the e2e DB.
 *
 * ```
 * Harness -> API : POST /auth/login (admin) -> 403 terms_acceptance_required
 * Browser -> /login -> fill once -> 403 -> /accept-terms
 * Browser -> /accept-terms -> GET /auth/terms
 * Browser -> "I accept" -> POST /auth/terms/accept { version }
 * alt 400 terms_outdated (old version; changes no row)
 *   Browser -> GET /auth/terms again -> show the current text, stay on /accept-terms
 * else 200
 *   JWT -> Manager hub
 * end
 * ```
 */
async function signInAsAdminToAcceptScreen(page: Page): Promise<void> {
  const { username, password } = adminCredentials();
  await page.goto(`${frontendUrl()}/login`, { waitUntil: 'networkidle' });
  await visibleLabel(page, 'Username input').fill(username);
  await visibleLabel(page, 'Password input').fill(password);
  await visibleLabel(page, 'Sign in button').click();
  await expect(visibleLabel(page, 'Accept terms button')).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/accept-terms$/);
}

test.describe('auth Terms gate', () => {
  // Accept writes the admin row; a retry would see the admin with current Terms.
  test.describe.configure({ mode: 'serial', retries: 0 });

  test('given the admin has no accepted Terms when logging in through the API then returns 403 with no token', async ({
    request,
  }) => {
    // Given
    const { username, password } = adminCredentials();

    // When
    const response = await request.post(`${apiBaseUrl()}/lifemancloud/api/v1/auth/login`, {
      data: { username, password },
    });

    // Then
    expect(response.status()).toBe(403);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.error).toBe('terms_acceptance_required');
    expect(body.current_terms_version).toBe(await fetchCurrentTermsVersion());
    expect(body).not.toHaveProperty('token');
  });

  test('given the accept screen shows old Terms when accepting then shows the current Terms and asks again', async ({
    page,
  }, testInfo) => {
    // Given
    const currentVersion = await fetchCurrentTermsVersion();
    const serveCurrentTerms = await serveOldTermsVersion(page);
    await signInAsAdminToAcceptScreen(page);
    await expect(
      page.getByText(`Version ${OLD_TERMS_VERSION}`).locator('visible=true').first()
    ).toBeVisible();
    serveCurrentTerms();

    // When
    const acceptButton = visibleLabel(page, 'Accept terms button');
    await acceptButton.click();

    // Then
    await expect(
      page
        .getByText('The Terms of Service changed. Read and accept the current version.')
        .locator('visible=true')
        .first()
    ).toBeVisible();
    await expect(
      page.getByText(`Version ${currentVersion}`).locator('visible=true').first()
    ).toBeVisible();
    await expect(acceptButton).toBeEnabled();
    await expect(page).toHaveURL(/\/accept-terms$/);
    await screenshotProof(page, testInfo, 'auth-terms-gate-outdated.png');
  });

  test('given the admin has no accepted Terms when signing in once and accepting then reaches the manager hub', async ({
    page,
  }, testInfo) => {
    // Given
    const { password } = adminCredentials();

    // When
    await signInAsAdminToAcceptScreen(page);
    const acceptButton = visibleLabel(page, 'Accept terms button');
    await expect(acceptButton).toBeEnabled();
    await screenshotProof(page, testInfo, 'auth-terms-gate-accept-screen.png');
    await acceptButton.click();

    // Then
    const hub = page.locator('[aria-label="Manager hub"]').locator('visible=true');
    await expect(hub.first()).toBeVisible({ timeout: 60_000 });
    expect(page.url()).not.toContain(password);
    await screenshotProof(page, testInfo, 'auth-terms-gate-hub.png');
  });
});
