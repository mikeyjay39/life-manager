import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api/client';
import { deleteCachedFile } from '@/lib/cached-file';
import { captureScan, isScanAvailable, type CropDecision } from '@/lib/document-scan';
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
  scan: { uri: scanUri, name: 'scan.jpg', mimeType: 'image/jpeg', size: 1000 },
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

  describe('crop session', () => {
    const photo = { uri: 'file:///cache/photo.jpg', width: 3024, height: 4032 };
    const request = { photo, pageNumber: 2, canAddPage: true };
    const decisions: CropDecision[] = [];

    // Stands for captureScan: it asks the crop screen until it gets no retake.
    function mockCaptureWithCrop() {
      mockCaptureScan.mockImplementation(async ({ cropPage }) => {
        for (;;) {
          const decision = await cropPage(request);
          decisions.push(decision);
          if (decision.action === 'cancel') return { status: 'canceled' };
          if (decision.action === 'use') return scanResult;
        }
      });
    }

    async function openCrop() {
      mockCaptureWithCrop();
      const view = await renderLoaded();
      let run!: Promise<void>;
      act(() => {
        run = view.result.current.scanDocument();
      });
      return { ...view, run };
    }

    beforeEach(() => {
      decisions.length = 0;
    });

    it('given a photo, when the crop step starts, then the session is open', async () => {
      const { result } = await openCrop();

      expect(result.current.cropSession).toEqual({ ...request, pendingAction: null });
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
    });

    it('given an open crop, when the user confirms, then one request goes out and the session closes', async () => {
      const { result, run } = await openCrop();

      await act(async () => {
        result.current.decideCrop({ action: 'use', region: null });
        await run;
      });

      expect(result.current.cropSession).toBeNull();
      expect(mockApiFetch).toHaveBeenCalledTimes(2);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(scanUri);
    });

    it('given a retake, then the session stays open and waits, and a second decision does nothing', async () => {
      mockCaptureScan.mockImplementation(async ({ cropPage }) => {
        decisions.push(await cropPage(request));
        return new Promise(() => {});
      });
      const { result } = await renderLoaded();
      act(() => {
        void result.current.scanDocument();
      });

      await act(async () => {
        result.current.decideCrop({ action: 'retake' });
        result.current.decideCrop({ action: 'cancel' });
      });

      expect(decisions).toEqual([{ action: 'retake' }]);
      expect(result.current.cropSession).toEqual({ ...request, pendingAction: expect.any(String) });
    });

    it('given an open crop, when the user cancels, then no extract request goes out', async () => {
      const { result, run } = await openCrop();

      await act(async () => {
        result.current.decideCrop({ action: 'cancel' });
        await run;
      });

      expect(result.current.cropSession).toBeNull();
      expect(result.current.feedback).toBeNull();
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
    });

    it.each(['reset', 'unmount'] as const)(
      'given an open crop, when %s runs, then the crop is canceled and no request goes out',
      async (exit) => {
        const { result, unmount, run } = await openCrop();

        act(() => {
          if (exit === 'reset') {
            result.current.reset();
          } else {
            unmount();
          }
        });
        await act(async () => {
          await run;
        });

        expect(decisions).toEqual([{ action: 'cancel' }]);
        expect(mockApiFetch).toHaveBeenCalledTimes(1);
        if (exit === 'reset') {
          expect(result.current.cropSession).toBeNull();
        }
      }
    );

    it.each(['reset', 'unmount'] as const)(
      'given a %s while the camera is open, when the photo arrives, then no crop screen opens',
      async (exit) => {
        let openCamera!: () => void;
        mockCaptureScan.mockImplementation(async ({ cropPage }) => {
          await new Promise<void>((r) => {
            openCamera = r;
          });
          decisions.push(await cropPage(request));
          return { status: 'canceled' };
        });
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
          openCamera();
          await run;
        });

        expect(decisions).toEqual([{ action: 'cancel' }]);
        if (exit === 'reset') {
          expect(result.current.cropSession).toBeNull();
        }
      }
    );

    it('given the scan cannot be prepared, then it shows the message and sends no request', async () => {
      mockCaptureScan.mockResolvedValue({ status: 'failed' });
      const { result } = await renderLoaded();

      await act(async () => {
        await result.current.scanDocument();
      });

      expect(result.current.feedback).toEqual({
        tone: 'error',
        message: 'The scan could not be prepared. Try again.',
      });
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
    });

    it('given a cropped file over the size limit, then it shows the size message and deletes it', async () => {
      mockRoutes(() => json({ fields, limits }), () => json({ ...limits, max_file_bytes: 5 }));
      const { result } = await renderLoaded();

      await act(async () => {
        await result.current.scanDocument();
      });

      expect(result.current.feedback?.message).toMatch(/is larger than/);
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(scanUri);
    });
  });

  describe('scan of more pages', () => {
    const pdfUri = 'file:///cache/scan-1.pdf';
    const pdfResult = (size: number) =>
      ({
        status: 'captured',
        scan: { uri: pdfUri, name: 'scan-1.pdf', mimeType: 'application/pdf', size },
      }) as const;

    async function scanLoaded() {
      const view = await renderLoaded();
      await act(async () => {
        await view.result.current.scanDocument();
      });
      return view;
    }

    it('given the limits, when a scan starts, then captureScan gets the page and size limits', async () => {
      await scanLoaded();

      expect(mockCaptureScan).toHaveBeenCalledWith({
        cropPage: expect.any(Function),
        maxPages: limits.max_pdf_pages,
        maxFileBytes: limits.max_file_bytes,
      });
    });

    it('given unknown limits, when a scan starts, then captureScan gets null limits', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockRoutes(() => json({ fields, limits }), () => new Response('error', { status: 500 }));
      const { result } = renderExtraction();

      await act(async () => {
        await result.current.scanDocument();
      });

      expect(mockCaptureScan).toHaveBeenCalledWith(
        expect.objectContaining({ maxPages: null, maxFileBytes: null })
      );
    });

    it('given a PDF scan, then one request sends the PDF and the PDF is deleted after it', async () => {
      const append = vi.spyOn(FormData.prototype, 'append');
      mockCaptureScan.mockResolvedValue(pdfResult(1000));
      const request = pending();
      mockRoutes(() => request.promise);
      const { result } = renderExtraction();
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

      expect(mockDeleteCachedFile).not.toHaveBeenCalled();
      await act(async () => {
        request.resolve(json({ fields, limits }));
        await run;
      });

      expect(mockApiFetch).toHaveBeenCalledTimes(2);
      expect(append.mock.calls).toEqual([
        ['file', { uri: pdfUri, name: 'scan-1.pdf', type: 'application/pdf' }],
      ]);
      expect(mockDeleteCachedFile.mock.calls).toEqual([[pdfUri]]);
      append.mockRestore();
    });

    it('given a PDF over the size limit, then it sends no request and deletes the PDF', async () => {
      mockCaptureScan.mockResolvedValue(pdfResult(limits.max_file_bytes + 1));

      const { result } = await scanLoaded();

      expect(result.current.feedback?.message).toBe('The scan is larger than 10 MB.');
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile.mock.calls).toEqual([[pdfUri]]);
    });
  });
});
