import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert, Modal, Platform } from 'react-native';
import DocumentList, { parseDocumentDto } from './document-list';
import { useAuth } from '@/contexts/AuthContext';
import { useProtonConnect } from '@/contexts/ProtonConnectContext';
import { apiFetch, authenticatedFetch } from '@/lib/api/client';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import * as DocumentPicker from 'expo-document-picker';
import { deleteCachedFile } from '@/lib/cached-file';
import { captureScan, isScanAvailable } from '@/lib/document-scan';
import * as loadProton from '@/lib/proton-drive/load-proton.web';
import { alertsResponse } from './document-alerts-test-utils';

vi.mock('@react-native-community/datetimepicker', async () => {
  const ReactLib = await import('react');
  const { View, Pressable, Text } = await import('react-native');
  return {
    __esModule: true,
    default: ({
      onChange,
    }: {
      onChange: (event: { type: string }, date?: Date) => void;
    }) =>
      ReactLib.createElement(
        View,
        null,
        ReactLib.createElement(
          Pressable,
          {
            accessibilityLabel: 'Confirm picked date',
            onPress: () => onChange({ type: 'set' }, new Date(2024, 5, 1)),
          },
          ReactLib.createElement(Text, null, 'Confirm')
        )
      ),
  };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('@/contexts/ProtonConnectContext', () => ({
  useProtonConnect: vi.fn(),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    authenticatedFetch: vi.fn(),
    apiFetch: vi.fn(),
  };
});

vi.mock('@/components/ui/icon-symbol', () => ({
  IconSymbol: () => null,
}));

vi.mock('expo-document-picker', () => ({
  getDocumentAsync: vi.fn().mockResolvedValue({ canceled: true, assets: [] }),
}));

vi.mock('@/lib/cached-file', () => ({
  deleteCachedFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/document-scan', () => ({
  captureScan: vi.fn(),
  isScanAvailable: vi.fn().mockReturnValue(true),
}));

vi.mock('@/lib/proton-drive/load-proton.web', () => ({
  resolveProtonPreview: vi.fn(),
  downloadProtonFile: vi.fn(),
  triggerBrowserDownload: vi.fn(),
  uploadToLifemancloudFolder: vi.fn(),
  trashProtonFile: vi.fn(),
}));

const mockUseAuth = vi.mocked(useAuth);
const mockUseProtonConnect = vi.mocked(useProtonConnect);
const mockAuthenticatedFetch = vi.mocked(authenticatedFetch);
const mockApiFetch = vi.mocked(apiFetch);
const mockCaptureScan = vi.mocked(captureScan);
const mockDeleteCachedFile = vi.mocked(deleteCachedFile);
const mockIsScanAvailable = vi.mocked(isScanAvailable);
const mockGetDocumentAsync = vi.mocked(DocumentPicker.getDocumentAsync);

const defaultLimits = {
  daily_limit_per_user: 5,
  remaining_today: 3,
  max_file_bytes: 10485760,
  max_pdf_pages: 3,
};

type RouteHandler = () => Response | Promise<Response>;

/** Routes `apiFetch` by path: the list reads the extraction limits on mount. */
function mockApiRoutes(routes: { limits?: RouteHandler; extract?: RouteHandler; other?: RouteHandler } = {}) {
  mockApiFetch.mockImplementation(async (path) => {
    if (path === '/documents/extract/limits') {
      return (routes.limits ?? (() => new Response(JSON.stringify(defaultLimits))))();
    }
    if (path === '/documents/extract') {
      return (routes.extract ?? (() => new Response('{}', { status: 500 })))();
    }
    return (routes.other ?? (() => new Response('{}', { status: 404 })))();
  });
}

/** Calls to apiFetch other than the extraction routes: the document save. */
function saveCalls() {
  return mockApiFetch.mock.calls.filter(([path]) => String(path).startsWith('/documents/json/'));
}
const mockResolveProtonPreview = vi.mocked(loadProton.resolveProtonPreview);
const mockDownloadProtonFile = vi.mocked(loadProton.downloadProtonFile);
const mockTriggerBrowserDownload = vi.mocked(loadProton.triggerBrowserDownload);
const mockTrashProtonFile = vi.mocked(loadProton.trashProtonFile);

const protonDoc = {
  id: 'doc-proton',
  title: 'Proton Doc',
  content: 'Body text',
  tags: [],
  created_at: '2026-07-11T00:00:00',
  issued_date: null,
  expire_date: null,
  storage: {
    provider: 'proton_drive',
    share_id: 'share-1',
    node_id: 'node-1',
    filename: 'scan.png',
    mime_type: 'image/png',
  },
};

function renderDocumentList(props: { refreshKey?: number } = {}) {
  return render(
    <TenantThemeTestProvider theme={defaultResolvedTheme}>
      <DocumentList {...props} />
    </TenantThemeTestProvider>
  );
}

function defaultAuth(overrides: Partial<ReturnType<typeof useAuth>> = {}): ReturnType<typeof useAuth> {
  return {
    token: 'tok',
    handleUnauthorized: vi.fn(),
    isAuthenticated: true,
    isLoading: false,
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
    ...overrides,
  } as ReturnType<typeof useAuth>;
}

function mockWebPlatform() {
  Object.defineProperty(Platform, 'OS', {
    configurable: true,
    get: () => 'web',
  });
}

describe('DocumentList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue(defaultAuth());
    mockUseProtonConnect.mockReturnValue({
      session: null,
      isSupported: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
    mockApiRoutes();
    mockIsScanAvailable.mockReturnValue(true);
    vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    if (typeof URL !== 'undefined') {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-preview');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    } else {
      // @ts-expect-error test polyfill for node env
      global.URL = {
        createObjectURL: vi.fn(() => 'blob:mock-preview'),
        revokeObjectURL: vi.fn(),
      };
    }
  });

  it('shows sign in message when there is no token', () => {
    mockUseAuth.mockReturnValue(defaultAuth({ token: null, isAuthenticated: false }));
    renderDocumentList();
    expect(screen.getByText('Sign in to see your documents.')).toBeTruthy();
    // No empty sticky filter bar when signed out (no search field).
    expect(screen.queryByTestId('document-title-search-chrome')).toBeNull();
  });

  it('given empty list when fetch is in flight then shows loading skeletons', async () => {
    // Given
    let resolveFetch!: (value: Response) => void;
    mockAuthenticatedFetch.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      })
    );

    // When
    renderDocumentList();

    // Then
    expect(screen.getByLabelText('Loading document list')).toBeTruthy();
    expect(screen.getByTestId('manager-list-skeleton')).toBeTruthy();

    resolveFetch(new Response(JSON.stringify([]), { status: 200 }));
    await waitFor(() => {
      expect(screen.queryByLabelText('Loading document list')).toBeNull();
    });
    expect(screen.getByText('No documents yet.')).toBeTruthy();
  });

  it('loads and lists document titles in the spreadsheet grid', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: '1', title: 'Alpha', content: 'c1', created_at: '2026-07-11T00:00:00' },
          { id: '2', title: 'Beta', content: 'c2', created_at: '2026-07-11T00:00:00' },
        ]),
        { status: 200 }
      )
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Alpha')).toBeTruthy();
    });
    expect(screen.getByText('Beta')).toBeTruthy();
    expect(screen.getByText('Title')).toBeTruthy();
    expect(screen.getByText('Content')).toBeTruthy();
    expect(screen.getByText('Tags')).toBeTruthy();
    expect(screen.getByText('Created')).toBeTruthy();
    expect(screen.getByText('Issued')).toBeTruthy();
    expect(screen.getByText('Expires')).toBeTruthy();
    expect(screen.getByLabelText('Search documents by title')).toBeTruthy();
    expect(screen.getByTestId('document-title-search-chrome')).toBeTruthy();
    expect(screen.getByLabelText('Document title search')).toBeTruthy();
    expect(mockAuthenticatedFetch).toHaveBeenCalledWith(
      '/documents',
      expect.objectContaining({ method: 'GET', token: 'tok' })
    );
  });

  it('given typed search when debounce elapses then fetches with title_contains', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: '1', title: 'Alpha', content: 'c1', created_at: '2026-07-11T00:00:00' },
        ]),
        { status: 200 }
      )
    );
    renderDocumentList();
    await waitFor(() => {
      expect(mockAuthenticatedFetch).toHaveBeenCalledWith(
        '/documents',
        expect.objectContaining({ method: 'GET' })
      );
    });

    mockAuthenticatedFetch.mockClear();
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: '1', title: 'Alpha', content: 'c1', created_at: '2026-07-11T00:00:00' },
        ]),
        { status: 200 }
      )
    );

    fireEvent.changeText(screen.getByLabelText('Search documents by title'), 'alp');

    await waitFor(
      () => {
        expect(mockAuthenticatedFetch).toHaveBeenCalledWith(
          '/documents?title_contains=alp',
          expect.objectContaining({ method: 'GET', token: 'tok' })
        );
      },
      { timeout: 2000 }
    );
  });

  it('given cleared search when debounce elapses then fetches full list again', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([]), { status: 200 })
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByLabelText('Search documents by title')).toBeTruthy();
    });

    fireEvent.changeText(screen.getByLabelText('Search documents by title'), 'zzz');
    await waitFor(
      () => {
        expect(mockAuthenticatedFetch).toHaveBeenCalledWith(
          '/documents?title_contains=zzz',
          expect.objectContaining({ method: 'GET' })
        );
      },
      { timeout: 2000 }
    );

    mockAuthenticatedFetch.mockClear();
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: '1', title: 'Alpha', content: 'c1', created_at: '2026-07-11T00:00:00' },
        ]),
        { status: 200 }
      )
    );

    fireEvent.changeText(screen.getByLabelText('Search documents by title'), '');

    await waitFor(
      () => {
        expect(mockAuthenticatedFetch).toHaveBeenCalledWith(
          '/documents',
          expect.objectContaining({ method: 'GET', token: 'tok' })
        );
      },
      { timeout: 2000 }
    );
  });

  it('formats tags and nullable dates in grid cells', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: '1',
            title: 'Tagged Doc',
            content: 'Body',
            tags: ['tax', '2024'],
            created_at: '2026-07-11T00:00:00',
            issued_date: '2024-06-01T00:00:00',
            expire_date: null,
          },
        ]),
        { status: 200 }
      )
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('tax, 2024')).toBeTruthy();
    });
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
  });

  it('shows error when fetch fails', async () => {
    mockAuthenticatedFetch.mockResolvedValue(new Response('oops', { status: 500 }));
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText(/500/)).toBeTruthy();
    });
  });

  it('wraps toolbar and grid in a shared horizontal scroll when documents exist', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: '1', title: 'Alpha', content: 'c1', created_at: '2026-07-11T00:00:00' },
        ]),
        { status: 200 }
      )
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByTestId('documents-table-scroll')).toBeTruthy();
    });
    expect(screen.getByTestId('documents-table-block')).toBeTruthy();
    expect(screen.getByText('Your documents')).toBeTruthy();
    expect(screen.getByLabelText('Refresh documents')).toBeTruthy();
  });

  it('shows toolbar outside the table scroll when there are no documents', async () => {
    mockAuthenticatedFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('No documents yet.')).toBeTruthy();
    });
    expect(screen.queryByTestId('documents-table-scroll')).toBeNull();
    expect(screen.getByText('Your documents')).toBeTruthy();
    expect(screen.getByLabelText('Refresh documents')).toBeTruthy();
  });

  it('opens modal with title and content when a row is pressed', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([{ id: '1', title: 'Doc A', content: 'Body text', created_at: '2026-07-11T00:00:00' }]), { status: 200 })
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    expect(screen.getAllByText('Body text').length).toBeGreaterThanOrEqual(1);
    fireEvent.press(screen.getByText('Close'));
  });

  it('given open modal when edit is pressed then fields become editable with save and cancel', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 'doc-1',
            title: 'Doc A',
            content: 'Body text',
            tags: ['tax'],
            created_at: '2026-07-11T00:00:00',
            issued_date: '2024-06-01T00:00:00',
            expire_date: null,
          },
        ]),
        { status: 200 }
      )
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Edit document'));

    expect(screen.getByDisplayValue('Doc A')).toBeTruthy();
    expect(screen.getByDisplayValue('Body text')).toBeTruthy();
    expect(screen.getByDisplayValue('tax')).toBeTruthy();
    expect(screen.getByLabelText('Save document')).toBeTruthy();
    expect(screen.getByLabelText('Cancel edit')).toBeTruthy();
    expect(screen.queryByLabelText('Edit document')).toBeNull();
  });

  it('given edit mode when save is pressed then sends PUT with updated metadata', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 'doc-1',
            title: 'Doc A',
            content: 'Body text',
            tags: [],
            created_at: '2026-07-11T00:00:00',
          },
        ]),
        { status: 200 }
      )
    );
    mockApiRoutes({
      other: () =>
        new Response(
        JSON.stringify({
          id: 'doc-1',
          title: 'Doc Updated',
          content: 'New body',
          tags: ['finance'],
          created_at: '2026-07-11T00:00:00',
        }),
        { status: 200 }
      ),
    });

    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Edit document'));
    fireEvent.changeText(screen.getByDisplayValue('Doc A'), 'Doc Updated');
    fireEvent.changeText(screen.getByDisplayValue('Body text'), 'New body');
    fireEvent.changeText(screen.getByPlaceholderText('e.g. work, notes'), 'finance');
    fireEvent.press(screen.getByLabelText('Save document'));

    await waitFor(() => {
      expect(saveCalls()).toHaveLength(1);
    });

    const [url, options] = saveCalls()[0];
    expect(url).toBe('/documents/json/doc-1');
    expect(options?.method).toBe('PUT');
    expect(options?.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'Content-Type': 'application/json',
    });
    const body = JSON.parse(String(options?.body));
    expect(body.title).toBe('Doc Updated');
    expect(body.content).toBe('New body');
    expect(body.tags).toEqual(['finance']);
    expect(body.storage).toBeNull();

    await waitFor(() => {
      expect(screen.getByLabelText('Edit document')).toBeTruthy();
    });
    expect(screen.getAllByText('Doc Updated').length).toBeGreaterThanOrEqual(1);
  });

  it('given edit mode when issue date is cleared and expire date is picked then PUT sends those dates', async () => {
    // Given
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 'doc-1',
            title: 'Doc A',
            content: 'Body text',
            tags: [],
            created_at: '2026-07-11T00:00:00',
            issued_date: '2024-01-15T00:00:00',
            expire_date: null,
          },
        ]),
        { status: 200 }
      )
    );
    mockApiRoutes({
      other: () =>
        new Response(
        JSON.stringify({
          id: 'doc-1',
          title: 'Doc A',
          content: 'Body text',
          tags: [],
          created_at: '2026-07-11T00:00:00',
          issued_date: null,
          expire_date: '2024-06-01T00:00:00',
        }),
        { status: 200 }
      ),
    });

    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Edit document'));

    // When
    fireEvent.press(screen.getByLabelText('Clear Issue date'));
    fireEvent.press(screen.getByLabelText('Expire date'));
    fireEvent.press(screen.getByLabelText('Confirm picked date'));
    fireEvent.press(screen.getByLabelText('Save document'));

    // Then
    await waitFor(() => {
      expect(saveCalls()).toHaveLength(1);
    });
    const body = JSON.parse(String(saveCalls()[0][1]?.body));
    expect(body.issued_date).toBeNull();
    expect(body.expire_date).toBe('2024-06-01T00:00:00');
  });

  it('given edit mode when cancel is pressed then reverts to view mode without PUT', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 'doc-1',
            title: 'Doc A',
            content: 'Body text',
            tags: [],
            created_at: '2026-07-11T00:00:00',
          },
        ]),
        { status: 200 }
      )
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Edit document'));
    fireEvent.changeText(screen.getByDisplayValue('Doc A'), 'Changed title');
    fireEvent.press(screen.getByLabelText('Cancel edit'));

    expect(screen.getByLabelText('Edit document')).toBeTruthy();
    expect(screen.queryByDisplayValue('Changed title')).toBeNull();
    expect(saveCalls()).toHaveLength(0);
  });

  it('given save failure then keeps edit mode and shows error', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 'doc-1',
            title: 'Doc A',
            content: 'Body text',
            tags: [],
            created_at: '2026-07-11T00:00:00',
          },
        ]),
        { status: 200 }
      )
    );
    mockApiRoutes({ other: () => new Response('not found', { status: 404 }) });

    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Edit document'));
    fireEvent.press(screen.getByLabelText('Save document'));

    await waitFor(() => {
      expect(screen.getByText(/Request failed \(404\)/)).toBeTruthy();
    });
    expect(screen.getByTestId('manager-feedback-error')).toBeTruthy();
    expect(screen.getByLabelText('Save document')).toBeTruthy();
  });

  it('reloads when refreshKey changes', async () => {
    const { rerender } = renderDocumentList({ refreshKey: 0 });
    await waitFor(() => {
      expect(mockAuthenticatedFetch).toHaveBeenCalledTimes(1);
    });

    rerender(
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <DocumentList refreshKey={1} />
      </TenantThemeTestProvider>
    );

    await waitFor(() => {
      expect(mockAuthenticatedFetch).toHaveBeenCalledTimes(2);
    });
  });
});

