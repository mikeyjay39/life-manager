import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api/client';
import { deleteCachedFile } from '@/lib/cached-file';
import { captureScan, isScanAvailable } from '@/lib/document-scan';
import { useDocumentExtraction } from './use-document-extraction';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiFetch: vi.fn() };
});

vi.mock('expo-document-picker', () => ({
  getDocumentAsync: vi.fn(),
}));

vi.mock('@/lib/cached-file', () => ({
  deleteCachedFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/document-scan', () => ({
  captureScan: vi.fn(),
  isScanAvailable: vi.fn().mockReturnValue(true),
}));

const mockUseAuth = vi.mocked(useAuth);
const mockApiFetch = vi.mocked(apiFetch);
const mockGetDocumentAsync = vi.mocked(DocumentPicker.getDocumentAsync);
const mockCaptureScan = vi.mocked(captureScan);
const mockDeleteCachedFile = vi.mocked(deleteCachedFile);
const mockIsScanAvailable = vi.mocked(isScanAvailable);

const limits = {
  daily_limit_per_user: 5,
  remaining_today: 3,
  max_file_bytes: 10485760,
  max_pdf_pages: 3,
};
const fields = {
  title: 'Title',
  content: 'Content',
  tags: [],
  issued_date: null,
  expire_date: null,
};
const scanUri = 'file:///cache/scan.jpg';
const scanResult = {
  status: 'captured',
  scan: { uri: scanUri, name: 'scan.jpg', mimeType: 'image/jpeg', size: 1000, skippedPageCount: 0 },
} as Awaited<ReturnType<typeof captureScan>>;
const successBanner = { tone: 'success', message: 'applied' } as const;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function pending() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function mockRoutes(extract: () => Response | Promise<Response>, limitsResponse?: () => Response) {
  mockApiFetch.mockImplementation(async (path) =>
    path === '/documents/extract/limits'
      ? (limitsResponse ?? (() => json(limits)))()
      : extract()
  );
}

function renderExtraction() {
  const onFieldsExtracted = vi.fn(() => successBanner);
  const view = renderHook(() => useDocumentExtraction({ onFieldsExtracted, blocked: false }));
  return { ...view, onFieldsExtracted };
}

