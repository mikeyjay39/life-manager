import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import { TermsScreen } from '@/components/terms/terms-screen';
import { TermsProvider } from '@/contexts/TermsContext';
import { apiFetch } from '@/lib/api/client';
import { TenantTestProvider } from '@/lib/tenant/TenantContext';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TenantModule } from '@/lib/tenant/types';
import { deferredResponse, termsResponse } from '@/lib/terms/terms-test-utils';
import { lifemancloudTenantMeta } from '@/tenants/lifemancloud/meta';
import { testTenantMeta } from '@/tenants/test-tenant/meta';

vi.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  router: {
    canGoBack: vi.fn(() => false),
    back: vi.fn(),
    replace: vi.fn(),
  },
}));

vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiFetch: vi.fn(),
}));

const tenantWithTerms: TenantModule = {
  ...lifemancloudTenantMeta,
  screens: { Home: () => null },
  hasTerms: true,
};

const tenantWithoutTerms: TenantModule = {
  ...testTenantMeta,
  screens: { Home: () => null },
  hasTerms: false,
};

function termsScreenTree(tenant: TenantModule, showScreen = true) {
  return (
    <TenantTestProvider tenant={tenant}>
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <TermsProvider>{showScreen ? <TermsScreen /> : null}</TermsProvider>
      </TenantThemeTestProvider>
    </TenantTestProvider>
  );
}

function renderTermsScreen(tenant: TenantModule) {
  return render(termsScreenTree(tenant));
}

const LOAD_ERROR = 'Could not load the Terms of Service. Please try again.';
const NETWORK_ERROR = 'Could not connect to server. Please check your connection.';

const failures: [string, () => Promise<Response>, string][] = [
  ['a network failure', () => Promise.reject(new TypeError('offline')), NETWORK_ERROR],
  ['a 404', async () => new Response('', { status: 404 }), LOAD_ERROR],
  ['a 503', async () => new Response('', { status: 503 }), LOAD_ERROR],
  ['a malformed body', async () => new Response('{}', { status: 200 }), LOAD_ERROR],
];

describe('TermsScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiFetch).mockImplementation(async () => termsResponse('Server Terms'));
  });

  it('shows the version and text from the server', async () => {
    renderTermsScreen(tenantWithTerms);

    await waitFor(() => expect(screen.getByText('Server Terms')).toBeTruthy());
    expect(screen.getByText('Version 2027-01-01')).toBeTruthy();
    expect(screen.getByText('Last updated 2027-01-02')).toBeTruthy();
    expect(screen.getByText('Server body')).toBeTruthy();
    expect(screen.queryByText('AI and OCR use')).toBeNull();
  });

  it('shows a loading state and no terms text while the request runs', () => {
    vi.mocked(apiFetch).mockReturnValue(deferredResponse().promise);
    renderTermsScreen(tenantWithTerms);

    expect(screen.getByLabelText('Loading the Terms of Service')).toBeTruthy();
    expect(screen.queryByText(/^Version /)).toBeNull();
    expect(screen.getByLabelText('Back')).toBeTruthy();
    expect(screen.getByText('Back to sign in')).toBeTruthy();
  });

  it.each(failures)('shows an error with a retry for %s', async (_name, respond, message) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(apiFetch).mockImplementation(respond);
    renderTermsScreen(tenantWithTerms);

    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());

    expect(screen.getByLabelText('Retry loading the Terms of Service')).toBeTruthy();
    expect(screen.queryByText('No terms for this tenant.')).toBeNull();
    expect(screen.getByText('Back to sign in')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back'));
    expect(router.replace).toHaveBeenCalledWith('/login');
    consoleError.mockRestore();
  });

  it('shows the terms after a successful retry', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response('', { status: 500 }));
    renderTermsScreen(tenantWithTerms);
    await waitFor(() => expect(screen.getByText(LOAD_ERROR)).toBeTruthy());

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Retry loading the Terms of Service'));
    });

    expect(screen.getByText('Server Terms')).toBeTruthy();
    expect(screen.queryByText(LOAD_ERROR)).toBeNull();
  });

  it('sends a new request when the page mounts again', async () => {
    const view = renderTermsScreen(tenantWithTerms);
    await waitFor(() => expect(screen.getByText('Server Terms')).toBeTruthy());

    view.rerender(termsScreenTree(tenantWithTerms, false));
    vi.mocked(apiFetch).mockImplementation(async () => termsResponse('Newer Terms'));
    view.rerender(termsScreenTree(tenantWithTerms));

    await waitFor(() => expect(screen.getByText('Newer Terms')).toBeTruthy());
    expect(apiFetch).toHaveBeenCalledTimes(2);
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

  it('shows a fallback and sends no request when the tenant has no terms', () => {
    renderTermsScreen(tenantWithoutTerms);

    expect(screen.getByText('No terms for this tenant.')).toBeTruthy();
    expect(screen.getByText('Back to sign in')).toBeTruthy();
    expect(screen.queryByText('Terms of Service')).toBeNull();
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
