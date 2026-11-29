import { expect, test, type Page, type Response } from '@playwright/test';
import path from 'node:path';

import { createEphemeralUser } from '../helpers/auth';
import { readExtractionUsageCount } from '../helpers/db';
import {
  apiBaseUrl,
  assertEmailProviderIsCapture,
  loadE2eEnvFile,
} from '../helpers/env';
import { screenshotProof, signInAs, visibleLabel } from '../helpers/ui';
import { loginForApi } from './seed';
import { attachNoResendNoProtonGuard, openDocumentManager } from './ui';

/**
 * Documents live Extract From File (#330). This is the only spec that calls
 * POST /documents/extract. It sends one real Cloudflare Workers AI request
 * for each run (#316).
 *
 * ```
 * Harness -> createEphemeralUser (signup + capture verify)
 * Browser -> /login -> hub -> Documents -> Add document
 * Browser -> API : GET /documents/extract/limits (on mount) -> hint 20 of 20
 * Browser -> Extract From File (one click) -> file chooser : fixture PNG
 * Browser -> API : POST /documents/extract (one request)
 * API -> Cloudflare Workers AI : ai/run (one request)
 * API -> Browser : 200 { fields, limits }
 * Browser -> assert banner + fields + hint 19 of 20 from POST limits -> Submit
 *   (no GET /documents/extract/limits after the extract)
 * Harness -> API : GET /documents/{id} : dates + title
 * Harness -> SQLite (read-only) : SELECT usage count = 1
 * alt host DB file missing (docker-from-dev-container)
 *   Harness -> docker exec life_manager_dev : copy DB, SELECT on copy
 * end
 * ```
 */

// Dates and the banner are deterministic, so they use an exact value. An LLM
// does not give the same title, summary, and tags on each run, so they use a
// case-insensitive "contains" check.
const EXPECTED = {
  fileName: 'extract-sample-insurance.png',
  banner: 'Filled 5 fields from extract-sample-insurance.png',
  issuedDate: '2027-01-01',
  expireDate: '2027-12-31',
  keyword: 'insurance',
  maxSummaryChars: 200,
  // The migration seeds daily_limit_per_user 20, and the new user has no usage.
  hintBefore: '20 of 20 extractions left today',
  hintAfter: '19 of 20 extractions left today',
} as const;

const FIXTURE_PATH = path.join(__dirname, '..', 'fixtures', EXPECTED.fileName);
const EXTRACT_PATH_SUFFIX = '/documents/extract';
const EXTRACT_LIMITS_PATH_SUFFIX = '/documents/extract/limits';
const CREATE_DOCUMENT_PATH_SUFFIX = '/life-manager/api/v1/documents';

/** The `limits` part of ExtractDocumentResponseDto (POST /documents/extract). */
type ExtractionLimits = {
  daily_limit_per_user: number;
  remaining_today: number;
};

type ApiDocument = {
  title?: string;
  issued_date?: string | null;
  expire_date?: string | null;
};

// The CI default is `retries: 1`. A retry sends a second Cloudflare request.
test.describe.configure({ retries: 0 });

/**
 * Stop before any network call when the Cloudflare account ID or token is not
 * set: fail in CI (a secret is missing), skip locally. Never put the token
 * value in a message.
 */
function requireCloudflareSecretsOrSkip(): void {
  loadE2eEnvFile();
  if (
    process.env.CLOUDFLARE_API_TOKEN?.trim() &&
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  ) {
    return;
  }
  if (process.env.CI) {
    throw new Error(
      'CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID is not set. Add both GitHub Actions secrets (see #316); the live extract test needs them.'
    );
  }
  test.skip(
    true,
    'CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID not set; live extract test skipped'
  );
}

function isPost(response: Response, pathSuffix: string): boolean {
  return (
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname.endsWith(pathSuffix)
  );
}

/**
 * Return `limits` from the 200 body `{ fields, limits }`. Fail with a clear
 * message on any other status. Never retry: each try spends Cloudflare neurons.
 */
async function readExtractLimits(response: Response): Promise<ExtractionLimits> {
  const body = await response.text();
  if (response.status() === 429) {
    throw new Error(`Cloudflare quota used up (HTTP 429): ${body}`);
  }
  if (!response.ok()) {
    throw new Error(`Extract failed: HTTP ${response.status()} ${body}`);
  }
  const limits = (JSON.parse(body) as { limits?: Partial<ExtractionLimits> })
    .limits;
  if (
    typeof limits?.daily_limit_per_user !== 'number' ||
    typeof limits.remaining_today !== 'number'
  ) {
    throw new Error(`Extract response has no limits: ${body}`);
  }
  return {
    daily_limit_per_user: limits.daily_limit_per_user,
    remaining_today: limits.remaining_today,
  };
}

async function extractFixture(page: Page): Promise<ExtractionLimits> {
  const extractResponse = page.waitForResponse(
    (response) => isPost(response, EXTRACT_PATH_SUFFIX),
    { timeout: 60_000 }
  );
  const chooser = page.waitForEvent('filechooser');
  await visibleLabel(page, 'Extract From File').click();
  await (await chooser).setFiles(FIXTURE_PATH);
  return readExtractLimits(await extractResponse);
}