describe('parseDocumentDto', () => {
  it('defaults tags to an empty array when missing', () => {
    expect(parseDocumentDto({ id: '1', title: 'Alpha', content: 'c1', created_at: '2026-07-11T00:00:00' }).tags).toEqual([]);
  });

  it('maps tags when present', () => {
    expect(
      parseDocumentDto({
        id: '1',
        title: 'Alpha',
        content: 'c1',
        tags: ['tax', '2024'],
        created_at: '2026-07-11T00:00:00',
      }).tags
    ).toEqual(['tax', '2024']);
  });

  it('defaults tags to an empty array when tags is not an array', () => {
    expect(
      parseDocumentDto({
        id: '1',
        title: 'Alpha',
        content: 'c1',
        tags: 'not-an-array',
        created_at: '2026-07-11T00:00:00',
      }).tags
    ).toEqual([]);
  });

  it('maps created_at when present', () => {
    expect(
      parseDocumentDto({
        id: '1',
        title: 'Alpha',
        content: 'c1',
        created_at: '2026-07-11T12:34:56',
      }).created_at
    ).toBe('2026-07-11T12:34:56');
  });

  it('maps nullable issued_date and expire_date', () => {
    const parsed = parseDocumentDto({
      id: '1',
      title: 'Alpha',
      content: 'c1',
      created_at: '2026-07-11T00:00:00',
      issued_date: '2024-06-01T00:00:00',
      expire_date: '2026-06-01T00:00:00',
    });
    expect(parsed.issued_date).toBe('2024-06-01T00:00:00');
    expect(parsed.expire_date).toBe('2026-06-01T00:00:00');
  });

  it('defaults issued_date and expire_date to null when missing', () => {
    const parsed = parseDocumentDto({
      id: '1',
      title: 'Alpha',
      content: 'c1',
      created_at: '2026-07-11T00:00:00',
    });
    expect(parsed.issued_date).toBeNull();
    expect(parsed.expire_date).toBeNull();
  });
});

