import React from 'react';
import { Text } from 'react-native';
import { render, screen, waitFor } from '@testing-library/react-native';

import { useAuth } from '@/contexts/AuthContext';
import { authenticatedFetch } from '@/lib/api/client';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import CarScreen from '@/tenants/lifemancloud/screens/CarScreen';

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
  useProtonConnect: vi.fn(() => ({
    isSupported: false,
    session: null,
    isConnecting: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
  })),
}));

vi.mock('expo-document-picker', () => ({
  getDocumentAsync: vi.fn().mockResolvedValue({ canceled: true, assets: [] }),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    authenticatedFetch: vi.fn(),
  };
});

vi.mock('expo-blur', () => ({
  BlurView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('react-native-gifted-charts', () => ({
  LineChart: () => null,
  BarChart: () => null,
}));

const mockUseAuth = vi.mocked(useAuth);
const mockAuthenticatedFetch = vi.mocked(authenticatedFetch);

const tenant: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: {
    Home: () => null,
    Car: CarScreen,
  },
  hasTerms: true,
};

function renderCarScreen() {
  return render(
    <TenantTestProvider tenant={tenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <CarScreen />
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

describe('CarScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({
      token: 'tok',
      handleUnauthorized: vi.fn(),
      isAuthenticated: true,
      isLoading: false,
      login: vi.fn(),
      signup: vi.fn(),
      isTermsPending: false,
      pendingTermsVersion: null,
      acceptTerms: vi.fn(),
      cancelTermsPending: vi.fn(),
      isSignInAgainRequired: false,
      logout: vi.fn(),
    } as ReturnType<typeof useAuth>);
    mockAuthenticatedFetch.mockImplementation(async (path: string) => {
      if (typeof path === 'string' && path.startsWith('/cars')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (typeof path === 'string' && path.startsWith('/documents')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
  });

  it('shows Car Manager with shared section chrome and collapsed maintenance create', async () => {
    // Given the Car Manager screen
    // When the screen renders
    renderCarScreen();
    // Then title and shared section chrome are visible
    expect(screen.getByText('Car Manager')).toBeTruthy();
    expect(screen.getByLabelText('Cars section')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByLabelText('Create Car')).toBeTruthy();
    });
    expect(screen.getByLabelText('Cars empty state')).toBeTruthy();
    expect(screen.getByLabelText('Maintenance section')).toBeTruthy();
    expect(screen.getByLabelText('Maintenance events panel')).toBeTruthy();
    // And maintenance create stays collapsed until Add event
    expect(screen.getByLabelText('Add maintenance event')).toBeTruthy();
    expect(screen.queryByLabelText('Maintenance event form')).toBeNull();
    expect(
      screen.getByLabelText(
        'No Car selected. Choose a Car above to log maintenance events.'
      )
    ).toBeTruthy();
    expect(screen.getByLabelText('Charts section')).toBeTruthy();
    expect(
      screen.getByLabelText(
        'No Car selected. Choose a Car above to view charts.'
      )
    ).toBeTruthy();
    // And Documents create/list UI is not present
    expect(screen.queryByText('Documents')).toBeNull();
    expect(screen.queryByText(/Create document/i)).toBeNull();
  });
});
