import { apiFetch } from '@/lib/api/client';
import type { TermsResponse, TermsSection } from '@/lib/api/types';

export type FetchTermsResult =
  | { success: true; terms: TermsResponse }
  | { success: false; error: string };

const LOAD_ERROR_MESSAGE = 'Could not load the Terms of Service. Please try again.';
const NETWORK_ERROR_MESSAGE = 'Could not connect to server. Please check your connection.';

/** Public request: no token. Never throws. */
export async function fetchTerms(): Promise<FetchTermsResult> {
  let response: Response;
  try {
    response = await apiFetch('/auth/terms');
  } catch (error) {
    console.error('Load terms error:', error);
    return { success: false, error: NETWORK_ERROR_MESSAGE };
  }

  if (!response.ok) {
    return { success: false, error: LOAD_ERROR_MESSAGE };
  }

  // A body that is not JSON is a malformed body, so it takes the same path below.
  const body: unknown = await response.json().catch(() => null);
  if (!isTermsResponse(body)) {
    return { success: false, error: LOAD_ERROR_MESSAGE };
  }
  return { success: true, terms: body };
}

function isTermsResponse(body: unknown): body is TermsResponse {
  if (!isRecord(body)) return false;
  return (
    typeof body.version === 'string' &&
    body.version.trim() !== '' &&
    typeof body.title === 'string' &&
    typeof body.last_updated === 'string' &&
    typeof body.draft === 'boolean' &&
    Array.isArray(body.sections) &&
    body.sections.length > 0 &&
    body.sections.every(isTermsSection)
  );
}

function isTermsSection(section: unknown): section is TermsSection {
  return (
    isRecord(section) &&
    typeof section.heading === 'string' &&
    typeof section.body === 'string'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