describe('DocumentList Proton preview and download', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue(defaultAuth());
    mockUseProtonConnect.mockReturnValue({
      session: null,
      isSupported: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
    mockApiRoutes();
    mockIsScanAvailable.mockReturnValue(true);
    vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockWebPlatform();
    if (typeof URL !== 'undefined') {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-preview');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    } else {
      // @ts-expect-error test polyfill for node env
      global.URL = {
        createObjectURL: vi.fn(() => 'blob:mock-preview'),
        revokeObjectURL: vi.fn(),
      };
    }
  });

  it('given proton-backed document without session when modal opens then shows connect hint and disables download', async () => {
    // Given
    mockWebPlatform();
    mockUseProtonConnect.mockReturnValue({
      session: null,
      isSupported: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([protonDoc]), { status: 200 })
    );

    // When
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Proton Doc')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Proton Doc'));

    // Then
    expect(screen.getByTestId('proton-preview-connect-hint')).toBeTruthy();
    expect(
      screen.getByText('Connect Proton Drive above to preview and download this file.')
    ).toBeTruthy();
    const download = screen.getByLabelText('Download document from Proton Drive');
    expect(download).toBeTruthy();
    expect(download.props.accessibilityState?.disabled ?? download.props.disabled).toBeTruthy();
    expect(mockResolveProtonPreview).not.toHaveBeenCalled();
  });

  it('given proton thumbnail when modal opens then shows image preview', async () => {
    // Given
    mockWebPlatform();
    mockUseProtonConnect.mockReturnValue({
      session: { email: 'user@proton.me' },
      isSupported: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([protonDoc]), { status: 200 })
    );
    const thumbBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    mockResolveProtonPreview.mockResolvedValue({
      kind: 'image',
      blob: thumbBlob,
      source: 'thumbnail',
      filename: 'scan.png',
      mimeType: 'image/png',
    });

    // When
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Proton Doc')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Proton Doc'));

    // Then
    await waitFor(() => {
      expect(mockResolveProtonPreview).toHaveBeenCalledWith(
        'share-1',
        'node-1',
        'image/png',
        'scan.png'
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId('proton-preview-image')).toBeTruthy();
    });
  });

  it('given no thumbnail when preview falls back to downloaded image then shows image preview', async () => {
    // Given
    mockWebPlatform();
    mockUseProtonConnect.mockReturnValue({
      session: { email: 'user@proton.me' },
      isSupported: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([protonDoc]), { status: 200 })
    );
    const fileBlob = new Blob([new Uint8Array([9, 9, 9])], { type: 'image/png' });
    mockResolveProtonPreview.mockResolvedValue({
      kind: 'image',
      blob: fileBlob,
      source: 'file',
      filename: 'scan.png',
      mimeType: 'image/png',
    });

    // When
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Proton Doc')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Proton Doc'));

    // Then
    await waitFor(() => {
      expect(screen.getByTestId('proton-preview-image')).toBeTruthy();
    });
  });

  it('given proton preview loaded when download is pressed then saves the file via Proton', async () => {
    // Given
    mockWebPlatform();
    mockUseProtonConnect.mockReturnValue({
      session: { email: 'user@proton.me' },
      isSupported: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([protonDoc]), { status: 200 })
    );
    const fileBlob = new Blob([new Uint8Array([4, 5, 6])], { type: 'image/png' });
    mockResolveProtonPreview.mockResolvedValue({
      kind: 'image',
      blob: fileBlob,
      source: 'file',
      filename: 'scan.png',
      mimeType: 'image/png',
    });
    mockTriggerBrowserDownload.mockResolvedValue(undefined);

    // When
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Proton Doc')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Proton Doc'));
    await waitFor(() => {
      expect(screen.getByTestId('proton-preview-image')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Download document from Proton Drive'));

    // Then
    await waitFor(() => {
      expect(mockTriggerBrowserDownload).toHaveBeenCalledWith(fileBlob, 'scan.png');
    });
    expect(mockDownloadProtonFile).not.toHaveBeenCalled();
  });

  it('given thumbnail-only preview when download is pressed then downloads the full file', async () => {
    // Given
    mockWebPlatform();
    mockUseProtonConnect.mockReturnValue({
      session: { email: 'user@proton.me' },
      isSupported: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([protonDoc]), { status: 200 })
    );
    const thumbBlob = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
    const fullBlob = new Blob([new Uint8Array([2, 3])], { type: 'image/png' });
    mockResolveProtonPreview.mockResolvedValue({
      kind: 'image',
      blob: thumbBlob,
      source: 'thumbnail',
      filename: 'scan.png',
      mimeType: 'image/png',
    });
    mockDownloadProtonFile.mockResolvedValue(fullBlob);
    mockTriggerBrowserDownload.mockResolvedValue(undefined);

    // When
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Proton Doc')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Proton Doc'));
    await waitFor(() => {
      expect(screen.getByTestId('proton-preview-image')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Download document from Proton Drive'));

    // Then
    await waitFor(() => {
      expect(mockDownloadProtonFile).toHaveBeenCalledWith('share-1', 'node-1', 'image/png');
      expect(mockTriggerBrowserDownload).toHaveBeenCalledWith(fullBlob, 'scan.png');
    });
  });

  it('given document without storage when modal opens then does not show download', async () => {
    // Given
    mockWebPlatform();
    mockUseProtonConnect.mockReturnValue({
      session: { email: 'user@proton.me' },
      isSupported: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: '1',
            title: 'Local Doc',
            content: 'Body',
            created_at: '2026-07-11T00:00:00',
          },
        ]),
        { status: 200 }
      )
    );

    // When
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Local Doc')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Local Doc'));

    // Then
    expect(screen.queryByLabelText('Download document from Proton Drive')).toBeNull();
    expect(screen.queryByTestId('proton-preview')).toBeNull();
    expect(mockResolveProtonPreview).not.toHaveBeenCalled();
  });

  it('given open modal when delete is pressed then shows confirmation dialog', async () => {
    // Given a listed document is open in the detail modal
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: 'doc-1', title: 'Doc A', content: 'Body', created_at: '2026-07-11T00:00:00' },
        ]),
        { status: 200 }
      )
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));

    // When the secondary Delete control is pressed
    fireEvent.press(screen.getByLabelText('Delete document'));

    // Then ConfirmDialog appears before any delete API call
    expect(screen.getByText('Delete document?')).toBeTruthy();
    expect(
      screen.getByText(/Delete "Doc A" from Lifemancloud\? This cannot be undone\./)
    ).toBeTruthy();
    expect(screen.getByLabelText('Delete')).toBeTruthy();
    expect(mockAuthenticatedFetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/documents/'),
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('given delete confirmation when cancel is pressed then does not call delete API', async () => {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: 'doc-1', title: 'Doc A', content: 'Body', created_at: '2026-07-11T00:00:00' },
        ]),
        { status: 200 }
      )
    );
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Delete document'));
    fireEvent.press(screen.getByLabelText('Cancel'));

    expect(mockAuthenticatedFetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/documents/'),
      expect.objectContaining({ method: 'DELETE' })
    );
    expect(mockTrashProtonFile).not.toHaveBeenCalled();
  });

  it('given document without storage when delete is confirmed then deletes via API and refreshes', async () => {
    mockAuthenticatedFetch
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            { id: 'doc-1', title: 'Doc A', content: 'Body', created_at: '2026-07-11T00:00:00' },
          ]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));

    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Delete document'));
    fireEvent.press(screen.getByLabelText('Delete'));

    await waitFor(() => {
      expect(mockAuthenticatedFetch).toHaveBeenCalledWith(
        '/documents/doc-1',
        expect.objectContaining({ method: 'DELETE', token: 'tok' })
      );
    });
    expect(mockTrashProtonFile).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText('Document "Doc A" deleted.')).toBeTruthy();
    });
    expect(screen.getByTestId('manager-feedback-success')).toBeTruthy();
  });

  it('given proton storage and no session when delete is confirmed then blocks and does not call API', async () => {
    mockWebPlatform();
    mockUseProtonConnect.mockReturnValue({
      session: null,
      isSupported: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([protonDoc]), { status: 200 })
    );

    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Proton Doc')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Proton Doc'));
    fireEvent.press(screen.getByLabelText('Delete document'));
    expect(screen.getByText(/Proton Drive trash/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Delete'));

    await waitFor(() => {
      expect(screen.getByTestId('manager-feedback-error')).toBeTruthy();
    });
    expect(
      screen.getByText('Connect Proton Drive before deleting this document.')
    ).toBeTruthy();
    expect(screen.queryByText('Delete document?')).toBeNull();
    expect(mockTrashProtonFile).not.toHaveBeenCalled();
    expect(mockAuthenticatedFetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/documents/'),
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('given proton storage and session when delete is confirmed then trashes then deletes', async () => {
    mockWebPlatform();
    mockUseProtonConnect.mockReturnValue({
      session: { email: 'user@proton.me' },
      isSupported: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockResolveProtonPreview.mockResolvedValue({
      kind: 'file',
      blob: new Blob(['x']),
      filename: 'scan.png',
      mimeType: 'image/png',
    });
    mockTrashProtonFile.mockResolvedValue(undefined);
    mockAuthenticatedFetch
      .mockResolvedValueOnce(new Response(JSON.stringify([protonDoc]), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));

    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Proton Doc')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Proton Doc'));
    await waitFor(() => {
      expect(mockResolveProtonPreview).toHaveBeenCalled();
    });
    fireEvent.press(screen.getByLabelText('Delete document'));
    fireEvent.press(screen.getByLabelText('Delete'));

    await waitFor(() => {
      expect(mockTrashProtonFile).toHaveBeenCalledWith('share-1', 'node-1');
    });
    expect(mockAuthenticatedFetch).toHaveBeenCalledWith(
      '/documents/doc-proton',
      expect.objectContaining({ method: 'DELETE', token: 'tok' })
    );
  });
});

describe('DocumentList edit form extraction', () => {
  const emptyContentDoc = {
    id: 'doc-1',
    title: 'Doc A',
    content: '',
    tags: [],
    created_at: '2026-07-11T00:00:00',
    issued_date: null,
    expire_date: null,
    storage: null,
  };
  const extractedFields = {
    // Equal to the document title, so the extraction opens no overwrite modal.
    title: 'Doc A',
    content: 'Extracted content',
    tags: ['insurance'],
    issued_date: null,
    expire_date: null,
  };
  const scanUri = 'file:///cache/ImagePicker/scan.jpg';
  const scanResult = {
    status: 'captured',
    scan: { uri: scanUri, name: 'scan-1.jpg', mimeType: 'image/jpeg', size: 1000 },
  } as Awaited<ReturnType<typeof captureScan>>;

  function extractResponse() {
    return new Response(JSON.stringify({ fields: extractedFields, limits: defaultLimits }));
  }

  function savedResponse() {
    return new Response(JSON.stringify({ ...emptyContentDoc, content: 'Extracted content' }));
  }

  function pending() {
    let resolve!: (response: Response) => void;
    const promise = new Promise<Response>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  function isDisabled(label: string): boolean {
    const state = screen.getByLabelText(label).props.accessibilityState;
    return Boolean(state?.disabled);
  }

  async function openEditForm() {
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Doc A')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Edit document'));
  }

  async function waitForLimits() {
    await waitFor(() => {
      expect(screen.getByText('3 of 5 extractions left today')).toBeTruthy();
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue(defaultAuth());
    mockUseProtonConnect.mockReturnValue({
      session: null,
      isSupported: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([emptyContentDoc]), { status: 200 })
    );
    mockApiRoutes({ extract: extractResponse, other: savedResponse });
    mockIsScanAvailable.mockReturnValue(true);
    mockCaptureScan.mockResolvedValue(scanResult);
    mockDeleteCachedFile.mockResolvedValue(undefined);
    mockGetDocumentAsync.mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///x/photo.png', name: 'photo.png', mimeType: 'image/png', size: 100 }],
    } as Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>);
    vi.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  it('given empty content when the user extracts from a file then it fills empty fields and keeps the title and the attached file', async () => {
    await openEditForm();
    await waitForLimits();

    fireEvent.press(screen.getByLabelText('Extract From File'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Extracted content')).toBeTruthy();
    });
    expect(screen.getByDisplayValue('Doc A')).toBeTruthy();
    expect(screen.getByDisplayValue('insurance')).toBeTruthy();
    expect(screen.getByTestId('extract-feedback-success')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Save document'));
    await waitFor(() => {
      expect(saveCalls()).toHaveLength(1);
    });
    const [url, options] = saveCalls()[0];
    expect(url).toBe('/documents/json/doc-1');
    const body = JSON.parse(String(options?.body));
    expect(body.title).toBe('Doc A');
    expect(body.content).toBe('Extracted content');
    expect(body.storage).toBeNull();
  });

  it('given a native device when the user scans then it fills empty fields and deletes the scan', async () => {
    await openEditForm();
    await waitForLimits();

    fireEvent.press(screen.getByLabelText('Scan Document'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Extracted content')).toBeTruthy();
    });
    expect(screen.getByDisplayValue('Doc A')).toBeTruthy();
    expect(screen.getByText(/from the scan/)).toBeTruthy();
    await waitFor(() => {
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(scanUri);
    });
  });

  it('given a scan when the user saves then the scan is deleted once', async () => {
    await openEditForm();
    await waitForLimits();
    fireEvent.press(screen.getByLabelText('Scan Document'));
    await waitFor(() => {
      expect(screen.getByDisplayValue('Extracted content')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Save document'));

    await waitFor(() => {
      expect(saveCalls()).toHaveLength(1);
    });
    expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByTestId('extract-feedback-success')).toBeNull();
    });
  });

  it('given cancel edit after an extraction then the banner resets', async () => {
    await openEditForm();
    await waitForLimits();
    fireEvent.press(screen.getByLabelText('Extract From File'));
    await waitFor(() => {
      expect(screen.getByTestId('extract-feedback-success')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Cancel edit'));
    fireEvent.press(screen.getByLabelText('Edit document'));

    expect(screen.queryByTestId('extract-feedback-success')).toBeNull();
  });

  it('given a scan in flight when the user closes the form then it deletes the scan after the request and sets no fields', async () => {
    const request = pending();
    mockApiRoutes({ extract: () => request.promise, other: savedResponse });
    await openEditForm();
    await waitForLimits();
    fireEvent.press(screen.getByLabelText('Scan Document'));
    await waitFor(() => {
      expect(isDisabled('Scan Document')).toBe(true);
    });

    // The edit form has no Close button, so cancel the edit and then close the view.
    fireEvent.press(screen.getByLabelText('Cancel edit'));
    fireEvent.press(screen.getByLabelText('Close document'));
    expect(mockDeleteCachedFile).not.toHaveBeenCalled();
    request.resolve(extractResponse());

    await waitFor(() => {
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(scanUri);
    });
    expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByLabelText('Open document Doc A'));
    fireEvent.press(screen.getByLabelText('Edit document'));
    expect(screen.queryByDisplayValue('Extracted content')).toBeNull();
    expect(screen.queryByTestId('extract-feedback-success')).toBeNull();
  });

  it('given the web platform then the edit form shows Extract From File only', async () => {
    mockIsScanAvailable.mockReturnValue(false);
    await openEditForm();

    expect(screen.getByLabelText('Extract From File')).toBeTruthy();
    expect(screen.queryByLabelText('Scan Document')).toBeNull();
  });

  it('given remaining_today is 0 then both buttons are disabled', async () => {
    mockApiRoutes({
      limits: () => new Response(JSON.stringify({ ...defaultLimits, remaining_today: 0 })),
    });
    await openEditForm();
    await waitFor(() => {
      expect(screen.getByText('No extractions left today')).toBeTruthy();
    });

    expect(isDisabled('Extract From File')).toBe(true);
    expect(isDisabled('Scan Document')).toBe(true);
  });

  it('given the limits request fails then both buttons stay enabled', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockApiRoutes({ limits: () => new Response('error', { status: 500 }) });
    await openEditForm();
    await waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });

    expect(isDisabled('Extract From File')).toBe(false);
    expect(isDisabled('Scan Document')).toBe(false);
  });

  it('given a second edit open then the limits load again', async () => {
    await openEditForm();
    await waitForLimits();
    const limitsCalls = () =>
      mockApiFetch.mock.calls.filter(([path]) => path === '/documents/extract/limits');
    const before = limitsCalls().length;

    fireEvent.press(screen.getByLabelText('Cancel edit'));
    fireEvent.press(screen.getByLabelText('Edit document'));

    await waitFor(() => {
      expect(limitsCalls()).toHaveLength(before + 1);
    });
  });

  describe('attached file cleanup', () => {
    const uriA = 'file:///cache/DocumentPicker/a.pdf';
    const uriB = 'file:///cache/DocumentPicker/b.pdf';

    const originalPlatformOs = Object.getOwnPropertyDescriptor(Platform, 'OS');

    beforeEach(() => {
      // Earlier suites leave Platform.OS on web. Cache cleanup is the native path.
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' });
    });

    afterEach(() => {
      if (originalPlatformOs) {
        Object.defineProperty(Platform, 'OS', originalPlatformOs);
      }
    });

    // The fixture document has no content, and Save needs content.
    function fillContent() {
      fireEvent.changeText(screen.getByPlaceholderText('Document content'), 'Some content');
    }

    async function pickAttachment(uri: string, name: string) {
      mockGetDocumentAsync.mockResolvedValueOnce({
        canceled: false,
        assets: [{ uri, name, mimeType: 'application/pdf', size: 100 }],
      } as Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>);
      fireEvent.press(screen.getByLabelText('Choose file'));
      await waitFor(() => {
        expect(screen.getByText(name)).toBeTruthy();
      });
    }

    it('given an attached file, when the save succeeds, then it deletes the cached copy', async () => {
      await openEditForm();
      fillContent();
      await pickAttachment(uriA, 'a.pdf');
      fireEvent.press(screen.getByLabelText('Save document'));
      await waitFor(() => {
        expect(mockDeleteCachedFile).toHaveBeenCalledWith(uriA);
      });
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
    });

    it('given an attached file, when the save fails, then it keeps the cached copy', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      mockApiRoutes({ extract: extractResponse, other: () => new Response('boom', { status: 500 }) });
      await openEditForm();
      fillContent();
      await pickAttachment(uriA, 'a.pdf');
      fireEvent.press(screen.getByLabelText('Save document'));
      await waitFor(() => {
        expect(mockApiFetch.mock.calls.some(([path]) => path === '/documents/doc-1')).toBe(true);
      });
      await waitFor(() => {
        expect(isDisabled('Save document')).toBe(false);
      });
      expect(mockDeleteCachedFile).not.toHaveBeenCalled();
      expect(screen.getByText('a.pdf')).toBeTruthy();
    });

    it('given an attached file, when the user cancels the edit, then it deletes the cached copy', async () => {
      await openEditForm();
      await pickAttachment(uriA, 'a.pdf');
      fireEvent.press(screen.getByLabelText('Cancel edit'));
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(uriA);
    });

    it('given an attached file, when the user closes the modal, then it deletes the cached copy', async () => {
      await openEditForm();
      await pickAttachment(uriA, 'a.pdf');
      fireEvent.press(screen.getByLabelText('Cancel edit'));
      fireEvent.press(screen.getByLabelText('Close document'));
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(uriA);
    });

    it('given a save in flight, when the system asks to close the modal, then it keeps the file until the save ends', async () => {
      const save = pending();
      mockApiRoutes({ extract: extractResponse, other: () => save.promise });
      await openEditForm();
      fillContent();
      await pickAttachment(uriA, 'a.pdf');
      fireEvent.press(screen.getByLabelText('Save document'));
      await waitFor(() => {
        expect(isDisabled('Save document')).toBe(true);
      });
      // When the user presses Android back during the save
      const modal = screen.UNSAFE_getAllByType(Modal).find((m) => m.props.visible);
      act(() => modal?.props.onRequestClose());
      // Then the copy stays for the upload
      expect(mockDeleteCachedFile).not.toHaveBeenCalled();
      // When the save ends
      await act(async () => save.resolve(savedResponse()));
      // Then the success path deletes the copy once
      await waitFor(() => {
        expect(mockDeleteCachedFile).toHaveBeenCalledWith(uriA);
      });
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
    });

    it('given file A, when the user picks file B, then it deletes A and keeps B', async () => {
      await openEditForm();
      await pickAttachment(uriA, 'a.pdf');
      await pickAttachment(uriB, 'b.pdf');
      expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(uriA);
    });

    it('given an attached file, when the list unmounts, then it deletes the cached copy', async () => {
      renderDocumentList();
      await waitFor(() => {
        expect(screen.getByText('Doc A')).toBeTruthy();
      });
      fireEvent.press(screen.getByLabelText('Open document Doc A'));
      fireEvent.press(screen.getByLabelText('Edit document'));
      await pickAttachment(uriA, 'a.pdf');
      screen.unmount();
      expect(mockDeleteCachedFile).toHaveBeenCalledWith(uriA);
    });
  });
});

