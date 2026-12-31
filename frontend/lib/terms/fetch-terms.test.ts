import { fetchTerms } from '@/lib/terms/fetch-terms';

const LOAD_ERROR = 'Could not load the Terms of Service. Please try again.';
const NETWORK_ERROR = 'Could not connect to server. Please check your connection.';

const terms = {
  version: '2027-01-01',
  title: 'Server Terms',
  last_updated: '2027-01-01',
  draft: false,
  sections: [{ heading: 'Server heading', body: 'Server body' }],
};

function respondWith(body: string, status = 200) {
  vi.mocked(fetch).mockResolvedValue(new Response(body, { status }));
}

describe('fetchTerms', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns the server terms and sends no token or header', async () => {
    respondWith(JSON.stringify(terms));

    await expect(fetchTerms()).resolves.toEqual({ success: true, terms });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/lifemancloud\/api\/v1\/auth\/terms$/),
      {}
    );
  });

  it.each([404, 500])('returns a load error for status %i', async (status) => {
    respondWith(JSON.stringify(terms), status);

    await expect(fetchTerms()).resolves.toEqual({ success: false, error: LOAD_ERROR });
  });

  it.each([
    ['invalid JSON', '<html></html>'],
    ['a null body', 'null'],
    ['a blank version', JSON.stringify({ ...terms, version: '  ' })],
    ['no title', JSON.stringify({ ...terms, title: undefined })],
    ['no date', JSON.stringify({ ...terms, last_updated: undefined })],
    ['no draft flag', JSON.stringify({ ...terms, draft: undefined })],
    ['no sections', JSON.stringify({ ...terms, sections: undefined })],
    ['empty sections', JSON.stringify({ ...terms, sections: [] })],
    ['a bad section', JSON.stringify({ ...terms, sections: [{ heading: 'Only' }] })],
    ['a null section', JSON.stringify({ ...terms, sections: [null] })],
  ])('returns a load error for %s', async (_name, body) => {
    respondWith(body);

    await expect(fetchTerms()).resolves.toEqual({ success: false, error: LOAD_ERROR });
  });

  it('returns a connection error and logs when the request fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(fetch).mockRejectedValue(new TypeError('offline'));

    await expect(fetchTerms()).resolves.toEqual({ success: false, error: NETWORK_ERROR });
    expect(consoleError).toHaveBeenCalled();
  });
});