describe('useDocumentExtraction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({ token: 'tok', handleUnauthorized: vi.fn() } as unknown as ReturnType<
      typeof useAuth
    >);
    mockIsScanAvailable.mockReturnValue(true);
    mockCaptureScan.mockResolvedValue(scanResult);
    mockDeleteCachedFile.mockResolvedValue(undefined);
    mockGetDocumentAsync.mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///x/a.png', name: 'a.png', mimeType: 'image/png', size: 10 }],
    } as Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>);
    mockRoutes(() => json({ fields, limits: { ...limits, remaining_today: 2 } }));
  });

  it('loads the limits once on mount', async () => {
    const { result, rerender } = renderExtraction();
    await waitFor(() => {
      expect(result.current.limits).toEqual(limits);
    });
    rerender({});
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the buttons enabled when the limits request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockRoutes(() => json({}), () => new Response('error', { status: 500 }));
    const { result } = renderExtraction();
    await waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });
    expect(result.current.limits).toBeNull();
    expect(result.current.noExtractionsLeft).toBe(false);
  });

  it('calls the handler with the file name and shows its banner after a file extraction', async () => {
    const { result, onFieldsExtracted } = renderExtraction();
    await waitFor(() => {
      expect(result.current.limits).not.toBeNull();
    });

    await act(async () => {
      await result.current.extractFromFile();
    });

    expect(onFieldsExtracted).toHaveBeenCalledWith(fields, { kind: 'file', fileName: 'a.png' });
    expect(result.current.feedback).toEqual(successBanner);
    expect(result.current.limits?.remaining_today).toBe(2);
  });

  it('calls the handler with the scan label and deletes the scan after a scan', async () => {
    const { result, onFieldsExtracted } = renderExtraction();
    await waitFor(() => {
      expect(result.current.limits).not.toBeNull();
    });

    await act(async () => {
      await result.current.scanDocument();
    });

    expect(onFieldsExtracted).toHaveBeenCalledWith(fields, { kind: 'scan' });
    expect(mockDeleteCachedFile).toHaveBeenCalledWith(scanUri);
  });

  it('shows an error, updates the limits, and deletes the scan after a 429', async () => {
    mockRoutes(() =>
      json(
        { error: 'daily_limit', message: 'Limit reached', limits: { ...limits, remaining_today: 0 } },
        429
      )
    );
    const { result, onFieldsExtracted } = renderExtraction();
    await waitFor(() => {
      expect(result.current.limits).not.toBeNull();
    });

    await act(async () => {
      await result.current.scanDocument();
    });

    expect(onFieldsExtracted).not.toHaveBeenCalled();
    expect(result.current.feedback?.tone).toBe('error');
    expect(result.current.noExtractionsLeft).toBe(true);
    expect(mockDeleteCachedFile).toHaveBeenCalledWith(scanUri);
  });

  it('skips the handler and the banner when reset runs during a request, then deletes the scan', async () => {
    const request = pending();
    mockRoutes(() => request.promise);
    const { result, onFieldsExtracted } = renderExtraction();
    await waitFor(() => {
      expect(result.current.limits).not.toBeNull();
    });

    let run!: Promise<void>;
    act(() => {
      run = result.current.scanDocument();
    });
    await waitFor(() => {
      expect(result.current.extracting).toBe(true);
    });
    act(() => {
      result.current.reset();
    });
    expect(mockDeleteCachedFile).not.toHaveBeenCalled();

    await act(async () => {
      request.resolve(json({ fields, limits }));
      await run;
    });

    expect(onFieldsExtracted).not.toHaveBeenCalled();
    expect(result.current.feedback).toBeNull();
    expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
    expect(mockDeleteCachedFile).toHaveBeenCalledWith(scanUri);
  });

  it('deletes the scan once after the request when the host unmounts during a request', async () => {
    const request = pending();
    mockRoutes(() => request.promise);
    const { result, unmount, onFieldsExtracted } = renderExtraction();
    await waitFor(() => {
      expect(result.current.limits).not.toBeNull();
    });

    let run!: Promise<void>;
    act(() => {
      run = result.current.scanDocument();
    });
    await waitFor(() => {
      expect(result.current.extracting).toBe(true);
    });
    unmount();
    expect(mockDeleteCachedFile).not.toHaveBeenCalled();

    await act(async () => {
      request.resolve(json({ fields, limits }));
      await run;
    });

    expect(onFieldsExtracted).not.toHaveBeenCalled();
    expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
  });

  async function renderLoaded() {
    const view = renderExtraction();
    await waitFor(() => {
      expect(view.result.current.limits).not.toBeNull();
    });
    return view;
  }

  function pendingCapture() {
    let resolve!: () => void;
    mockCaptureScan.mockReturnValue(
      new Promise((r) => {
        resolve = () => r(scanResult);
      })
    );
    return () => resolve();
  }

  it.each(['reset', 'unmount'] as const)(
    'deletes a photo that arrives after %s and sends no request',
    async (exit) => {
      const capture = pendingCapture();
      const { result, unmount } = await renderLoaded();
      let run!: Promise<void>;
      act(() => {
        run = result.current.scanDocument();
      });
      act(() => {
        if (exit === 'reset') {
          result.current.reset();
        } else {
          unmount();
        }
      });

      await act(async () => {
        capture();
        await run;
      });

      expect(mockDeleteCachedFile).toHaveBeenCalledWith(scanUri);
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ['success', 200],
    ['429 error', 429],
  ])('applies the limits of a stale %s response and nothing else', async (_name, status) => {
    const request = pending();
    mockRoutes(() => request.promise);
    const { result, onFieldsExtracted } = await renderLoaded();
    let run!: Promise<void>;
    act(() => {
      run = result.current.extractFromFile();
    });
    await waitFor(() => {
      expect(result.current.extracting).toBe(true);
    });
    act(() => {
      result.current.reset();
    });

    expect(result.current.extracting).toBe(false);
    expect(result.current.busy).toBe(true);

    await act(async () => {
      const nextLimits = { ...limits, remaining_today: 0 };
      request.resolve(
        json(
          status === 200
            ? { fields, limits: nextLimits }
            : { error: 'daily_limit', message: 'Limit reached', limits: nextLimits },
          status
        )
      );
      await run;
    });

    expect(result.current.busy).toBe(false);
    expect(result.current.limits?.remaining_today).toBe(0);
    expect(result.current.feedback).toBeNull();
    expect(onFieldsExtracted).not.toHaveBeenCalled();
  });

  it('keeps the scan when discardScan runs during the upload', async () => {
    const request = pending();
    mockRoutes(() => request.promise);
    const { result } = await renderLoaded();
    let run!: Promise<void>;
    act(() => {
      run = result.current.scanDocument();
    });
    await waitFor(() => {
      expect(result.current.activeSource).toBe('scan');
    });
    act(() => {
      result.current.reset();
      result.current.discardScan();
    });

    expect(mockDeleteCachedFile).not.toHaveBeenCalled();

    await act(async () => {
      request.resolve(json({ fields, limits }));
      await run;
    });
    expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
  });

  describe('scan with more pages', () => {
    const pdfUri = 'file:///cache/scan-1.pdf';
    const sixPageLimits = { ...limits, max_pdf_pages: 5 };
    const pdfResult = (overrides: { size?: number; skippedPageCount?: number } = {}) =>
      ({
        status: 'captured',
        scan: {
          uri: pdfUri,
          name: 'scan-1.pdf',
          mimeType: 'application/pdf',
          size: 1000,
          skippedPageCount: 1,
          ...overrides,
        },
      }) as Awaited<ReturnType<typeof captureScan>>;

    const extractCalls = () =>
      mockApiFetch.mock.calls.filter(([path]) => path === '/documents/extract');

    async function scanWithFivePageLimit() {
      mockRoutes(
        () => json({ fields, limits: sixPageLimits }),
        () => json(sixPageLimits)
      );
      const view = await renderLoaded();
      await act(async () => {
        await view.result.current.scanDocument();
      });
      return view;
    }

    it('given a PDF scan, when scanned, then it sends one request with the PDF and deletes it', async () => {
      mockCaptureScan.mockResolvedValue(pdfResult({ skippedPageCount: 0 }));
      const append = vi.spyOn(FormData.prototype, 'append');

      const { result } = await scanWithFivePageLimit();

      expect(mockCaptureScan).toHaveBeenCalledWith({
        maxPages: 5,
        maxFileBytes: limits.max_file_bytes,
      });
      expect(extractCalls()).toHaveLength(1);
      expect(append).toHaveBeenCalledTimes(1);
      expect(append).toHaveBeenCalledWith('file', {
        uri: pdfUri,
        name: 'scan-1.pdf',
        type: 'application/pdf',
      });
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(pdfUri);
      expect(result.current.scanNotice).toBeNull();
      append.mockRestore();
    });

    it('given a skipped page, when the handler returns no banner, then the notice stays until reset', async () => {
      mockCaptureScan.mockResolvedValue(pdfResult());
      mockRoutes(
        () => json({ fields, limits: sixPageLimits }),
        () => json(sixPageLimits)
      );
      const { result } = renderHook(() =>
        useDocumentExtraction({ onFieldsExtracted: () => null, blocked: false })
      );
      await waitFor(() => {
        expect(result.current.limits).not.toBeNull();
      });

      await act(async () => {
        await result.current.scanDocument();
      });

      expect(result.current.feedback).toBeNull();
      expect(result.current.scanNotice).toBe(
        'Only the first 5 pages were sent. 1 page was not sent.'
      );
      act(() => {
        result.current.reset();
      });
      expect(result.current.scanNotice).toBeNull();
    });

    it('given a notice, when the next extraction starts, then the notice clears', async () => {
      mockCaptureScan.mockResolvedValue(pdfResult({ skippedPageCount: 2 }));
      const { result } = await scanWithFivePageLimit();
      expect(result.current.scanNotice).toBe(
        'Only the first 5 pages were sent. 2 pages were not sent.'
      );

      await act(async () => {
        await result.current.extractFromFile();
      });

      expect(result.current.scanNotice).toBeNull();
    });

    it('given a PDF over the size limit, when scanned, then it sends no request and shows no notice', async () => {
      mockCaptureScan.mockResolvedValue(pdfResult({ size: limits.max_file_bytes + 1 }));

      const { result } = await scanWithFivePageLimit();

      expect(extractCalls()).toHaveLength(0);
      expect(result.current.feedback?.message).toBe('The scan is larger than 10 MB.');
      expect(result.current.scanNotice).toBeNull();
      expect(result.current.busy).toBe(false);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(pdfUri);
    });

    it('given the scan cannot be built, when scanned, then it shows an error and sends no request', async () => {
      mockCaptureScan.mockResolvedValue({ status: 'failed' });

      const { result } = await scanWithFivePageLimit();

      expect(result.current.feedback).toEqual({
        tone: 'error',
        message: 'The scan could not be prepared. Try again.',
      });
      expect(extractCalls()).toHaveLength(0);
      expect(result.current.busy).toBe(false);
      expect(result.current.extracting).toBe(false);
    });

    it('given a capture in progress, then the hook is busy, and a cancel clears it', async () => {
      let cancel!: () => void;
      mockCaptureScan.mockReturnValue(
        new Promise((r) => {
          cancel = () => r({ status: 'canceled' });
        })
      );
      const { result } = await renderLoaded();
      let run!: Promise<void>;
      act(() => {
        run = result.current.scanDocument();
      });
      expect(result.current.busy).toBe(true);
      expect(result.current.activeSource).toBe('scan');

      await act(async () => {
        cancel();
        await run;
      });

      expect(result.current.busy).toBe(false);
      expect(result.current.activeSource).toBeNull();
    });

    it('given unknown limits, when scanned, then it asks for all pages', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockRoutes(
        () => json({ fields, limits }),
        () => new Response('error', { status: 500 })
      );
      const { result } = renderExtraction();

      await act(async () => {
        await result.current.scanDocument();
      });

      expect(mockCaptureScan).toHaveBeenCalledWith({ maxPages: null, maxFileBytes: null });
    });
  });

  describe('extract file cleanup', () => {
    const assetUri = 'file:///x/a.png';

    async function runFileExtraction() {
      const { result, ...rest } = renderExtraction();
      await waitFor(() => {
        expect(result.current.limits).not.toBeNull();
      });
      await act(async () => {
        await result.current.extractFromFile();
      });
      return { result, ...rest };
    }

    it('given a successful extraction, when the request ends, then it deletes the picked file once', async () => {
      await runFileExtraction();
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetUri);
    });

    it('given an HTTP error, when the request ends, then it deletes the picked file once', async () => {
      mockRoutes(() => json({ message: 'bad gateway' }, 502));
      await runFileExtraction();
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetUri);
    });

    it('given the request throws, when the request ends, then it deletes the picked file once', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      mockRoutes(() => {
        throw new Error('network down');
      });
      await runFileExtraction();
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetUri);
    });

    it('given a file over the size limit, when the check fails, then it deletes the file and sends no request', async () => {
      mockRoutes(() => json({ fields, limits }), () => json({ ...limits, max_file_bytes: 5 }));
      await runFileExtraction();
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetUri);
    });

    it.each(['reset', 'unmount'] as const)('given a %s while the picker is open, when the asset returns, then it deletes the file and sends no request', async (exit) => {
      let resolvePicker!: (value: Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>) => void;
      mockGetDocumentAsync.mockReturnValue(
        new Promise((r) => {
          resolvePicker = r;
        })
      );
      const { result, unmount } = renderExtraction();
      await waitFor(() => {
        expect(result.current.limits).not.toBeNull();
      });
      let run!: Promise<void>;
      act(() => {
        run = result.current.extractFromFile();
      });
      act(() => {
        if (exit === 'reset') {
          result.current.reset();
        } else {
          unmount();
        }
      });
      await act(async () => {
        resolvePicker({
          canceled: false,
          assets: [{ uri: assetUri, name: 'a.png', mimeType: 'image/png', size: 10 }],
        } as Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>);
        await run;
      });
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetUri);
    });

    it('given the picker is canceled, when it returns, then it deletes nothing', async () => {
      mockGetDocumentAsync.mockResolvedValue({ canceled: true, assets: [] } as never);
      await runFileExtraction();
      expect(mockDeleteCachedFile).not.toHaveBeenCalled();
    });
  });
});
