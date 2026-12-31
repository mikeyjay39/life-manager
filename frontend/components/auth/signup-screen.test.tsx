import React from 'react';
import { render, screen, waitFor } from '@testing-library/react-native';

import SignupScreen from '@/app/signup';
import { useAuth } from '@/contexts/AuthContext';
import { TermsProvider } from '@/contexts/TermsContext';
import { apiFetch } from '@/lib/api/client';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import { termsResponse } from '@/lib/terms/terms-test-utils';

// The test lives outside app/ so Expo Router does not load it as a route.
vi.mock('expo-router', async () => {
  const { Text } = await import('react-native');
  return {
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
      <Text testID={`link-${href}`}>{children}</Text>
    ),
    router: { replace: vi.fn() },
  };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiFetch: vi.fn(),
}));

function renderSignupScreen(hasTerms: boolean) {
  const tenant: TenantModule = {
    ...lifemancloudTenantMeta,
    screens: { Home: () => null },
    hasTerms,
  };
  return render(
    <TenantTestProvider tenant={tenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <TermsProvider>
          <SignupScreen />
        </TermsProvider>
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

describe('SignupScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiFetch).mockImplementation(async () => termsResponse('Terms of Service'));
    vi.mocked(useAuth).mockReturnValue({
      signup: vi.fn(),
      isAuthenticated: false,
    } as unknown as ReturnType<typeof useAuth>);
  });

  it('loads the server Terms and enables the checkbox when the tenant has terms', async () => {
    renderSignupScreen(true);

    await waitFor(() =>
      expect(screen.getByRole('checkbox').props.accessibilityState.disabled).toBe(false)
    );
    expect(apiFetch).toHaveBeenCalledWith('/auth/terms');
    expect(screen.getAllByTestId('link-/terms').length).toBeGreaterThan(0);
  });

  it('shows no checkbox or link and sends no Terms request when the tenant has no terms', () => {
    renderSignupScreen(false);

    expect(screen.queryByLabelText('Terms agreement checkbox')).toBeNull();
    expect(screen.queryByTestId('link-/terms')).toBeNull();
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
