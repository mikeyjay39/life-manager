import { expect, test, type Page } from '@playwright/test';

import { createEphemeralUser } from '../helpers/auth';
import { assertEmailProviderIsCapture } from '../helpers/env';
import { screenshotProof, signInAs, visibleLabel } from '../helpers/ui';
import { loginForApi, seedOwnedDocument } from './seed';
import { attachNoResendNoProtonGuard, openDocumentManager } from './ui';

const CLEAR_TITLE = 'Clear the expiry date?';

/** UTC calendar day in the future, as YYYY-MM-DD. */
function ymdFromToday(daysAhead: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysAhead);
  return date.toISOString().slice(0, 10);
}

function visibleText(page: Page, text: string) {
  return page.getByText(text, { exact: true }).locator('visible=true').first();
}

function alertSwitch(page: Page) {
  return page
    .getByRole('switch', { name: 'Remind me before it expires' })
    .locator('visible=true')
    .first();
}

async function openDocument(page: Page, title: string) {
  await visibleLabel(page, `Open document ${title}`).click();
  await expect(visibleLabel(page, 'Edit document')).toBeVisible();
}

async function saveWithClearedDate(page: Page) {
  await visibleLabel(page, 'Edit document').click();
  await visibleLabel(page, 'Clear Expire date').click();
  await visibleLabel(page, 'Save document').click();
  await expect(visibleText(page, CLEAR_TITLE)).toBeVisible();
}

/**
 * Expiry reminders of a Document (gh-373).
 *
 * ```
 * Harness -> createEphemeralUser, seed Documents through the API
 * Browser -> open Document -> switch on -> remove the 7-day chip
 * Browser -> Edit -> clear date -> Save -> Escape (cancel)
 * Browser -> Save again -> Confirm -> switch off
 * ```
 */
test.describe('Document reminders', () => {
  test('given a dated Document when reminders change then the control follows', async ({
    page,
  }, testInfo) => {
    // Given
    assertEmailProviderIsCapture();
    const detach = attachNoResendNoProtonGuard(page);
    const user = await createEphemeralUser();
    const token = await loginForApi(user.email, user.password);
    const expireDate = ymdFromToday(200);
    const dated = await seedOwnedDocument({ token, expireDate });

    try {
      await signInAs(page, user.email, user.password);
      await openDocumentManager(page);
      await openDocument(page, dated.title);

      // When
      await alertSwitch(page).click();

      // Then
      for (const chip of ['90 days', '60 days', '30 days', '7 days', '1 day']) {
        await expect(visibleText(page, chip)).toBeVisible();
      }
      await screenshotProof(page, testInfo, 'document-alerts-on.png');

      await page.setViewportSize({ width: 390, height: 844 });
      await expect(visibleText(page, '1 day')).toBeInViewport();
      await expect(visibleLabel(page, 'Add reminder')).toBeInViewport();
      await screenshotProof(page, testInfo, 'document-alerts-phone.png');

      await visibleLabel(page, 'Remove 7-day reminder').click();
      await expect(page.getByText('7 days', { exact: true })).toHaveCount(0);

      // Escape cancels only the dialog. The Document and its edit form stay.
      await saveWithClearedDate(page);
      await screenshotProof(page, testInfo, 'document-alerts-clear-dialog.png');
      // A real key press has a gap between keydown and keyup.
      await page.keyboard.press('Escape', { delay: 150 });
      await expect(page.getByText(CLEAR_TITLE)).toHaveCount(0);
      await expect(visibleLabel(page, 'Expire date')).toHaveValue(expireDate);
      await visibleLabel(page, 'Cancel edit').click();
      await expect(alertSwitch(page)).toBeChecked();

      await saveWithClearedDate(page);
      await visibleLabel(page, 'Confirm').click();
      await expect(alertSwitch(page)).not.toBeChecked();
      await expect(alertSwitch(page)).toBeDisabled();
    } finally {
      detach();
    }
  });

  test('given a Document without an expiry date then the switch is disabled', async ({
    page,
  }, testInfo) => {
    // Given
    assertEmailProviderIsCapture();
    const detach = attachNoResendNoProtonGuard(page);
    const user = await createEphemeralUser();
    const token = await loginForApi(user.email, user.password);
    const undated = await seedOwnedDocument({ token });

    try {
      // When
      await signInAs(page, user.email, user.password);
      await openDocumentManager(page);
      await openDocument(page, undated.title);

      // Then
      await expect(alertSwitch(page)).toBeDisabled();
      await expect(
        visibleText(page, 'Set an expiry date to turn on reminders.')
      ).toBeVisible();
      await screenshotProof(page, testInfo, 'document-alerts-no-date.png');
    } finally {
      detach();
    }
  });
});
