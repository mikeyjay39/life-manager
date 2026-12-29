import { expect, test, type Request } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

import { assertEmailProviderIsCapture, frontendUrl } from '../helpers/env';
import { extractAuthLink, waitForCapturedMail } from '../helpers/mail';
import { LIFE_MANAGER_TERMS_VERSION } from '../helpers/terms';
import { visibleLabel } from '../helpers/ui';

const TERMS_REQUIRED_MESSAGE = 'You must accept the Terms of Service.';

function isSignupPost(request: Request): boolean {
  return request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/auth/signup');
}

function uniqueCredentials(): { email: string; password: string } {
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  return { email: `e2e-signup-${stamp}@example.com`, password: `E2ePass-${stamp}!` };
}

/**
 * Signup → capture verify link → verify UI → sign-in.
 *
 * ```
 * Browser -> /signup -> tick Terms checkbox -> POST signup { accepted_terms_version }
 * Backend -> capture .eml
 * Harness -> open /verify-email?token=
 * Browser -> /login -> hub
 * ```
 */
test.describe('auth signup and verify', () => {
  test('given Terms checkbox not checked when creating account then shows error and sends no signup request', async ({
    page,
  }) => {
    // Given
    const { email, password } = uniqueCredentials();
    const signupPosts: Request[] = [];
    page.on('request', (request) => {
      if (isSignupPost(request)) {
        signupPosts.push(request);
      }
    });
    await page.goto(`${frontendUrl()}/signup`, { waitUntil: 'networkidle' });

    // When
    await visibleLabel(page, 'Email input').fill(email);
    await visibleLabel(page, 'Password input').fill(password);
    await visibleLabel(page, 'Confirm password input').fill(password);
    await visibleLabel(page, 'Create account button').click();

    // Then
    await expect(
      page.getByText(TERMS_REQUIRED_MESSAGE).locator('visible=true').first()
    ).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(signupPosts).toHaveLength(0);
  });

  test('given signup page when opening the Terms of Service link then shows the Terms page', async ({
    page,
  }) => {
    // Given
    await page.goto(`${frontendUrl()}/signup`, { waitUntil: 'networkidle' });

    // When
    await visibleLabel(page, 'Terms of Service link').click();

    // Then
    await expect(page).toHaveURL(/\/terms$/);
    await expect(
      page.getByText('AI and OCR use', { exact: true }).locator('visible=true').first()
    ).toBeVisible({ timeout: 60_000 });
  });

  test('given signup when opening captured verify link then sign-in reaches hub', async ({
    page,
  }, testInfo) => {
    // Given
    assertEmailProviderIsCapture();
    const { email, password } = uniqueCredentials();
    const base = frontendUrl();

    // When — signup UI
    await page.goto(`${base}/signup`, { waitUntil: 'networkidle' });
    await page.getByLabel('Email input', { exact: true }).fill(email);
    await page.getByLabel('Password input', { exact: true }).fill(password);
    await page.getByLabel('Confirm password input', { exact: true }).fill(password);
    const termsCheckbox = visibleLabel(page, 'Terms agreement checkbox');
    await expect(termsCheckbox).not.toBeChecked();
    await termsCheckbox.click();
    await expect(termsCheckbox).toBeChecked();
    const signupRequest = page.waitForRequest(isSignupPost);
    await page.getByLabel('Create account button', { exact: true }).click();
    expect((await signupRequest).postDataJSON()).toMatchObject({
      accepted_terms_version: LIFE_MANAGER_TERMS_VERSION,
    });
    await expect(
      page.getByText('Check your email').locator('visible=true').first()
    ).toBeVisible({ timeout: 60_000 });

    const mail = await waitForCapturedMail({
      to: email,
      subjectIncludes: 'Verify',
    });
    expect(mail.subject).toContain('Lifemancloud');
    expect(mail.body).toContain('Lifemancloud');
    const verifyUrl = extractAuthLink(mail.body, 'verify-email');
    await page.goto(verifyUrl, { waitUntil: 'networkidle' });
    // Require success copy — "Go to sign in" also appears on verify errors.
    await expect(
      page.getByText(/Email verified/i).locator('visible=true').first()
    ).toBeVisible({ timeout: 60_000 });

    await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
    await page.getByLabel('Username input').fill(email);
    await page.getByLabel('Password input').fill(password);
    await page.getByLabel('Sign in button').click();

    // Then
    const hub = page.locator('[aria-label="Manager hub"]').locator('visible=true');
    await expect(hub.first()).toBeVisible({ timeout: 60_000 });

    const outDir =
      process.env.PLAYWRIGHT_ARTIFACTS_DIR ||
      path.join(testInfo.outputDir, 'proof');
    fs.mkdirSync(outDir, { recursive: true });
    await page.screenshot({
      path: path.join(outDir, 'auth-signup-verify-hub.png'),
      fullPage: true,
    });
  });
});
