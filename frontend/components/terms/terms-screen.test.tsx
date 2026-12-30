import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { router } from 'expo-router';

import { TermsScreen } from '@/components/terms/terms-screen';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import { lifemancloudTerms } from '@/tenants/lifemancloud/terms';
import { testTenantMeta } from '@/tenants/test-tenant/meta';

vi.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  router: {
    canGoBack: vi.fn(() => false),
    back: vi.fn(),
    replace: vi.fn(),
  },
}));

const tenantWithTerms: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null },
  terms: lifemancloudTerms,
};

const tenantWithoutTerms: TenantModule = {
  ...testTenantMeta,
  screens: { Home: () => null },
};

function renderTermsScreen(tenant: TenantModule) {
  return render(
    <TenantTestProvider tenant={tenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <TermsScreen />
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

describe('TermsScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the tenant terms', () => {
    renderTermsScreen(tenantWithTerms);

    expect(screen.getByText('Terms of Service')).toBeTruthy();
    expect(screen.getByText('Version 2026-12-29')).toBeTruthy();
    expect(screen.queryByText('No terms for this tenant.')).toBeNull();
  });

  it('goes back to sign in when there is no history', () => {
    renderTermsScreen(tenantWithTerms);

    fireEvent.press(screen.getByLabelText('Back'));

    expect(router.replace).toHaveBeenCalledWith('/login');
    expect(router.back).not.toHaveBeenCalled();
  });

  it('goes back in history when it can', () => {
    vi.mocked(router.canGoBack).mockReturnValue(true);
    renderTermsScreen(tenantWithTerms);

    fireEvent.press(screen.getByLabelText('Back'));

    expect(router.back).toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('shows a fallback and a sign-in link when the tenant has no terms', () => {
    renderTermsScreen(tenantWithoutTerms);

    expect(screen.getByText('No terms for this tenant.')).toBeTruthy();
    expect(screen.getByText('Back to sign in')).toBeTruthy();
    expect(screen.queryByText('Terms of Service')).toBeNull();
  });
});