describe('DocumentList edit form overwrite modal', () => {
  const filledDoc = {
    id: 'doc-1',
    title: 'Old title',
    content: 'Old content',
    tags: [],
    created_at: '2026-07-11T00:00:00',
    issued_date: null,
    expire_date: '2026-05-05T00:00:00',
    storage: null,
  };
  const baseFields = {
    title: 'New title',
    content: 'New content',
    tags: [] as string[],
    issued_date: null,
    expire_date: null,
  };

  function useExtraction(fields: Partial<typeof baseFields>, doc = filledDoc) {
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([doc]), { status: 200 })
    );
    mockApiRoutes({
      extract: () =>
        new Response(JSON.stringify({ fields: { ...baseFields, ...fields }, limits: defaultLimits })),
      other: () => new Response(JSON.stringify(doc)),
    });
  }

  // The open modal hides the form from default queries.
  const hiddenByModal = { includeHiddenElements: true };

  function isDisabled(label: string): boolean {
    return Boolean(
      screen.getByLabelText(label, hiddenByModal).props.accessibilityState?.disabled
    );
  }

  async function extractInEditForm() {
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Old title')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Open document Old title'));
    fireEvent.press(screen.getByLabelText('Edit document'));
    await waitFor(() => {
      expect(screen.getByText('3 of 5 extractions left today')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Extract From File'));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue(defaultAuth());
    mockUseProtonConnect.mockReturnValue({
      session: null,
      isSupported: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockIsScanAvailable.mockReturnValue(false);
    mockGetDocumentAsync.mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///x/photo.png', name: 'photo.png', mimeType: 'image/png', size: 100 }],
    } as Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>);
    vi.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  it('given a changed title when extracted then the modal shows Before and After', async () => {
    useExtraction({});
    await extractInEditForm();

    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });
    expect(screen.getAllByText('Before').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Old title').length).toBeGreaterThan(0);
    expect(screen.getAllByText('New title').length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue('Old title', hiddenByModal)).toBeTruthy();
  });

  it('given the modal when Replace selected is pressed then the form shows the new values and the modal closes', async () => {
    useExtraction({});
    await extractInEditForm();
    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Replace selected'));

    expect(screen.getByDisplayValue('New title')).toBeTruthy();
    expect(screen.getByDisplayValue('New content')).toBeTruthy();
    expect(screen.queryByLabelText('Replace selected')).toBeNull();
  });

  it('given the modal when Cancel is pressed then the form values stay', async () => {
    useExtraction({});
    await extractInEditForm();
    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Cancel', { exact: true }));

    expect(screen.queryByLabelText('Replace selected')).toBeNull();
    expect(screen.getByDisplayValue('Old title')).toBeTruthy();
    expect(screen.getByDisplayValue('Old content')).toBeTruthy();
  });

  it('given the modal when Replace selected is pressed then the banner counts the replaced values', async () => {
    useExtraction({});
    await extractInEditForm();
    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Replace selected'));

    expect(screen.getByText(/^Replaced 2 values from the extraction/)).toBeTruthy();
  });

  it('given the modal when Cancel is pressed then the banner says the values stay', async () => {
    useExtraction({});
    await extractInEditForm();
    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Cancel', { exact: true }));

    expect(screen.getByText('Kept the current values.')).toBeTruthy();
  });

  it('given the title row cleared when Replace selected is pressed then only the content changes', async () => {
    useExtraction({});
    await extractInEditForm();
    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Replace Title'));
    fireEvent.press(screen.getByLabelText('Replace selected'));

    expect(screen.getByDisplayValue('Old title')).toBeTruthy();
    expect(screen.getByDisplayValue('New content')).toBeTruthy();
  });

  it('given every row cleared then Replace selected is disabled', async () => {
    useExtraction({});
    await extractInEditForm();
    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Replace Title'));
    fireEvent.press(screen.getByLabelText('Replace Content'));

    expect(isDisabled('Replace selected')).toBe(true);
  });

  it('given an empty content field and equal other values then content fills and no modal opens', async () => {
    useExtraction({ title: 'Old title' }, { ...filledDoc, content: '' });
    await extractInEditForm();

    await waitFor(() => {
      expect(screen.getByDisplayValue('New content')).toBeTruthy();
    });
    expect(screen.queryByLabelText('Replace selected')).toBeNull();
  });

  it('given an equal title with spaces and a null expire date then neither is listed', async () => {
    useExtraction({ title: '  Old title ', expire_date: null });
    await extractInEditForm();

    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });
    expect(screen.queryByLabelText('Replace Title')).toBeNull();
    expect(screen.queryByLabelText('Replace Expire date')).toBeNull();
    expect(screen.getByLabelText('Replace Content')).toBeTruthy();
  });

  it('given the modal is open then Save and both extract buttons are disabled', async () => {
    useExtraction({});
    await extractInEditForm();
    await waitFor(() => {
      expect(screen.getByLabelText('Replace selected')).toBeTruthy();
    });

    expect(isDisabled('Save document')).toBe(true);
    expect(isDisabled('Extract From File')).toBe(true);
  });

  it('given web Escape with the modal open then it closes the modal and keeps the document modal', async () => {
    const originalOs = Platform.OS;
    const listeners: ((event: { key: string; preventDefault: () => void }) => void)[] = [];
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'web' });
    const realWindow = window;
    vi.stubGlobal('window', {
      ...realWindow,
      addEventListener: (_type: string, handler: (typeof listeners)[number]) => {
        listeners.push(handler);
      },
      removeEventListener: (_type: string, handler: (typeof listeners)[number]) => {
        const index = listeners.indexOf(handler);
        if (index >= 0) {
          listeners.splice(index, 1);
        }
      },
    });
    try {
      useExtraction({});
      await extractInEditForm();
      await waitFor(() => {
        expect(screen.getByLabelText('Replace selected')).toBeTruthy();
      });

      listeners.slice().forEach((handler) => handler({ key: 'Escape', preventDefault: vi.fn() }));

      await waitFor(() => {
        expect(screen.queryByLabelText('Replace selected')).toBeNull();
      });
      expect(screen.getByText('Edit document')).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOs });
    }
  });
});

