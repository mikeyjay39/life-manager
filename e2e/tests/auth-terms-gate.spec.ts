import { expect, test } from '@playwright/test';

import { adminCredentials, apiBaseUrl, frontendUrl } from '../helpers/env';
import { LIFE_MANAGER_TERMS_VERSION } from '../helpers/terms';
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
 * Browser -> "I accept" -> POST /auth/terms/accept -> JWT -> Manager hub
 * ```
 */
test.describe('auth Terms gate', () => {
  // Accept writes the admin row; a retry would see the admin with current Terms.
  test.describe.configure({ mode: 'serial', retries: 0 });

  test('given the admin has no accepted Terms when logging in through the API then returns 403 with no token', async ({
    request,
  }) => {
    // Given
    const { username, password } = adminCredentials();

    // When
    const response = await request.post(`${apiBaseUrl()}/life-manager/api/v1/auth/login`, {
      data: { username, password },
    });

    // Then
    expect(response.status()).toBe(403);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.error).toBe('terms_acceptance_required');
    expect(body.current_terms_version).toBe(LIFE_MANAGER_TERMS_VERSION);
    expect(body).not.toHaveProperty('token');
  });

  test('given the admin has no accepted Terms when signing in once and accepting then reaches the manager hub', async ({
    page,
  }, testInfo) => {
    // Given
    const { username, password } = adminCredentials();
    let credentialFills = 0;
    await page.goto(`${frontendUrl()}/login`, { waitUntil: 'networkidle' });

    // When
    await visibleLabel(page, 'Username input').fill(username);
    await visibleLabel(page, 'Password input').fill(password);
    credentialFills += 1;
    await visibleLabel(page, 'Sign in button').click();
    const acceptButton = visibleLabel(page, 'Accept terms button');
    await expect(acceptButton).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/accept-terms$/);
    await screenshotProof(page, testInfo, 'auth-terms-gate-accept-screen.png');
    await acceptButton.click();

    // Then
    const hub = page.locator('[aria-label="Manager hub"]').locator('visible=true');
    await expect(hub.first()).toBeVisible({ timeout: 60_000 });
    expect(credentialFills).toBe(1);
    expect(page.url()).not.toContain(password);
    await screenshotProof(page, testInfo, 'auth-terms-gate-hub.png');
  });
});
