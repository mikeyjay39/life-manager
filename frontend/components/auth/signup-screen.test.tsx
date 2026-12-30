import React from 'react';
import { render, screen } from '@testing-library/react-native';

import SignupScreen from '@/app/signup';
import { useAuth } from '@/contexts/AuthContext';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import { lifemancloudTerms } from '@/tenants/lifemancloud/terms';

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

function renderSignupScreen(hasTerms: boolean) {
  // The compiled copy stays in place, so only the flag changes the result.
  const tenant: TenantModule = {
    ...lifemancloudTenantMeta,
    screens: { Home: () => null },
    hasTerms,
    terms: lifemancloudTerms,
  };
  return render(
    <TenantTestProvider tenant={tenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <SignupScreen />
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

describe('SignupScreen', () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReturnValue({
      signup: vi.fn(),
      isAuthenticated: false,
    } as unknown as ReturnType<typeof useAuth>);
  });

  it('shows the Terms checkbox and link when the tenant has terms', () => {
    renderSignupScreen(true);

    expect(screen.getByLabelText('Terms agreement checkbox')).toBeTruthy();
    expect(screen.getAllByTestId('link-/terms').length).toBeGreaterThan(0);
  });

  it('shows no Terms checkbox or link when the tenant has no terms', () => {
    renderSignupScreen(false);

    expect(screen.queryByLabelText('Terms agreement checkbox')).toBeNull();
    expect(screen.queryByTestId('link-/terms')).toBeNull();
  });
});