describe('DocumentList reminders', () => {
  const datedDoc = {
    id: 'doc-1',
    title: 'Passport',
    content: 'Body text',
    tags: [],
    created_at: '2026-07-11T00:00:00',
    issued_date: null,
    expire_date: '2030-01-01T00:00:00',
  };
  const CLEAR_TITLE = 'Clear the expiry date?';

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockUseAuth.mockReturnValue(defaultAuth());
    mockUseProtonConnect.mockReturnValue({
      session: null,
      isSupported: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockIsScanAvailable.mockReturnValue(true);
    mockApiRoutes({
      other: () => new Response(JSON.stringify({ ...datedDoc, expire_date: null })),
    });
  });

  /** Routes `authenticatedFetch` by path: the list and the alerts of the Document. */
  function mockDocumentAndAlerts(alerts: () => Response) {
    mockAuthenticatedFetch.mockImplementation(async (path) =>
      path.endsWith('/alerts') ? alerts() : new Response(JSON.stringify([datedDoc]))
    );
  }

  async function openDocument(alerts: () => Response = () => alertsResponse([90, 7])) {
    mockDocumentAndAlerts(alerts);
    renderDocumentList();
    await waitFor(() => {
      expect(screen.getByText('Passport')).toBeTruthy();
    });
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Open document Passport'));
    });
  }

  async function saveWithClearedDate() {
    fireEvent.press(screen.getByLabelText('Edit document'));
    fireEvent.press(screen.getByLabelText('Clear Expire date'));
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Save document'));
    });
  }

  function alertSwitch() {
    return screen.getByLabelText('Remind me before it expires');
  }

  function withWebKeyboard(run: (pressEscape: () => Promise<void>) => Promise<void>) {
    return async () => {
      const originalOs = Platform.OS;
      const listeners = new Set<(event: { key: string; preventDefault: () => void }) => void>();
      mockWebPlatform();
      vi.stubGlobal('window', {
        ...window,
        addEventListener: (_type: string, handler: never) => listeners.add(handler),
        removeEventListener: (_type: string, handler: never) => listeners.delete(handler),
      });
      try {
        await run(async () => {
          await act(async () => {
            [...listeners].forEach((handler) =>
              handler({ key: 'Escape', preventDefault: vi.fn() })
            );
          });
        });
      } finally {
        vi.unstubAllGlobals();
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOs });
      }
    };
  }

  it('given a Document with an expiry date when opened then its reminders show', async () => {
    await openDocument();

    expect(screen.getByText('90 days')).toBeTruthy();
    expect(alertSwitch().props.value).toBe(true);
  });

  it('given alerts on when the date is cleared and confirmed then it saves and the switch is off', async () => {
    await openDocument();
    await saveWithClearedDate();
    expect(screen.getByText(CLEAR_TITLE)).toBeTruthy();
    expect(screen.getByText('The reminders of this document will be deleted.')).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Confirm'));
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Edit document')).toBeTruthy();
    });
    expect(JSON.parse(String(saveCalls()[0][1]?.body)).expire_date).toBeNull();
    expect(alertSwitch().props.value).toBe(false);
    expect(alertSwitch().props.disabled).toBe(true);
  });

  it('given the clear dialog when canceled then no request goes out and the date is back', async () => {
    await openDocument();
    await saveWithClearedDate();
    const requestsBefore = mockAuthenticatedFetch.mock.calls.length;

    fireEvent.press(screen.getByLabelText('Cancel'));

    expect(screen.queryByText(CLEAR_TITLE)).toBeNull();
    expect(screen.getByLabelText('Clear Expire date')).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);
    expect(mockAuthenticatedFetch.mock.calls).toHaveLength(requestsBefore);
    fireEvent.press(screen.getByLabelText('Cancel edit'));
    expect(alertSwitch().props.value).toBe(true);
  });

  it('given alerts off when the date is cleared then it saves without a dialog', async () => {
    await openDocument(() => alertsResponse([]));

    await saveWithClearedDate();

    expect(screen.queryByText(CLEAR_TITLE)).toBeNull();
    expect(saveCalls()).toHaveLength(1);
  });

  it('given reminders that did not load when the date is cleared then it asks', async () => {
    await openDocument(() => new Response('boom', { status: 500 }));

    await saveWithClearedDate();

    expect(screen.getByText('Any reminders of this document will be deleted.')).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);
  });

  // react-native-web calls onRequestClose on the Escape keyup. A dialog closes on the
  // keydown, so the keyup would then close the Document.
  it(
    'given the web platform then the Document modal does not close itself on Escape',
    withWebKeyboard(async () => {
      await openDocument();

      expect(screen.UNSAFE_getAllByType(Modal)[0].props.onRequestClose).toBeUndefined();
    })
  );

  it(
    'given the clear dialog when Escape is pressed then the Document stays open',
    withWebKeyboard(async (pressEscape) => {
      await openDocument();
      await saveWithClearedDate();

      await pressEscape();

      expect(screen.queryByText(CLEAR_TITLE)).toBeNull();
      expect(screen.getByText('Edit document')).toBeTruthy();
    })
  );

  it(
    'given the last reminder dialog when Escape is pressed then the Document stays open',
    withWebKeyboard(async (pressEscape) => {
      await openDocument(() => alertsResponse([7]));
      fireEvent.press(screen.getByLabelText('Remove 7-day reminder'));

      await pressEscape();

      expect(screen.queryByText('Turn off reminders?')).toBeNull();
      expect(screen.getByText('7 days')).toBeTruthy();
    })
  );
});