async function expectExtractedFields(page: Page): Promise<void> {
  await expect(visibleLabel(page, 'Issue date')).toHaveValue(
    EXPECTED.issuedDate
  );
  await expect(visibleLabel(page, 'Expire date')).toHaveValue(
    EXPECTED.expireDate
  );

  const title = await page
    .locator('[placeholder="Document title"]:visible')
    .inputValue();
  expect(title.toLowerCase()).toContain(EXPECTED.keyword);

  const summary = await page
    .locator('[placeholder="Document content"]:visible')
    .inputValue();
  expect(summary.trim()).not.toBe('');
  expect(summary.length).toBeLessThanOrEqual(EXPECTED.maxSummaryChars);
  expect(summary.toLowerCase()).toContain(EXPECTED.keyword);

  const tags = await page
    .locator('[placeholder="e.g. work, notes"]:visible')
    .inputValue();
  expect(tags.toLowerCase()).toContain(EXPECTED.keyword);
}

/** Wait for the hint with a timeout, not a fixed sleep: the form renders it after the response. */
async function expectExtractionsHint(page: Page, text: string): Promise<void> {
  await expect(
    page.getByText(text, { exact: true }).locator('visible=true').first()
  ).toBeVisible({ timeout: 15_000 });
}

async function submitAndReadDocumentId(page: Page): Promise<string> {
  const createResponse = page.waitForResponse(
    (response) => isPost(response, CREATE_DOCUMENT_PATH_SUFFIX),
    { timeout: 60_000 }
  );
  await visibleLabel(page, 'Submit').click();
  const response = await createResponse;
  if (!response.ok()) {
    throw new Error(
      `Create document failed: HTTP ${response.status()} ${await response.text()}`
    );
  }
  const created = (await response.json()) as { id?: string };
  if (!created.id) {
    throw new Error(
      `Create document response has no id: ${JSON.stringify(created)}`
    );
  }
  return created.id;
}

async function fetchDocument(token: string, id: string): Promise<ApiDocument> {
  const response = await fetch(
    `${apiBaseUrl()}/life-manager/api/v1/documents/${id}`,
    { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }
  );
  if (!response.ok) {
    throw new Error(
      `GET document failed: HTTP ${response.status} ${await response.text()}`
    );
  }
  return (await response.json()) as ApiDocument;
}

test.describe('Documents live Extract From File', () => {
  test('given sample insurance image when Extract From File then fields match and one Cloudflare request is used', async ({
    page,
  }, testInfo) => {
    // Given
    requireCloudflareSecretsOrSkip();
    assertEmailProviderIsCapture();
    const detach = attachNoResendNoProtonGuard(page);
    let extractRequests = 0;
    let limitsRequestsAfterExtract = 0;
    page.on('request', (request) => {
      const pathname = new URL(request.url()).pathname;
      if (request.method() === 'POST' && pathname.endsWith(EXTRACT_PATH_SUFFIX)) {
        extractRequests += 1;
      }
      if (
        request.method() === 'GET' &&
        pathname.endsWith(EXTRACT_LIMITS_PATH_SUFFIX) &&
        extractRequests > 0
      ) {
        limitsRequestsAfterExtract += 1;
      }
    });

    try {
      const user = await createEphemeralUser();
      const token = await loginForApi(user.email, user.password);
      await signInAs(page, user.email, user.password);
      await openDocumentManager(page);
      await visibleLabel(page, 'Add document').click();
      await expect(
        page
          .locator('[aria-label="Document create form"]')
          .locator('visible=true')
          .first()
      ).toBeVisible({ timeout: 30_000 });
      await expectExtractionsHint(page, EXPECTED.hintBefore);

      // When
      const limits = await extractFixture(page);

      // Then
      await expect(
        page
          .getByText(EXPECTED.banner, { exact: false })
          .locator('visible=true')
          .first()
      ).toBeVisible({ timeout: 60_000 });
      await expectExtractedFields(page);
      // A new user spends one unit, and the form shows the count from the
      // POST body without a second GET.
      expect(limits.remaining_today).toBe(limits.daily_limit_per_user - 1);
      await expectExtractionsHint(page, EXPECTED.hintAfter);
      await screenshotProof(page, testInfo, 'documents-extract-live-hint.png');

      const id = await submitAndReadDocumentId(page);
      const saved = await fetchDocument(token, id);
      expect(saved.issued_date ?? '').toMatch(new RegExp(`^${EXPECTED.issuedDate}`));
      expect(saved.expire_date ?? '').toMatch(new RegExp(`^${EXPECTED.expireDate}`));
      expect((saved.title ?? '').toLowerCase()).toContain(EXPECTED.keyword);

      expect(extractRequests).toBe(1);
      expect(limitsRequestsAfterExtract).toBe(0);
      expect(readExtractionUsageCount(id)).toBe(1);

      await screenshotProof(page, testInfo, 'documents-extract-live.png');
    } finally {
      detach();
    }
  });
});
