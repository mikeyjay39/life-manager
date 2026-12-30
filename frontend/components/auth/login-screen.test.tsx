import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import LoginScreen from '@/app/login';
import { useAuth } from '@/contexts/AuthContext';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';

// The test lives outside app/ so Expo Router does not load it as a route.
vi.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  router: { replace: vi.fn() },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

const testTenant: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null },
  hasTerms: false,
};

const login = vi.fn();

function renderLoginScreen() {
  return render(
    <TenantTestProvider tenant={testTenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <LoginScreen />
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

function submitCredentials() {
  fireEvent.changeText(screen.getByLabelText('Username input'), 'user@example.com');
  fireEvent.changeText(screen.getByLabelText('Password input'), 'secret-password');
  fireEvent.press(screen.getByLabelText('Sign in button'));
}

describe('LoginScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({
      login,
      isAuthenticated: false,
    } as unknown as ReturnType<typeof useAuth>);
  });

  it('given login needs Terms acceptance when signing in then opens the accept screen with no error', async () => {
    // Given
    login.mockResolvedValue({ success: false, termsRequired: true });
    renderLoginScreen();

    // When
    submitCredentials();

    // Then
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/accept-terms'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Unknown error occurred.')).toBeNull();
  });

  it('given login succeeds when signing in then opens the tabs', async () => {
    // Given
    login.mockResolvedValue({ success: true });
    renderLoginScreen();

    // When
    submitCredentials();

    // Then
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)'));
  });

  it('given sign in again is required then shows the sign in again notice', () => {
    // Given
    vi.mocked(useAuth).mockReturnValue({
      login,
      isAuthenticated: false,
      isSignInAgainRequired: true,
    } as unknown as ReturnType<typeof useAuth>);

    // When
    renderLoginScreen();

    // Then
    expect(screen.getByText('Sign in again.')).toBeTruthy();
  });

  it('given sign in again is not required then shows no notice', () => {
    renderLoginScreen();

    expect(screen.queryByText('Sign in again.')).toBeNull();
  });
});