describe('DocumentList openDocumentId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue(defaultAuth());
    mockUseProtonConnect.mockReturnValue({
      session: null,
      isSupported: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnecting: false,
    });
    mockApiRoutes();
  });

  function renderWithOpenDocument(onOpenDocumentHandled: () => void) {
    return render(
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <DocumentList
          openDocumentId="doc-101"
          onOpenDocumentHandled={onOpenDocumentHandled}
        />
      </TenantThemeTestProvider>
    );
  }

  it('given a Document that is not in the list then opens it by id', async () => {
    mockAuthenticatedFetch.mockImplementation(async (path) =>
      path === '/documents/doc-101'
        ? new Response(JSON.stringify({ ...protonDoc, id: 'doc-101', title: 'Old lease' }))
        : new Response(JSON.stringify([]))
    );
    const onHandled = vi.fn();
    renderWithOpenDocument(onHandled);
    await waitFor(() => expect(screen.getByText('Old lease')).toBeTruthy());
    expect(screen.getByLabelText('Close document')).toBeTruthy();
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('given the Document is not found then shows the error banner', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockAuthenticatedFetch.mockImplementation(async (path) =>
      path === '/documents/doc-101'
        ? new Response('', { status: 404 })
        : new Response(JSON.stringify([]))
    );
    const onHandled = vi.fn();
    renderWithOpenDocument(onHandled);
    await waitFor(() =>
      expect(screen.getByText('Could not open the document.')).toBeTruthy()
    );
    expect(screen.queryByLabelText('Close document')).toBeNull();
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('given reminders change then tells the parent', async () => {
    const dated = { ...protonDoc, id: 'doc-1', expire_date: '2030-01-01T00:00:00', storage: null };
    mockAuthenticatedFetch.mockImplementation(async (path, options) => {
      if (path.endsWith('/alerts')) {
        return alertsResponse(options.method === 'PUT' ? [30] : []);
      }
      return new Response(JSON.stringify(dated));
    });
    const onDocumentUpdated = vi.fn();
    render(
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <DocumentList openDocumentId="doc-1" onDocumentUpdated={onDocumentUpdated} />
      </TenantThemeTestProvider>
    );
    const toggle = await screen.findByLabelText('Remind me before it expires');
    await waitFor(() => expect(toggle.props.disabled).toBe(false));
    fireEvent(toggle, 'valueChange', true);
    await waitFor(() => expect(onDocumentUpdated).toHaveBeenCalled());
  });
});
