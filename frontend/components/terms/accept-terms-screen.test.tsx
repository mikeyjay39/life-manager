import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import { AcceptTermsScreen } from '@/components/terms/accept-terms-screen';
import { useAuth, type AcceptTermsResult } from '@/contexts/AuthContext';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { lifeManagerTenantMeta } from '@/tenants/life-manager/meta';
import { lifeManagerTerms } from '@/tenants/life-manager/terms';

vi.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  router: { replace: vi.fn() },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

const RELOAD_MESSAGE =
  'The Terms of Service changed. Reload the page and accept the current version.';

const tenantWithTerms: TenantModule = {
  ...lifeManagerTenantMeta,
  screens: { Home: () => null },
  terms: lifeManagerTerms,
};

const acceptTerms = vi.fn<(version: string) => Promise<AcceptTermsResult>>();
const cancelTermsPending = vi.fn();

function mockAuth(overrides: Partial<ReturnType<typeof useAuth>> = {}) {
  vi.mocked(useAuth).mockReturnValue({
    token: null,
    isAuthenticated: false,
    isLoading: false,
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
    handleUnauthorized: vi.fn(),
    isTermsPending: true,
    pendingTermsVersion: lifeManagerTerms.version,
    acceptTerms,
    cancelTermsPending,
    ...overrides,
  });
}

function renderAcceptTermsScreen() {
  return render(
    <TenantTestProvider tenant={tenantWithTerms}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <AcceptTermsScreen />
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

describe('AcceptTermsScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth();
  });

  it('given pending state then shows the terms and the accept and sign out controls', () => {
    renderAcceptTermsScreen();

    expect(screen.getByText('Terms of Service')).toBeTruthy();
    expect(screen.getByLabelText('Accept terms button')).toBeTruthy();
    expect(screen.getByLabelText('Sign out button')).toBeTruthy();
  });

  it('given no pending state then shows no accept control', () => {
    // Given
    mockAuth({ isTermsPending: false, pendingTermsVersion: null });

    // When
    renderAcceptTermsScreen();

    // Then
    expect(screen.queryByLabelText('Accept terms button')).toBeNull();
  });

  it('given a different server version then shows the reload message and does not accept', () => {
    // Given
    mockAuth({ pendingTermsVersion: '2025-01-01' });
    renderAcceptTermsScreen();

    // When
    fireEvent.press(screen.getByLabelText('Accept terms button'));

    // Then
    expect(screen.getByText(RELOAD_MESSAGE)).toBeTruthy();
    expect(acceptTerms).not.toHaveBeenCalled();
  });

  it('given accept succeeds when pressing I accept then goes to the tabs', async () => {
    // Given
    acceptTerms.mockResolvedValue({ status: 'accepted' });
    renderAcceptTermsScreen();

    // When
    fireEvent.press(screen.getByLabelText('Accept terms button'));

    // Then
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)'));
    expect(acceptTerms).toHaveBeenCalledWith(lifeManagerTerms.version);
  });

  it('given accept returns outdated when pressing I accept then shows the message and keeps pending state', async () => {
    // Given
    acceptTerms.mockResolvedValue({ status: 'outdated', error: RELOAD_MESSAGE });
    renderAcceptTermsScreen();

    // When
    fireEvent.press(screen.getByLabelText('Accept terms button'));

    // Then
    expect(await screen.findByText(RELOAD_MESSAGE)).toBeTruthy();
    expect(cancelTermsPending).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('given accept returns unauthorized when pressing I accept then signs in again and clears pending state', async () => {
    // Given
    acceptTerms.mockResolvedValue({ status: 'unauthorized' });
    renderAcceptTermsScreen();

    // When
    fireEvent.press(screen.getByLabelText('Accept terms button'));

    // Then
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/login?reason=signin-again')
    );
    expect(cancelTermsPending).toHaveBeenCalled();
  });

  it('given a network error when pressing I accept then shows the error and allows a retry', async () => {
    // Given
    acceptTerms
      .mockResolvedValueOnce({ status: 'network_error', error: 'Could not connect.' })
      .mockResolvedValueOnce({ status: 'accepted' });
    renderAcceptTermsScreen();

    // When
    fireEvent.press(screen.getByLabelText('Accept terms button'));
    expect(await screen.findByText('Could not connect.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Accept terms button'));

    // Then
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)'));
    expect(acceptTerms).toHaveBeenCalledTimes(2);
    expect(cancelTermsPending).not.toHaveBeenCalled();
  });

  it('given pending state when pressing Sign out then clears pending state and goes to sign in', () => {
    // Given
    renderAcceptTermsScreen();

    // When
    fireEvent.press(screen.getByLabelText('Sign out button'));

    // Then
    expect(cancelTermsPending).toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/login');
  });
});
