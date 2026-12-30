import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { TermsLink } from '@/components/terms/terms-link';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import { lifemancloudTerms } from '@/tenants/lifemancloud/terms';
import { testTenantMeta } from '@/tenants/test-tenant/meta';

vi.mock('expo-router', async () => {
  const { Text } = await import('react-native');
  return {
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
      <Text testID={`link-${href}`}>{children}</Text>
    ),
  };
});

const lifemancloudTenant: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null },
  terms: lifemancloudTerms,
};

const testTenant: TenantModule = {
  ...testTenantMeta,
  screens: { Home: () => null },
};

function renderTermsLink(tenant: TenantModule) {
  return render(
    <TenantTestProvider tenant={tenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <TermsLink />
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

describe('TermsLink', () => {
  it('links to /terms for the lifemancloud tenant', () => {
    renderTermsLink(lifemancloudTenant);

    expect(screen.getByText('Terms of Service')).toBeTruthy();
    expect(screen.getByTestId('link-/terms')).toBeTruthy();
  });

  it('renders nothing for the test-tenant', () => {
    renderTermsLink(testTenant);

    expect(screen.queryByText('Terms of Service')).toBeNull();
  });
});
