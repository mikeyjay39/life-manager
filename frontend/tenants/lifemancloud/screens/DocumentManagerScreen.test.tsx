import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { useAuth } from '@/contexts/AuthContext';
import { apiFetch, authenticatedFetch } from '@/lib/api/client';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { useFiredAlerts } from '@/tenants/lifemancloud/fired-alerts-context';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import DocumentManagerScreen from '@/tenants/lifemancloud/screens/DocumentManagerScreen';

vi.mock('@/components/ui/manager-scroll-view', () => ({
  ManagerScrollView: ({
    title,
    children,
  }: {
    title: string;
    children: React.ReactNode;
  }) => (
    <>
      <Text>{title}</Text>
      {children}
    </>
  ),
}));

vi.mock('@/components/ui/icon-symbol', () => ({
  IconSymbol: () => null,
}));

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

vi.mock('expo-router', () => ({
  router: { setParams: vi.fn() },
  useLocalSearchParams: vi.fn(() => ({})),
}));

vi.mock('@/tenants/lifemancloud/fired-alerts-context', () => ({
  useFiredAlerts: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('@/contexts/ProtonConnectContext', () => ({
  useProtonConnect: vi.fn(() => ({
    isSupported: true,
    session: null,
    isConnecting: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
  })),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    authenticatedFetch: vi.fn(),
    apiFetch: vi.fn(),
  };
});

vi.mock('expo-blur', () => ({
  BlurView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('expo-document-picker', () => ({
  getDocumentAsync: vi.fn().mockResolvedValue({ canceled: true, assets: [] }),
}));

const mockUseAuth = vi.mocked(useAuth);
const mockAuthenticatedFetch = vi.mocked(authenticatedFetch);
const mockApiFetch = vi.mocked(apiFetch);

const tenant: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: {
    Home: () => null,
    Documents: DocumentManagerScreen,
  },
  hasTerms: true,
};

const mockRefreshAlerts = vi.fn();

const existingDocument = {
  id: 'doc-1',
  title: 'Passport',
  content: 'Body',
  tags: [],
  created_at: '2024-01-01T00:00:00Z',
  issued_date: null,
  expire_date: null,
  storage: null,
};

function renderDocumentManagerScreen() {
  return render(
    <TenantTestProvider tenant={tenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <DocumentManagerScreen />
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

describe('DocumentManagerScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useLocalSearchParams).mockReturnValue({});
    vi.mocked(useFiredAlerts).mockReturnValue({
      refresh: mockRefreshAlerts,
    } as unknown as ReturnType<typeof useFiredAlerts>);
    mockUseAuth.mockReturnValue({
      token: 'tok',
      handleUnauthorized: vi.fn(),
      isAuthenticated: true,
      isLoading: false,
      login: vi.fn(),
      signup: vi.fn(),
      isTermsPending: false,
      acceptTerms: vi.fn(),
      cancelTermsPending: vi.fn(),
      isSignInAgainRequired: false,
      logout: vi.fn(),
    } as ReturnType<typeof useAuth>);
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(JSON.stringify([]), { status: 200 })
    );
    // A new Response per call: the create form also reads the extraction limits.
    mockApiFetch.mockImplementation(async () =>
      new Response(
        JSON.stringify({
          id: '550e8400-e29b-41d4-a716-446655440000',
          title: 'My Title',
          content: 'Body',
          tags: [],
          created_at: '2024-01-01T00:00:00Z',
          issued_date: null,
          expire_date: null,
          storage: null,
        }),
        { status: 201 }
      )
    );
  });

  it('shows Proton setup, create entry, and document list as distinct sections', async () => {
    // Given the Document Manager screen
    // When the screen renders
    renderDocumentManagerScreen();
    // Then shared section chrome separates Proton, create, and list
    expect(screen.getByText('Document Manager')).toBeTruthy();
    expect(screen.getByLabelText('Proton setup section')).toBeTruthy();
    expect(screen.getByText('Proton Drive')).toBeTruthy();
    expect(screen.getByLabelText('Connect Proton Drive')).toBeTruthy();
    expect(screen.getByLabelText('Create document section')).toBeTruthy();
    expect(screen.getByText('Create document')).toBeTruthy();
    expect(screen.getByLabelText('Add document')).toBeTruthy();
    expect(screen.queryByLabelText('Manager results')).toBeNull();
    expect(screen.getByLabelText('Document list section')).toBeTruthy();
    expect(screen.getByText('Documents')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByLabelText('Refresh documents')).toBeTruthy();
    });
  });

  it('keeps create collapsed until Add document when documents exist', async () => {
    // Given documents already exist
    mockAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: '550e8400-e29b-41d4-a716-446655440000',
            title: 'Existing',
            content: 'Body',
            tags: [],
            created_at: '2024-01-01T00:00:00Z',
            issued_date: null,
            expire_date: null,
            storage: null,
          },
        ]),
        { status: 200 }
      )
    );
    // When I view Document Manager
    renderDocumentManagerScreen();
    await waitFor(() => {
      expect(screen.getByLabelText('Open document Existing')).toBeTruthy();
    });
    // Then the list is visible and create stays collapsed
    expect(screen.getByLabelText('Add document')).toBeTruthy();
    expect(screen.queryByLabelText('Document create form')).toBeNull();
    expect(screen.queryByPlaceholderText('Document title')).toBeNull();
    // And I can open Add document on demand
    fireEvent.press(screen.getByLabelText('Add document'));
    expect(screen.getByLabelText('Document create form')).toBeTruthy();
    expect(screen.getByPlaceholderText('Document title')).toBeTruthy();
    expect(screen.getByLabelText('Cancel')).toBeTruthy();
  });

  it('shows a success banner after create with DocumentDto from the form', async () => {
    // Given create is open
    renderDocumentManagerScreen();
    fireEvent.press(screen.getByLabelText('Add document'));
    fireEvent.changeText(screen.getByPlaceholderText('Document title'), 'My Title');
    fireEvent.changeText(screen.getByPlaceholderText('Document content'), 'Body');
    // When create succeeds
    fireEvent.press(screen.getByLabelText('Submit'));
    // Then Document Manager shows the success message and collapses create
    await waitFor(() => {
      expect(screen.getByText('Document "My Title" created.')).toBeTruthy();
    });
    expect(screen.getByTestId('manager-feedback-success')).toBeTruthy();
    expect(screen.queryByLabelText('Document create form')).toBeNull();
  });

  it('given a documentId parameter then opens that Document and clears the parameter', async () => {
    vi.mocked(useLocalSearchParams).mockReturnValue({ documentId: 'doc-1' });
    mockAuthenticatedFetch.mockImplementation(async (path) =>
      path === '/documents/doc-1'
        ? new Response(JSON.stringify(existingDocument))
        : new Response(JSON.stringify([]))
    );
    renderDocumentManagerScreen();
    await waitFor(() => expect(screen.getByLabelText('Close document')).toBeTruthy());
    expect(router.setParams).toHaveBeenCalledWith({ documentId: undefined });
  });

  it('given a Document is deleted then refreshes the fired alerts', async () => {
    mockAuthenticatedFetch.mockImplementation(async (path, options) => {
      if (options.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response(
        JSON.stringify(path === '/documents' ? [existingDocument] : [])
      );
    });
    renderDocumentManagerScreen();
    await waitFor(() => expect(screen.getByLabelText('Open document Passport')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Open document Passport'));
    fireEvent.press(screen.getByLabelText('Delete document'));
    fireEvent.press(screen.getByLabelText('Delete'));
    await waitFor(() => expect(mockRefreshAlerts).toHaveBeenCalled());
  });
});
