import { expect, test, type Page } from '@playwright/test';

import { createEphemeralUser } from '../helpers/auth';
import { restartLifemancloudDev } from '../helpers/docker';
import { apiBaseUrl, assertEmailProviderIsCapture } from '../helpers/env';
import { waitForCapturedMail } from '../helpers/mail';
import { screenshotProof, signInAs, visibleLabel } from '../helpers/ui';
import { loginForApi, seedOwnedDocument } from './seed';
import { attachNoResendNoProtonGuard } from './ui';

const EMPTY_TEXT = 'No alerts. Turn on reminders on a document that has an expiry date.';

/** UTC calendar day in the future, as YYYY-MM-DD. */
function ymdFromToday(daysAhead: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysAhead);
  return date.toISOString().slice(0, 10);
}

function visibleText(page: Page, text: string) {
  return page.getByText(text, { exact: true }).locator('visible=true').first();
}

async function enableAlerts(token: string, documentId: string) {
  const response = await fetch(
    `${apiBaseUrl()}/lifemancloud/api/v1/documents/${documentId}/alerts`,
    { method: 'PUT', headers: { Authorization: `Bearer ${token}` } }
  );
  if (!response.ok) {
    throw new Error(`enable alerts failed: ${response.status} ${await response.text()}`);
  }
}

async function countFiredAlerts(token: string): Promise<number> {
  const response = await fetch(`${apiBaseUrl()}/lifemancloud/api/v1/alerts`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`list alerts failed: ${response.status} ${await response.text()}`);
  }
  return ((await response.json()) as unknown[]).length;
}

/**
 * The Alerts badge and list (gh-374). The alert job scans at startup, so a
 * backend restart fires a due alert with no database write.
 *
 * ```
 * Harness -> API : seed a Document that expires in 7 days; enable alerts
 * Harness -> docker : restart the backend
 * Harness -> API : poll GET /alerts until the alert fired
 * Browser -> sign in -> badge 1 -> Alerts row
 * Browser -> Open Document -> back -> Dismiss -> empty state
 * ```
 */
test.describe('Alerts list', () => {
  test('given a due reminder when the user handles it then the badge and list follow', async ({
    page,
  }, testInfo) => {
    test.setTimeout(8 * 60_000);
    // Given
    assertEmailProviderIsCapture();
    const detach = attachNoResendNoProtonGuard(page);
    const user = await createEphemeralUser();
    const token = await loginForApi(user.email, user.password);
    const document = await seedOwnedDocument({ token, expireDate: ymdFromToday(7) });
    await enableAlerts(token, document.id);

    try {
      // When
      await restartLifemancloudDev();
      await expect.poll(() => countFiredAlerts(token), { timeout: 60_000 }).toBe(1);
      await signInAs(page, user.email, user.password);

      // Then
      await visibleLabel(page, 'Alerts, 1 active').click();
      await expect(visibleText(page, document.title)).toBeVisible();
      await expect(visibleText(page, 'Expires in 7 days')).toBeVisible();
      await screenshotProof(page, testInfo, 'alerts-badge-and-list.png');
      await waitForCapturedMail({ to: user.email, subjectIncludes: 'expires soon' });

      await visibleLabel(page, `Open Document ${document.title}`).click();
      await expect(visibleLabel(page, 'Close document')).toBeVisible();
      await expect(visibleText(page, document.content)).toBeVisible();
      await screenshotProof(page, testInfo, 'alerts-open-document.png');
      await visibleLabel(page, 'Close document').click();
      await page.goBack();

      await visibleLabel(page, `Dismiss alert for ${document.title}`).click();
      await expect(visibleText(page, EMPTY_TEXT)).toBeVisible();
      await expect(visibleLabel(page, 'Alerts')).toBeVisible();
      await screenshotProof(page, testInfo, 'alerts-empty.png');
    } finally {
      detach();
    }
  });
});
