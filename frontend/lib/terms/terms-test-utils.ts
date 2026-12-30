import type { TermsResponse } from '@/lib/api/types';

/** A server Terms body with a version that differs from the compiled copy. */
export function serverTerms(title: string): TermsResponse {
  return {
    version: '2027-01-01',
    title,
    last_updated: '2027-01-02',
    draft: false,
    sections: [{ heading: 'Server heading', body: 'Server body' }],
  };
}

export function termsResponse(title: string): Response {
  return new Response(JSON.stringify(serverTerms(title)), { status: 200 });
}

/** A request that stays open until the test resolves it. */
export function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}
